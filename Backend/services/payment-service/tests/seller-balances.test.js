import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import pg from 'pg';
import {PaymentService,PaymentError} from '../src/service.js';
import {SellerBalanceService} from '../src/seller-balance.service.js';
import {SellerSettlementContext} from '../../order-service/src/seller-settlement.service.js';
import {OrderLifecycle} from '../../order-service/src/lifecycle.service.js';
import {NotificationService} from '../../engagement-service/src/notification.service.js';

test('seller bank account encryption is authenticated and configuration fails closed',()=>{
  const empty=new SellerBalanceService({pool:{}},{encryptionKey:''});
  assert.throws(()=>empty.crypt({},randomUUID()),{code:'PAYOUT_NOT_CONFIGURED'});
  assert.throws(()=>new SellerBalanceService({pool:{}},{encryptionKey:'short'}));
  const seller=new SellerBalanceService({pool:{}},{encryptionKey:'ab'.repeat(32)}),store=randomUUID();
  const bank={bankCode:'970436',accountNumber:'123456789',accountName:'TEST OWNER'};
  const encrypted=seller.crypt(bank,store);assert.ok(!encrypted.includes(bank.accountNumber));
  assert.deepEqual(seller.crypt(encrypted,store,true),bank);
  assert.throws(()=>seller.crypt(encrypted,randomUUID(),true));
});

