import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('../',import.meta.url));
const prepared=spawnSync(process.execPath,['--env-file=.env.development.local','scripts/prepare-vnpay-demo.mjs'],{cwd,stdio:'inherit'});
if(prepared.status)process.exit(prepared.status);
const result=spawnSync('docker',['compose','-p','backend-v2-dev','--env-file','.env.development.local','-f','docker-compose.yml','-f','docker-compose.dev.yml','-f','compose.vnpay-demo.yaml','--profile','dev','up','-d','--no-deps','order-service','payment-service'],{cwd,stdio:'inherit'});
if(result.error)throw result.error;
if(result.status)process.exit(result.status);
console.log('VNPay demo enabled. Open http://localhost:5173, choose a product, then select VNPay · Demo thanh toán at checkout.');
