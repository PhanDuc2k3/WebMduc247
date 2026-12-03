export function walletVnpaySandboxEnabled(env=process.env,service='PAYMENT'){
  if(env.BUYER_WALLET_VNPAY_SANDBOX_ENABLED!=='true')return false;
  if(!['development','test'].includes(env.NODE_ENV)||env.BUYER_WALLET_DEMO_MODE==='true')throw Error('VNPay wallet sandbox requires development/test and local auto-demo must be off');
  let db;try{db=new URL(env[service+'_DATABASE_URL']||env.IDENTITY_DATABASE_URL);}catch{throw Error('VNPay wallet sandbox database is missing');}
  const expected=env.NODE_ENV==='test'?'buyer_wallet_vnpay_sandbox_test':'buyer_wallet_vnpay_sandbox';
  if(db.pathname!=='/'+expected||!['localhost','127.0.0.1','[::1]','identity-db'].includes(db.hostname))throw Error('VNPay wallet sandbox requires its separate local database');
  let api;try{api=new URL(env.VNPAY_API_BASE_URL||'https://sandbox.vnpayment.vn');}catch{throw Error('Invalid VNPay sandbox API URL');}
  if(api.origin!=='https://sandbox.vnpayment.vn'||api.username||api.password||api.pathname!=='/')throw Error('VNPay wallet sandbox accepts only https://sandbox.vnpayment.vn');
  return true;
}
