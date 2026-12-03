import {randomUUID,createHash} from 'node:crypto';
import {VnpayProvider} from './vnpay.js';
import {PaymentError} from './service.js';
import {topupDto} from './buyer-wallet.service.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,code,message)=>new PaymentError(status,code,message);
const pendingCodes=new Set([1000]);
const validPublicUrl=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/api/v2/wallet/topups/vnpay/ipn'&&!['localhost','127.0.0.1','[::1]','identity-db','payment-service'].includes(u.hostname);}catch{return false;}};
const orderInfo=id=>'MDUC247 nap vi '+id;
export class VnpayWalletTopups{
  constructor(wallet,env=process.env){
    this.wallet=wallet;this.payment=wallet.payment;this.pool=wallet.pool;
    this.provider=new VnpayProvider({baseUrl:'https://sandbox.vnpayment.vn',tmnCode:env.VNPAY_TMN_CODE||'',secureSecret:env.VNPAY_SECURE_SECRET||'',ipAddr:env.VNPAY_IP_ADDR||'127.0.0.1',
      ipnUrl:env.VNPAY_WALLET_IPN_URL||'',redirectUrl:env.VNPAY_WALLET_REDIRECT_URL||'http://localhost:5173/wallet'});
    this.enabled=wallet.vnpaySandboxMode&&this.provider.configured()&&validPublicUrl(this.provider.config.ipnUrl);
  }
  ensure(){if(!this.enabled)throw fail(503,'VNPAY_TOPUP_UNAVAILABLE','Nạp VNPay Sandbox chưa đủ khóa test hoặc URL IPN HTTPS công khai.');}
  async create(buyerId,input){
    this.ensure();
    if(!uuid.test(String(buyerId))||!uuid.test(String(input?.requestId))||!Number.isSafeInteger(input.amountMinor)||input.amountMinor<1000||input.amountMinor>50000000)
      throw fail(400,'INVALID_TOPUP','Nhập mã yêu cầu hợp lệ và số tiền nguyên từ 1.000 đến 50.000.000 VND.');
    const row=await this.wallet.tx(buyerId,async db=>{
      const old=(await db.query('SELECT * FROM payment_service.buyer_topups WHERE buyer_id=$1 AND request_id=$2',[buyerId,input.requestId])).rows[0];
      if(old){if(old.provider!=='VNPAY_SANDBOX'||Number(old.amount_minor)!==input.amountMinor)throw fail(409,'IDEMPOTENCY_CONFLICT','Mã yêu cầu đã dùng cho nội dung khác.');return old;}
      const id=randomUUID();const fresh=(await db.query(`INSERT INTO payment_service.buyer_topups
        (id,buyer_id,request_id,amount_minor,reference,provider,status) VALUES($1,$2,$3,$4,$5,'VNPAY_SANDBOX','INITIATED') RETURNING *`,[id,buyerId,input.requestId,input.amountMinor,'VNPAYNAP'+id.replaceAll('-','')])).rows[0];
      await db.query('INSERT INTO payment_service.vnpay_wallet_requests(topup_id,provider_order_ref,provider_request_id) VALUES($1,$2,$3)',[id,'WT'+id.replaceAll('-',''),randomUUID()]);return fresh;
    });
    if(row.checkout_url||['SUCCEEDED','FAILED'].includes(row.status))return {topup:topupDto(row)};
    const request=(await this.pool.query('SELECT * FROM payment_service.vnpay_wallet_requests WHERE topup_id=$1',[row.id])).rows[0];
    try{
      const result=await this.provider.create({...request,amount_minor:row.amount_minor,created_at:row.created_at},{orderInfo:orderInfo(row.id)});
      const link=new URL(result.checkoutUrl);
      if(link.origin!=='https://sandbox.vnpayment.vn'||link.username||link.password)throw Error('Invalid sandbox checkout URL');
      const fresh=(await this.pool.query(`UPDATE payment_service.buyer_topups SET checkout_url=$2,
        status=CASE WHEN status='INITIATED' THEN 'PENDING' ELSE status END WHERE id=$1 RETURNING *`,[row.id,result.checkoutUrl])).rows[0];
      return {topup:topupDto(fresh)};
    }catch{throw fail(503,'VNPAY_CREATE_UNAVAILABLE','Đã lưu yêu cầu nạp; chưa mở được VNPay. Thử lại cùng yêu cầu để tránh tạo trùng.');}
  }
  async ipn(payload){
    this.ensure();
    if(!this.provider.verifyIpn(payload)){
      const digest=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      await this.payment.auditWebhook('VNPAY_WALLET_SANDBOX','invalid:'+digest,digest,false,'REJECTED_SIGNATURE');
      throw fail(403,'INVALID_SIGNATURE','Chữ ký VNPay không hợp lệ.');
    }
    if(payload.vnp_TmnCode!==this.provider.config.tmnCode)throw fail(409,'PROVIDER_MISMATCH','Mã đối tác VNPay không khớp.');
    return this.apply(this.provider.normalize(payload),'IPN');
  }
  async apply(payload,source){
    const target=(await this.pool.query(`SELECT t.buyer_id,t.id FROM payment_service.buyer_topups t
      JOIN payment_service.vnpay_wallet_requests m ON m.topup_id=t.id WHERE m.provider_order_ref=$1 AND t.provider='VNPAY_SANDBOX'`,[payload.orderId])).rows[0];
    if(!target)throw fail(404,'TOPUP_NOT_FOUND','Không tìm thấy yêu cầu nạp VNPay.');
    return this.wallet.tx(target.buyer_id,async db=>{
      const row=(await db.query(`SELECT t.*,m.provider_order_ref,m.provider_request_id FROM payment_service.buyer_topups t
        JOIN payment_service.vnpay_wallet_requests m ON m.topup_id=t.id WHERE t.id=$1 FOR UPDATE OF t,m`,[target.id])).rows[0];
      if(payload.orderId!==row.provider_order_ref||!Number.isSafeInteger(payload.amount)||payload.amount!==Number(row.amount_minor))throw fail(409,'PAYMENT_MISMATCH','Kết quả VNPay không khớp yêu cầu hoặc số tiền.');
      const code=Number(payload.resultCode);if(!['number','string'].includes(typeof payload.resultCode)||!/^\d+$/.test(String(payload.resultCode))||!Number.isSafeInteger(code))throw fail(400,'INVALID_RESULT','Mã kết quả VNPay không hợp lệ.');
      let fresh=row;
      if(code===0){
        if(!/^\d{1,30}$/.test(String(payload.transId||'')))throw fail(409,'PAYMENT_MISMATCH','Thiếu mã giao dịch VNPay hợp lệ.');
        const ref='VNPAY_SANDBOX:'+String(payload.transId);
        if(row.status==='SUCCEEDED'){
          if(row.bank_reference!==ref)throw fail(409,'SETTLEMENT_CONFLICT','Yêu cầu đã nhận mã giao dịch khác.');
          return {topup:topupDto(row),idempotent:true};
        }
        fresh=(await db.query("UPDATE payment_service.buyer_topups SET status='SUCCEEDED',bank_reference=$2,verified_at=now() WHERE id=$1 RETURNING *",[row.id,ref])).rows[0];
        await this.wallet.post(db,row.buyer_id,'topup:'+row.id,'TOPUP',Number(row.amount_minor),'CLEARING','AVAILABLE',{topup:row.id});
        await this.wallet.event(db,row.buyer_id,'topup:'+row.id,row.id);
      }else if(row.status!=='SUCCEEDED'){
        fresh=(await db.query('UPDATE payment_service.buyer_topups SET status=$2 WHERE id=$1 RETURNING *',[row.id,pendingCodes.has(code)?'PENDING':'FAILED'])).rows[0];
      }
      await db.query('UPDATE payment_service.vnpay_wallet_requests SET last_result_code=$2,last_checked_at=now() WHERE topup_id=$1',[row.id,code]);
      const digest=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      await db.query(`INSERT INTO payment_service.payment_webhook_inbox(provider,delivery_id,payload_digest,signature_valid,outcome)
        VALUES('VNPAY_WALLET_SANDBOX',$1,$2,true,$3) ON CONFLICT DO NOTHING`,[row.provider_order_ref+':'+String(payload.transId||'')+':'+code,digest,source+':'+fresh.status]);
      return {topup:topupDto(fresh)};
    }).catch(e=>{if(e.code==='23505')throw fail(409,'SETTLEMENT_CONFLICT','Giao dịch VNPay đã được ghi nhận cho yêu cầu khác.');throw e;});
  }
  async resume(buyerId,topupId){
    this.ensure();if(!uuid.test(String(topupId)))throw fail(404,'TOPUP_NOT_FOUND','Không tìm thấy yêu cầu nạp.');
    const row=(await this.pool.query("SELECT request_id,amount_minor FROM payment_service.buyer_topups WHERE id=$1 AND buyer_id=$2 AND provider='VNPAY_SANDBOX'",[topupId,buyerId])).rows[0];
    if(!row)throw fail(404,'TOPUP_NOT_FOUND','Không tìm thấy yêu cầu nạp.');
    return this.create(buyerId,{requestId:row.request_id,amountMinor:Number(row.amount_minor)});
  }
  async recheck(buyerId,topupId){
    this.ensure();if(!uuid.test(String(topupId)))throw fail(404,'TOPUP_NOT_FOUND','Không tìm thấy yêu cầu nạp.');
    const row=(await this.pool.query(`SELECT t.*,m.provider_order_ref,m.provider_request_id FROM payment_service.buyer_topups t
      JOIN payment_service.vnpay_wallet_requests m ON m.topup_id=t.id WHERE t.id=$1 AND t.buyer_id=$2`,[topupId,buyerId])).rows[0];
    if(!row)throw fail(404,'TOPUP_NOT_FOUND','Không tìm thấy yêu cầu nạp.');
    if(row.status==='SUCCEEDED')return {topup:topupDto(row),idempotent:true};
    let result;try{result=await this.provider.query(row);}catch{throw fail(503,'VNPAY_QUERY_UNAVAILABLE','Chưa xác minh được kết quả từ VNPay. Số dư chưa được thay đổi.');}
    return this.apply({...result,requestId:row.provider_request_id},'QUERY');
  }
  async reconcileOne(){
    if(!this.enabled)return false;
    const row=(await this.pool.query(`WITH due AS (
      SELECT m.topup_id FROM payment_service.vnpay_wallet_requests m JOIN payment_service.buyer_topups t ON t.id=m.topup_id
      WHERE t.status IN ('INITIATED','PENDING') AND m.attempts<60 AND m.next_check_at<=now()
      ORDER BY m.next_check_at,m.topup_id LIMIT 1 FOR UPDATE OF m SKIP LOCKED)
      UPDATE payment_service.vnpay_wallet_requests m SET attempts=attempts+1,next_check_at=now()+interval '30 seconds'
      FROM due WHERE m.topup_id=due.topup_id RETURNING m.topup_id`)).rows[0];
    if(!row)return false;
    const topup=(await this.pool.query('SELECT buyer_id FROM payment_service.buyer_topups WHERE id=$1',[row.topup_id])).rows[0];
    try{await this.recheck(topup.buyer_id,row.topup_id);}catch{ /* Retry the authenticated provider query later; never infer success. */ }
    return true;
  }
}
