import {createHash,createHmac,randomUUID} from 'node:crypto';
import {PaymentError} from './service.js';
import {SellerBalanceService} from './seller-balance.service.js';
import {kafkaEnabled,publishNotification} from '../../../packages/event-bus/index.js';
import {walletDemoEnabled} from '../../../packages/contracts/wallet-demo.js';
import {walletVnpaySandboxEnabled} from '../../../packages/contracts/wallet-vnpay-sandbox.js';
import {vnpayDemoEnabled} from '../../../packages/contracts/vnpay-demo.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,code,message)=>new PaymentError(status,code,message);
const id=value=>{if(!uuid.test(String(value)))throw fail(400,'INVALID_ID','Mã không hợp lệ.');return value.toLowerCase();};
const money=value=>{const n=Number(value);if(!Number.isSafeInteger(n)||n<0)throw fail(503,'INVALID_SOURCE_AMOUNT','Số tiền nguồn không hợp lệ.');return n;};
const validAmount=value=>Number.isSafeInteger(value)&&value>=1000&&value<=50000000;
const bankRef=value=>typeof value==='string'&&/^[\w:-]{8,120}$/.test(value);
export const topupDto=r=>({id:r.id,amountMinor:money(r.amount_minor),currency:'VND',reference:r.reference,status:r.status,provider:r.provider||'BANK',checkoutUrl:r.checkout_url||null,
  bankCode:r.bank_code,accountNumber:r.account_number,accountName:r.account_name,createdAt:r.created_at,verifiedAt:r.verified_at});
const withdrawalDto=r=>({id:r.id,amountMinor:money(r.amount_minor),currency:'VND',bankCode:r.bank_code,
  accountMask:r.account_mask,status:r.status,bankReference:r.bank_reference,reason:r.reason,createdAt:r.created_at});
const intentDto=r=>({id:r.id,orderGroupId:r.order_group_id,method:r.method,provider:r.provider,amountMinor:money(r.amount_minor),
  currency:r.currency,status:r.status,checkoutUrl:null,qrData:null,expiresAt:null,needsReview:r.review_required,createdAt:r.created_at});

