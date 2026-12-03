import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {BuyerWalletService} from '../src/buyer-wallet.service.js';

const demo={NODE_ENV:'test',VNPAY_DEMO_MODE:'true',PAYMENT_DATABASE_URL:'postgresql://localhost/buyer_wallet_vnpay_demo_test'};

test('instant credit requires the isolated VNPay demo profile',async()=>{
  const payment={pool:{},transaction:fn=>fn({query:async()=>({rows:[]})})};
  const normal=new BuyerWalletService(payment,{});
  assert.equal(normal.instantTopupsEnabled,false);
  await assert.rejects(normal.createTopup(randomUUID(),{requestId:randomUUID(),amountMinor:1000}),{code:'TOPUP_UNAVAILABLE'});
  for(const overrides of [{NODE_ENV:'production'},{PAYMENT_DATABASE_URL:'postgresql://localhost/identity'},{VNPAY_TMN_CODE:'live'}]){
    assert.throws(()=>new BuyerWalletService(payment,{...demo,...overrides}));
  }
  const wallet=new BuyerWalletService(payment,demo);
  for(const amountMinor of [0,-1000,1000.5,50000001,NaN]){
    await assert.rejects(wallet.createTopup(randomUUID(),{requestId:randomUUID(),amountMinor}),{code:'INVALID_TOPUP'});
  }
});

test('instant credit checks the actual connected database before writing',async()=>{
  let writes=0;
  const wallet=new BuyerWalletService({pool:{},transaction:fn=>fn({query:async sql=>{
    if(/INSERT|UPDATE/.test(sql))writes++;
    return {rows:sql.includes('current_database')?[{name:'identity'}]:[]};
  }})},demo);
  await assert.rejects(wallet.createTopup(randomUUID(),{requestId:randomUUID(),amountMinor:1000}),{code:'DEMO_DATABASE_REQUIRED'});
  assert.equal(writes,0);
});

test('instant credit persists one balanced ledger entry and retries never credit twice',
  {skip:!process.env.WALLET_INSTANT_TEST_DATABASE_URL},async()=>{
  const url=process.env.WALLET_INSTANT_TEST_DATABASE_URL;
  const name=new URL(url).pathname;
  assert.ok(['/buyer_wallet_vnpay_demo','/buyer_wallet_vnpay_demo_test'].includes(name));
  const pool=new pg.Pool({connectionString:url}),client=await pool.connect();
  try{
    await client.query('BEGIN');
    const wallet=new BuyerWalletService({pool:client,transaction:fn=>fn(client)},{...demo,
      NODE_ENV:name.endsWith('_test')?'test':'development',PAYMENT_DATABASE_URL:url});
    const buyer=randomUUID(),other=randomUUID(),input={requestId:randomUUID(),amountMinor:200000};
    assert.equal((await wallet.summary(buyer)).instantTopupsEnabled,true);
    const first=await wallet.createTopup(buyer,input);
    assert.equal(first.topup.status,'SUCCEEDED');
    assert.equal((await wallet.summary(buyer)).availableMinor,200000);
    const repeat=await wallet.createTopup(buyer,input);
    assert.equal(repeat.idempotent,true);
    assert.equal(repeat.topup.id,first.topup.id);
    await assert.rejects(wallet.createTopup(buyer,{...input,amountMinor:300000}),{code:'IDEMPOTENCY_CONFLICT'});
    assert.equal((await wallet.summary(buyer)).availableMinor,200000);
    assert.equal((await wallet.summary(other)).availableMinor,0);
    assert.equal((await wallet.list(buyer,'ledger')).total,1);
    assert.equal((await client.query('SELECT count(*)::int AS n FROM payment_service.buyer_wallet_outbox WHERE buyer_id=$1',[buyer])).rows[0].n,1);
    assert.equal(Number((await client.query('SELECT sum(amount_minor) AS total FROM payment_service.buyer_postings WHERE buyer_id=$1',[buyer])).rows[0].total),0);
  }finally{
    await client.query('ROLLBACK');client.release();await pool.end();
  }
});
