import {OrderError} from './service.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class WalletClaimService{
  constructor(order){this.order=order;this.pool=order.pool;}
  async list(){return {groups:(await this.pool.query(`SELECT id,buyer_id FROM order_service.order_groups
    WHERE status='WALLET_PROCESSING' ORDER BY wallet_claimed_at,id LIMIT 20`)).rows.map(r=>({id:r.id,buyerId:r.buyer_id}))};}
  async claim(input,release=false){
    if(!uuid.test(String(input?.groupId))||!uuid.test(String(input.buyerId)))throw new OrderError(400,'INVALID_WALLET_CLAIM','Yêu cầu thanh toán ví không hợp lệ.');
    return this.order.transaction(async db=>{
      const row=(await db.query('SELECT * FROM order_service.order_groups WHERE id=$1 AND buyer_id=$2 FOR UPDATE',[input.groupId,input.buyerId])).rows[0];
      if(!row||row.payment_method!=='WALLET')throw new OrderError(404,'ORDER_NOT_FOUND','Không tìm thấy đơn thanh toán bằng ví.');
      if(release){
        if(row.status==='WALLET_PROCESSING'&&row.payment_status==='UNPAID')await db.query("UPDATE order_service.order_groups SET status='PENDING_PAYMENT',wallet_claimed_at=NULL,updated_at=now() WHERE id=$1",[row.id]);
        return {released:true};
      }
      if(!['PENDING_PAYMENT','WALLET_PROCESSING'].includes(row.status)||row.payment_status!=='UNPAID')
        throw new OrderError(409,'ORDER_NOT_PAYABLE','Đơn không còn chờ thanh toán.');
      const invalid=(await db.query("SELECT 1 FROM order_service.orders WHERE group_id=$1 AND status<>'PENDING_PAYMENT' LIMIT 1",[row.id])).rowCount;
      if(invalid)throw new OrderError(409,'ORDER_NOT_PAYABLE','Trạng thái đơn không cho phép thanh toán.');
      await db.query("UPDATE order_service.order_groups SET status='WALLET_PROCESSING',wallet_claimed_at=coalesce(wallet_claimed_at,now()),updated_at=now() WHERE id=$1",[row.id]);
      return {groupId:row.id,buyerId:row.buyer_id,amountMinor:Number(row.grand_total_minor),currency:row.currency};
    });
  }
}
