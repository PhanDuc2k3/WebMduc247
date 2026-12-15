import {authorizedRequest} from './identityApi';
const base=import.meta.env.VITE_PAYMENT_API_URL||'http://localhost:5104';
const request=<T>(path:string,options:{method?:string;body?:unknown}={})=>authorizedRequest<T>(`${base}/api/v2${path}`,options);
export type SellerBalance={storeId:string;currency:'VND';pendingMinor:number;availableMinor:number;debtMinor:number;netCollectedMinor:number;
  payoutPendingMinor:number;paidOutMinor:number;blocked:boolean;payoutsEnabled:boolean;lastReconciledAt:string|null;policyDescription:string};
export type SellerPayout={id:string;storeId:string;amountMinor:number;currency:'VND';bankCode:string;accountMask:string;
  status:'REQUESTED'|'PROCESSING'|'PAID'|'FAILED'|'REJECTED'|'CANCELLED';bankReference:string|null;reason:string|null;createdAt:string;updatedAt:string};
export type SellerJournal={id:string;kind:string;shopOrderId:string|null;payoutId:string|null;from:string;to:string;
  amountMinor:number;currency:'VND';createdAt:string};
type Page<T>={items:T[];page:number;limit:number;total:number};
export type PayoutInput={requestId:string;amountMinor:number;bankCode:string;accountNumber:string;accountName:string};
export const sellerBalanceApi={
  summary:(storeId:string)=>request<SellerBalance>(`/seller/stores/${storeId}/balance`),
  payouts:(storeId:string,page=1)=>request<Page<SellerPayout>>(`/seller/stores/${storeId}/payouts?page=${page}&limit=20`),
  ledger:(storeId:string,page=1)=>request<Page<SellerJournal>>(`/seller/stores/${storeId}/ledger?page=${page}&limit=20`),
  create:(storeId:string,input:PayoutInput)=>request<{payout:SellerPayout}>(`/seller/stores/${storeId}/payouts`,{method:'POST',body:input}),
  cancel:(payoutId:string)=>request<{payout:SellerPayout}>(`/seller/payouts/${payoutId}/cancel`,{method:'POST'}),
};
