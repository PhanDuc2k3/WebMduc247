// Reports presence only. Never prints any credential value.
import {BuyerWalletService} from '../services/payment-service/src/buyer-wallet.service.js';
import {VnpayWalletTopups} from '../services/payment-service/src/vnpay-wallet-topups.js';
const database=new URL(process.env.IDENTITY_DATABASE_URL||process.env.PAYMENT_DATABASE_URL||'');database.pathname='/buyer_wallet_vnpay_sandbox';
const env={...process.env,NODE_ENV:'development',BUYER_WALLET_DEMO_MODE:'false',BUYER_WALLET_VNPAY_SANDBOX_ENABLED:'true',PAYMENT_DATABASE_URL:database.href};
const wallet=new BuyerWalletService({pool:{}},env),vnpay=new VnpayWalletTopups(wallet,env);
for(const key of ['VNPAY_TMN_CODE','VNPAY_SECURE_SECRET','VNPAY_WALLET_IPN_URL'])console.log(key+': '+(env[key]?'configured':'MISSING'));
console.log('Sandbox API: sandbox.vnpayment.vn only');
console.log('Database: buyer_wallet_vnpay_sandbox');
console.log('Withdrawals: PAUSED');
console.log('Ready: '+(vnpay.enabled?'YES':'NO - add test keys and a public HTTPS IPN URL'));
if(!vnpay.enabled)process.exitCode=2;