export class BuyerWalletService{
  constructor(payment,env=process.env){
    this.payment=payment;this.pool=payment.pool;
    this.demoMode=walletDemoEnabled(env);
    this.vnpaySandboxMode=walletVnpaySandboxEnabled(env);
    this.instantTopupsEnabled=vnpayDemoEnabled(env);
    this.instantTopupDatabase=env.NODE_ENV==='test'?'buyer_wallet_vnpay_demo_test':'buyer_wallet_vnpay_demo';
    this.vault=new SellerBalanceService(payment,{encryptionKey:env.BUYER_WALLET_ENCRYPTION_KEY||env.SELLER_PAYOUT_ENCRYPTION_KEY||''});
    this.receivingBank={bankCode:env.BUYER_WALLET_BANK_CODE||'',accountNumber:env.BUYER_WALLET_BANK_ACCOUNT||'',accountName:env.BUYER_WALLET_BANK_NAME||''};
    this.topupsEnabled=env.BUYER_WALLET_TOPUPS_ENABLED==='true'&&/^\d{6}$/.test(this.receivingBank.bankCode)&&
      /^\d{6,34}$/.test(this.receivingBank.accountNumber)&&this.receivingBank.accountName.length>=2;
    this.withdrawalsPaused=this.vnpaySandboxMode||env.BUYER_WALLET_WITHDRAWALS_PAUSED!=='false';
    this.withdrawalsEnabled=!this.withdrawalsPaused&&env.BUYER_WALLET_WITHDRAWALS_ENABLED==='true'&&!!this.vault.encryptionKey;
  }
  async lock(db,buyerId){await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['buyer-wallet:'+id(buyerId)]);}
  async tx(buyerId,fn){return this.payment.transaction(async db=>{await this.lock(db,buyerId);return fn(db);});}
  async balance(db,buyerId){
    const rows=(await db.query(`SELECT account,sum(amount_minor)::text AS amount FROM payment_service.buyer_postings
      WHERE buyer_id=$1 GROUP BY account`,[buyerId])).rows;
    const amounts={AVAILABLE:0,WITHDRAWALS:0};
    for(const r of rows)if(r.account in amounts){const value=Number(r.amount);if(!Number.isSafeInteger(value)||value<0)throw fail(503,'WALLET_INCONSISTENT','Sổ ví cần được đối soát.');amounts[r.account]=value;}
    return {availableMinor:amounts.AVAILABLE,withdrawalPendingMinor:amounts.WITHDRAWALS};
  }
  async summary(buyerId){id(buyerId);return {...await this.balance(this.pool,buyerId),currency:'VND',demoMode:this.demoMode,vnpaySandboxMode:this.vnpaySandboxMode,
    instantTopupsEnabled:this.instantTopupsEnabled,vnpaySandboxEnabled:!!this.vnpayTopups?.enabled,bankTopupsEnabled:this.topupsEnabled,topupsEnabled:this.instantTopupsEnabled||this.topupsEnabled||!!this.vnpayTopups?.enabled,
    withdrawalsEnabled:this.withdrawalsEnabled,paymentsEnabled:true};}
  async post(db,buyerId,key,kind,amount,from,to,source){
    money(amount);if(amount<=0)throw fail(409,'INVALID_WALLET_AMOUNT','Số tiền ví phải lớn hơn 0.');
    await db.query(`INSERT INTO payment_service.buyer_journal
      (buyer_id,event_key,kind,amount_minor,debit_account,credit_account,topup_id,withdrawal_id,intent_id,refund_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[buyerId,key,kind,amount,from,to,source.topup||null,source.withdrawal||null,source.intent||null,source.refund||null]);
  }
  async event(db,buyerId,key,referenceId){await db.query(`INSERT INTO payment_service.buyer_wallet_outbox(buyer_id,event_key,reference_id)
    VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[buyerId,key,referenceId]);}
  async list(buyerId,kind,query={}){
    id(buyerId);const page=Number(query.page??1),limit=Number(query.limit??20);
    if(!Number.isSafeInteger(page)||page<1||page>10000||!Number.isSafeInteger(limit)||limit<1||limit>50)throw fail(400,'INVALID_PAGINATION','Phân trang không hợp lệ.');
    const table={ledger:'buyer_journal',topups:'buyer_topups',withdrawals:'buyer_withdrawals'}[kind];
    if(!table)throw fail(404,'NOT_FOUND','Không tìm thấy lịch sử.');
    return this.tx(buyerId,async db=>{
      const total=Number((await db.query(`SELECT count(*)::text AS total FROM payment_service.${table} WHERE buyer_id=$1`,[buyerId])).rows[0].total);
      const rows=(await db.query(`SELECT * FROM payment_service.${table} WHERE buyer_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`,[buyerId,limit,(page-1)*limit])).rows;
      return {page,limit,total,items:kind==='topups'?rows.map(topupDto):kind==='withdrawals'?rows.map(withdrawalDto):rows.map(r=>({id:String(r.id),kind:r.kind,amountMinor:money(r.amount_minor),from:r.debit_account,to:r.credit_account,
        intentId:r.intent_id,refundId:r.refund_id,topupId:r.topup_id,withdrawalId:r.withdrawal_id,createdAt:r.created_at}))};
    });
  }
  async createTopup(buyerId,input){
    buyerId=id(buyerId);
    if(!validAmount(input?.amountMinor)||!uuid.test(String(input.requestId)))throw fail(400,'INVALID_TOPUP','Nạp từ 1.000 đến 50.000.000 VND, theo số nguyên.');
    return this.tx(buyerId,async db=>{
      const old=(await db.query('SELECT * FROM payment_service.buyer_topups WHERE buyer_id=$1 AND request_id=$2',[buyerId,input.requestId])).rows[0];
      if(old){if(money(old.amount_minor)!==input.amountMinor||old.provider!=='BANK')throw fail(409,'IDEMPOTENCY_CONFLICT','Mã yêu cầu đã dùng cho nội dung khác.');return {topup:topupDto(old),idempotent:true};}
      if(!this.topupsEnabled&&!this.instantTopupsEnabled)throw fail(503,'TOPUP_UNAVAILABLE','Nạp tiền chưa được kết nối với ngân hàng xác minh.');
      if(this.instantTopupsEnabled){
        const database=(await db.query('SELECT current_database() AS name')).rows[0]?.name;
        if(database!==this.instantTopupDatabase)throw fail(503,'DEMO_DATABASE_REQUIRED','Cộng tiền thử chỉ khả dụng trong database demo.');
      }
      const topupId=randomUUID(),bank=this.instantTopupsEnabled?{bankCode:'000000',accountNumber:'0000000000',accountName:'DEMO ONLY'}:this.receivingBank;
      const row=(await db.query(`INSERT INTO payment_service.buyer_topups(id,buyer_id,request_id,amount_minor,reference,bank_code,account_number,account_name)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[topupId,buyerId,input.requestId,input.amountMinor,'NAP'+topupId.replaceAll('-',''),bank.bankCode,bank.accountNumber,bank.accountName])).rows[0];
      if(this.instantTopupsEnabled){
        const fresh=(await db.query("UPDATE payment_service.buyer_topups SET status='SUCCEEDED',bank_reference=$2,verified_at=now() WHERE id=$1 RETURNING *",[topupId,'DEMO:TOPUP:'+topupId])).rows[0];
        await this.post(db,buyerId,'topup:'+topupId,'TOPUP',input.amountMinor,'CLEARING','AVAILABLE',{topup:topupId});
        await this.event(db,buyerId,'topup:'+topupId,topupId);
        return {topup:topupDto(fresh)};
      }
      return {topup:topupDto(row)};
    });
  }
  async settleTopup(topupId,input){
    const rec=(await this.pool.query('SELECT * FROM payment_service.buyer_topups WHERE id=$1',[id(topupId)])).rows[0];
    if(!rec)throw fail(404,'TOPUP_NOT_FOUND','Không tìm thấy yêu cầu nạp.');
    return this.tx(rec.buyer_id,async db=>{
      const row=(await db.query('SELECT * FROM payment_service.buyer_topups WHERE id=$1 FOR UPDATE',[topupId])).rows[0];
      if(row.provider!=='BANK'||input?.amountMinor!==money(row.amount_minor)||input.currency!=='VND'||input.reference!==row.reference||
        input.bankCode!==row.bank_code||input.accountNumber!==row.account_number||input.result!=='SUCCEEDED'||!bankRef(input.bankReference))
        throw fail(409,'SETTLEMENT_MISMATCH','Giao dịch ngân hàng không khớp yêu cầu nạp.');
      if(row.status==='SUCCEEDED'){
        if(row.bank_reference!==input.bankReference)throw fail(409,'SETTLEMENT_CONFLICT','Yêu cầu đã nhận giao dịch ngân hàng khác.');
        return {topup:topupDto(row),idempotent:true};
      }
      const fresh=(await db.query("UPDATE payment_service.buyer_topups SET status='SUCCEEDED',bank_reference=$2,verified_at=now() WHERE id=$1 RETURNING *",[topupId,input.bankReference])).rows[0];
      await this.post(db,row.buyer_id,'topup:'+row.id,'TOPUP',money(row.amount_minor),'CLEARING','AVAILABLE',{topup:row.id});
      await this.event(db,row.buyer_id,'topup:'+row.id,row.id);return {topup:topupDto(fresh)};
    }).catch(e=>{if(e.code==='23505')throw fail(409,'SETTLEMENT_CONFLICT','Mã ngân hàng đã được dùng để nạp tiền.');throw e;});
  }
  async claim(path,body){return this.payment.remote(new URL('/api/v2/internal/payment/'+path,this.payment.config.orderUrl),{
    ...(body?{method:'POST',body:JSON.stringify(body)}:{}),headers:{'X-Order-Payment-Token':this.payment.config.orderToken,...(body?{'Content-Type':'application/json'}:{})}});}
  async pay(buyerId,groupId,recover=false){
    buyerId=id(buyerId);groupId=id(groupId);
    const result=await this.tx(buyerId,async db=>{
      const prior=(await db.query("SELECT * FROM payment_service.payment_intents WHERE order_group_id=$1 AND method='WALLET' FOR UPDATE",[groupId])).rows[0];
      if(prior){if(prior.buyer_id!==buyerId)throw fail(404,'ORDER_NOT_FOUND','Không tìm thấy đơn.');return {intent:intentDto(prior),balance:await this.balance(db,buyerId),idempotent:true};}
      const group=await this.payment.group(groupId);
      if(group.buyerId!==buyerId||group.paymentMethod!=='WALLET')throw fail(404,'ORDER_NOT_FOUND','Không tìm thấy đơn thanh toán bằng ví.');
      if(!['PENDING_PAYMENT','WALLET_PROCESSING'].includes(group.status)||group.paymentStatus!=='UNPAID'||group.currency!=='VND')throw fail(409,'ORDER_NOT_PAYABLE','Đơn không còn chờ thanh toán.');
      const amount=money(group.amountMinor),balance=await this.balance(db,buyerId);
      if(amount===0)throw fail(409,'INVALID_WALLET_AMOUNT','Đơn chưa có số tiền thanh toán hợp lệ.');
      if(balance.availableMinor<amount){
        if(recover)await this.claim('wallet-release',{groupId,buyerId});
        return {declined:true};
      }
      // Order locks its payment state before money moves; timeout cannot cancel a claimed order.
      const claim=await this.claim('wallet-claim',{groupId,buyerId});
      if(claim.amountMinor!==amount||claim.buyerId!==buyerId||claim.currency!=='VND')throw fail(409,'PAYMENT_MISMATCH','Số tiền xác nhận đơn đã thay đổi.');
      const row=(await db.query(`INSERT INTO payment_service.payment_intents(order_group_id,buyer_id,method,provider,amount_minor,status)
        VALUES($1,$2,'WALLET','WALLET',$3,'SUCCEEDED') RETURNING *`,[groupId,buyerId,amount])).rows[0];
      const ref='wallet:'+row.id;
      await this.post(db,buyerId,'payment:'+groupId,'PAYMENT',amount,'AVAILABLE','PAYMENTS',{intent:row.id});
      await db.query(`INSERT INTO payment_service.payment_transactions(intent_id,provider,provider_txn_id,amount_minor,status,source,payload_digest)
        VALUES($1,'WALLET',$2,$3,'SUCCEEDED','wallet-ledger',$4)`,[row.id,ref,amount,createHash('sha256').update(ref).digest('hex')]);
      await db.query('INSERT INTO payment_service.payment_outbox(event_type,aggregate_id,payload) VALUES($1,$2,$3)',
        ['PaymentSucceeded.v1',row.id,{groupId,amountMinor:amount,currency:'VND',provider:'WALLET',providerTxnId:ref,intentId:row.id}]);
      return {intent:intentDto(row),balance:await this.balance(db,buyerId)};
    });
    if(result.declined)throw fail(409,'INSUFFICIENT_BALANCE','Số dư ví không đủ thanh toán đơn hàng.');
    return result;
  }
  async creditRefund(db,refund){
    const intent=(await db.query('SELECT * FROM payment_service.payment_intents WHERE id=$1',[refund.payment_intent_id])).rows[0];
    if(intent?.method!=='WALLET')return;
    await this.lock(db,intent.buyer_id);
    const paid=(await db.query("SELECT 1 FROM payment_service.buyer_journal WHERE buyer_id=$1 AND intent_id=$2 AND kind='PAYMENT'",[intent.buyer_id,intent.id])).rowCount;
    if(!paid)throw fail(409,'WALLET_PAYMENT_MISSING','Không có chứng từ thanh toán ví gốc.');
    await this.post(db,intent.buyer_id,'refund:'+refund.id,'REFUND',money(refund.amount_minor),'PAYMENTS','AVAILABLE',{refund:refund.id});
    await this.event(db,intent.buyer_id,'refund:'+refund.id,refund.id);
  }
  async recover(){
    const {groups}=await this.claim('wallet-claims');
    for(const group of groups)try{await this.pay(group.buyerId,group.id,true);}catch(e){if(e.code!=='INSUFFICIENT_BALANCE')throw e;}
    const refunds=(await this.pool.query("SELECT id FROM payment_service.refunds WHERE provider='WALLET' AND status='INITIATED' ORDER BY created_at,id LIMIT 20")).rows;
    for(const r of refunds)await this.payment.applyRefundResult({id:r.id},0,'wallet-refund:'+r.id);
  }
  async withdraw(buyerId,input){
    buyerId=id(buyerId);
    if(this.withdrawalsPaused)throw fail(403,'WITHDRAWALS_PAUSED','Chức năng rút tiền đang tạm khóa. Ví hiện dùng để nạp và thanh toán mua hàng.');
    if(!validAmount(input?.amountMinor)||!uuid.test(String(input.requestId))||typeof input.bankCode!=='string'||typeof input.accountNumber!=='string'||!/^\d{6}$/.test(input.bankCode)||!/^\d{6,34}$/.test(input.accountNumber)||
      typeof input.accountName!=='string'||input.accountName.trim().length<2||input.accountName.length>120||/[\x00-\x1f<>]/.test(input.accountName))throw fail(400,'INVALID_WITHDRAWAL','Nhập số tiền 1.000–50.000.000 VND và tài khoản ngân hàng hợp lệ.');
    if(!this.withdrawalsEnabled)throw fail(503,'WITHDRAWAL_UNAVAILABLE','Rút tiền chưa được kết nối ngân hàng.');
    const bank={bankCode:input.bankCode,accountNumber:input.accountNumber,accountName:input.accountName.trim()};
    const hash=createHmac('sha256',this.vault.encryptionKey).update(JSON.stringify({amount:input.amountMinor,...bank})).digest('hex');
    return this.tx(buyerId,async db=>{
      const old=(await db.query('SELECT * FROM payment_service.buyer_withdrawals WHERE buyer_id=$1 AND request_id=$2',[buyerId,input.requestId])).rows[0];
      if(old){if(old.request_hash!==hash)throw fail(409,'IDEMPOTENCY_CONFLICT','Mã yêu cầu đã dùng cho nội dung khác.');return {withdrawal:withdrawalDto(old),idempotent:true};}
      const balance=await this.balance(db,buyerId);if(balance.availableMinor<input.amountMinor)throw fail(409,'INSUFFICIENT_BALANCE','Số dư ví không đủ.');
      const row=(await db.query(`INSERT INTO payment_service.buyer_withdrawals(buyer_id,request_id,request_hash,amount_minor,bank_ciphertext,bank_code,account_mask)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[buyerId,input.requestId,hash,input.amountMinor,this.vault.crypt(bank,'buyer:'+buyerId),bank.bankCode,'••••'+bank.accountNumber.slice(-4)])).rows[0];
      await this.post(db,buyerId,'withdraw-request:'+row.id,'WITHDRAW_REQUEST',input.amountMinor,'AVAILABLE','WITHDRAWALS',{withdrawal:row.id});
      await this.event(db,buyerId,'withdraw-request:'+row.id,row.id);return {withdrawal:withdrawalDto(row)};
    });
  }
  async withdrawalAction(withdrawalId,action,input={},buyerId=null){
    const record=(await this.pool.query('SELECT * FROM payment_service.buyer_withdrawals WHERE id=$1',[id(withdrawalId)])).rows[0];
    if(!record||buyerId&&record.buyer_id!==id(buyerId))throw fail(404,'WITHDRAWAL_NOT_FOUND','Không tìm thấy yêu cầu rút tiền.');
    return this.tx(record.buyer_id,async db=>{
      const row=(await db.query('SELECT * FROM payment_service.buyer_withdrawals WHERE id=$1 FOR UPDATE',[withdrawalId])).rows[0];
      const amount=money(row.amount_minor);
      if(action==='process'){
        if(this.withdrawalsPaused&&row.status==='REQUESTED')throw fail(403,'WITHDRAWALS_PAUSED','Đang tạm khóa việc bắt đầu rút tiền mới.');
        if(!['REQUESTED','PROCESSING'].includes(row.status))throw fail(409,'WITHDRAWAL_STATE_CONFLICT','Yêu cầu không thể xử lý.');
        const bank=this.vault.crypt(row.bank_ciphertext,'buyer:'+row.buyer_id,true);
        await db.query("UPDATE payment_service.buyer_withdrawals SET status='PROCESSING',updated_at=now() WHERE id=$1",[row.id]);
        return {withdrawal:{...withdrawalDto(row),status:'PROCESSING'},bank,bankIdempotencyKey:row.id};
      }
      const next={cancel:'CANCELLED',reject:'REJECTED',settle:'SUCCEEDED',fail:'FAILED'}[action];
      if(!next)throw fail(400,'INVALID_ACTION','Thao tác không hợp lệ.');
      const terminal=action==='settle'||action==='fail';
      if(terminal){
        const bank=this.vault.crypt(row.bank_ciphertext,'buyer:'+row.buyer_id,true);
        if(input.amountMinor!==amount||input.currency!=='VND'||input.bankCode!==bank.bankCode||input.accountNumber!==bank.accountNumber||
          input.result!==(action==='settle'?'SUCCEEDED':'FAILED')||!bankRef(input.bankReference))throw fail(409,'SETTLEMENT_MISMATCH','Kết quả ngân hàng không khớp yêu cầu rút.');
      }
      if(row.status===next){if(terminal&&row.bank_reference!==input.bankReference)throw fail(409,'SETTLEMENT_CONFLICT','Mã ngân hàng khác lần trước.');return {withdrawal:withdrawalDto(row),idempotent:true};}
      if(row.status!==(terminal?'PROCESSING':'REQUESTED'))throw fail(409,'WITHDRAWAL_STATE_CONFLICT','Trạng thái hiện tại không cho phép thao tác.');
      if(['reject','fail'].includes(action)&&(typeof input.reason!=='string'||input.reason.trim().length<8||input.reason.length>500))throw fail(400,'REASON_REQUIRED','Nhập lý do từ 8–500 ký tự.');
      const fresh=(await db.query('UPDATE payment_service.buyer_withdrawals SET status=$2,bank_reference=$3,reason=$4,updated_at=now() WHERE id=$1 RETURNING *',
        [row.id,next,terminal?input.bankReference:null,['reject','fail'].includes(action)?input.reason.trim():null])).rows[0];
      const succeeded=next==='SUCCEEDED';
      await this.post(db,row.buyer_id,'withdraw-'+next+':'+row.id,succeeded?'WITHDRAW_PAID':terminal?'WITHDRAW_FAILED':'WITHDRAW_CANCEL',amount,'WITHDRAWALS',succeeded?'PAID_OUT':'AVAILABLE',{withdrawal:row.id});
      await this.event(db,row.buyer_id,'withdraw-'+next+':'+row.id,row.id);return {withdrawal:withdrawalDto(fresh)};
    }).catch(e=>{if(e.code==='23505')throw fail(409,'SETTLEMENT_CONFLICT','Mã ngân hàng đã được sử dụng.');throw e;});
  }
  async publishNotification(webhookUrl,token){
    if(!kafkaEnabled()&&(!webhookUrl||!token))return false;
    return this.payment.transaction(async db=>{
      const row=(await db.query(`SELECT * FROM payment_service.buyer_wallet_outbox WHERE sent_at IS NULL
        AND next_attempt_at<=now() ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];if(!row)return false;
      try{await publishNotification('payment',(this.demoMode?'wallet-demo:':this.vnpaySandboxMode?'vnpay-sandbox:':'')+'buyer-wallet:'+row.id,{type:'BuyerWalletUpdated.v1',aggregateId:row.reference_id,
        payload:{buyerId:row.buyer_id,referenceId:row.reference_id,...(this.demoMode||this.vnpaySandboxMode?{demo:true}:{})}},{webhookUrl,token});
        await db.query('UPDATE payment_service.buyer_wallet_outbox SET sent_at=now() WHERE id=$1',[row.id]);
      }catch{await db.query("UPDATE payment_service.buyer_wallet_outbox SET attempts=attempts+1,next_attempt_at=now()+interval '1 minute' WHERE id=$1",[row.id]);}
      return true;
    });
  }
}
