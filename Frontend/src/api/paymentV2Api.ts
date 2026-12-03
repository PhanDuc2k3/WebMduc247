import { authorizedRequest } from "./identityApi";
const base=import.meta.env.VITE_PAYMENT_API_URL||"http://localhost:5104";
const request=<T>(path:string,options:{ method?:string;body?:unknown }={})=>
  authorizedRequest<T>(`${base}/api/v2${path}`,options);
export type PaymentMethod="COD"|"VNPAY"|"VIETQR"|"WALLET";
export type PaymentIntent={
  id:string;orderGroupId:string;method:PaymentMethod;provider:string;
  amountMinor:number;currency:"VND";status:string;checkoutUrl:string|null;
  qrData:string|null;expiresAt:string|null;needsReview:boolean;createdAt:string;
};
export type RefundV2={ id:string;shopOrderId:string;amountMinor:number;currency:"VND";
  status:"INITIATED"|"PENDING"|"SUCCEEDED"|"FAILED";reason:string;createdAt:string };
export type OrderPaymentsV2={ orderGroupId:string;paymentMethod:PaymentMethod;
  orderPaymentStatus:string;intents:PaymentIntent[];refunds:RefundV2[] };
export const paymentV2Api={
  completeDemo:(id:string,outcome:'success'|'cancel')=>request<{intent:PaymentIntent;idempotent:boolean}>(`/payments/demo/${id}/complete`,{method:'POST',body:{outcome}}),
  methods:()=>request<{ methods:Array<{ code:PaymentMethod;name:string;available:boolean }> }>("/payments/methods"),
  create:(orderGroupId:string,method:"VNPAY"|"VIETQR",idempotencyKey:string)=>
    request<{ intent:PaymentIntent }>("/payments/intents",{ method:"POST",
      body:{ orderGroupId,method,idempotencyKey } }),
  intent:(id:string)=>request<{ intent:PaymentIntent;refunds:RefundV2[] }>(`/payments/intents/${id}`),
  order:(groupId:string)=>request<OrderPaymentsV2>(`/orders/${groupId}/payments`),
};
