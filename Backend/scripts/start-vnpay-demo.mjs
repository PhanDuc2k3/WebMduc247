import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const project = 'backend-v2-dev';
const configFiles = execFileSync('docker', [
  'ps', '-a', '--filter', `label=com.docker.compose.project=${project}`,
  '--format', '{{.Label "com.docker.compose.project.config_files"}}',
], { cwd, encoding: 'utf8' });
const activeFiles = new Set(configFiles.trim().split(/[,\r\n]+/).map(file => basename(file.trim())));
const sourceMounts = activeFiles.has('compose.dev.yaml');
const overlays = ['compose.dev.yaml', 'compose.kafka.yaml'].filter(file => activeFiles.has(file));

execFileSync(process.execPath, ['--env-file=.env.development.local', 'scripts/prepare-vnpay-demo.mjs'],
  { cwd, stdio: 'inherit' });
execFileSync('docker', [
  'compose', '-p', project, '--env-file', '.env.development.local',
  '-f', 'docker-compose.yml', '-f', 'docker-compose.dev.yml',
  ...overlays.flatMap(file => ['-f', file]), '-f', 'compose.vnpay-demo.yaml',
  '--profile', 'dev', 'up', '--wait', '--wait-timeout', '180',
  ...(sourceMounts ? [] : ['--no-deps']), 'order-service', 'payment-service',
], { cwd, stdio: 'inherit' });
console.log('VNPay demo enabled. Open http://localhost:5173, choose a product, then select VNPay · Demo thanh toán at checkout.');
