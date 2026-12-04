import http from 'node:http';
import { withOpenApi } from '../../../packages/openapi/index.js';
import { kafkaEnabled, closeEventPublisher } from '../../../packages/event-bus/index.js';
import pg from 'pg';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { PaymentError, PaymentService } from './service.js';
import {SellerBalanceService} from './seller-balance.service.js';
import {BuyerWalletService} from './buyer-wallet.service.js';
import {BuyerWalletDemoAdapter} from './buyer-wallet-demo.js';
import {VnpayWalletTopups} from './vnpay-wallet-topups.js';
import {PaymentDashboardService} from './admin-dashboard.service.js';
import {PaymentAdminOperations} from './admin-operations.service.js';
import {PlatformAdminError} from '../../../packages/contracts/platform-admin.js';
import {vnpayDemoEnabled} from '../../../packages/contracts/vnpay-demo.js';

const port=Number(process.env.PAYMENT_PORT||5104);
const databaseUrl=process.env.PAYMENT_DATABASE_URL||process.env.IDENTITY_DATABASE_URL;
const frontendOrigin=process.env.FRONTEND_ORIGIN||'http://localhost:5173';
const internalToken=process.env.PAYMENT_INTERNAL_TOKEN||'';
const settlementToken=process.env.PAYMENT_SETTLEMENT_TOKEN||'';
const notificationWebhookUrl=process.env.PAYMENT_NOTIFICATION_WEBHOOK_URL||'';
const notificationWebhookToken=process.env.NOTIFICATION_PAYMENT_TOKEN||'';
const publicUrl=process.env.PAYMENT_PUBLIC_URL||`http://127.0.0.1:${port}`;
if (!databaseUrl || !process.env.ORDER_PAYMENT_TOKEN) throw new Error('PAYMENT_DATABASE_URL and ORDER_PAYMENT_TOKEN are required');
if (process.env.NODE_ENV==='production' && (!internalToken || !publicUrl.startsWith('https://')))
  throw new Error('Production payment internal token and HTTPS public URL are required');
const config={
  vnpayDemo:vnpayDemoEnabled(),frontendOrigin,
  identityUrl:process.env.PAYMENT_IDENTITY_URL||'http://127.0.0.1:5101',
  orderUrl:process.env.PAYMENT_ORDER_URL||'http://127.0.0.1:5103',
  orderToken:process.env.ORDER_PAYMENT_TOKEN,
  vnpay:{
    baseUrl:process.env.VNPAY_API_BASE_URL||'https://sandbox.vnpayment.vn',
    tmnCode:process.env.VNPAY_TMN_CODE||'',secureSecret:process.env.VNPAY_SECURE_SECRET||'',
    testMode:process.env.NODE_ENV!=='production',ipAddr:process.env.VNPAY_IP_ADDR||'127.0.0.1',
    ipnUrl:process.env.VNPAY_IPN_URL||new URL('/api/v2/payments/webhooks/vnpay',publicUrl).href,
    redirectUrl:process.env.VNPAY_REDIRECT_URL||`${frontendOrigin}/payments/return`,
  },
  vietqr:{
    baseUrl:process.env.VIETQR_API_BASE_URL||'https://api.vietqr.io',
    clientId:process.env.VIETQR_CLIENT_ID||'',apiKey:process.env.VIETQR_API_KEY||'',
    webhookToken:process.env.VIETQR_WEBHOOK_TOKEN||'',
    returnUrl:process.env.VIETQR_RETURN_URL||`${frontendOrigin}/payments/return`,
  },
};
if (process.env.NODE_ENV==='production' && [config.vnpay.baseUrl,config.vnpay.ipnUrl,
  config.vnpay.redirectUrl,config.vietqr.baseUrl].some(url=>!url.startsWith('https://')))
  throw new Error('Production payment provider URLs must use HTTPS');
if (process.env.NODE_ENV==='production' && config.vnpay.tmnCode &&
  (!process.env.VNPAY_API_BASE_URL || /sandbox/i.test(config.vnpay.baseUrl)))
  throw new Error('Production VNPay API base URL must be explicitly configured to the live endpoint');
if (process.env.NODE_ENV==='production' && config.vietqr.clientId && !settlementToken)
  throw new Error('PAYMENT_SETTLEMENT_TOKEN is required for production VietQR refunds');
const pool=new pg.Pool({ connectionString:databaseUrl });
const service=new PaymentService(pool,config);
const sellerBalances=new SellerBalanceService(service);
if(process.env.NODE_ENV==='production'&&sellerBalances.encryptionKey&&!settlementToken)
  throw new Error('PAYMENT_SETTLEMENT_TOKEN is required for seller bank payouts');
