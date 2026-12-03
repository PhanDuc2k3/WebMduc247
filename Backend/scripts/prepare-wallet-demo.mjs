import pg from 'pg';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
if(!/^[0-9a-f]{64}$/i.test(process.env.BUYER_WALLET_ENCRYPTION_KEY||process.env.SELLER_PAYOUT_ENCRYPTION_KEY||''))
  throw Error('Run node scripts/dev.mjs --check first to prepare the development encryption key');
const source=new URL(process.env.IDENTITY_DATABASE_URL||process.env.PAYMENT_DATABASE_URL||'');
if(!['localhost','127.0.0.1','[::1]'].includes(source.hostname)||process.env.NODE_ENV==='production')
  throw Error('Wallet demo setup requires a local development PostgreSQL');
const client=new pg.Client({connectionString:source.href});await client.connect();
try{if(!(await client.query('SELECT 1 FROM pg_database WHERE datname=$1',['buyer_wallet_demo'])).rowCount)
  await client.query('CREATE DATABASE buyer_wallet_demo');}finally{await client.end();}
source.pathname='/buyer_wallet_demo';
const env={...process.env,NODE_ENV:'development',BUYER_WALLET_DEMO_MODE:'false',ORDER_DATABASE_URL:source.href,PAYMENT_DATABASE_URL:source.href};
for(const service of ['order','payment']){
  const result=spawnSync(process.execPath,[`services/${service}-service/scripts/migrate.js`],{cwd:root,env,stdio:'inherit'});
  if(result.status)process.exit(result.status);
}
const check=new pg.Client({connectionString:source.href});await check.connect();
try{console.log('Wallet demo database ready: '+(await check.query('SELECT current_database() AS name')).rows[0].name);
  console.log('No balances were seeded. Top up through the DEMO wallet UI after enabling compose.wallet-demo.yaml.');
}finally{await check.end();}
