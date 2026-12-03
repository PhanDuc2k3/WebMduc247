import {authorizedRequest} from './identityApi';
import type {PaymentIntent} from './paymentV2Api';
const base=import.meta.env.VITE_PAYMENT_API_URL||'http://localhost:5104';
const request=<T>(path:string,options:{method?:string;body?:unknown}={})=>authorizedRequest<T>(`${base}/api/v2/wallet${path}`,options);
export type BuyerWallet={availableMinor:number;withdrawalPendingMinor:number;currency:'VND';demoMode?:boolean;instantTopupsEnabled?:boolean;vnpaySandboxMode?:boolean;vnpaySandboxEnabled?:boolean;bankTopupsEnabled?:boolean;topupsEnabled:boolean;withdrawalsEnabled:boolean;paymentsEnabled:boolean};
export type WalletTopup={id:string;amountMinor:number;currency:'VND';reference:string;status:'INITIATED'|'PENDING'|'SUCCEEDED'|'FAILED';provider?:'BANK'|'VNPAY_SANDBOX';checkoutUrl?:string|null;bankCode:string|null;accountNumber:string|null;accountName:string|null;createdAt:string;verifiedAt:string|null};
export type WalletWithdrawal={id:string;amountMinor:number;currency:'VND';bankCode:string;accountMask:string;status:string;bankReference:string|null;reason:string|null;createdAt:string};
export type WalletEntry={id:string;kind:string;amountMinor:number;from:string;to:string;intentId:string|null;refundId:string|null;topupId:string|null;withdrawalId:string|null;createdAt:string};
type Page<T>={items:T[];page:number;limit:number;total:number};
export type WalletInput={requestId:string;amountMinor:number;bankCode?:string;accountNumber?:string;accountName?:string};
export const buyerWalletApi={
  summary:()=>request<BuyerWallet>(''),
  ledger:(page=1)=>request<Page<WalletEntry>>(`/ledger?page=${page}&limit=20`),
  topups:(page=1)=>request<Page<WalletTopup>>(`/topups?page=${page}&limit=20`),
  withdrawals:(page=1)=>request<Page<WalletWithdrawal>>(`/withdrawals?page=${page}&limit=20`),
  topup:(body:WalletInput)=>request<{topup:WalletTopup}>('/topups',{method:'POST',body}),
  vnpayTopup:(body:WalletInput)=>request<{topup:WalletTopup}>('/topups/vnpay',{method:'POST',body}),
  vnpayRecheck:(id:string)=>request<{topup:WalletTopup}>(`/topups/vnpay/${id}/recheck`,{method:'POST',body:{}}),
  vnpayResume:(id:string)=>request<{topup:WalletTopup}>(`/topups/vnpay/${id}/resume`,{method:'POST',body:{}}),
  withdraw:(body:WalletInput)=>request<{withdrawal:WalletWithdrawal}>('/withdrawals',{method:'POST',body}),
  cancel:(id:string)=>request<{withdrawal:WalletWithdrawal}>(`/withdrawals/${id}/cancel`,{method:'POST'}),
  pay:(orderGroupId:string)=>request<{intent:PaymentIntent;balance:{availableMinor:number;withdrawalPendingMinor:number}}>('/payments',{method:'POST',body:{orderGroupId}}),
};
