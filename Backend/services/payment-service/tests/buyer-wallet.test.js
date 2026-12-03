import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import pg from 'pg';
import {PaymentService,PaymentError} from '../src/service.js';
import {BuyerWalletService} from '../src/buyer-wallet.service.js';
import {SellerBalanceService} from '../src/seller-balance.service.js';
import {OrderService} from '../../order-service/src/service.js';
import {OrderLifecycle} from '../../order-service/src/lifecycle.service.js';
import {WalletClaimService} from '../../order-service/src/wallet-claim.service.js';
import {SellerSettlementContext} from '../../order-service/src/seller-settlement.service.js';
import {NotificationService} from '../../engagement-service/src/notification.service.js';

test('buyer wallet rejects malformed IDs and bank configuration stays disabled by default',async()=>{
  const wallet=new BuyerWalletService({pool:{}},{});
  assert.equal(wallet.topupsEnabled,false);assert.equal(wallet.withdrawalsEnabled,false);
  await assert.rejects(wallet.summary('other-user'),{code:'INVALID_ID'});
});
test('withdrawals are paused by default even with the old enabled flag and encryption key',async()=>{
  const wallet=new BuyerWalletService({pool:{query(){throw Error('No money SQL should run');}}},{BUYER_WALLET_WITHDRAWALS_ENABLED:'true',BUYER_WALLET_ENCRYPTION_KEY:'ab'.repeat(32)});
  assert.equal(wallet.withdrawalsEnabled,false);
  await assert.rejects(wallet.withdraw(randomUUID(),{requestId:randomUUID(),amountMinor:1000,bankCode:'970436',accountNumber:'123456789',accountName:'TEST'}),{status:403,code:'WITHDRAWALS_PAUSED'});
});

