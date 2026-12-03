import pg from 'pg';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const testing=process.argv.includes('--test');
const source=new URL(process.env.IDENTITY_DATABASE_URL||'');
if(!['localhost','127.0.0.1','[::1]'].includes(source.hostname)||process.env.NODE_ENV==='production')throw Error('VNPay demo setup requires local development PostgreSQL');
const name=testing?'buyer_wallet_vnpay_demo_test':'buyer_wallet_vnpay_demo';
const client=new pg.Client({connectionString:source.href});await client.connect();
try{if(!(await client.query('SELECT 1 FROM pg_database WHERE datname=$1',[name])).rowCount)await client.query('CREATE DATABASE '+name);}finally{await client.end();}
source.pathname='/'+name;
const env={...process.env,NODE_ENV:testing?'test':'development',VNPAY_DEMO_MODE:'true',BUYER_WALLET_DEMO_MODE:'false',BUYER_WALLET_VNPAY_SANDBOX_ENABLED:'false',ORDER_DATABASE_URL:source.href,PAYMENT_DATABASE_URL:source.href,VNPAY_DEMO_TEST_DATABASE_URL:testing?source.href:'',VNPAY_TMN_CODE:'',VNPAY_SECURE_SECRET:'',VIETQR_CLIENT_ID:'',VIETQR_API_KEY:''};
for(const service of ['order','payment']){
  const result=spawnSync(process.execPath,[`services/${service}-service/scripts/migrate.js`],{cwd:fileURLToPath(new URL('../',import.meta.url)),env,stdio:'inherit'});
  if(result.status)process.exit(result.status);
}
if(testing){const r=spawnSync(process.execPath,['--test','services/payment-service/tests/vnpay-demo.test.js'],{cwd:fileURLToPath(new URL('../',import.meta.url)),env,stdio:'inherit'});process.exitCode=r.status||0;}
else console.log('VNPay demo database ready. Start Order and Payment with compose.vnpay-demo.yaml.');
