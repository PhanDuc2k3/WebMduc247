import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';

const service = process.argv[2];
const scanner = 'services/identity-service/src/services/clam-scanner.service.js';
const imageValidation = 'packages/contracts/image-validation.js';
const services = {
  'identity-service': { migration: 'identity:migrate', database: 'IDENTITY_DATABASE_URL', shared: [] },
  'catalog-service': { migration: 'catalog:migrate', database: 'CATALOG_DATABASE_URL', shared: [
    'services/identity-service/src/services/avatar-storage.service.js', scanner,
  ] },
  'order-service': { migration: 'order:migrate', database: 'ORDER_DATABASE_URL', shared: [scanner, imageValidation] },
  'payment-service': { migration: 'payment:migrate', database: 'PAYMENT_DATABASE_URL', shared: [] },
  'engagement-service': { migration: 'engagement:migrate', database: 'ENGAGEMENT_DATABASE_URL', shared: [scanner, imageValidation] },
  'chat-service': { shared: [scanner, imageValidation] },
};
const config = services[service];
if (!config) throw new Error(`Unknown Docker development service: ${service}`);

const retryableDatabaseErrors = new Set([
  '57P01', '57P02', '57P03', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
  'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN',
]);

async function waitForPostgres(connectionString) {
  const deadline = Date.now() + 90_000;
  let waiting = false;

  while (true) {
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: 3_000 });
    try {
      await client.connect();
      return;
    } catch (error) {
      const retryable = retryableDatabaseErrors.has(error.code)
        || ['timeout expired', 'Connection terminated unexpectedly'].includes(error.message);
      if (!retryable) throw error;
      if (Date.now() >= deadline) {
        throw new Error(`[dev:${service}] PostgreSQL did not become ready within 90 seconds`, { cause: error });
      }
      if (!waiting) {
        console.log(`[dev:${service}] Waiting for PostgreSQL (${error.code ?? error.message})`);
        waiting = true;
      }
    } finally {
      await client.end();
    }
    await delay(1_000);
  }
}

if (config.migration) {
  const databaseUrl = process.env[config.database] || process.env.IDENTITY_DATABASE_URL;
  if (!databaseUrl) throw new Error(`${config.database} is required`);
  // Starting existing containers in Docker Desktop can bypass Compose readiness checks.
  await waitForPostgres(databaseUrl);
  console.log(`[dev:${service}] Applying pending migrations once before starting`);
  const result = spawnSync('npm', ['run', config.migration], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

const paths = [`services/${service}/src`, 'packages/event-bus', ...config.shared];
const args = [
  'node_modules/nodemon/bin/nodemon.js', '--legacy-watch', '--polling-interval', '1000', '--delay', '500ms',
  '--exitcrash',
  ...paths.flatMap(item => ['--watch', item]),
  '--ext', 'js,json',
  '--exec', `${process.execPath} services/${service}/src/server.js`,
];
console.log(`[dev:${service}] Watching ${paths.join(', ')}`);
const watcher = spawn(process.execPath, args, { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => watcher.kill(signal));
watcher.on('error', error => { console.error(`[dev:${service}] Watcher failed:`, error); process.exitCode = 1; });
watcher.on('exit', code => { process.exitCode = code ?? 1; });
