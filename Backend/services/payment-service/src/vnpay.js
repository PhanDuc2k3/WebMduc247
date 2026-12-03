import {randomUUID} from 'node:crypto';
import {VNPay} from 'vnpay';
export const transactionDate=value=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(value)).replace(/\D/g,'');
export class VnpayProvider {
  constructor(config={}){this.config=config;if(this.configured())this.client=new VNPay({tmnCode:config.tmnCode,secureSecret:config.secureSecret,vnpayHost:config.baseUrl||'https://sandbox.vnpayment.vn',testMode:config.testMode!==false,hashAlgorithm:'SHA512',enableLog:false});}
  configured(){return ['tmnCode','secureSecret','redirectUrl'].every(k=>Boolean(this.config[k]));}
  verifyIpn(payload){try{return this.client.verifyIpnCall(payload).isVerified===true;}catch{return false;}}
  normalize(p){
    const amount=Number(p.vnp_Amount)/100;
    if(p.vnp_TmnCode!==this.config.tmnCode||!/^\d+$/.test(String(p.vnp_Amount))||!Number.isSafeInteger(amount)||amount<0||!/^\d{2}$/.test(String(p.vnp_ResponseCode))||!/^\d{2}$/.test(String(p.vnp_TransactionStatus)))throw Error('VNPAY_RESPONSE_INVALID');
    const success=p.vnp_ResponseCode==='00'&&p.vnp_TransactionStatus==='00';
    if(success&&!/^[1-9]\d{0,29}$/.test(String(p.vnp_TransactionNo||'')))throw Error('VNPAY_TRANSACTION_INVALID');
    return {orderId:p.vnp_TxnRef,amount,transId:String(p.vnp_TransactionNo||''),resultCode:success?0:p.vnp_ResponseCode==='00'&&['01','05','06'].includes(p.vnp_TransactionStatus)?1000:1001};
  }
  async create(intent,details={}){
    const created=intent.created_at||new Date();
    const checkoutUrl=this.client.buildPaymentUrl({vnp_Amount:Number(intent.amount_minor),vnp_IpAddr:details.ipAddr||this.config.ipAddr||'127.0.0.1',vnp_ReturnUrl:this.config.redirectUrl,vnp_TxnRef:intent.provider_order_ref,vnp_OrderInfo:details.orderInfo||`MDUC247 ${intent.order_group_id}`,vnp_CreateDate:Number(transactionDate(created)),vnp_ExpireDate:Number(transactionDate(intent.expires_at||new Date(new Date(created).getTime()+900000))),vnp_OrderType:'other',vnp_Locale:'vn'});
    return {checkoutUrl,qrData:null};
  }
  async query(intent){
    const result=await this.client.queryDr({vnp_RequestId:randomUUID().replaceAll('-',''),vnp_IpAddr:this.config.ipAddr||'127.0.0.1',vnp_TxnRef:intent.provider_order_ref,vnp_OrderInfo:'Kiem tra thanh toan MDUC247',vnp_TransactionDate:Number(transactionDate(intent.created_at)),vnp_CreateDate:Number(transactionDate(new Date()))});
    if(!result.isVerified||result.vnp_ResponseCode!=='00'||result.vnp_TxnRef!==intent.provider_order_ref)throw Error('VNPAY_QUERY_UNVERIFIED');
    const normalized=this.normalize({...result,vnp_TmnCode:this.config.tmnCode});
    if(normalized.amount!==Number(intent.amount_minor))throw Error('VNPAY_QUERY_MISMATCH');
    return {...normalized,requestId:intent.provider_request_id};
  }
  async refund(refund,transaction,intent){
    const r=await this.client.refund({vnp_RequestId:refund.provider_refund_ref,vnp_Amount:Number(refund.amount_minor),vnp_CreateBy:'MDUC247',vnp_CreateDate:Number(transactionDate(new Date())),vnp_IpAddr:this.config.ipAddr||'127.0.0.1',vnp_OrderInfo:refund.reason,vnp_TransactionDate:Number(transactionDate(intent.created_at)),vnp_TransactionType:Number(refund.amount_minor)===Number(intent.amount_minor)?'02':'03',vnp_TxnRef:intent.provider_order_ref,vnp_TransactionNo:transaction.provider_txn_id});
    if(!r.isVerified||r.vnp_ResponseCode!=='00'||r.vnp_TmnCode!==this.config.tmnCode||r.vnp_TxnRef!==intent.provider_order_ref||Number(r.vnp_Amount)!==Number(refund.amount_minor))throw Error('VNPAY_REFUND_UNVERIFIED');
    return {resultCode:1000,transId:''};
  }
}
