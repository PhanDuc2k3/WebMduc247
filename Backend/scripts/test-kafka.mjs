import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { kafkaClient, publishNotification, closeEventPublisher, deadTopic } from '../packages/event-bus/index.js';

// Run against the local demo stack. Only uniquely tagged test rows are inserted/deleted.
if (process.env.KAFKA_TEST_ENV_FILE) process.loadEnvFile(process.env.KAFKA_TEST_ENV_FILE);
const databaseUrl = process.env.KAFKA_TEST_DATABASE_URL || process.env.IDENTITY_DATABASE_URL;
if (!databaseUrl) throw Error('KAFKA_TEST_DATABASE_URL or IDENTITY_DATABASE_URL is required');
process.env.EVENT_TRANSPORT = 'kafka';
process.env.KAFKA_BROKERS ||= '127.0.0.1:19092';
const pool = new pg.Pool({ connectionString: databaseUrl });
const userId = randomUUID(), tag = `kafka-test-${randomUUID()}`, ids = [];
let identityId, brokerStopped = false;
const kafkaContainer = process.env.KAFKA_TEST_CONTAINER || 'backend-v2-dev-kafka-1';
const docker = (...args) => execFileSync('docker', args, { stdio: 'pipe', timeout: 45000 });
async function until(fn, timeout = 60000) {
  const end = Date.now() + timeout;
  do { const value = await fn(); if (value) return value; await new Promise(r => setTimeout(r, 500)); } while (Date.now() < end);
  throw Error('Timed out waiting for Kafka integration result');
}
try {
  if (process.argv.includes('--outage')) { docker('stop', '-t', '5', kafkaContainer); brokerStopped = true; }
  identityId = String((await pool.query(`INSERT INTO identity_outbox(event_type,payload)
    VALUES ('UserEmailVerified.v1',$1) RETURNING id`, [{ userId, testTag: tag }])).rows[0].id);
  if (brokerStopped) {
    await until(async () => {
      const row = (await pool.query('SELECT attempts,published_at FROM identity_outbox WHERE id=$1', [identityId])).rows[0];
      assert.equal(row.published_at, null);
      return row.attempts > 0;
    });
    console.log('PASS: broker offline leaves identity outbox pending with a recorded retry');
    docker('start', kafkaContainer); brokerStopped = false;
  }
  await until(async () => (await pool.query(`SELECT 1 FROM identity_outbox o
    JOIN engagement.notification_processed_events p ON p.source='identity' AND p.event_id=o.id::text
    WHERE o.id=$1 AND o.published_at IS NOT NULL`, [identityId])).rowCount);
  console.log('PASS: real Identity outbox -> Kafka -> Engagement inbox');
  const event = { type: 'UserEmailVerified.v1', payload: { userId, testTag: tag } };
  await publishNotification('identity', identityId, event);
  // A marker on the same key is processed after the duplicate by the one-partition demo consumer.
  const marker = `${tag}-marker`; ids.push(['identity', marker]);
  await publishNotification('identity', marker, { type: 'KafkaTransportProbe.v1', payload: { userId } });
  await until(async () => (await pool.query(`SELECT 1 FROM engagement.notification_processed_events
    WHERE source='identity' AND event_id=$1`, [marker])).rowCount);
  assert.equal(Number((await pool.query(`SELECT count(*) AS n FROM engagement.notifications
    WHERE source='identity' AND event_id=$1 AND recipient_user_id=$2`, [identityId, userId])).rows[0].n), 1);
  console.log('PASS: duplicate delivery produces exactly one persisted notification');
  for (const source of ['identity', 'order', 'payment', 'chat']) {
    const id = `${tag}-${source}`; ids.push([source, id]);
    await publishNotification(source, id, { type: 'KafkaTransportProbe.v1', payload: { userId } });
    await until(async () => (await pool.query(`SELECT 1 FROM engagement.notification_processed_events
      WHERE source=$1 AND event_id=$2`, [source, id])).rowCount);
  }
  console.log('PASS: all four source topics are consumed and stored in the deduplication inbox');
  const client = kafkaClient('kafka-smoke'), producer = client.producer();
  const consumer = client.consumer({ groupId: tag });
  let sawDead = false;
  try {
    await consumer.connect();
    await consumer.subscribe({ topic: deadTopic(), fromBeginning: true });
    await consumer.run({ eachMessage: async ({ message }) => {
      const row = JSON.parse(message.value.toString());
      if (row.value?.includes(tag)) sawDead = true;
    } });
    await producer.connect();
    const { topicFor } = await import('../packages/event-bus/index.js');
    await producer.send({ topic: topicFor('identity'), messages: [{ key: tag, value: JSON.stringify({ invalid: tag }) }] });
    await until(() => sawDead);
    console.log('PASS: malformed envelope is acknowledged into the Kafka dead-letter topic');
  } finally { await consumer.disconnect(); await producer.disconnect(); }
} finally {
  if (brokerStopped) docker('start', kafkaContainer);
  await closeEventPublisher();
  await pool.query(`DELETE FROM engagement.notification_deliveries WHERE notification_id IN
    (SELECT id FROM engagement.notifications WHERE recipient_user_id=$1)`, [userId]);
  await pool.query('DELETE FROM engagement.notifications WHERE recipient_user_id=$1', [userId]);
  if (identityId) ids.push(['identity', identityId]);
  for (const [source, id] of ids) await pool.query(`DELETE FROM engagement.notification_processed_events
    WHERE source=$1 AND event_id=$2`, [source, id]);
  if (identityId) await pool.query('DELETE FROM identity_outbox WHERE id=$1', [identityId]);
  await pool.end();
}
