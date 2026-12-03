import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {VnpayProvider,transactionDate} from '../src/vnpay.js';
export const config={tmnCode:'TESTCODE',secureSecret:'test-secret',redirectUrl:'https://shop.example/payments/return'};
export function signed(changes={}){
  const p={vnp_TmnCode:'TESTCODE',vnp_TxnRef:'payment-123',vnp_Amount:'13000000',vnp_ResponseCode:'00',vnp_TransactionStatus:'00',vnp_TransactionNo:'9007199254740993',...changes};
  const encoded=Object.keys(p).sort().map(k=>encodeURIComponent(k)+'='+encodeURIComponent(p[k]).replaceAll('%20','+')).join('&');
  return {...p,vnp_SecureHash:createHmac('sha512',config.secureSecret).update(encoded).digest('hex')};
}
test('VNPay URL uses VND once, SHA512, stable reference and Vietnam transaction date',async()=>{
  const provider=new VnpayProvider(config),created='2026-11-13T00:00:00Z';
  const result=await provider.create({provider_order_ref:'intent-123',amount_minor:130000,created_at:created});
  const u=new URL(result.checkoutUrl);
  assert.equal(u.origin,'https://sandbox.vnpayment.vn');assert.equal(u.pathname,'/paymentv2/vpcpay.html');
  assert.equal(u.searchParams.get('vnp_Amount'),'13000000');assert.equal(u.searchParams.get('vnp_TxnRef'),'intent-123');
  assert.equal(u.searchParams.get('vnp_CreateDate'),'20261113070000');assert.equal(u.searchParams.get('vnp_SecureHash').length,128);
  assert.equal(transactionDate(created),'20261113070000');
});
test('signed VNPay callbacks reject tampering and require both success codes',()=>{
  const provider=new VnpayProvider(config),p=signed();assert.equal(provider.verifyIpn(p),true);
  for(const change of [{vnp_Amount:'1'},{vnp_TxnRef:'another'},{vnp_SecureHash:'invalid'}])assert.equal(provider.verifyIpn({...p,...change}),false);
  assert.equal(provider.normalize(p).amount,130000);assert.equal(provider.normalize(p).transId,'9007199254740993');
  assert.equal(provider.normalize(signed({vnp_TransactionStatus:'01'})).resultCode,1000);
  assert.equal(provider.normalize(signed({vnp_ResponseCode:'24',vnp_TransactionStatus:'02'})).resultCode,1001);
  assert.throws(()=>provider.normalize(signed({vnp_Amount:'1'})));
});
test('queryDr checks response signature, original ref and raw amount before accepting success',async()=>{
  const provider=new VnpayProvider(config),intent={provider_order_ref:'payment-123',provider_request_id:'request-123',amount_minor:130000,created_at:new Date()};
  provider.client.queryDr=async()=>({...signed(),isVerified:true});assert.equal((await provider.query(intent)).resultCode,0);
  for(const change of [{isVerified:false},{vnp_Amount:'100'},{vnp_TxnRef:'wrong'}]){
    provider.client.queryDr=async()=>({...signed(),isVerified:true,...change});await assert.rejects(provider.query(intent));
  }
});