service.sellerBalances=sellerBalances;
const buyerWallets=new BuyerWalletService(service);
service.buyerWallets=buyerWallets;
service.config.eventNamespace=config.vnpayDemo?'vnpay-demo:':buyerWallets.demoMode?'wallet-demo:':buyerWallets.vnpaySandboxMode?'vnpay-sandbox:':'';
if(config.vnpayDemo){sellerBalances.encryptionKey=null;console.log('VNPAY DEMO: local simulated payments; no gateway or real transfers');}
const vnpayTopups=new VnpayWalletTopups(buyerWallets);
buyerWallets.vnpayTopups=vnpayTopups;
const demoAdapter=buyerWallets.demoMode?new BuyerWalletDemoAdapter(buyerWallets):null;
if(demoAdapter){sellerBalances.encryptionKey=null;console.log('WALLET DEMO: simulated funds only; separate buyer_wallet_demo database');}
if(buyerWallets.vnpaySandboxMode){sellerBalances.encryptionKey=null;console.log('VNPAY WALLET SANDBOX: '+(vnpayTopups.enabled?'ready for provider IPN':'waiting for test keys/public HTTPS IPN')+'; withdrawals paused');}
if(process.env.NODE_ENV==='production'&&(buyerWallets.topupsEnabled||buyerWallets.withdrawalsEnabled)&&!settlementToken)
  throw new Error('PAYMENT_SETTLEMENT_TOKEN is required for buyer wallet bank transfers');
