// Run on the Windows development machine. Never print credentials from Docker inspect.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, copyFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { mfaKey } from '../../Backend/services/identity-service/src/utils/admin-mfa.js';
import {postgresSources} from './migration-plan.mjs';
const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const project = process.env.COMPOSE_PROJECT_NAME || 'backend-v2-dev';
const id = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const output = path.join(root, '.tmp', `vps-data-${id}`);
const archive = path.join(root, '.tmp', 'webmduc247-data.tar.gz');
await mkdir(output, { recursive: false, mode: 0o700 });
async function docker(...args) { return (await run('docker', args, { maxBuffer: 16 * 1024 * 1024 })).stdout.trim(); }
async function service(name) {
  const ids = (await docker('ps', '--filter', `label=com.docker.compose.project=${project}`,
    '--filter', `label=com.docker.compose.service=${name}`, '--format', '{{.ID}}')).split(/\r?\n/).filter(Boolean);
  if (ids.length !== 1) throw Error(`Expected one running ${name}`);
  return ids[0];
}
function envOf(info) { return Object.fromEntries(info.Config.Env.map(line => { const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1)]; })); }
const pg = await service('identity-db'), mongo = await service('chat-mongo');
const identity = await service('identity-service'), chat = await service('chat-service');
const identityEnv = envOf(JSON.parse(await docker('inspect', identity))[0]);
const chatEnv = envOf(JSON.parse(await docker('inspect', chat))[0]);
const pgDatabase = new URL(identityEnv.IDENTITY_DATABASE_URL).pathname.slice(1);
const mongoDatabase = new URL(chatEnv.CHAT_MONGO_URL).pathname.slice(1);
if (!/^[a-zA-Z0-9_]+$/.test(pgDatabase) || !/^[a-zA-Z0-9_]+$/.test(mongoDatabase)) throw Error('Unexpected database name');
const mailKey = Buffer.from(identityEnv.IDENTITY_MAIL_KEY || '', 'base64');
if (mailKey.length !== 32) throw Error('Missing valid Identity encryption key');
const keys = { IDENTITY_MAIL_KEY: mailKey.toString('base64'),
  ADMIN_MFA_KEY: mfaKey({ mailKey, adminMfaKey: identityEnv.ADMIN_MFA_KEY ? Buffer.from(identityEnv.ADMIN_MFA_KEY, 'base64') : null }).toString('base64') };
const writers = [];
const postgresDatabases=[];
for (const name of ['identity', 'catalog', 'order', 'payment', 'engagement', 'chat']) {
  const writer=await service(`${name}-service`);writers.push(writer);
  if(name==='chat')continue;
  const values=envOf(JSON.parse(await docker('inspect',writer))[0]);
  const connection=new URL(values[name.toUpperCase()+'_DATABASE_URL']||values.IDENTITY_DATABASE_URL);
  if(connection.hostname!=='identity-db'||!/^[a-zA-Z0-9_]+$/.test(connection.pathname.slice(1)))throw Error('Export supports only the local identity-db PostgreSQL server');
  const sourceDatabase=connection.pathname.slice(1);
  let source=postgresDatabases.find(item=>item.sourceDatabase===sourceDatabase);
  if(!source){source={sourceDatabase,archive:postgresDatabases.length?`postgres-${postgresDatabases.length}.dump`:'postgres.dump',tables:[],services:[]};postgresDatabases.push(source);}
  source.services.push(name);
  if(name==='payment')for(const key of ['BUYER_WALLET_ENCRYPTION_KEY','SELLER_PAYOUT_ENCRYPTION_KEY']){
    if(values[key]){if(!/^[0-9a-f]{64}$/i.test(values[key]))throw Error('Invalid payment encryption key');keys[key]=values[key];}
  }
}
const paused = [];
const manifest = { version: 2, id, createdAt: new Date().toISOString(), sourceProject: project,
  postgresDatabase: pgDatabase, mongoDatabase, postgresTables: [],postgresDatabases, mongoCollections: [], files: [], checksums: {} };