test('buyer wallet PostgreSQL and HTTP money flow', {skip:!process.env.BUYER_WALLET_TEST_DATABASE_URL},async t=>{
  const url=new URL(process.env.BUYER_WALLET_TEST_DATABASE_URL);assert.ok(url.pathname.endsWith('_test'));
  const pool=new pg.Pool({connectionString:url.href,max:12}),owned=new Map();
  const order=new OrderService(pool,'http://catalog.test','http://identity.test','test');
  order.inventory=async path=>path.includes('aftersales-status')?{ownerId:randomUUID(),platformSuspended:false}:{};
  const lifecycle=new OrderLifecycle(order),claims=new WalletClaimService(order),sellerContext=new SellerSettlementContext(lifecycle);
  const orderServer=http.createServer(async(req,res)=>{try{
    const url=new URL(req.url,'http://test'),path=url.pathname.replace('/api/v2/internal/payment/','');
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const input=chunks.length?JSON.parse(Buffer.concat(chunks)):null;
    let result;
    if(path==='wallet-claim'||path==='wallet-release')result=await claims.claim(input,path==='wallet-release');
    else if(path==='wallet-claims')result=await claims.list();
    else if(path==='events')result=await lifecycle.receivePayment(input);
    else if(path==='refund-candidates')result=await lifecycle.refundCandidates();
    else if(path.startsWith('groups/'))result=await lifecycle.paymentGroup(path.split('/')[1]);
    else if(path.startsWith('seller-groups/'))result=await sellerContext.group(path.split('/')[1]);
    else if(path.startsWith('seller-stores/'))result=await sellerContext.store(path.split('/')[1]);
    else throw Error('Unknown internal route '+path);
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result));
  }catch(e){res.writeHead(e.status||500,{'Content-Type':'application/json'});res.end(JSON.stringify({code:e.code||'ERROR',message:e.message}));}});
  await new Promise(done=>orderServer.listen(0,'127.0.0.1',done));
  const payment=new PaymentService(pool,{orderUrl:'http://127.0.0.1:'+orderServer.address().port,orderToken:'test',vnpay:{},vietqr:{}});
  const env={BUYER_WALLET_TOPUPS_ENABLED:'true',BUYER_WALLET_WITHDRAWALS_PAUSED:'false',BUYER_WALLET_WITHDRAWALS_ENABLED:'true',BUYER_WALLET_BANK_CODE:'970436',BUYER_WALLET_BANK_ACCOUNT:'123456789',BUYER_WALLET_BANK_NAME:'PLATFORM TEST',BUYER_WALLET_ENCRYPTION_KEY:'ab'.repeat(32)};
  const wallet=new BuyerWalletService(payment,env);payment.buyerWallets=wallet;payment.sellerBalances=new SellerBalanceService(payment,{encryptionKey:'ab'.repeat(32)});
  const bank={bankCode:'970436',accountNumber:'987654321',accountName:'BUYER TEST'};
  const request=(amountMinor)=>({amountMinor,requestId:randomUUID()});
  async function deposit(buyerId,amountMinor=100000){
    const input=request(amountMinor),{topup}=await wallet.createTopup(buyerId,input);
    const proof={amountMinor,currency:'VND',reference:topup.reference,bankCode:topup.bankCode,accountNumber:topup.accountNumber,result:'SUCCEEDED',bankReference:'topup-bank:'+randomUUID()};
    await wallet.settleTopup(topup.id,proof);return {topup,proof,input};
  }
  async function fixture(buyerId=randomUUID(),amount=60000){
    const f={buyerId,group:randomUUID(),shop:randomUUID(),store:randomUUID(),quote:randomUUID(),amount};owned.set(f.group,buyerId);
    await pool.query("INSERT INTO order_service.checkout_quotes(id,user_id,cart_version,quote_json) VALUES($1,$2,0,'{}')",[f.quote,buyerId]);
    await pool.query(`INSERT INTO order_service.order_groups(id,buyer_id,grand_total_minor,current_total_minor,payment_method,status)
      VALUES($1,$2,$3,$3,'WALLET','PENDING_PAYMENT')`,[f.group,buyerId,amount]);
    await pool.query(`INSERT INTO order_service.orders(id,user_id,store_id,quote_id,group_id,status,payment_method,subtotal_minor,shipping_estimate_minor,payable_total_minor,shipping_address_json)
      VALUES($1,$2,$3,$4,$5,'PENDING_PAYMENT','WALLET',$6,10000,$7,'{}')`,[f.shop,buyerId,f.store,f.quote,f.group,amount-10000,amount]);
    return f;
  }
  async function publish(){for(let i=0;i<500;i++)if(!(await payment.publishOutbox()))break;}
  try{
    await t.test('new users have zero balance and pending topups never credit; verified amounts/references deduplicate',async()=>{
      const buyer=randomUUID();assert.equal((await wallet.summary(buyer)).availableMinor,0);
      const input=request(100000),{topup}=await wallet.createTopup(buyer,input);
      assert.equal((await wallet.summary(buyer)).availableMinor,0);
      assert.equal((await wallet.createTopup(buyer,input)).topup.id,topup.id);
      await assert.rejects(wallet.createTopup(buyer,{...input,amountMinor:100001}),{code:'IDEMPOTENCY_CONFLICT'});
      const proof={amountMinor:100000,currency:'VND',reference:topup.reference,bankCode:topup.bankCode,accountNumber:topup.accountNumber,result:'SUCCEEDED',bankReference:'verified:'+randomUUID()};
      await assert.rejects(wallet.settleTopup(topup.id,{...proof,amountMinor:1}),{code:'SETTLEMENT_MISMATCH'});
      await assert.rejects(wallet.settleTopup(topup.id,{...proof,accountNumber:'00000000'}),{code:'SETTLEMENT_MISMATCH'});
      await wallet.settleTopup(topup.id,proof);assert.equal((await wallet.settleTopup(topup.id,proof)).idempotent,true);
      assert.equal((await wallet.summary(buyer)).availableMinor,100000);
      const second=(await wallet.createTopup(buyer,request(100000))).topup;
      await assert.rejects(wallet.settleTopup(second.id,{...proof,reference:second.reference}),{code:'SETTLEMENT_CONFLICT'});
      assert.equal((await wallet.summary(buyer)).availableMinor,100000);
      const off=new BuyerWalletService(payment,{});await assert.rejects(off.createTopup(buyer,request(1000)),{code:'TOPUP_UNAVAILABLE'});
    });
    await t.test('checkout uses server total, isolates buyers, and two concurrent orders cannot overspend',async()=>{
      const buyer=randomUUID();await deposit(buyer);const a=await fixture(buyer),b=await fixture(buyer);
      await assert.rejects(wallet.pay(randomUUID(),a.group),{code:'ORDER_NOT_FOUND'});
      const results=await Promise.allSettled([wallet.pay(buyer,a.group),wallet.pay(buyer,b.group)]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.code,'INSUFFICIENT_BALANCE');
      assert.equal((await wallet.summary(buyer)).availableMinor,40000);
      const charged=results.find(r=>r.status==='fulfilled').value;
      assert.equal(charged.intent.amountMinor,60000);assert.equal((await wallet.pay(buyer,charged.intent.orderGroupId)).idempotent,true);
      await publish();const group=await lifecycle.paymentGroup(charged.intent.orderGroupId);assert.equal(group.paymentStatus,'PAID');assert.equal(group.status,'PLACED');
      const failedGroup=charged.intent.orderGroupId===a.group?b.group:a.group;
      assert.equal((await lifecycle.paymentGroup(failedGroup)).status,'PENDING_PAYMENT');
    });
    await t.test('a crash after Order claim rolls money back and the worker recovers once; expiry cannot cancel the claim',async()=>{
      const f=await fixture();await deposit(f.buyerId);
      const original=wallet.post;wallet.post=async function(db,buyerId,key,kind,...args){if(kind==='PAYMENT')throw Error('forced ledger crash');return original.call(this,db,buyerId,key,kind,...args);};
      await assert.rejects(wallet.pay(f.buyerId,f.group),/forced ledger crash/);wallet.post=original;
      assert.equal((await wallet.summary(f.buyerId)).availableMinor,100000);assert.equal((await lifecycle.paymentGroup(f.group)).status,'WALLET_PROCESSING');
      await assert.rejects(lifecycle.receivePayment({eventId:'expiry:'+randomUUID(),type:'PaymentExpired.v1',groupId:f.group,provider:'WALLET',amountMinor:f.amount,currency:'VND'}),{code:'PAYMENT_MISMATCH'});
      await wallet.recover();await publish();assert.equal((await wallet.summary(f.buyerId)).availableMinor,40000);
      await wallet.recover();assert.equal((await wallet.summary(f.buyerId)).availableMinor,40000);assert.equal((await lifecycle.paymentGroup(f.group)).paymentStatus,'PAID');
    });
    await t.test('wallet refunds and seller deductions are atomic; cancelled orders refund to the original buyer wallet',async()=>{
      const f=await fixture();await deposit(f.buyerId);await wallet.pay(f.buyerId,f.group);await publish();
      await payment.sellerBalances.syncGroup(f.group);
      const refundInput={groupId:f.group,shopOrderId:f.shop,amountMinor:20000,reason:'Verified partial return',idempotencyKey:'buyer-refund:'+randomUUID()};
      const refunded=await payment.refund(refundInput);assert.equal(refunded.refund.status,'SUCCEEDED');
      assert.equal((await wallet.summary(f.buyerId)).availableMinor,60000);
      await payment.refund(refundInput);assert.equal((await wallet.summary(f.buyerId)).availableMinor,60000);await publish();
      const sellerBalance=await payment.sellerBalances.balances(pool,f.store);assert.equal(sellerBalance.pendingMinor,30000);
      await pool.query("UPDATE order_service.orders SET status='CANCELLED' WHERE id=$1",[f.shop]);
      await payment.reconcileCancelledOrders();await publish();assert.equal((await wallet.summary(f.buyerId)).availableMinor,100000);
      assert.equal((await lifecycle.paymentGroup(f.group)).paymentStatus,'REFUNDED');
    });
    await t.test('withdrawal and checkout share one lock; requests reserve once and only verified bank terminal results release',async()=>{
      const f=await fixture();await deposit(f.buyerId);
      const input={...request(60000),...bank};
      const results=await Promise.allSettled([wallet.withdraw(f.buyerId,input),wallet.pay(f.buyerId,f.group)]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);await publish();
      const buyer=randomUUID();await deposit(buyer);const wInput={...request(30000),...bank};
      const {withdrawal}=await wallet.withdraw(buyer,wInput);assert.equal((await wallet.withdraw(buyer,wInput)).withdrawal.id,withdrawal.id);
      assert.equal((await wallet.summary(buyer)).availableMinor,70000);assert.equal((await wallet.summary(buyer)).withdrawalPendingMinor,30000);
      assert.ok(!JSON.stringify(await wallet.list(buyer,'withdrawals')).includes(bank.accountNumber));
      await assert.rejects(wallet.withdrawalAction(withdrawal.id,'cancel',{},randomUUID()),{code:'WITHDRAWAL_NOT_FOUND'});
      await wallet.withdrawalAction(withdrawal.id,'process');await assert.rejects(wallet.withdrawalAction(withdrawal.id,'cancel',{},buyer),{code:'WITHDRAWAL_STATE_CONFLICT'});
      const proof={amountMinor:30000,currency:'VND',...bank,result:'FAILED',bankReference:'withdraw-bank:'+randomUUID(),reason:'Bank confirmed transfer failed'};
      await assert.rejects(wallet.withdrawalAction(withdrawal.id,'fail',{...proof,result:'UNKNOWN'}),{code:'SETTLEMENT_MISMATCH'});
      assert.equal((await wallet.summary(buyer)).availableMinor,70000);
      await wallet.withdrawalAction(withdrawal.id,'fail',proof);await wallet.withdrawalAction(withdrawal.id,'fail',proof);assert.equal((await wallet.summary(buyer)).availableMinor,100000);
      const second=(await wallet.withdraw(buyer,{...request(20000),...bank})).withdrawal;
      await wallet.withdrawalAction(second.id,'cancel',{},buyer);await wallet.withdrawalAction(second.id,'cancel',{},buyer);assert.equal((await wallet.summary(buyer)).availableMinor,100000);
      const third=(await wallet.withdraw(buyer,{...request(10000),...bank})).withdrawal;
      await wallet.withdrawalAction(third.id,'process');await wallet.withdrawalAction(third.id,'settle',{...proof,amountMinor:10000,result:'SUCCEEDED',bankReference:'success:'+randomUUID()});
      assert.equal((await wallet.summary(buyer)).availableMinor,90000);assert.equal((await wallet.summary(buyer)).withdrawalPendingMinor,0);
    });
    await t.test('journal is immutable, every voucher balances and notifications target only the buyer',async()=>{
      const buyer=randomUUID(),{topup}=await deposit(buyer);
      const rows=(await pool.query('SELECT id,sum(amount_minor)::text AS net,count(*)::int AS n FROM payment_service.buyer_postings WHERE buyer_id=$1 GROUP BY id',[buyer])).rows;
      assert.ok(rows.length);assert.ok(rows.every(r=>r.net==='0'&&r.n===2));
      await assert.rejects(pool.query('DELETE FROM payment_service.buyer_journal WHERE buyer_id=$1',[buyer]),/append only/);
      const notifications=new NotificationService(pool,{}),event={type:'BuyerWalletUpdated.v1',payload:{buyerId:buyer,referenceId:topup.id}},key='wallet-test:'+randomUUID();
      const targets=await notifications.resolve('payment',event);assert.equal(targets.length,1);assert.equal(targets[0].recipientId,buyer);assert.equal(targets[0].link,'/wallet');
      assert.equal((await notifications.ingest('payment',key,event)).created,1);assert.equal((await notifications.ingest('payment',key,event)).duplicate,true);
      const demoKey='demo-notice:'+randomUUID();await notifications.ingest('payment',demoKey,{...event,payload:{...event.payload,demo:true}});
      const notice=(await pool.query(`SELECT n.title,d.status FROM engagement.notifications n
        JOIN engagement.notification_deliveries d ON d.notification_id=n.id WHERE n.source='payment' AND n.event_id=$1`,[demoKey])).rows[0];
      assert.ok(notice.title.startsWith('DEMO · '));assert.equal(notice.status,'SKIPPED');
      assert.equal((await wallet.list(randomUUID(),'ledger')).total,0);
    });
    await t.test('paused withdrawals reject new requests and processing; older requested funds can still be returned',async()=>{
      const buyer=randomUUID();await deposit(buyer);
      const requested=(await wallet.withdraw(buyer,{...request(20000),...bank})).withdrawal;
      const paused=new BuyerWalletService(payment,{...env,BUYER_WALLET_WITHDRAWALS_PAUSED:'true'});
      assert.equal((await paused.summary(buyer)).withdrawalsEnabled,false);
      await assert.rejects(paused.withdraw(buyer,{...request(1000),...bank}),{code:'WITHDRAWALS_PAUSED'});
      await assert.rejects(paused.withdrawalAction(requested.id,'process'),{code:'WITHDRAWALS_PAUSED'});
      assert.equal((await paused.summary(buyer)).withdrawalPendingMinor,20000);
      await paused.withdrawalAction(requested.id,'cancel',{},buyer);
      assert.equal((await paused.summary(buyer)).availableMinor,100000);
    });
    await t.test('HTTP denies forged user IDs, unsupported actions, missing session, invalid origin and missing bank secrets',async()=>{
      const buyer=randomUUID(),other=randomUUID(),topup=(await wallet.createTopup(buyer,request(10000))).topup;
      const {createHandler}=await import('../src/server.js');payment.identity=async bearer=>{if(bearer!=='Bearer buyer')throw new PaymentError(401,'UNAUTHORIZED','Sign in');return {id:buyer};};
      const server=http.createServer(createHandler(payment));await new Promise(done=>server.listen(0,'127.0.0.1',done));
      try{
        const base='http://127.0.0.1:'+server.address().port+'/api/v2';
        assert.equal((await fetch(base+'/wallet')).status,401);
        const read=await fetch(base+'/wallet?buyerId='+other,{headers:{Authorization:'Bearer buyer'}});assert.equal(read.status,200);assert.equal((await read.json()).availableMinor,0);
        assert.equal((await fetch(base+'/wallet/topups',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer buyer'},body:JSON.stringify({...request(10000),buyerId:other})})).status,403);
        const route=base+'/internal/buyer-wallet/topups/'+topup.id+'/settle';
        assert.equal((await fetch(route,{method:'POST',headers:{'Content-Type':'application/json','X-Payment-Internal-Token':process.env.PAYMENT_INTERNAL_TOKEN},body:'{}'})).status,403);
        const proof={amountMinor:10000,currency:'VND',reference:topup.reference,bankCode:topup.bankCode,accountNumber:topup.accountNumber,result:'SUCCEEDED',bankReference:'http-bank:'+randomUUID()};
        assert.equal((await fetch(route,{method:'POST',headers:{'Content-Type':'application/json','X-Payment-Internal-Token':process.env.PAYMENT_INTERNAL_TOKEN,'X-Payment-Settlement-Token':process.env.PAYMENT_SETTLEMENT_TOKEN},body:JSON.stringify(proof)})).status,200);
        assert.equal((await wallet.summary(buyer)).availableMinor,10000);assert.equal((await wallet.summary(other)).availableMinor,0);
        await deposit(buyer,100000);const f=await fixture(buyer);
        const charged=await fetch(base+'/wallet/payments',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer buyer',Origin:process.env.FRONTEND_ORIGIN||'http://localhost:5173'},body:JSON.stringify({orderGroupId:f.group,amountMinor:1,buyerId:other})});
        assert.equal(charged.status,200);assert.equal((await charged.json()).intent.amountMinor,60000);
        assert.equal((await wallet.summary(buyer)).availableMinor,50000);assert.equal((await wallet.summary(other)).availableMinor,0);await publish();
      }finally{await new Promise(done=>server.close(done));}
    });
  }finally{await new Promise(done=>orderServer.close(done));await pool.end();}
});
