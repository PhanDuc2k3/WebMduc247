import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventPublisher, kafkaEnabled, notificationHandler, topicFor } from './index.js';

const env = { EVENT_TRANSPORT: 'kafka', KAFKA_BROKERS: 'localhost:19092' };
const event = { type: 'UserEmailVerified.v1', payload: { userId: '11111111-1111-4111-8111-111111111111' } };
const record = (value, source = 'identity') => ({ topic: topicFor(source, env), partition: 0,
  message: { offset: '7', value: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)) },
  heartbeat: async () => {} });
const envelope = { version: 1, source: 'identity', eventId: '12', event };

test('Kafka mode requires explicit brokers and rejects misspelled transport', () => {
  assert.equal(kafkaEnabled({}), false);
  assert.throws(() => kafkaEnabled({ EVENT_TRANSPORT: 'kafka' }), /KAFKA_BROKERS/);
  assert.throws(() => kafkaEnabled({ EVENT_TRANSPORT: 'kakfa' }), /EVENT_TRANSPORT/);
});
test('all four sources retain event ids, partition keys and broker acknowledgement', async () => {
  const sent = []; let connections = 0;
  const publisher = createEventPublisher({ env, makeClient: () => ({ producer: () => ({
    connect: async () => { connections++; }, send: async value => { sent.push(value); }, disconnect: async () => {},
  }) }) });
  for (const source of ['identity', 'order', 'payment', 'chat']) await publisher.publish(source, '12', event);
  assert.equal(connections, 1);
  for (const [i, source] of ['identity', 'order', 'payment', 'chat'].entries()) {
    assert.equal(sent[i].topic, topicFor(source, env));
    assert.equal(sent[i].acks, -1);
    assert.equal(sent[i].messages[0].key, event.payload.userId);
    assert.deepEqual(JSON.parse(sent[i].messages[0].value), { version: 1, source, eventId: '12', event });
    assert.doesNotMatch(sent[i].messages[0].value, /token|secret/i);
  }
  await publisher.close();
});
test('broker failure propagates to the outbox caller and failed connection can retry', async () => {
  let attempts = 0;
  const publisher = createEventPublisher({ env, makeClient: () => ({ producer: () => ({
    connect: async () => { if (++attempts === 1) throw Error('offline'); },
    send: async () => { throw Error('no acknowledgement'); }, disconnect: async () => {},
  }) }) });
  await assert.rejects(publisher.publish('identity', '12', event), /offline/);
  await assert.rejects(publisher.publish('identity', '12', event), /no acknowledgement/);
  assert.equal(attempts, 2);
  await publisher.close();
});
test('webhook mode preserves authentication and reports HTTP failure', async () => {
  let request;
  const publisher = createEventPublisher({ env: {}, http: async (url, options) => {
    request = { url, ...options }; return { ok: false, status: 503 };
  } });
  await assert.rejects(publisher.publish('order', '12', event, { webhookUrl: 'http://example.test', token: 'test-token' }), /503/);
  assert.equal(request.headers['X-Order-Notification-Token'], 'test-token');
  assert.equal(request.headers['X-Event-Id'], '12');
});
test('consumer retries transient failure without returning/acknowledging prematurely', async () => {
  let calls = 0, heartbeats = 0;
  const handler = notificationHandler({ env, ingest: async (...args) => {
    assert.deepEqual(args, ['identity', '12', event]);
    if (++calls < 3) throw Object.assign(Error('database unavailable'), { status: 503 });
  }, deadLetter: async () => assert.fail('transient failure must not be discarded'), delay: async () => {} });
  await handler({ ...record(envelope), heartbeat: async () => { heartbeats++; } });
  assert.equal(calls, 3); assert.equal(heartbeats, 2);
});
test('malformed/source-mismatched events enter DLQ; failed DLQ write prevents acknowledgement', async () => {
  const records = [];
  const handler = notificationHandler({ env, ingest: async () => assert.fail('invalid event dispatched'),
    deadLetter: async value => records.push(value) });
  await handler(record('{bad json'));
  await handler(record(envelope, 'order'));
  await handler(record({ ...envelope, eventId: undefined }));
  assert.equal(records.length, 3); assert.equal(records[0].reason, 'INVALID_ENVELOPE');
  const failing = notificationHandler({ env, ingest: async () => {}, deadLetter: async () => { throw Error('DLQ offline'); } });
  await assert.rejects(failing(record('{bad json')), /DLQ offline/);
});
test('permanent validation failures enter DLQ and shutdown leaves transient events unacknowledged', async () => {
  let reason;
  await notificationHandler({ env, ingest: async () => { throw { status: 400, code: 'INVALID_EVENT' }; },
    deadLetter: async value => { reason = value.reason; } })(record(envelope));
  assert.equal(reason, 'INVALID_EVENT');
  await assert.rejects(notificationHandler({ env, stopping: () => true, ingest: async () => {},
    deadLetter: async () => {} })(record(envelope)), /stopping/);
});