const send=(res,status,data)=>{ res.writeHead(status,{ 'Content-Type':'application/json; charset=utf-8',
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff' }); res.end(JSON.stringify(data)); };
const secretValid=(actual,expected)=>{
  const a=Buffer.from(String(actual||'')),b=Buffer.from(String(expected||''));
  return b.length>0 && a.length===b.length && timingSafeEqual(a,b);
};
async function body(req) {
  if (!String(req.headers['content-type']||'').startsWith('application/json'))
    throw new PaymentError(415,'CONTENT_TYPE_REQUIRED','Yêu cầu JSON.');
  const chunks=[];let size=0;
  for await (const chunk of req) {
    size+=chunk.length;
    if (size>32768) throw new PaymentError(413,'BODY_TOO_LARGE','Dữ liệu quá lớn.');
    chunks.push(chunk);
  }
  try {
    const raw=Buffer.concat(chunks).toString('utf8');
    const lossless=raw.replace(/"(transId|refundTransId)"\s*:\s*(\d+)/g,'"$1":"$2"');
    const result=JSON.parse(lossless||'{}');
    if (result && typeof result==='object' && !Array.isArray(result)) return result;
  } catch {}
  throw new PaymentError(400,'INVALID_JSON','JSON không hợp lệ.');
}
export function createHandler(payment=service) {
  const seller=payment.sellerBalances||new SellerBalanceService(payment);
  payment.sellerBalances=seller;
  const buyer=payment.buyerWallets||new BuyerWalletService(payment);
  payment.buyerWallets=buyer;
  const vnpayWallet=buyer.vnpayTopups||new VnpayWalletTopups(buyer);
  buyer.vnpayTopups=vnpayWallet;
  return async (req,res)=>{
    const origin=req.headers.origin;
    if (origin===frontendOrigin) {
      res.setHeader('Access-Control-Allow-Origin',origin);
      res.setHeader('Access-Control-Allow-Credentials','true');
      res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
      res.setHeader('Vary','Origin');
    }
    if (req.method==='OPTIONS') { res.writeHead(origin===frontendOrigin?204:403); res.end(); return; }
    try {
      const url=new URL(req.url,'http://localhost');
      const path=url.pathname.replace(/^\/api\/v2/,'');
      if(req.method==='GET'&&path==='/internal/admin-queue'){
        if(!secretValid(req.headers['x-admin-authorization-token'],process.env.ADMIN_AUTHORIZATION_TOKEN||''))
          throw new PaymentError(403,'FORBIDDEN','Không có quyền đồng bộ hàng chờ.');
        return send(res,200,await new PaymentDashboardService(payment.pool).queueFeed(Object.fromEntries(url.searchParams)));
      }
      if(req.method==='GET'&&path==='/internal/notification/metrics'){
        if(!secretValid(req.headers['x-payment-notification-token'],notificationWebhookToken))
          throw new PaymentError(403,'FORBIDDEN','Không có quyền xem notification metrics.');
        return send(res,200,await payment.notificationMetrics());
      }
      if(req.method==='GET'&&['/wallet/topups/vnpay/ipn','/payments/webhooks/vnpay'].includes(path)){
        try {
          const input=Object.fromEntries(url.searchParams);
          if([...url.searchParams.keys()].some(k=>url.searchParams.getAll(k).length!==1))throw new PaymentError(403,'INVALID_SIGNATURE','Duplicate parameters');
          const result=path.startsWith('/wallet/')?await vnpayWallet.ipn(input):await payment.vnpayWebhook(input);
          return send(res,200,{RspCode:result.idempotent?'02':'00',Message:result.idempotent?'Order already confirmed':'Confirm Success'});
        }catch(error){return send(res,200,{RspCode:error.code==='INVALID_SIGNATURE'?'97':error.code==='TOPUP_NOT_FOUND'||error.code==='PAYMENT_NOT_FOUND'?'01':error.code==='PAYMENT_MISMATCH'?'04':'99',Message:'Unable to confirm payment'});}
      }
      if (req.method==='POST' && path==='/payments/webhooks/bank') {
        if (!secretValid(req.headers['secure-token'],payment.vietqr.config.webhookToken))
          throw new PaymentError(403,'INVALID_TOKEN','Webhook ngân hàng không hợp lệ.');
        return send(res,200,await payment.vietqrWebhook(await body(req),req.headers['secure-token']));
      }
      const settlement=/^\/internal\/refunds\/([0-9a-f-]{36})\/settle$/i.exec(path);
      if (req.method==='POST' && settlement) {
        if (!secretValid(req.headers['x-payment-settlement-token'],settlementToken))
          throw new PaymentError(403,'FORBIDDEN','Thiếu xác thực adapter đối soát ngân hàng.');
        const input=await body(req);
        return send(res,200,await payment.settleVietqrRefund(settlement[1],input.bankReference));
      }
      if (path.startsWith('/internal/')) {
        if (!secretValid(req.headers['x-payment-internal-token'],internalToken))
          throw new PaymentError(403,'FORBIDDEN','Không có quyền với Payment API nội bộ.');
        const topupSettlement=/^\/internal\/buyer-wallet\/topups\/([0-9a-f-]{36})\/settle$/i.exec(path);
        const withdrawalAction=/^\/internal\/buyer-wallet\/withdrawals\/([0-9a-f-]{36})\/(process|settle|fail|reject)$/i.exec(path);
        if(topupSettlement||withdrawalAction||path==='/internal/buyer-wallet/withdrawals'){
          if(!secretValid(req.headers['x-payment-settlement-token'],settlementToken))throw new PaymentError(403,'FORBIDDEN','Thiếu xác thực đối soát ngân hàng.');
          if(req.method==='POST'&&topupSettlement)return send(res,200,await buyer.settleTopup(topupSettlement[1],await body(req)));
          if(req.method==='POST'&&withdrawalAction)return send(res,200,await buyer.withdrawalAction(withdrawalAction[1],withdrawalAction[2],await body(req)));
          if(req.method==='GET'&&path==='/internal/buyer-wallet/withdrawals'){
            const status=url.searchParams.get('status')||'REQUESTED';
            if(!['REQUESTED','PROCESSING'].includes(status))throw new PaymentError(400,'INVALID_STATUS','Trạng thái không hợp lệ.');
            const rows=(await payment.pool.query(`SELECT id,amount_minor,currency,status,created_at FROM payment_service.buyer_withdrawals
              WHERE status=$1 ORDER BY created_at,id LIMIT 50`,[status])).rows;
            return send(res,200,{items:rows.map(r=>({id:r.id,amountMinor:Number(r.amount_minor),currency:r.currency,status:r.status,createdAt:r.created_at}))});
          }
        }
        if(req.method==='GET'&&path==='/internal/seller-payouts'){
          if(!secretValid(req.headers['x-payment-settlement-token'],settlementToken))
            throw new PaymentError(403,'FORBIDDEN','Thiếu xác thực đối soát ngân hàng.');
          const status=url.searchParams.get('status')||'REQUESTED';
          if(!['REQUESTED','PROCESSING'].includes(status))throw new PaymentError(400,'INVALID_STATUS','Trạng thái hàng chờ không hợp lệ.');
          const rows=(await payment.pool.query(`SELECT id,store_id,amount_minor,currency,status,created_at FROM payment_service.seller_payouts
            WHERE status=$1 ORDER BY created_at,id LIMIT 50`,[status])).rows;
          return send(res,200,{items:rows.map(r=>({id:r.id,storeId:r.store_id,amountMinor:Number(r.amount_minor),currency:r.currency,status:r.status,createdAt:r.created_at}))});
        }
        const payoutAction=/^\/internal\/seller-payouts\/([0-9a-f-]{36})\/(process|settle|reject|fail)$/i.exec(path);
        if(req.method==='POST'&&payoutAction){
          if(!secretValid(req.headers['x-payment-settlement-token'],settlementToken))
            throw new PaymentError(403,'FORBIDDEN','Thiếu xác thực đối soát ngân hàng.');
          return send(res,200,await seller.transition(payoutAction[1],payoutAction[2],await body(req)));
        }
        if (req.method==='POST' && path==='/internal/cod-collections')
          return send(res,200,await payment.collectCod(await body(req)));
        if (req.method==='POST' && path==='/internal/refunds')
          return send(res,202,await payment.refund(await body(req)));
        if (req.method==='GET' && path==='/internal/reconciliation')
          return send(res,200,await payment.report());
        if (req.method==='POST' && path==='/internal/reconcile') {
          return send(res,200,{ paymentChecked:await payment.reconcileOne(),
            refundChecked:await payment.reconcileRefundOne(),
            cancelledRefundsQueued:await payment.reconcileCancelledOrders() });
        }
        throw new PaymentError(404,'NOT_FOUND','Không tìm thấy API nội bộ.');
      }
      if (['POST','PATCH','DELETE'].includes(req.method) && origin!==frontendOrigin)
        throw new PaymentError(403,'ORIGIN_DENIED','Origin không hợp lệ.');
      const user=await payment.identity(req.headers.authorization);
      const demoPayment=/^\/payments\/demo\/([0-9a-f-]{36})\/complete$/i.exec(path);
      if(req.method==='POST'&&demoPayment)return send(res,200,await payment.completeDemo(user.id,demoPayment[1],await body(req)));
      if(req.method==='GET'&&path==='/wallet')return send(res,200,await buyer.summary(user.id));
      if(req.method==='POST'&&path==='/wallet/topups/vnpay')return send(res,201,await vnpayWallet.create(user.id,await body(req)));
      const vnpayResume=/^\/wallet\/topups\/vnpay\/([0-9a-f-]{36})\/resume$/i.exec(path);
      if(req.method==='POST'&&vnpayResume)return send(res,200,await vnpayWallet.resume(user.id,vnpayResume[1]));
      const vnpayRecheck=/^\/wallet\/topups\/vnpay\/([0-9a-f-]{36})\/recheck$/i.exec(path);
      if(req.method==='POST'&&vnpayRecheck)return send(res,200,await vnpayWallet.recheck(user.id,vnpayRecheck[1]));
      const walletList=/^\/wallet\/(ledger|topups|withdrawals)$/.exec(path);
      if(req.method==='GET'&&walletList)return send(res,200,await buyer.list(user.id,walletList[1],Object.fromEntries(url.searchParams)));
      if(req.method==='POST'&&path==='/wallet/topups')return send(res,201,await buyer.createTopup(user.id,await body(req)));
      if(req.method==='POST'&&path==='/wallet/withdrawals')return send(res,201,await buyer.withdraw(user.id,await body(req)));
      if(req.method==='POST'&&path==='/wallet/payments')return send(res,200,await buyer.pay(user.id,(await body(req)).orderGroupId));
      const cancelWithdrawal=/^\/wallet\/withdrawals\/([0-9a-f-]{36})\/cancel$/i.exec(path);
      if(req.method==='POST'&&cancelWithdrawal)return send(res,200,await buyer.withdrawalAction(cancelWithdrawal[1],'cancel',{},user.id));
      const sellerRoute=/^\/seller\/stores\/([0-9a-f-]{36})\/(balance|ledger|payouts)$/i.exec(path);
      if(sellerRoute){
        const [,storeId,kind]=sellerRoute;
        if(req.method==='GET')return send(res,200,kind==='balance'?await seller.summary(user.id,storeId):await seller.list(user.id,storeId,kind,Object.fromEntries(url.searchParams)));
        if(req.method==='POST'&&kind==='payouts')return send(res,201,await seller.request(user.id,storeId,await body(req)));
      }
      const cancelPayout=/^\/seller\/payouts\/([0-9a-f-]{36})\/cancel$/i.exec(path);
      if(req.method==='POST'&&cancelPayout)return send(res,200,await seller.transition(cancelPayout[1],'cancel',{},user.id));
      const operations=/^\/admin\/transactions\/(payments|refunds)(?:\/([0-9a-f-]{36})(\/recheck)?)?$/i.exec(path);
      if(operations){
        const admin=new PaymentAdminOperations(payment),[,kind,id,recheck]=operations;
        if(req.method==='GET'&&!recheck)return send(res,200,id?await admin.detail(user,kind,id):await admin.list(user,kind,Object.fromEntries(url.searchParams)));
        if(req.method==='POST'&&recheck)return send(res,202,await admin.recheck(user,kind,id,await body(req)));
      }
      if(req.method==='GET'&&path==='/admin/finance/summary')return send(res,200,await new PaymentDashboardService(payment.pool).summary(user,Object.fromEntries(url.searchParams)));
      if(req.method==='GET'&&path==='/admin/finance/entries')return send(res,200,await new PaymentDashboardService(payment.pool).entries(user,Object.fromEntries(url.searchParams)));
      if (req.method==='GET' && path==='/payments/methods')
        return send(res,200,payment.methods());
      if (req.method==='POST' && path==='/payments/intents')
        return send(res,201,await payment.createIntent(user.id,await body(req)));
      const intent=/^\/payments\/intents\/([0-9a-f-]{36})$/i.exec(path);
      if (req.method==='GET' && intent) return send(res,200,await payment.intent(intent[1],user.id));
      const group=/^\/orders\/([0-9a-f-]{36})\/payments$/i.exec(path);
      if (req.method==='GET' && group) return send(res,200,await payment.orderPayments(group[1],user.id));
      throw new PaymentError(404,'NOT_FOUND','Không tìm thấy API.');
    } catch (error) {
      const known=error instanceof PaymentError || error instanceof PlatformAdminError;
      if (!known) console.error('Payment request failed:');
      send(res,known?error.status:500,{ code:known?error.code:'INTERNAL_ERROR',
        message:known?error.message:'Không thể xử lý thanh toán.',
        ...(known&&error.details?{ details:error.details }: {}) });
    }
  };
}
export function startServer() {
  const server=http.createServer(withOpenApi('payment', createHandler()));
  server.listen(port,()=>console.log('Payment Service listening on '+port));
  let working=false;
  const timer=setInterval(()=>{
    if (working) return;
    working=true;
    (async()=>{ await service.reconcileOne(); await service.reconcileRefundOne();
      await service.reconcileCancelledOrders();
      for(let i=0;i<10;i++) if (!(await service.publishOutbox())) break; })()
      .catch(()=>console.error('Payment reconciliation failed:'))
      .finally(()=>{ working=false; });
  },5000);
  let notifying=false;
  let walletWorking=false;
  const walletTimer=setInterval(()=>{
    if(walletWorking)return;walletWorking=true;
    (async()=>{if(demoAdapter)await demoAdapter.tick();for(let i=0;i<5;i++)if(!(await vnpayTopups.reconcileOne()))break;await buyerWallets.recover();})()
      .catch(()=>console.error('Buyer wallet recovery failed:')).finally(()=>{walletWorking=false;});
  },5000);
  let settling=false;
  const sellerTimer=setInterval(()=>{
    if(settling)return;settling=true;
    (async()=>{for(let i=0;i<10;i++)if(!(await sellerBalances.reconcileOne()))break;})()
      .catch(()=>console.error('Seller balance reconciliation failed:'))
      .finally(()=>{settling=false;});
  },5000);
  const notificationTimer=setInterval(()=>{
    if(notifying||(!kafkaEnabled()&&(!notificationWebhookUrl||!notificationWebhookToken)))return;
    notifying=true;
    (async()=>{for(let i=0;i<10;i++)if(!(await service.publishNotificationOutbox(
      notificationWebhookUrl,notificationWebhookToken)))break;
      for(let i=0;i<10;i++)if(!(await sellerBalances.publishNotification(notificationWebhookUrl,notificationWebhookToken)))break;
      for(let i=0;i<10;i++)if(!(await buyerWallets.publishNotification(notificationWebhookUrl,notificationWebhookToken)))break;})()
      .catch(()=>console.error('Payment notification worker failed:'))
      .finally(()=>{notifying=false;});
  },5000);
  process.on('SIGTERM',()=>{ clearInterval(timer);clearInterval(notificationTimer);clearInterval(sellerTimer);clearInterval(walletTimer);
    server.close(); void closeEventPublisher(); void pool.end(); });
  return server;
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) startServer();
