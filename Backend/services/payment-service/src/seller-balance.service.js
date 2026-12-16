import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import {PaymentError} from './service.js';
import {kafkaEnabled,publishNotification} from '../../../packages/event-bus/index.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,code,message)=>new PaymentError(status,code,message);
const id=value=>{if(!uuid.test(String(value)))throw fail(400,'INVALID_ID','Mã không hợp lệ.');return value.toLowerCase();};
const money=value=>{const n=Number(value);if(!Number.isSafeInteger(n)||n<0)throw fail(503,'INVALID_SOURCE_AMOUNT','Dữ liệu tiền nguồn không hợp lệ.');return n;};
const payoutDto=row=>({id:row.id,storeId:row.store_id,amountMinor:money(row.amount_minor),currency:'VND',
  bankCode:row.bank_code,accountMask:row.account_mask,status:row.status,bankReference:row.bank_reference,
  reason:row.reason,createdAt:row.created_at,updatedAt:row.updated_at});
const paging=query=>{
  const page=Number(query.page??1),limit=Number(query.limit??20);
  if(!Number.isSafeInteger(page)||page<1||page>10000||!Number.isSafeInteger(limit)||limit<1||limit>50)
    throw fail(400,'INVALID_PAGINATION','Phân trang không hợp lệ.');
  return {page,limit,offset:(page-1)*limit};
};