test('seller balances PostgreSQL, concurrent payouts, refunds, bank settlement and HTTP isolation',
  {skip:!process.env.SELLER_BALANCE_TEST_DATABASE_URL},async t=>{
  const url=new URL(process.env.SELLER_BALANCE_TEST_DATABASE_URL);
  assert.ok(url.pathname.endsWith('_test'));assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname));
  const pool=new pg.Pool({connectionString:url.href,max:12});
  const owners=new Map(),stores=new Set();let blocked=false;
  const lifecycle=new OrderLifecycle({pool,inventory:async path=>{
    const storeId=path.split('/')[2];
    if(path.includes('aftersales-status'))return {ownerId:owners.get(storeId),platformSuspended:blocked};
    if(path.includes('membership'))return {role:new URL(path,'http://test').searchParams.get('userId')===owners.get(storeId)?'owner':'staff'};
    throw Error('Unknown inventory path');
  }});
  const context=new SellerSettlementContext(lifecycle);
  const payment=new PaymentService(pool,{orderUrl:'http://order.test',orderToken:'test',vnpay:{},vietqr:{}});
  payment.remote=async value=>{const u=new URL(value),store=/seller-stores\/([^/]+)$/.exec(u.pathname),group=/seller-groups\/([^/]+)$/.exec(u.pathname);
    if(store)return context.store(store[1],u.searchParams.get('userId'));if(group)return context.group(group[1]);throw Error('Unexpected remote');};
  payment.group=groupId=>lifecycle.paymentGroup(groupId);
  const seller=new SellerBalanceService(payment,{encryptionKey:'ab'.repeat(32)});payment.sellerBalances=seller;
  const bank={bankCode:'970436',accountNumber:'123456789',accountName:'TEST OWNER'};
  const input=(amountMinor=60000)=>({requestId:randomUUID(),amountMinor,...bank});
  async function fixture({days=1,verified=true,method='VIETQR',amount=110000,shipping=10000}={}){
    const f={store:randomUUID(),owner:randomUUID(),buyer:randomUUID(),group:randomUUID(),shop:randomUUID(),quote:randomUUID(),intent:randomUUID()};
    owners.set(f.store,f.owner);stores.add(f.store);
    await pool.query("INSERT INTO order_service.checkout_quotes(id,user_id,cart_version,quote_json) VALUES($1,$2,0,'{}')",[f.quote,f.buyer]);
    await pool.query(`INSERT INTO order_service.order_groups(id,buyer_id,grand_total_minor,current_total_minor,payment_method,payment_status)
      VALUES($1,$2,$3,$3,$4,'PAID')`,[f.group,f.buyer,amount,method]);
    await pool.query(`INSERT INTO order_service.orders(id,user_id,store_id,quote_id,group_id,status,payment_method,payment_status,
      subtotal_minor,shipping_estimate_minor,payable_total_minor,shipping_address_json)
      VALUES($1,$2,$3,$4,$5,'DELIVERED',$6,'PAID',$7,$8,$9,'{}')`,[f.shop,f.buyer,f.store,f.quote,f.group,method,amount-shipping,shipping,amount]);
    await pool.query(`INSERT INTO order_service.order_status_history(shop_order_id,to_status,actor_type,occurred_at)
      VALUES($1,'DELIVERED','delivery',now()-($2*interval '1 day'))`,[f.shop,days]);
    await pool.query(`INSERT INTO payment_service.payment_intents(id,order_group_id,buyer_id,method,provider,amount_minor,status)
      VALUES($1,$2,$3,$4,$4,$5,'SUCCEEDED')`,[f.intent,f.group,f.buyer,method,amount]);
    if(verified){const txn=(await pool.query(`INSERT INTO payment_service.payment_transactions(intent_id,provider,provider_txn_id,amount_minor,status,source,payload_digest)
      VALUES($1,$2,$3,$4,'SUCCEEDED','test','digest') RETURNING id`,[f.intent,method,randomUUID(),amount])).rows[0];
      if(method==='COD')await pool.query('INSERT INTO payment_service.cod_collections(shop_order_id,intent_id,transaction_id,amount_minor) VALUES($1,$2,$3,$4)',[f.shop,f.intent,txn.id,amount]);
    }
    return f;
  }
  async function refund(f,amount){return payment.refund({groupId:f.group,shopOrderId:f.shop,amountMinor:amount,reason:'Verified return test',idempotencyKey:'refund:'+randomUUID()});}
  try{
    await t.test('only verified collections accrue; pending and available follow real return policy',async()=>{
      const unverified=await fixture({verified:false});await seller.syncGroup(unverified.group);
      const uncollected=await seller.summary(unverified.owner,unverified.store);
      assert.equal(uncollected.pendingMinor,0);
      assert.equal(uncollected.netCollectedMinor,0);
      const pending=await fixture();await Promise.all([seller.syncGroup(pending.group),seller.syncGroup(pending.group)]);
      assert.equal((await seller.summary(pending.owner,pending.store)).pendingMinor,100000);
      assert.equal((await seller.summary(pending.owner,pending.store)).availableMinor,0);
      const mature=await fixture({days:8});await seller.syncGroup(mature.group);
      assert.equal((await seller.summary(mature.owner,mature.store)).availableMinor,100000);
      const cod=await fixture({days:8,method:'COD'});await seller.syncGroup(cod.group);
      assert.equal((await seller.summary(cod.owner,cod.store)).availableMinor,100000);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM payment_service.seller_journal WHERE store_id=$1',[pending.store])).rows[0].n,1);
    });
    await t.test('open returns/cases and unavailable policy prevent release',async()=>{
      const missing=await fixture({days:8});await pool.query("UPDATE order_service.order_status_history SET occurred_at='1960-01-01' WHERE shop_order_id=$1",[missing.shop]);
      await seller.syncGroup(missing.group);assert.equal((await seller.summary(missing.owner,missing.store)).availableMinor,0);
      const f=await fixture({days:8});
      const caseId=(await pool.query("INSERT INTO order_service.admin_cases(kind,shop_order_id) VALUES('DISPUTE',$1) RETURNING id",[f.shop])).rows[0].id;
      await seller.syncGroup(f.group);assert.equal((await seller.summary(f.owner,f.store)).pendingMinor,100000);
      await assert.rejects(seller.request(f.owner,f.store,input(10000)),{code:'PAYOUT_BLOCKED'});
      await pool.query("UPDATE order_service.admin_cases SET workflow_status='CLOSED' WHERE id=$1",[caseId]);await seller.syncGroup(f.group);
      assert.equal((await seller.summary(f.owner,f.store)).availableMinor,100000);
    });
    await t.test('two concurrent requests cannot overspend; retries cannot double reserve; account data stays encrypted',async()=>{
      const f=await fixture({days:8});await seller.syncGroup(f.group);
      const results=await Promise.allSettled([seller.request(f.owner,f.store,input()),seller.request(f.owner,f.store,input())]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(results.find(r=>r.status==='rejected').reason.code,'INSUFFICIENT_BALANCE');
      const row=results.find(r=>r.status==='fulfilled').value.payout;
      let summary=await seller.summary(f.owner,f.store);assert.equal(summary.availableMinor,40000);assert.equal(summary.payoutPendingMinor,60000);
      const newInput=input(20000),first=await seller.request(f.owner,f.store,newInput),again=await seller.request(f.owner,f.store,newInput);
      assert.equal(again.payout.id,first.payout.id);assert.equal(again.idempotent,true);
      await assert.rejects(seller.request(f.owner,f.store,{...newInput,amountMinor:10000}),{code:'IDEMPOTENCY_CONFLICT'});
      const listing=await seller.list(f.owner,f.store,'payouts');assert.ok(!JSON.stringify(listing).includes(bank.accountNumber));
      const stored=(await pool.query('SELECT bank_ciphertext FROM payment_service.seller_payouts WHERE id=$1',[row.id])).rows[0];assert.ok(!stored.bank_ciphertext.includes(bank.accountNumber));
      await assert.rejects(seller.summary(randomUUID(),f.store),{code:'STORE_OWNER_REQUIRED'});
      await assert.rejects(seller.transition(row.id,'cancel',{},randomUUID()),{code:'STORE_OWNER_REQUIRED'});
      await Promise.all([seller.transition(row.id,'cancel',{},f.owner),seller.transition(row.id,'cancel',{},f.owner)]);
      summary=await seller.summary(f.owner,f.store);assert.equal(summary.availableMinor,80000);assert.equal(summary.payoutPendingMinor,20000);
    });
    await t.test('failed provider refunds do not debit; successful refunds update ledger in the same transaction and late refunds produce debt',async()=>{
      const f=await fixture({days:8});await seller.syncGroup(f.group);
      const failed=await refund(f,10000);await payment.applyRefundResult({id:failed.refund.id},99,'');
      assert.equal((await seller.summary(f.owner,f.store)).availableMinor,100000);
      const requested=(await seller.request(f.owner,f.store,input(90000))).payout;
      const pending=await refund(f,50000);
      assert.equal((await seller.summary(f.owner,f.store)).blocked,true);
      await assert.rejects(seller.transition(requested.id,'process'),{code:'PAYOUT_BLOCKED'});
      await payment.settleVietqrRefund(pending.refund.id,'refund-bank-'+randomUUID());
      let summary=await seller.summary(f.owner,f.store);assert.equal(summary.debtMinor,40000);assert.equal(summary.availableMinor,0);
      await seller.transition(requested.id,'cancel',{},f.owner);summary=await seller.summary(f.owner,f.store);assert.equal(summary.availableMinor,50000);assert.equal(summary.debtMinor,0);
      const paid=(await seller.request(f.owner,f.store,input(50000))).payout;
      await seller.transition(paid.id,'process');
      const proof={amountMinor:50000,currency:'VND',bankReference:'payout-bank-'+randomUUID(),...bank,result:'SUCCEEDED'};
      await assert.rejects(seller.transition(paid.id,'settle',{...proof,amountMinor:49999}),{code:'SETTLEMENT_MISMATCH'});
      await assert.rejects(seller.transition(paid.id,'settle',{...proof,accountNumber:'999999999'}),{code:'SETTLEMENT_MISMATCH'});
      await seller.transition(paid.id,'settle',proof);assert.equal((await seller.transition(paid.id,'settle',proof)).idempotent,true);
      await assert.rejects(seller.transition(paid.id,'cancel',{},f.owner),{code:'PAYOUT_STATE_CONFLICT'});
      const late=await refund(f,20000);await payment.settleVietqrRefund(late.refund.id,'late-bank-'+randomUUID());
      summary=await seller.summary(f.owner,f.store);assert.equal(summary.debtMinor,20000);assert.equal(summary.paidOutMinor,50000);
      assert.equal(summary.netCollectedMinor,30000);
      await assert.rejects(seller.request(f.owner,f.store,input(1)),{code:'PAYOUT_BLOCKED'});
    });
    await t.test('journal vouchers always balance and cannot be edited; rollback also discards notifications',async()=>{
      const totals=(await pool.query('SELECT id,sum(amount_minor)::text AS net,count(*)::int AS n FROM payment_service.seller_postings WHERE store_id=ANY($1::uuid[]) GROUP BY id',[Array.from(stores)])).rows;
      assert.ok(totals.length>10);assert.ok(totals.every(r=>r.net==='0'&&r.n===2));
      const row=(await pool.query('SELECT id FROM payment_service.seller_journal WHERE store_id=ANY($1::uuid[]) LIMIT 1',[Array.from(stores)])).rows[0];
      await assert.rejects(pool.query('UPDATE payment_service.seller_journal SET amount_minor=1 WHERE id=$1',[row.id]),/append only/);
      const f=await fixture({days:8});await seller.syncGroup(f.group);
      const original=seller.event;seller.event=async()=>{throw Error('forced notification insert failure');};
      await assert.rejects(seller.request(f.owner,f.store,input(10000)),/forced notification/);seller.event=original;
      assert.equal((await seller.summary(f.owner,f.store)).availableMinor,100000);
      assert.equal((await seller.list(f.owner,f.store,'payouts')).total,0);
    });
    await t.test('shipping refunds are excluded from seller debit using verified historical return snapshots',async()=>{
      const f=await fixture({days:8}),returnId=randomUUID();await seller.syncGroup(f.group);
      await pool.query(`INSERT INTO order_service.return_requests(id,shop_order_id,buyer_id,store_id,reason,reason_code,resolution,
        status,eligible_refund_minor,shipping_refund_minor,refund_confirmed_at) VALUES($1,$2,$3,$4,'Verified shipping refund','DAMAGED','REFUND','REFUNDED',50000,10000,now())`,[returnId,f.shop,f.buyer,f.store]);
      await pool.query(`INSERT INTO payment_service.refunds(shop_order_id,payment_intent_id,provider,provider_refund_ref,amount_minor,status,reason,idempotency_key,request_hash)
        VALUES($1,$2,'VIETQR',$3,50000,'SUCCEEDED','Historical return',$4,'test')`,[f.shop,f.intent,'RF'+randomUUID(),'return:'+returnId+':0']);
      await seller.syncGroup(f.group);assert.equal((await seller.summary(f.owner,f.store)).availableMinor,60000);
      assert.equal((await seller.summary(f.owner,f.store)).netCollectedMinor,60000);
      await seller.syncGroup(f.group);assert.equal((await seller.summary(f.owner,f.store)).availableMinor,60000);
    });
    await t.test('bank failures release funds only on a verified terminal result; reused bank references roll back',async()=>{
      const f=await fixture({days:8});await seller.syncGroup(f.group);
      const first=(await seller.request(f.owner,f.store,input(20000))).payout;await seller.transition(first.id,'process');
      const proof={amountMinor:20000,currency:'VND',bankReference:'failed-bank-'+randomUUID(),...bank,result:'FAILED',reason:'Bank confirmed transfer rejected'};
      await assert.rejects(seller.transition(first.id,'fail',{...proof,result:'UNKNOWN'}),{code:'SETTLEMENT_MISMATCH'});
      assert.equal((await seller.summary(f.owner,f.store)).payoutPendingMinor,20000);
      await seller.transition(first.id,'fail',proof);assert.equal((await seller.transition(first.id,'fail',proof)).idempotent,true);
      assert.equal((await seller.summary(f.owner,f.store)).availableMinor,100000);
      const second=(await seller.request(f.owner,f.store,input(20000))).payout;await seller.transition(second.id,'process');
      await assert.rejects(seller.transition(second.id,'settle',{...proof,result:'SUCCEEDED'}),{code:'SETTLEMENT_CONFLICT'});
      assert.equal((await seller.summary(f.owner,f.store)).payoutPendingMinor,20000);
      assert.equal((await seller.list(f.owner,f.store,'payouts')).items.find(p=>p.id===second.id).status,'PROCESSING');
    });
    await t.test('a failed ledger insert rolls back the refund result and its event',async()=>{
      const f=await fixture({days:8});await seller.syncGroup(f.group);const r=await refund(f,10000);
      const original=seller.post;seller.post=async function(db,voucher){if(voucher.kind==='REFUND')throw Error('forced refund ledger failure');return original.call(this,db,voucher);};
      await assert.rejects(payment.settleVietqrRefund(r.refund.id,'rollback-bank-'+randomUUID()),/forced refund ledger failure/);seller.post=original;
      assert.equal((await pool.query('SELECT status FROM payment_service.refunds WHERE id=$1',[r.refund.id])).rows[0].status,'PENDING');
      assert.equal((await seller.summary(f.owner,f.store)).availableMinor,100000);
    });
    await t.test('payout notification recipients are owners only and events do not carry bank details',async()=>{
      const owner=randomUUID(),staff=randomUUID(),storeId=randomUUID(),payoutId=randomUUID();
      const notifications=new NotificationService(pool,{catalogUrl:'http://catalog.test',catalogToken:'test'});
      notifications.remote=async()=>({members:[{userId:owner,role:'owner'},{userId:staff,role:'staff'}]});
      const resolved=await notifications.resolve('payment',{type:'SellerPayoutPaid.v1',payload:{storeId,payoutId}});
      assert.equal(resolved.length,1);assert.equal(resolved[0].recipientId,owner);assert.equal(resolved[0].link,`/mystore/${storeId}/balance`);
      const eventId='seller-test:'+randomUUID(),event={type:'SellerPayoutPaid.v1',payload:{storeId,payoutId}};
      assert.equal((await notifications.ingest('payment',eventId,event)).created,1);
      assert.equal((await notifications.ingest('payment',eventId,event)).duplicate,true);
      const rows=(await pool.query('SELECT recipient_user_id,deep_link FROM engagement.notifications WHERE source=$1 AND event_id=$2',['payment',eventId])).rows;
      assert.equal(rows.length,1);assert.equal(rows[0].recipient_user_id,owner);
    });
    await t.test('HTTP: owner checks, origin checks and both bank adapter secrets are required',async()=>{
      const f=await fixture({days:8});await seller.syncGroup(f.group);const payout=(await seller.request(f.owner,f.store,input(10000))).payout;
      const {createHandler}=await import('../src/server.js');payment.identity=async bearer=>{if(bearer!=='Bearer owner')throw new PaymentError(401,'UNAUTHORIZED','Sign in');return {id:f.owner};};
      const server=http.createServer(createHandler(payment));await new Promise(done=>server.listen(0,'127.0.0.1',done));
      try{
        const base='http://127.0.0.1:'+server.address().port+'/api/v2',route=`/internal/seller-payouts/${payout.id}/process`;
        assert.equal((await fetch(base+`/seller/stores/${f.store}/balance`)).status,401);
        assert.equal((await fetch(base+`/seller/stores/${f.store}/balance`,{headers:{Authorization:'Bearer owner'}})).status,200);
        assert.equal((await fetch(base+`/seller/stores/${f.store}/payouts`,{method:'POST',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify(input())})).status,403);
        assert.equal((await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','X-Payment-Internal-Token':process.env.PAYMENT_INTERNAL_TOKEN},body:'{}'})).status,403);
        const result=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','X-Payment-Internal-Token':process.env.PAYMENT_INTERNAL_TOKEN,'X-Payment-Settlement-Token':process.env.PAYMENT_SETTLEMENT_TOKEN},body:'{}'});
        assert.equal(result.status,200);assert.equal((await result.json()).bank.accountNumber,bank.accountNumber);
      }finally{await new Promise(done=>server.close(done));}
    });
  }finally{await pool.end();}
});
