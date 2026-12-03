import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {PaymentError} from '../../services/payment-service/src/service.js';
process.env.PAYMENT_DATABASE_URL||='postgresql://localhost/not-used';
process.env.ORDER_PAYMENT_TOKEN||='test-only';
const {createHandler}=await import('../../services/payment-service/src/server.js');
test('VNPay GET IPN uses gateway response codes, rejects duplicates and does not authenticate browser redirects',async()=>{
  let calls=0;
  const verify=async p=>{calls++;if(p.vnp_SecureHash!=='signed')throw new PaymentError(403,'INVALID_SIGNATURE','Invalid');return {idempotent:p.duplicate==='true'};};
  const payment={pool:{},sellerBalances:{},buyerWallets:{vnpayTopups:{ipn:verify}},vnpayWebhook:verify,identity:async()=>{throw new PaymentError(401,'UNAUTHORIZED','Sign in');}};
  const server=http.createServer(createHandler(payment));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port+'/api/v2';
  try{
    for(const route of ['/payments/webhooks/vnpay','/wallet/topups/vnpay/ipn']){
      assert.equal((await (await fetch(base+route+'?vnp_SecureHash=signed')).json()).RspCode,'00');
      assert.equal((await (await fetch(base+route+'?vnp_SecureHash=signed&duplicate=true')).json()).RspCode,'02');
      assert.equal((await (await fetch(base+route+'?vnp_SecureHash=bad')).json()).RspCode,'97');
      const before=calls;
      assert.equal((await (await fetch(base+route+'?vnp_SecureHash=signed&vnp_SecureHash=bad')).json()).RspCode,'97');assert.equal(calls,before);
    }
    const before=calls;assert.equal((await fetch(base+'/wallet?vnp_ResponseCode=00')).status,401);assert.equal(calls,before);
  }finally{await new Promise(r=>server.close(r));}
});