export class SellerBalanceService {
  constructor(payment,{encryptionKey=process.env.SELLER_PAYOUT_ENCRYPTION_KEY||''}={}){
    this.payment=payment;this.pool=payment.pool;
    if(encryptionKey&&!/^[0-9a-f]{64}$/i.test(encryptionKey))throw Error('SELLER_PAYOUT_ENCRYPTION_KEY must be 32 bytes encoded as hex');
    this.encryptionKey=encryptionKey?Buffer.from(encryptionKey,'hex'):null;
  }
  async context(path){return this.payment.remote(new URL('/api/v2/internal/payment/'+path,this.payment.config.orderUrl),
    {headers:{'X-Order-Payment-Token':this.payment.config.orderToken}});}
  async owner(storeId,userId){return this.context(`seller-stores/${id(storeId)}?userId=${id(userId)}`);}
  async lock(db,storeId){await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['seller-balance:'+id(storeId)]);}
  async transaction(storeId,fn){return this.payment.transaction(async db=>{await this.lock(db,storeId);return fn(db);});}
  async balances(db,storeId){
    const rows=(await db.query(`SELECT account,sum(amount_minor)::text AS amount FROM payment_service.seller_postings
      WHERE store_id=$1 GROUP BY account`,[storeId])).rows;
    const amounts={PENDING:0,AVAILABLE:0,PAYOUT:0,PAID:0};
    for(const r of rows)if(r.account in amounts){const n=Number(r.amount);if(!Number.isSafeInteger(n))throw fail(503,'BALANCE_OVERFLOW','Số dư vượt giới hạn xử lý.');amounts[r.account]=n;}
    return {pendingMinor:amounts.PENDING,availableMinor:Math.max(0,amounts.AVAILABLE),
      debtMinor:Math.max(0,-amounts.AVAILABLE),payoutPendingMinor:amounts.PAYOUT,paidOutMinor:amounts.PAID};
  }
  async post(db,{storeId,key,kind,shopId=null,payoutId=null,from,to,amount}){
    if(!amount)return;
    money(amount);
    await db.query(`INSERT INTO payment_service.seller_journal
      (store_id,event_key,kind,shop_order_id,payout_id,debit_account,credit_account,amount_minor)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,[storeId,key,kind,shopId,payoutId,from,to,amount]);
  }
  async applyRefunds(db,shopId,returnSnapshots=[]){
    const rec=(await db.query('SELECT * FROM payment_service.seller_receivables WHERE shop_order_id=$1',[shopId])).rows[0];
    if(!rec)return;
    await this.lock(db,rec.store_id);
    const current=(await db.query('SELECT * FROM payment_service.seller_receivables WHERE shop_order_id=$1',[shopId])).rows[0];
    const refundRows=(await db.query(`SELECT amount_minor,seller_shipping_refund_minor,idempotency_key FROM payment_service.refunds
      WHERE shop_order_id=$1 AND status='SUCCEEDED'`,[shopId])).rows;
    const total=money(refundRows.reduce((sum,r)=>{
      const snapshot=returnSnapshots.find(s=>new RegExp('^return:'+id(s.id)+':[0-9]+$').test(r.idempotency_key)&&money(s.amountMinor)===money(r.amount_minor));
      return sum+money(r.amount_minor)-money(snapshot?snapshot.shippingRefundMinor:r.seller_shipping_refund_minor);
    },0));
    const refunded=Math.min(money(current.principal_minor),total),delta=refunded-money(current.refunded_minor);
    if(delta<0)throw fail(409,'REFUND_SOURCE_CHANGED','Dữ liệu hoàn tiền không còn khớp sổ.');
    if(delta){
      await this.post(db,{storeId:current.store_id,key:`refund:${shopId}:${refunded}`,kind:'REFUND',shopId,
        from:current.released?'AVAILABLE':'PENDING',to:'CLEARING',amount:delta});
      await db.query('UPDATE payment_service.seller_receivables SET refunded_minor=$2 WHERE shop_order_id=$1',[shopId,refunded]);
    }
  }
  async syncGroup(groupId){
    const group=await this.context('seller-groups/'+id(groupId));
    const intents=(await this.pool.query(`SELECT i.* FROM payment_service.payment_intents i
      WHERE i.order_group_id=$1 AND i.review_required=false AND EXISTS(SELECT 1 FROM payment_service.payment_transactions t
        WHERE t.intent_id=i.id AND t.status='SUCCEEDED')`,[groupId])).rows;
    for(const intent of intents){
      if(group.currency!=='VND'||intent.currency!=='VND'||intent.method!==group.paymentMethod)throw fail(409,'SOURCE_MISMATCH','Nguồn thanh toán không khớp đơn hàng.');
      if(intent.method!=='COD'){
        const invalidCurrency=(await this.pool.query("SELECT 1 FROM payment_service.payment_transactions WHERE intent_id=$1 AND status='SUCCEEDED' AND currency<>'VND' LIMIT 1",[intent.id])).rowCount;
        if(invalidCurrency)throw fail(409,'SOURCE_MISMATCH','Tiền tệ giao dịch không khớp.');
        const captured=money((await this.pool.query(`SELECT coalesce(sum(amount_minor),0)::text AS amount
          FROM payment_service.payment_transactions WHERE intent_id=$1 AND status='SUCCEEDED'`,[intent.id])).rows[0].amount);
        const allocated=group.orders.reduce((sum,shop)=>sum+money(shop.amountMinor),0);
        if(captured!==money(intent.amount_minor)||allocated!==captured)throw fail(409,'SOURCE_MISMATCH','Tổng tiền thu không khớp phân bổ đơn.');
      }
      for(const shop of group.orders){
        if(intent.method==='COD'){
          const collection=(await this.pool.query(`SELECT c.amount_minor FROM payment_service.cod_collections c
            JOIN payment_service.payment_transactions t ON t.id=c.transaction_id AND t.intent_id=c.intent_id
              AND t.status='SUCCEEDED' AND t.currency='VND' AND t.amount_minor=c.amount_minor
            WHERE c.shop_order_id=$1 AND c.intent_id=$2`,[shop.id,intent.id])).rows[0];
          if(!collection)continue;
          if(money(collection.amount_minor)!==money(shop.amountMinor))throw fail(409,'SOURCE_MISMATCH','Thu hộ không khớp.');
        }
        const principal=money(shop.amountMinor)-money(shop.shippingMinor);
        if(principal<0)throw fail(409,'SOURCE_MISMATCH','Phí vận chuyển vượt giá trị đơn.');
        await this.transaction(shop.storeId,async db=>{
          let rec=(await db.query('SELECT * FROM payment_service.seller_receivables WHERE shop_order_id=$1',[shop.id])).rows[0];
          if(!rec){
            rec=(await db.query(`INSERT INTO payment_service.seller_receivables
              (shop_order_id,store_id,intent_id,principal_minor,eligible_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
              [shop.id,shop.storeId,intent.id,principal,shop.eligibleAt])).rows[0];
            await this.post(db,{storeId:shop.storeId,key:'capture:'+shop.id,kind:'CAPTURE',shopId:shop.id,from:'CLEARING',to:'PENDING',amount:principal});
          }else if(rec.store_id!==shop.storeId||rec.intent_id!==intent.id||money(rec.principal_minor)!==principal)
            throw fail(409,'SOURCE_MISMATCH','Chứng từ thu tiền khác với dữ liệu đã ghi sổ.');
          // Read historical shipping splits without locking provider refund rows while holding the store lock.
          await this.applyRefunds(db,shop.id,shop.returns||[]);
          const pending=(await db.query(`SELECT 1 FROM payment_service.refunds WHERE shop_order_id=$1
            AND status IN ('INITIATED','PENDING') LIMIT 1`,[shop.id])).rowCount;
          if(!rec.released&&shop.eligible===true&&!pending){
            const store=await this.context('seller-stores/'+shop.storeId);
            if(!store.blocked){
              rec=(await db.query('SELECT * FROM payment_service.seller_receivables WHERE shop_order_id=$1',[shop.id])).rows[0];
              await this.post(db,{storeId:shop.storeId,key:'release:'+shop.id,kind:'RELEASE',shopId:shop.id,
                from:'PENDING',to:'AVAILABLE',amount:money(rec.principal_minor)-money(rec.refunded_minor)});
              await db.query('UPDATE payment_service.seller_receivables SET released=true WHERE shop_order_id=$1',[shop.id]);
            }
          }
          await db.query('UPDATE payment_service.seller_receivables SET checked_at=now(),eligible_at=$2 WHERE shop_order_id=$1',[shop.id,shop.eligibleAt]);
        });
      }
    }
    await this.pool.query('UPDATE payment_service.payment_intents SET seller_checked_at=now() WHERE order_group_id=$1',[groupId]);
  }
  async reconcileOne(){
    const row=(await this.pool.query(`SELECT i.order_group_id FROM payment_service.payment_intents i
      WHERE EXISTS(SELECT 1 FROM payment_service.payment_transactions t WHERE t.intent_id=i.id AND t.status='SUCCEEDED')
        AND (i.seller_checked_at IS NULL OR i.seller_checked_at<now()-interval '1 minute')
      ORDER BY i.seller_checked_at NULLS FIRST,i.id LIMIT 1`)).rows[0];
    if(!row)return false;
    try{await this.syncGroup(row.order_group_id);}catch(error){
      // Back off an unavailable group so other shops can still reconcile.
      await this.pool.query('UPDATE payment_service.payment_intents SET seller_checked_at=now() WHERE order_group_id=$1',[row.order_group_id]);
      throw error;
    }
    return true;
  }
  async pendingRefund(db,storeId){return (await db.query(`SELECT 1 FROM payment_service.refunds r
    JOIN payment_service.seller_receivables s ON s.shop_order_id=r.shop_order_id
    WHERE s.store_id=$1 AND r.status IN ('INITIATED','PENDING')
    UNION ALL SELECT 1 FROM payment_service.seller_receivables s JOIN payment_service.payment_intents i ON i.id=s.intent_id
    WHERE s.store_id=$1 AND i.review_required=true LIMIT 1`,[storeId])).rowCount>0;}
  async summary(userId,storeId){
    const ctx=await this.owner(storeId,userId);
    return this.transaction(storeId,async db=>{
      const balance=await this.balances(db,storeId);
      const totals=(await db.query(`SELECT max(checked_at) AS checked_at,
        coalesce(sum(principal_minor - refunded_minor), 0) AS net_collected_minor
        FROM payment_service.seller_receivables WHERE store_id=$1`,[storeId])).rows[0];
      const blocked=ctx.blocked||await this.pendingRefund(db,storeId)||balance.debtMinor>0;
      return {storeId,currency:'VND',...balance,blocked,payoutsEnabled:Boolean(this.encryptionKey),
        lastReconciledAt:totals.checked_at,netCollectedMinor:money(totals.net_collected_minor),
        policy:'SELLER_PRINCIPAL_V1',policyDescription:'Tiền hàng đã thu, không gồm phí vận chuyển; trừ hoàn tiền trước khi thanh toán. Chỉ khả dụng sau hạn trả hàng và khi không còn hồ sơ cần xử lý.'};
    });
  }
  async list(userId,storeId,kind,query={}){
    await this.owner(storeId,userId);const {page,limit,offset}=paging(query);
    const table=kind==='payouts'?'seller_payouts':'seller_journal';
    // One snapshot prevents count and items from coming from different commits.
    return this.transaction(storeId,async db=>{
      const total=Number((await db.query(`SELECT count(*)::text AS total FROM payment_service.${table} WHERE store_id=$1`,[storeId])).rows[0].total);
      const rows=(await db.query(`SELECT * FROM payment_service.${table} WHERE store_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`,[storeId,limit,offset])).rows;
      return {page,limit,total,items:kind==='payouts'?rows.map(payoutDto):rows.map(r=>({id:String(r.id),kind:r.kind,shopOrderId:r.shop_order_id,
        payoutId:r.payout_id,from:r.debit_account,to:r.credit_account,amountMinor:money(r.amount_minor),currency:'VND',createdAt:r.created_at}))};
    });
  }
  crypt(data,storeId,decrypt=false){
    if(!this.encryptionKey)throw fail(503,'PAYOUT_NOT_CONFIGURED','Thanh toán ngân hàng chưa được cấu hình.');
    if(decrypt){
      const [iv,tag,body]=data.split('.').map(v=>Buffer.from(v,'base64url'));
      const cipher=createDecipheriv('aes-256-gcm',this.encryptionKey,iv);cipher.setAAD(Buffer.from(storeId));cipher.setAuthTag(tag);
      return JSON.parse(Buffer.concat([cipher.update(body),cipher.final()]).toString('utf8'));
    }
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.encryptionKey,iv);cipher.setAAD(Buffer.from(storeId));
    const body=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);
    return [iv,cipher.getAuthTag(),body].map(v=>v.toString('base64url')).join('.');
  }
  async event(db,row,type){await db.query(`INSERT INTO payment_service.seller_notification_outbox(event_type,store_id,payout_id)
    VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,[type,row.store_id,row.id]);}
  async request(userId,storeId,input){
    storeId=id(storeId);userId=id(userId);
    if(!input||!Number.isSafeInteger(input.amountMinor)||input.amountMinor<=0||!uuid.test(String(input.requestId))||
      typeof input.bankCode!=='string'||!/^\d{6}$/.test(input.bankCode)||typeof input.accountNumber!=='string'||!/^\d{6,34}$/.test(input.accountNumber)||
      typeof input.accountName!=='string'||input.accountName.trim().length<2||input.accountName.length>120||/[\x00-\x1f<>]/.test(input.accountName))
      throw fail(400,'INVALID_PAYOUT','Nhập số tiền nguyên VND, mã BIN ngân hàng (6 số), số tài khoản và tên chủ tài khoản hợp lệ.');
    const bank={bankCode:input.bankCode,accountNumber:input.accountNumber,accountName:input.accountName.trim()};
    const ciphertext=this.crypt(bank,storeId);
    const hash=createHmac('sha256',this.encryptionKey).update(JSON.stringify({userId,amount:input.amountMinor,...bank})).digest('hex');
    await this.owner(storeId,userId);
    return this.transaction(storeId,async db=>{
      const prior=(await db.query('SELECT * FROM payment_service.seller_payouts WHERE store_id=$1 AND request_id=$2',[storeId,input.requestId])).rows[0];
      if(prior){if(prior.request_hash!==hash)throw fail(409,'IDEMPOTENCY_CONFLICT','Mã yêu cầu đã dùng cho nội dung khác.');return {payout:payoutDto(prior),idempotent:true};}
      const ctx=await this.owner(storeId,userId),balance=await this.balances(db,storeId);
      if(ctx.blocked||await this.pendingRefund(db,storeId)||balance.debtMinor>0)throw fail(409,'PAYOUT_BLOCKED','Có hoàn tiền, hồ sơ đang xử lý hoặc công nợ cần đối soát.');
      if(balance.availableMinor<input.amountMinor)throw fail(409,'INSUFFICIENT_BALANCE','Số tiền vượt số dư khả dụng.');
      const row=(await db.query(`INSERT INTO payment_service.seller_payouts
        (store_id,requested_by,request_id,request_hash,amount_minor,bank_ciphertext,bank_code,account_mask)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[storeId,userId,input.requestId,hash,input.amountMinor,ciphertext,bank.bankCode,'••••'+bank.accountNumber.slice(-4)])).rows[0];
      await this.post(db,{storeId,key:'payout-request:'+row.id,kind:'PAYOUT_REQUEST',payoutId:row.id,from:'AVAILABLE',to:'PAYOUT',amount:input.amountMinor});
      await this.event(db,row,'SellerPayoutRequested.v1');return {payout:payoutDto(row)};
    });
  }
  async transition(payoutId,action,input={},userId=null){
    id(payoutId);
    const record=(await this.pool.query('SELECT * FROM payment_service.seller_payouts WHERE id=$1',[payoutId])).rows[0];
    if(!record)throw fail(404,'PAYOUT_NOT_FOUND','Không tìm thấy yêu cầu thanh toán.');
    if(userId)await this.owner(record.store_id,userId);
    return this.transaction(record.store_id,async db=>{
      const row=(await db.query('SELECT * FROM payment_service.seller_payouts WHERE id=$1 FOR UPDATE',[payoutId])).rows[0];
      const amount=money(row.amount_minor),storeId=row.store_id;
      if(action==='cancel'||action==='reject'){
        const next=action==='cancel'?'CANCELLED':'REJECTED';
        if(row.status===next)return {payout:payoutDto(row),idempotent:true};
        if(row.status!=='REQUESTED')throw fail(409,'PAYOUT_STATE_CONFLICT','Chỉ hủy hoặc từ chối khi yêu cầu chưa được ngân hàng xử lý.');
        if(action==='reject'&&(typeof input.reason!=='string'||input.reason.trim().length<8||input.reason.length>500))throw fail(400,'REASON_REQUIRED','Nhập lý do từ 8 đến 500 ký tự.');
        await this.post(db,{storeId,key:`payout-${action}:${row.id}`,kind:action==='cancel'?'PAYOUT_CANCEL':'PAYOUT_REJECT',payoutId:row.id,from:'PAYOUT',to:'AVAILABLE',amount});
        const updated=(await db.query('UPDATE payment_service.seller_payouts SET status=$2,reason=$3,updated_at=now() WHERE id=$1 RETURNING *',[payoutId,next,action==='reject'?input.reason.trim():null])).rows[0];
        await this.event(db,updated,'SellerPayoutUpdated.v1');return {payout:payoutDto(updated)};
      }
      if(action==='process'){
        if(!['REQUESTED','PROCESSING'].includes(row.status))throw fail(409,'PAYOUT_STATE_CONFLICT','Yêu cầu không thể đưa vào xử lý.');
        if(row.status==='REQUESTED'){
          const ctx=await this.context('seller-stores/'+storeId),balance=await this.balances(db,storeId);
          if(ctx.blocked||balance.debtMinor>0||await this.pendingRefund(db,storeId))throw fail(409,'PAYOUT_BLOCKED','Cần xử lý nghĩa vụ hoàn tiền trước khi chuyển ngân hàng.');
          await db.query("UPDATE payment_service.seller_payouts SET status='PROCESSING',updated_at=now() WHERE id=$1",[payoutId]);
        }
        return {payout:{...payoutDto(row),status:'PROCESSING'},bank:this.crypt(row.bank_ciphertext,storeId,true),bankIdempotencyKey:row.id};
      }
      if(action==='settle'||action==='fail'){
        const succeeded=action==='settle',next=succeeded?'PAID':'FAILED';
        const bank=this.crypt(row.bank_ciphertext,storeId,true);
        if(input.amountMinor!==amount||input.currency!=='VND'||typeof input.bankReference!=='string'||!/^[\w:-]{8,120}$/.test(input.bankReference))
          throw fail(409,'SETTLEMENT_MISMATCH','Chứng từ ngân hàng không khớp số tiền, tiền tệ hoặc mã giao dịch.');
        if(input.bankCode!==bank.bankCode||input.accountNumber!==bank.accountNumber||input.result!==(succeeded?'SUCCEEDED':'FAILED'))
          throw fail(409,'SETTLEMENT_MISMATCH','Chứng từ chưa xác nhận chuyển thành công đến đúng tài khoản.');
        if(row.status===next){
          if(row.bank_reference!==input.bankReference)throw fail(409,'SETTLEMENT_CONFLICT','Mã giao dịch không khớp lần xác nhận trước.');
          return {payout:payoutDto(row),idempotent:true};
        }
        if(row.status!=='PROCESSING')throw fail(409,'PAYOUT_STATE_CONFLICT','Yêu cầu chưa được đưa vào xử lý ngân hàng.');
        if(!succeeded&&(typeof input.reason!=='string'||input.reason.trim().length<8||input.reason.length>500))throw fail(400,'REASON_REQUIRED','Nhập lý do ngân hàng xác nhận thất bại.');
        const updated=(await db.query("UPDATE payment_service.seller_payouts SET status=$2,bank_reference=$3,reason=$4,updated_at=now() WHERE id=$1 RETURNING *",[payoutId,next,input.bankReference,succeeded?null:input.reason.trim()])).rows[0];
        await this.post(db,{storeId,key:`payout-${next}:${row.id}`,kind:succeeded?'PAYOUT_PAID':'PAYOUT_FAIL',payoutId:row.id,from:'PAYOUT',to:succeeded?'PAID':'AVAILABLE',amount});
        await this.event(db,updated,succeeded?'SellerPayoutPaid.v1':'SellerPayoutUpdated.v1');return {payout:payoutDto(updated)};
      }
      throw fail(400,'INVALID_ACTION','Thao tác không hợp lệ.');
    }).catch(error=>{if(error.code==='23505')throw fail(409,'SETTLEMENT_CONFLICT','Mã giao dịch ngân hàng đã được sử dụng.');throw error;});
  }
  async publishNotification(webhookUrl,token){
    if(!kafkaEnabled()&&(!webhookUrl||!token))return false;
    return this.payment.transaction(async db=>{
      const row=(await db.query(`SELECT * FROM payment_service.seller_notification_outbox
        WHERE sent_at IS NULL AND next_attempt_at<=now() ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
      if(!row)return false;
      try{
        await publishNotification('payment',(this.payment.config.eventNamespace||'')+'seller:'+row.id,{type:row.event_type,aggregateId:row.payout_id,
          payload:{storeId:row.store_id,payoutId:row.payout_id}},{webhookUrl,token});
        await db.query('UPDATE payment_service.seller_notification_outbox SET sent_at=now() WHERE id=$1',[row.id]);
      }catch{
        await db.query(`UPDATE payment_service.seller_notification_outbox SET attempts=attempts+1,
          next_attempt_at=now()+interval '1 minute' WHERE id=$1`,[row.id]);
      }
      return true;
    });
  }
}
