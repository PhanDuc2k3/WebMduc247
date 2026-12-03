import {OrderError} from './service.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const valid=id=>{if(!uuid.test(String(id)))throw new OrderError(400,'INVALID_ID','Mã không hợp lệ.');};

export class SellerSettlementContext {
  constructor(lifecycle){this.lifecycle=lifecycle;this.pool=lifecycle.pool;}
  async store(storeId,userId){
    valid(storeId);
    const profile=await this.lifecycle.order.inventory(`/stores/${storeId}/aftersales-status`);
    if(userId){valid(userId);
      const member=await this.lifecycle.membership(storeId,userId);
      if(member.role!=='owner'||profile.ownerId!==userId)
        throw new OrderError(403,'STORE_OWNER_REQUIRED','Chỉ chủ cửa hàng được xem và yêu cầu thanh toán.');
    }
    const holds=(await this.pool.query(`SELECT EXISTS(
      SELECT 1 FROM order_service.return_requests WHERE store_id=$1
        AND reservation_released_at IS NULL AND refund_confirmed_at IS NULL
      UNION ALL SELECT 1 FROM order_service.admin_cases c JOIN order_service.orders o ON o.id=c.shop_order_id
        WHERE o.store_id=$1 AND c.workflow_status NOT IN ('RESOLVED','CLOSED')
    ) AS blocked`,[storeId])).rows[0];
    return {storeId,ownerId:profile.ownerId,blocked:profile.platformSuspended||holds.blocked};
  }
  async group(groupId){
    valid(groupId);
    const group=await this.lifecycle.paymentGroup(groupId);
    const rows=(await this.pool.query(`SELECT o.id,o.shipping_estimate_minor,
      d.delivered_at+(p.window_days*interval '1 day') AS eligible_at,
      (o.status IN ('DELIVERED','COMPLETED') AND d.delivered_at IS NOT NULL AND p.id IS NOT NULL
        AND now()>d.delivered_at+(p.window_days*interval '1 day')
        AND NOT EXISTS(SELECT 1 FROM order_service.return_requests r WHERE r.shop_order_id=o.id
          AND r.reservation_released_at IS NULL AND r.refund_confirmed_at IS NULL)
        AND NOT EXISTS(SELECT 1 FROM order_service.admin_cases c WHERE c.shop_order_id=o.id
          AND c.workflow_status NOT IN ('RESOLVED','CLOSED'))) AS eligible
      FROM order_service.orders o
      LEFT JOIN LATERAL (SELECT min(occurred_at) AS delivered_at FROM order_service.order_status_history
        WHERE shop_order_id=o.id AND to_status='DELIVERED') d ON true
      LEFT JOIN LATERAL (SELECT id,window_days FROM order_service.return_policies WHERE effective_at<=d.delivered_at
        ORDER BY effective_at DESC LIMIT 1) p ON true
      WHERE o.group_id=$1`,[groupId])).rows;
    const returns=(await this.pool.query(`SELECT r.id,r.shop_order_id,r.eligible_refund_minor,r.shipping_refund_minor
      FROM order_service.return_requests r JOIN order_service.orders o ON o.id=r.shop_order_id WHERE o.group_id=$1`,[groupId])).rows;
    return {...group,orders:group.orders.map(shop=>{
      const row=rows.find(r=>r.id===shop.id);
      if(!row)throw new OrderError(503,'SETTLEMENT_CONTEXT_MISSING','Thiếu dữ liệu đối soát.');
      return {...shop,shippingMinor:Number(row.shipping_estimate_minor),eligible:row.eligible===true,eligibleAt:row.eligible_at,
        returns:returns.filter(r=>r.shop_order_id===shop.id).map(r=>({id:r.id,amountMinor:Number(r.eligible_refund_minor),shippingRefundMinor:Number(r.shipping_refund_minor)}))};
    })};
  }
}
