export function vnpayDemoEnabled(env=process.env,service='PAYMENT'){
  if(env.VNPAY_DEMO_MODE!=='true')return false;
  if(!['development','test'].includes(env.NODE_ENV))throw Error('VNPay demo requires development or test');
  if(env.BUYER_WALLET_DEMO_MODE==='true'||env.BUYER_WALLET_VNPAY_SANDBOX_ENABLED==='true')throw Error('Select only one payment demo profile');
  const expected=env.NODE_ENV==='test'?'buyer_wallet_vnpay_demo_test':'buyer_wallet_vnpay_demo';
  let db;try{db=new URL(env[service+'_DATABASE_URL']||env.IDENTITY_DATABASE_URL);}catch{throw Error('VNPay demo database is missing');}
  if(db.pathname!=='/'+expected||!['localhost','127.0.0.1','[::1]','identity-db'].includes(db.hostname))throw Error('VNPay demo requires its dedicated local database');
  if(['VNPAY_TMN_CODE','VNPAY_SECURE_SECRET','VIETQR_CLIENT_ID','VIETQR_API_KEY'].some(k=>env[k]))throw Error('Disable real provider credentials in VNPay demo');
  return true;
}
