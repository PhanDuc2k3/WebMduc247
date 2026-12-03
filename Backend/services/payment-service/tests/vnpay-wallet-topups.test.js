import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import pg from 'pg';
import {PaymentService} from '../src/service.js';
import {BuyerWalletService} from '../src/buyer-wallet.service.js';
import {VnpayWalletTopups} from '../src/vnpay-wallet-topups.js';
import {walletVnpaySandboxEnabled} from '../../../packages/contracts/wallet-vnpay-sandbox.js';
test('VNPay sandbox requires isolated development database, test host and no automatic demo',()=>{
  const env={NODE_ENV:'development',BUYER_WALLET_VNPAY_SANDBOX_ENABLED:'true',PAYMENT_DATABASE_URL:'postgresql://localhost/buyer_wallet_vnpay_sandbox'};
  assert.equal(walletVnpaySandboxEnabled(env),true);assert.equal(walletVnpaySandboxEnabled({}),false);
  for(const o of [{NODE_ENV:'production'},{BUYER_WALLET_DEMO_MODE:'true'},{PAYMENT_DATABASE_URL:'postgresql://localhost/identity'},{VNPAY_API_BASE_URL:'https://pay.vnpay.vn'}])assert.throws(()=>walletVnpaySandboxEnabled({...env,...o}));
  assert.equal(new VnpayWalletTopups(new BuyerWalletService({pool:{}},env),env).enabled,false);
});
test('VNPay topups PostgreSQL: signature checks, concurrent idempotency, amount mismatch, query recovery and journal rollback',
  {skip:!process.env.VNPAY_WALLET_TEST_DATABASE_URL},async()=>{
  const url=new URL(process.env.VNPAY_WALLET_TEST_DATABASE_URL);assert.equal(url.pathname,'/buyer_wallet_vnpay_sandbox_test');
  const pool=new pg.Pool({connectionString:url.href});
  const env={NODE_ENV:'test',BUYER_WALLET_VNPAY_SANDBOX_ENABLED:'true',PAYMENT_DATABASE_URL:url.href,VNPAY_TMN_CODE:'TESTCODE',VNPAY_SECURE_SECRET:'test-secret',VNPAY_WALLET_IPN_URL:'https://shop.example/api/v2/wallet/topups/vnpay/ipn'};
  const payment=new PaymentService(pool,{vnpay:{},vietqr:{}}),wallet=new BuyerWalletService(payment,env),adapter=new VnpayWalletTopups(wallet,env);
  wallet.vnpayTopups=adapter;const buyer=randomUUID(),input={requestId:randomUUID(),amountMinor:130000};
  async function signed(id,changes={}){
    const row=(await pool.query('SELECT provider_order_ref FROM payment_service.vnpay_wallet_requests WHERE topup_id=$1',[id])).rows[0];
    const p={vnp_TmnCode:env.VNPAY_TMN_CODE,vnp_TxnRef:row.provider_order_ref,vnp_Amount:'13000000',vnp_ResponseCode:'00',vnp_TransactionStatus:'00',vnp_TransactionNo:String(BigInt(Date.now())*1000n+BigInt(Math.floor(Math.random()*1000))),...changes};
    const raw=Object.keys(p).sort().map(k=>encodeURIComponent(k)+'='+encodeURIComponent(p[k]).replaceAll('%20','+')).join('&');
    return {...p,vnp_SecureHash:createHmac('sha512',env.VNPAY_SECURE_SECRET).update(raw).digest('hex')};
  }
  try{
    const {topup}=await adapter.create(buyer,input),again=await adapter.create(buyer,input);
    assert.equal(topup.id,again.topup.id);assert.equal((await wallet.summary(buyer)).availableMinor,0);
    assert.equal(new URL(topup.checkoutUrl).searchParams.get('vnp_Amount'),'13000000');
    const payload=await signed(topup.id);
    await assert.rejects(adapter.ipn({...payload,vnp_Amount:'1'}),{code:'INVALID_SIGNATURE'});
    await assert.rejects(adapter.ipn(await signed(topup.id,{vnp_Amount:'10000'})),{code:'PAYMENT_MISMATCH'});
    await Promise.all([adapter.ipn(payload),adapter.ipn(payload)]);assert.equal((await wallet.summary(buyer)).availableMinor,130000);
    const second=(await adapter.create(buyer,{...input,requestId:randomUUID()})).topup;
    await assert.rejects(adapter.ipn(await signed(second.id,{vnp_TransactionNo:payload.vnp_TransactionNo})),{code:'SETTLEMENT_CONFLICT'});
    const success=await signed(second.id),original=wallet.post;wallet.post=async()=>{throw Error('journal failure');};
    await assert.rejects(adapter.ipn(success),/journal failure/);wallet.post=original;
    assert.equal((await wallet.summary(buyer)).availableMinor,130000);
    adapter.provider.client.queryDr=async()=>({...success,isVerified:true});
    await adapter.recheck(buyer,second.id);assert.equal((await wallet.summary(buyer)).availableMinor,260000);
    await assert.rejects(adapter.recheck(randomUUID(),second.id),{code:'TOPUP_NOT_FOUND'});
  }finally{await pool.end();}
});

