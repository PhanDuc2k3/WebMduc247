import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import pg from 'pg';
import {vnpayDemoEnabled} from '../../../packages/contracts/vnpay-demo.js';
import {PaymentService} from '../src/service.js';
import {OrderService} from '../../order-service/src/service.js';
import {OrderLifecycle} from '../../order-service/src/lifecycle.service.js';
test('VNPay local demo rejects production, ordinary databases, real keys and mixed profiles',()=>{
  const env={NODE_ENV:'development',VNPAY_DEMO_MODE:'true',PAYMENT_DATABASE_URL:'postgresql://localhost/buyer_wallet_vnpay_demo'};
  assert.equal(vnpayDemoEnabled(env),true);assert.equal(vnpayDemoEnabled({}),false);
  for(const x of [{NODE_ENV:'production'},{PAYMENT_DATABASE_URL:'postgresql://localhost/identity'},{PAYMENT_DATABASE_URL:'postgresql://remote/buyer_wallet_vnpay_demo'},{VNPAY_TMN_CODE:'real-code'},{BUYER_WALLET_DEMO_MODE:'true'}])assert.throws(()=>vnpayDemoEnabled({...env,...x}));
});
test('VNPay local demo PostgreSQL and HTTP: ownership, idempotency, cancel, expiry and Order synchronization',
  {skip:!process.env.VNPAY_DEMO_TEST_DATABASE_URL},async t=>{
  assert.equal(new URL(process.env.VNPAY_DEMO_TEST_DATABASE_URL).pathname,'/buyer_wallet_vnpay_demo_test');
  const pool=new pg.Pool({connectionString:process.env.VNPAY_DEMO_TEST_DATABASE_URL}),order=new OrderService(pool,'http://catalog.test','http://identity.test','test'),lifecycle=new OrderLifecycle(order);
  order.inventory=async()=>({});
  const payment=new PaymentService(pool,{vnpayDemo:true,frontendOrigin:'http://localhost:5173',vnpay:{},vietqr:{},eventNamespace:'vnpay-demo:'});
  payment.group=id=>lifecycle.paymentGroup(id);
  const fixture=async()=>{
    const buyer=randomUUID(),group=randomUUID(),shop=randomUUID(),quote=randomUUID();
    await pool.query("INSERT INTO order_service.checkout_quotes(id,user_id,cart_version,quote_json) VALUES($1,$2,0,'{}')",[quote,buyer]);
    await pool.query("INSERT INTO order_service.order_groups(id,buyer_id,grand_total_minor,current_total_minor,payment_method,status) VALUES($1,$2,150000,150000,'VNPAY','PENDING_PAYMENT')",[group,buyer]);
    await pool.query("INSERT INTO order_service.orders(id,user_id,store_id,quote_id,group_id,status,payment_method,subtotal_minor,shipping_estimate_minor,payable_total_minor,shipping_address_json) VALUES($1,$2,$3,$4,$5,'PENDING_PAYMENT','VNPAY',140000,10000,150000,'{}')",[shop,buyer,randomUUID(),quote,group]);
    const {intent}=await payment.createIntent(buyer,{orderGroupId:group,method:'VNPAY',idempotencyKey:randomUUID(),amountMinor:1});
    return {buyer,group,intent};
  };
  const publish=async()=>{
    const events=(await pool.query('SELECT * FROM payment_service.payment_outbox WHERE published_at IS NULL ORDER BY id')).rows;
    for(const e of events){await lifecycle.receivePayment({eventId:'vnpay-demo:payment:'+e.id,type:e.event_type,...e.payload});await pool.query('UPDATE payment_service.payment_outbox SET published_at=now() WHERE id=$1',[e.id]);}
  };
  try{
    await t.test('success uses server amount and writes one transaction/event under concurrent submissions',async()=>{
      const f=await fixture();assert.equal(f.intent.provider,'VNPAY_DEMO');assert.equal(f.intent.amountMinor,150000);assert.equal(new URL(f.intent.checkoutUrl).pathname,'/payments/demo');
      await assert.rejects(payment.completeDemo(randomUUID(),f.intent.id,{outcome:'success'}),{code:'INTENT_NOT_FOUND'});
      await Promise.all([payment.completeDemo(f.buyer,f.intent.id,{outcome:'success',amountMinor:1}),payment.completeDemo(f.buyer,f.intent.id,{outcome:'success'})]);
      const contradictory=await payment.completeDemo(f.buyer,f.intent.id,{outcome:'cancel'});assert.equal(contradictory.intent.status,'SUCCEEDED');
      assert.equal(Number((await pool.query('SELECT count(*) AS n FROM payment_service.payment_transactions WHERE intent_id=$1',[f.intent.id])).rows[0].n),1);
      await publish();assert.equal((await lifecycle.paymentGroup(f.group)).paymentStatus,'PAID');assert.equal((await lifecycle.paymentGroup(f.group)).status,'PLACED');
    });
    await t.test('cancel cannot later become success, and expired intents cannot complete',async()=>{
      const f=await fixture();assert.equal((await payment.completeDemo(f.buyer,f.intent.id,{outcome:'cancel'})).intent.status,'FAILED');
      assert.equal((await payment.completeDemo(f.buyer,f.intent.id,{outcome:'success'})).intent.status,'FAILED');
      await publish();assert.equal((await lifecycle.paymentGroup(f.group)).paymentStatus,'FAILED');
      const expired=await fixture();await pool.query("UPDATE payment_service.payment_intents SET expires_at=now()-interval '1 second' WHERE id=$1",[expired.intent.id]);
      await assert.rejects(payment.completeDemo(expired.buyer,expired.intent.id,{outcome:'success'}),{code:'DEMO_EXPIRED'});
    });
    await t.test('HTTP requires authentication and matching Origin; real mode cannot complete demo',async()=>{
      const f=await fixture();payment.identity=async bearer=>{if(bearer!=='Bearer buyer'){const e=Error('Login');e.status=401;e.code='UNAUTHORIZED';const {PaymentError}=await import('../src/service.js');throw new PaymentError(401,e.code,e.message);}return {id:f.buyer};};
      const {createHandler}=await import('../src/server.js'),server=http.createServer(createHandler(payment));await new Promise(r=>server.listen(0,'127.0.0.1',r));
      const url='http://127.0.0.1:'+server.address().port+'/api/v2/payments/demo/'+f.intent.id+'/complete';
      const headers={'Content-Type':'application/json',Origin:process.env.FRONTEND_ORIGIN||'http://localhost:5173'};
      try{
        assert.equal((await fetch(url,{method:'POST',headers,body:'{"outcome":"success"}'})).status,401);
        assert.equal((await fetch(url,{method:'POST',headers:{...headers,Authorization:'Bearer buyer',Origin:'https://other.example'},body:'{"outcome":"success"}'})).status,403);
        assert.equal((await fetch(url,{method:'POST',headers:{...headers,Authorization:'Bearer buyer'},body:'{"outcome":"success"}'})).status,200);
        payment.config.vnpayDemo=false;await assert.rejects(payment.completeDemo(f.buyer,f.intent.id,{outcome:'success'}),{code:'NOT_FOUND'});payment.config.vnpayDemo=true;
      }finally{await new Promise(r=>server.close(r));}
    });
  }finally{await pool.end();}
});
