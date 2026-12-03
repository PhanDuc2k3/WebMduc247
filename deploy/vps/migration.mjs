// Runs inside the backend image. Credentials are read from files, never printed.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash, createDecipheriv } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import assert from 'node:assert/strict';
import {postgresSources,postgresPlan} from './migration-plan.mjs';
const [mode, pgDatabase, mongoDatabase] = process.argv.slice(2);
const bundle = process.env.MIGRATION_BUNDLE || '/migration';
const envFile = process.env.MIGRATION_ENV || '/workspace/deploy/vps/.env';
const manifest = JSON.parse(await readFile(path.join(bundle, 'manifest.json'), 'utf8'));
const keys = JSON.parse(await readFile(path.join(bundle, 'private-keys.json'), 'utf8'));
const sources=postgresSources(manifest);
const originalEnv = await readFile(envFile, 'utf8');
const env = Object.fromEntries(originalEnv.split(/\r?\n/).filter(line => /^[A-Z][A-Z0-9_]*=/.test(line)).map(line => {
  const at = line.indexOf('='); let value = line.slice(at + 1).trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  return [line.slice(0, at), value];
}));
const digest = content => createHash('sha256').update(content).digest('hex');
for (const name of ['IDENTITY_MAIL_KEY', 'ADMIN_MFA_KEY']) assert.equal(Buffer.from(keys[name] || '', 'base64').length, 32, `Invalid ${name}`);
for(const name of ['BUYER_WALLET_ENCRYPTION_KEY','SELLER_PAYOUT_ENCRYPTION_KEY'])if(keys[name])assert.match(keys[name],/^[0-9a-f]{64}$/i,`Invalid ${name}`);
assert.ok(Object.keys(keys).every(name=>['IDENTITY_MAIL_KEY','ADMIN_MFA_KEY','BUYER_WALLET_ENCRYPTION_KEY','SELLER_PAYOUT_ENCRYPTION_KEY'].includes(name)),'Unexpected key in migration');
for (const name of [...sources.map(source=>source.archive), 'mongo.archive.gz', 'private-keys.json', 'migration.mjs',...(manifest.version===2?['migration-plan.mjs']:[]), 'restore-vps.sh', 'compose.vps.yaml']) {
  assert.equal(digest(await readFile(path.join(bundle, name))), manifest.checksums[name], `Checksum mismatch: ${name}`);
}
for (const entry of manifest.files) {
  assert.ok(['media', 'chat'].includes(entry.group), 'Invalid file group');
  assert.match(entry.key, /^(avatars|products|chat)\/[a-f0-9/-]+\.(webp|pdf)$/i, 'Invalid object path');
  const bytes = await readFile(path.join(bundle, 'files', entry.group, entry.key));
  assert.equal(bytes.length, entry.size, 'File length mismatch');
  assert.equal(digest(bytes), entry.sha256, 'Object checksum mismatch');
}
if(mode==='databases'){
  for(const item of postgresPlan(manifest,pgDatabase))console.log([item.archive,item.targetDatabase,item.sourceDatabase].join('\t'));
}else if (mode === 'preflight') {
  assert.ok(env.POSTGRES_PASSWORD && env.CHAT_MONGO_PASSWORD && env.S3_ACCESS_KEY && env.S3_SECRET_KEY, 'Missing VPS credentials');
  assert.ok(env.S3_ENDPOINT_DOCKER && env.S3_BUCKET && env.CHAT_S3_BUCKET, 'Missing VPS storage configuration');
  assert.ok(manifest.postgresTables.some(t => t.schema === 'catalog' && t.table === 'products' && t.count > 0), 'No products in export');
  console.log(`Verified export: ${sources.length} PostgreSQL databases, ${sources.reduce((n,source)=>n+source.tables.length,0)} tables, ${manifest.mongoCollections.length} Mongo collections, ${manifest.files.length} files.`);
} else if (mode === 'configure') {
  assert.match(pgDatabase || '', /^identity_import_[0-9_]+$/);
  assert.match(mongoDatabase || '', /^chat_import_[0-9_]+$/);
  const updates = { ...keys, VPS_POSTGRES_DATABASE: pgDatabase, VPS_MONGO_DATABASE: mongoDatabase,
    KAFKA_TOPIC_PREFIX: `mduc247-import-${pgDatabase.slice('identity_import_'.length).replaceAll('_', '-')}` };
  for(const database of postgresPlan(manifest,pgDatabase))for(const service of database.services)updates[`VPS_${service.toUpperCase()}_DATABASE`]=database.targetDatabase;
  const lines = originalEnv.split(/\r?\n/).filter(line => !Object.keys(updates).some(name => line.startsWith(name + '=')));
  await writeFile(envFile, lines.join('\n').trimEnd() + '\n' + Object.entries(updates).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
  console.log('Configured imported databases, preserved encryption keys, and a separate Kafka topic prefix.');
} else if (mode === 'verify') {
  const require = createRequire('/app/services/identity-service/package.json');
  const { Pool } = require('pg');
  const mongoose = createRequire('/app/services/chat-service/package.json')('mongoose');
  assert.match(pgDatabase || '', /^identity_import_[0-9_]+$/);
  assert.match(mongoDatabase || '', /^chat_import_[0-9_]+$/);
  const pool = new Pool({ host: process.env.MIGRATION_PG_HOST || 'identity-db', user: 'identity', password: env.POSTGRES_PASSWORD, database: pgDatabase });
  let connection;
  try {
    const quote = value => '"' + value.replaceAll('"', '""') + '"';
    for(const database of postgresPlan(manifest,pgDatabase)){
      const sourcePool=database.targetDatabase===pgDatabase?pool:new Pool({host:process.env.MIGRATION_PG_HOST||'identity-db',user:'identity',password:env.POSTGRES_PASSWORD,database:database.targetDatabase});
      try{for (const table of database.tables) {
        const { rows } = await sourcePool.query(`SELECT count(*)::text AS n FROM ${quote(table.schema)}.${quote(table.table)}`);
        assert.equal(Number(rows[0].n), table.count, `Row count mismatch: ${database.sourceDatabase}.${table.schema}.${table.table}`);
      }}finally{if(sourcePool!==pool)await sourcePool.end();}
    }
    // Check MFA can be decrypted with the exported effective development/production key.
    for (const row of (await pool.query('SELECT user_id,secret FROM public.admin_mfa_factors WHERE disabled_at IS NULL')).rows) {
      const value = row.secret;
      const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keys.ADMIN_MFA_KEY, 'base64'), Buffer.from(value.nonce, 'base64url'));
      decipher.setAAD(Buffer.from('admin-mfa:' + row.user_id));
      decipher.setAuthTag(Buffer.from(value.tag, 'base64url'));
      const secret = Buffer.concat([decipher.update(Buffer.from(value.ciphertext, 'base64url')), decipher.final()]).toString('utf8');
      assert.match(secret, /^[A-Z2-7]+$/, 'Invalid decrypted MFA secret');
    }
    const host = process.env.MIGRATION_MONGO_HOST || 'chat-mongo';
    connection = mongoose.createConnection(`mongodb://${encodeURIComponent(env.CHAT_MONGO_USER || 'chatdev')}:${encodeURIComponent(env.CHAT_MONGO_PASSWORD)}@${host}:27017/${mongoDatabase}?authSource=admin`);
    await connection.asPromise();
    for (const collection of manifest.mongoCollections) {
      const count = await connection.db.collection(collection.name).countDocuments({});
      if (collection.ttl) assert.ok(count <= collection.count, `Unexpected Mongo count: ${collection.name}`);
      else assert.equal(count, collection.count, `Mongo count mismatch: ${collection.name}`);
    }
    console.log('Verified restored PostgreSQL table counts, Mongo collection counts and admin MFA decryption.');
  } finally { await pool.end(); await connection?.close(); }
} else if (mode === 'upload') {
  const require = createRequire('/app/services/identity-service/package.json');
  const { S3Client, HeadBucketCommand, CreateBucketCommand, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
  const client = new S3Client({ endpoint: env.S3_ENDPOINT_DOCKER, region: env.S3_REGION || 'us-east-1', forcePathStyle: true,
    credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY } });
  try {
    for (const Bucket of new Set([env.S3_BUCKET, env.CHAT_S3_BUCKET])) {
      try { await client.send(new HeadBucketCommand({ Bucket })); }
      catch (error) { if (error.$metadata?.httpStatusCode !== 404) throw error; await client.send(new CreateBucketCommand({ Bucket })); }
    }
    for (const entry of manifest.files) {
      const Bucket = entry.group === 'chat' ? env.CHAT_S3_BUCKET : env.S3_BUCKET, Key = entry.key;
      const Body = await readFile(path.join(bundle, 'files', entry.group, Key));
      try { await client.send(new PutObjectCommand({ Bucket, Key, Body, IfNoneMatch: '*',
        ContentType: Key.endsWith('.pdf') ? 'application/pdf' : 'image/webp', CacheControl: 'private, max-age=300' })); }
      catch (error) { if (error.$metadata?.httpStatusCode !== 412) throw error; }
      const stored = await client.send(new GetObjectCommand({ Bucket, Key }));
      assert.equal(digest(await stored.Body.transformToByteArray()), entry.sha256, 'Existing/uploaded object has different content: ' + Key);
    }
    console.log(`Uploaded and read back ${manifest.files.length} objects; existing objects were not overwritten.`);
  } finally { client.destroy(); }
} else throw Error('Expected preflight, configure, verify or upload');
