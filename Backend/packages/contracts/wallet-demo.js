// Explicit demo profiles may simulate money only in the dedicated local demo DB.
export function walletDemoEnabled(env=process.env,service='PAYMENT'){
  if(env.BUYER_WALLET_DEMO_MODE!=='true')return false;
  if(env.NODE_ENV!=='development')throw Error('Wallet demo requires NODE_ENV=development');
  let database;try{database=new URL(env[service+'_DATABASE_URL']||env.IDENTITY_DATABASE_URL);}catch{throw Error('Wallet demo database is missing');}
  if(database.pathname!=='/buyer_wallet_demo'||!['localhost','127.0.0.1','[::1]','identity-db'].includes(database.hostname))
    throw Error('Wallet demo requires the dedicated local buyer_wallet_demo database');
  if(['VNPAY_TMN_CODE','VNPAY_SECURE_SECRET','VIETQR_CLIENT_ID','VIETQR_API_KEY'].some(key=>env[key]))
    throw Error('Real payment provider credentials must be disabled in wallet demo');
  return true;
}
