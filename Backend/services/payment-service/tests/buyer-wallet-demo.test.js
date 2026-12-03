import test from 'node:test';
import assert from 'node:assert/strict';
import {walletDemoEnabled} from '../../../packages/contracts/wallet-demo.js';
import {BuyerWalletDemoAdapter} from '../src/buyer-wallet-demo.js';
import {randomUUID} from 'node:crypto';
const demo={NODE_ENV:'development',BUYER_WALLET_DEMO_MODE:'true',PAYMENT_DATABASE_URL:'postgresql://localhost/buyer_wallet_demo',ORDER_DATABASE_URL:'postgresql://localhost/buyer_wallet_demo'};
test('wallet demo requires explicit development mode and isolated local databases; real provider credentials are refused',()=>{
  assert.equal(walletDemoEnabled({}),false);assert.equal(walletDemoEnabled(demo),true);assert.equal(walletDemoEnabled(demo,'ORDER'),true);
  for(const config of [{...demo,NODE_ENV:'production'},{...demo,PAYMENT_DATABASE_URL:'postgresql://localhost/identity'},
    {...demo,PAYMENT_DATABASE_URL:'postgresql://remote.example/buyer_wallet_demo'},{...demo,VNPAY_SECURE_SECRET:'live-secret'},
    {...demo,VIETQR_CLIENT_ID:'real-provider'}])assert.throws(()=>walletDemoEnabled(config));
  assert.throws(()=>walletDemoEnabled({...demo,ORDER_DATABASE_URL:'postgresql://localhost/identity'},'ORDER'));
});
test('demo adapter verifies the connected database before simulating any money',async()=>{
  const calls=[],wallet={pool:{query:async()=>({rows:[{name:'identity'}]})},settleTopup:async()=>calls.push('credited')};
  await assert.rejects(new BuyerWalletDemoAdapter(wallet,demo).tick(),/outside buyer_wallet_demo/);assert.deepEqual(calls,[]);
  assert.throws(()=>new BuyerWalletDemoAdapter(wallet,{}),/disabled/);
});
test('demo adapter uses stable DEMO references and the real wallet settlement methods',async()=>{
  const calls=[];const wallet={
    pool:{query:async sql=>({rows:sql.includes('current_database')?[{name:'buyer_wallet_demo'}]:sql.includes('buyer_topups')?
      [{id:'topup-test',amount_minor:'200000',reference:'NAP-DEMO',bank_code:'000000',account_number:'0000000000'}]:
      sql.includes("status='REQUESTED'")?[{id:'withdraw-request'}]:[{id:'withdraw-processing',buyer_id:'buyer',amount_minor:'50000',bank_ciphertext:'encrypted'}]})},
    vault:{crypt:()=>({bankCode:'000000',accountNumber:'0000000000'})},
    settleTopup:async(id,proof)=>calls.push({id,proof}),withdrawalAction:async(id,action,proof)=>calls.push({id,action,proof})};
  const adapter=new BuyerWalletDemoAdapter(wallet,demo);assert.equal(await adapter.tick(),3);
  assert.equal(calls[0].proof.bankReference,'DEMO:TOPUP:topup-test');assert.equal(calls[0].proof.amountMinor,200000);
  assert.equal(calls[1].action,'process');assert.equal(calls[2].proof.bankReference,'DEMO:WITHDRAW:withdraw-processing');
  await adapter.tick();assert.deepEqual(calls[0],calls[3]);assert.deepEqual(calls[2],calls[5]);
});
test('demo PostgreSQL automatically settles simulated topup and withdrawal without a bank',
  {skip:process.env.WALLET_DEMO_INTEGRATION!=='true'},async()=>{
  const {default:pg}=await import('pg');const {PaymentService}=await import('../src/service.js');const {BuyerWalletService}=await import('../src/buyer-wallet.service.js');
  const database=new URL(process.env.IDENTITY_DATABASE_URL);assert.ok(['localhost','127.0.0.1','[::1]'].includes(database.hostname));database.pathname='/buyer_wallet_demo';
  const pool=new pg.Pool({connectionString:database.href});
  const env={...process.env,...demo,PAYMENT_DATABASE_URL:database.href,BUYER_WALLET_TOPUPS_ENABLED:'true',BUYER_WALLET_WITHDRAWALS_PAUSED:'false',BUYER_WALLET_WITHDRAWALS_ENABLED:'true',
    BUYER_WALLET_BANK_CODE:'000000',BUYER_WALLET_BANK_ACCOUNT:'0000000000',BUYER_WALLET_BANK_NAME:'DEMO ONLY'};
  const payment=new PaymentService(pool,{vnpay:{},vietqr:{}}),wallet=new BuyerWalletService(payment,env),adapter=new BuyerWalletDemoAdapter(wallet,env),buyerId=randomUUID();
  try{
    const topup=(await wallet.createTopup(buyerId,{amountMinor:200000,requestId:randomUUID()})).topup;
    assert.equal((await wallet.summary(buyerId)).availableMinor,0);assert.equal((await wallet.summary(buyerId)).demoMode,true);
    await pool.query("UPDATE payment_service.buyer_topups SET created_at=now()-interval '4 seconds' WHERE id=$1",[topup.id]);
    await adapter.tick();assert.equal((await wallet.summary(buyerId)).availableMinor,200000);
    const withdrawal=(await wallet.withdraw(buyerId,{amountMinor:50000,requestId:randomUUID(),bankCode:'000000',accountNumber:'0000000000',accountName:'DEMO TEST'})).withdrawal;
    await pool.query("UPDATE payment_service.buyer_withdrawals SET created_at=now()-interval '4 seconds' WHERE id=$1",[withdrawal.id]);
    await adapter.tick();assert.equal((await wallet.summary(buyerId)).withdrawalPendingMinor,50000);
    await pool.query("UPDATE payment_service.buyer_withdrawals SET updated_at=now()-interval '4 seconds' WHERE id=$1",[withdrawal.id]);
    await adapter.tick();await adapter.tick();const balance=await wallet.summary(buyerId);
    assert.equal(balance.availableMinor,150000);assert.equal(balance.withdrawalPendingMinor,0);
    assert.equal((await pool.query('SELECT bank_reference FROM payment_service.buyer_topups WHERE id=$1',[topup.id])).rows[0].bank_reference,'DEMO:TOPUP:'+topup.id);
  }finally{await pool.end();}
});