test('VNPay order intents PostgreSQL: server amount, signed IPN, replay and payment outbox',
  {skip:!process.env.VNPAY_WALLET_TEST_DATABASE_URL},async()=>{
  const url=new URL(process.env.VNPAY_WALLET_TEST_DATABASE_URL);assert.equal(url.pathname,'/buyer_wallet_vnpay_sandbox_test');
  const pool=new pg.Pool({connectionString:url.href}),buyer=randomUUID(),groupId=randomUUID();
  const payment=new PaymentService(pool,{vnpay:{tmnCode:'TESTCODE',secureSecret:'test-secret',redirectUrl:'https://shop.example/payments/return'},vietqr:{}});
  payment.group=async()=>({id:groupId,buyerId:buyer,paymentMethod:'VNPAY',status:'PENDING_PAYMENT',paymentStatus:'UNPAID',currency:'VND',amountMinor:150000});
  try{
    const input={orderGroupId:groupId,method:'VNPAY',idempotencyKey:randomUUID(),amountMinor:1};
    const {intent}=await payment.createIntent(buyer,input);assert.equal(intent.amountMinor,150000);
    assert.equal((await payment.createIntent(buyer,input)).intent.id,intent.id);
    const p={vnp_TmnCode:'TESTCODE',vnp_TxnRef:intent.id,vnp_Amount:'15000000',vnp_ResponseCode:'00',vnp_TransactionStatus:'00',vnp_TransactionNo:String(BigInt(Date.now())*100000n)};
    const sign=p=>({...p,vnp_SecureHash:createHmac('sha512','test-secret').update(Object.keys(p).sort().map(k=>encodeURIComponent(k)+'='+encodeURIComponent(p[k]).replaceAll('%20','+')).join('&')).digest('hex')});
    await assert.rejects(payment.vnpayWebhook({...sign(p),vnp_Amount:'1'}),{code:'INVALID_SIGNATURE'});
    await assert.rejects(payment.vnpayWebhook(sign({...p,vnp_Amount:'10000'})),{code:'PAYMENT_MISMATCH'});
    const result=await payment.vnpayWebhook(sign(p));assert.equal(result.intent.status,'SUCCEEDED');
    assert.equal((await payment.vnpayWebhook(sign(p))).idempotent,true);
    assert.equal(Number((await pool.query("SELECT count(*) AS n FROM payment_service.payment_transactions WHERE intent_id=$1 AND status='SUCCEEDED'",[intent.id])).rows[0].n),1);
    assert.equal(Number((await pool.query("SELECT count(*) AS n FROM payment_service.payment_outbox WHERE aggregate_id=$1 AND event_type='PaymentSucceeded.v1'",[intent.id])).rows[0].n),1);
  }finally{await pool.end();}
});