async function sql(query,database=pgDatabase) { return docker('exec', pg, 'psql', '-X', '-U', 'identity', '-d', database, '-At', '-c', query); }
async function copyTree(directory, group, relative = '') {
  const source = path.join(root, 'Backend', directory, relative);
  let entries;
  try { entries = await readdir(source, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const entry of entries) {
    const key = path.posix.join(relative.replaceAll('\\', '/'), entry.name);
    if (entry.isDirectory()) await copyTree(directory, group, key);
    else if (entry.isFile()) {
      if (!/^(avatars|products|chat)\/[a-f0-9/-]+\.(webp|pdf)$/i.test(key)) throw Error(`Unexpected upload path: ${key}`);
      const dest = path.join(output, 'files', group, key);
      await mkdir(path.dirname(dest), { recursive: true });
      await copyFile(path.join(source, entry.name), dest);
      const content = await readFile(dest);
      manifest.files.push({ group, key, size: content.length, sha256: createHash('sha256').update(content).digest('hex') });
    } else throw Error('Symlink/special upload files are not supported');
  }
}
try {
  console.log('Pausing six local application containers for a consistent export...');
  for (const writer of writers) { await docker('pause', writer); paused.push(writer); }
  const quote = value => '"' + value.replaceAll('"', '""') + '"';
  for(const source of postgresDatabases){
    await docker('exec',pg,'pg_dump','-U','identity','-d',source.sourceDatabase,'--format=custom','--no-owner','--no-acl','-f',`/tmp/vps-export-${id}.dump`);
    await docker('cp',`${pg}:/tmp/vps-export-${id}.dump`,path.join(output,source.archive));
    await docker('exec',pg,'rm',`/tmp/vps-export-${id}.dump`);
    const tables=JSON.parse(await sql("SELECT coalesce(json_agg(json_build_object('schema',schemaname,'table',tablename) ORDER BY schemaname,tablename),'[]'::json) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')",source.sourceDatabase));
    const literal=value=>"'"+value.replaceAll("'","''")+"'";
    if(tables.length)source.tables=JSON.parse(await sql('SELECT json_agg(t) FROM ('+tables.map(table=>`SELECT ${literal(table.schema)} AS "schema",${literal(table.table)} AS "table",count(*)::bigint AS count FROM ${quote(table.schema)}.${quote(table.table)}`).join(' UNION ALL ')+') t',source.sourceDatabase));
  }
  manifest.postgresTables=postgresDatabases[0].tables;
  postgresSources(manifest);
  await docker('exec', '-e', `EXPORT_DATABASE=${mongoDatabase}`, '-e', `EXPORT_ID=${id}`, mongo, 'sh', '-c',
    'mongodump --host 127.0.0.1 --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db "$EXPORT_DATABASE" --archive="/tmp/vps-export-$EXPORT_ID.archive.gz" --gzip --quiet');
  await docker('cp', `${mongo}:/tmp/vps-export-${id}.archive.gz`, path.join(output, 'mongo.archive.gz'));
  await docker('exec', mongo, 'rm', `/tmp/vps-export-${id}.archive.gz`);
  const mongoCounts = 'const c=new Mongo("mongodb://"+encodeURIComponent(process.env.MONGO_INITDB_ROOT_USERNAME)+":"+encodeURIComponent(process.env.MONGO_INITDB_ROOT_PASSWORD)+"@127.0.0.1:27017/?authSource=admin");const d=c.getDB(process.env.EXPORT_DATABASE);print(JSON.stringify(d.getCollectionNames().sort().map(name=>({name,count:d.getCollection(name).countDocuments({}),ttl:d.getCollection(name).getIndexes().some(i=>i.expireAfterSeconds!==undefined)}))));';
  manifest.mongoCollections = JSON.parse(await docker('exec', '-e', `EXPORT_DATABASE=${mongoDatabase}`, mongo, 'mongosh', '--quiet', '--nodb', '--eval', mongoCounts));
  await copyTree('.local-avatars', 'media');
  await copyTree('.local-catalog-images', 'media');
  await copyTree('.local-chat-files', 'chat');
  // All stored product/avatar keys must have a local object in this export.
  const imageKeys = JSON.parse(await sql("SELECT coalesce(json_agg(object_key),'[]'::json) FROM catalog.product_images"));
  const avatarKeys = JSON.parse(await sql("SELECT coalesce(json_agg(avatar_key),'[]'::json) FROM public.user_profiles WHERE avatar_key IS NOT NULL"));
  const exportedKeys = new Set(manifest.files.filter(f => f.group === 'media').map(f => f.key));
  for (const key of [...imageKeys, ...avatarKeys]) if (!exportedKeys.has(key)) throw Error(`Referenced image missing from local files: ${key}`);
  await writeFile(path.join(output, 'private-keys.json'), JSON.stringify(keys), { mode: 0o600 });
  for (const name of ['migration.mjs','migration-plan.mjs', 'restore-vps.sh', 'compose.vps.yaml']) await copyFile(new URL(name, import.meta.url), path.join(output, name));
  for (const name of [...postgresDatabases.map(source=>source.archive), 'mongo.archive.gz', 'private-keys.json', 'migration.mjs','migration-plan.mjs', 'restore-vps.sh', 'compose.vps.yaml']) {
    manifest.checksums[name] = createHash('sha256').update(await readFile(path.join(output, name))).digest('hex');
  }
  await writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
} finally {
  const failures = [];
  for (const writer of paused) { try { await docker('unpause', writer); } catch { failures.push(writer); } }
  if (failures.length) throw Error('Could not resume all local containers; run docker unpause for: ' + failures.join(' '));
}
await docker('run', '--rm', '--mount', `type=bind,source=${output},target=/input,readonly`,
  '--mount', `type=bind,source=${path.dirname(archive)},target=/output`, 'node:22-bookworm-slim',
  'tar', '-czf', '/output/webmduc247-data.tar.gz', '-C', '/input', '.');
await docker('run', '--rm', '--mount', `type=bind,source=${path.dirname(archive)},target=/output,readonly`,
  'node:22-bookworm-slim', 'tar', '-tzf', '/output/webmduc247-data.tar.gz');
console.log(JSON.stringify({ archive, exportDirectory: output, files: manifest.files.length,
  databases:postgresDatabases.map(source=>({name:source.sourceDatabase,services:source.services,tables:source.tables.length})),
  counts: Object.fromEntries(manifest.postgresTables.filter(t => ['users','stores','products','categories','product_images','orders'].includes(t.table)).map(t => [`${t.schema}.${t.table}`, t.count])),
  mongoCollections: manifest.mongoCollections }, null, 2));
console.log('Data archive contains private database records and encryption keys. Transfer via SCP; do not publish or paste its contents.');
