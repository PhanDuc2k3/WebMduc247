import { Kafka, logLevel, Partitioners } from 'kafkajs';

export const sources = ['identity', 'order', 'payment', 'chat'];
const tokenHeaders = { identity: 'X-Identity-Event-Token', order: 'X-Order-Notification-Token',
  payment: 'X-Payment-Notification-Token', chat: 'X-Chat-Event-Token' };

export function kafkaEnabled(env = process.env) {
  const mode = env.EVENT_TRANSPORT || 'webhook';
  if (!['webhook', 'kafka'].includes(mode)) throw new Error('EVENT_TRANSPORT must be webhook or kafka');
  if (mode === 'kafka' && !env.KAFKA_BROKERS?.split(',').some(x => x.trim())) throw new Error('KAFKA_BROKERS is required');
  return mode === 'kafka';
}
export const topicFor = (source, env = process.env) => `${env.KAFKA_TOPIC_PREFIX || 'mduc247'}.notifications.${source}.v1`;
export const deadTopic = (env = process.env) => `${env.KAFKA_TOPIC_PREFIX || 'mduc247'}.notifications.dead.v1`;
export function kafkaClient(clientId, env = process.env) {
  return new Kafka({ clientId, brokers: env.KAFKA_BROKERS.split(',').map(x => x.trim()).filter(Boolean),
    connectionTimeout: 3000, requestTimeout: 5000, retry: { retries: 3, initialRetryTime: 300 },
    logLevel: logLevel.ERROR });
}

// Resolve only after Kafka acknowledges the record. The caller then marks its DB outbox sent.
export function createEventPublisher({ env = process.env, makeClient = kafkaClient, http = (...args) => fetch(...args) } = {}) {
  let producer, connecting;
  async function ready(source) {
    producer ||= makeClient(`${source}-events`, env).producer({ allowAutoTopicCreation: false,
      createPartitioner: Partitioners.DefaultPartitioner, maxInFlightRequests: 1 });
    if (!connecting) connecting = producer.connect().catch(error => { connecting = null; throw error; });
    await connecting;
    return producer;
  }
  return {
    async publish(source, eventId, event, { webhookUrl, token } = {}) {
      if (!sources.includes(source) || !(typeof eventId === 'string' || Number.isSafeInteger(eventId)) ||
        !/^[a-zA-Z0-9:_-]{1,128}$/.test(String(eventId)) ||
        !event || typeof event.type !== 'string' || !event.type || event.type.length > 80)
        throw new Error('Invalid notification event');
      if (!kafkaEnabled(env)) {
        const response = await http(webhookUrl, { method: 'POST',
          headers: { 'Content-Type': 'application/json', [tokenHeaders[source]]: token, 'X-Event-Id': String(eventId) },
          body: JSON.stringify(event), signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error(`Notification receiver returned ${response.status}`);
        return;
      }
      const payload = event.payload || event;
      const key = event.aggregateId || payload.shopOrderId || payload.orderId || payload.groupId ||
        payload.conversationId || payload.userId || String(eventId);
      await (await ready(source)).send({ topic: topicFor(source, env), acks: -1, timeout: 5000,
        messages: [{ key: String(key), value: JSON.stringify({ version: 1, source,
          eventId: String(eventId), event }) }] });
    },
    async close() { if (producer) { await connecting?.catch(() => {}); await producer.disconnect(); } },
  };
}

const publisher = createEventPublisher();
export const publishNotification = (...args) => publisher.publish(...args);
export const closeEventPublisher = () => publisher.close();

export async function ensureTopics(env = process.env) {
  const admin = kafkaClient('notification-topics', env).admin();
  try {
    await admin.connect();
    const existing = await admin.listTopics();
    const topics = [
      ...sources.map(source => ({ topic: topicFor(source, env), numPartitions: 1, replicationFactor: 1,
        configEntries: [{ name: 'retention.ms', value: '86400000' }] })),
      { topic: deadTopic(env), numPartitions: 1, replicationFactor: 1,
        configEntries: [{ name: 'retention.ms', value: '604800000' }] },
    ].filter(item => !existing.includes(item.topic));
    if (topics.length) await admin.createTopics({ waitForLeaders: true, topics });
  } finally { await admin.disconnect(); }
}

// Do not log payloads: events may contain personal data. DLQ stays on the private Docker network.
export function notificationHandler({ ingest, deadLetter, env = process.env, stopping = () => false,
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  return async ({ topic, partition, message, heartbeat }) => {
    let envelope;
    try {
      envelope = JSON.parse(message.value?.toString() || 'null');
      if (!envelope || envelope.version !== 1 || !sources.includes(envelope.source) ||
        topic !== topicFor(envelope.source, env) || typeof envelope.eventId !== 'string' ||
        !/^[a-zA-Z0-9:_-]{1,128}$/.test(envelope.eventId) ||
        typeof envelope.event?.type !== 'string' || !envelope.event.type || envelope.event.type.length > 80)
        throw new Error('Invalid envelope');
    } catch {
      await deadLetter({ topic, partition, offset: message.offset, reason: 'INVALID_ENVELOPE',
        value: message.value?.toString() ?? null });
      return;
    }
    let attempts = 0;
    while (!stopping()) {
      try { await ingest(envelope.source, envelope.eventId, envelope.event); return; }
      catch (error) {
        // Only permanent validation failures are skipped, after the DLQ write is acknowledged.
        if ([400, 403, 404, 409, 413, 415, 422].includes(error.status)) {
          await deadLetter({ topic, partition, offset: message.offset, reason: error.code || 'INVALID_EVENT',
            value: message.value.toString() });
          return;
        }
        attempts++;
        if (attempts === 1 || attempts % 30 === 0)
          console.error(`Kafka notification retry: ${topic}/${partition}@${message.offset}`);
        await heartbeat();
        await delay(1000);
      }
    }
    throw new Error('Notification consumer stopping before acknowledgement');
  };
}

export async function startNotificationConsumer(ingest, env = process.env) {
  if (!kafkaEnabled(env)) return { close: async () => {} };
  await ensureTopics(env);
  const kafka = kafkaClient('engagement-notifications', env);
  const consumer = kafka.consumer({ groupId: env.KAFKA_NOTIFICATION_GROUP || 'engagement-notifications-v1',
    allowAutoTopicCreation: false, sessionTimeout: 30000, heartbeatInterval: 3000,
    maxBytesPerPartition: 1048576, retry: { restartOnFailure: async () => true } });
  const dlq = kafka.producer({ allowAutoTopicCreation: false, createPartitioner: Partitioners.DefaultPartitioner });
  let closing = false;
  try {
    await dlq.connect();
    await consumer.connect();
    await consumer.subscribe({ topics: sources.map(source => topicFor(source, env)), fromBeginning: true });
    await consumer.run({ autoCommit: true, partitionsConsumedConcurrently: 1,
      eachMessage: notificationHandler({ ingest, env, stopping: () => closing,
        deadLetter: async record => {
          await dlq.send({ topic: deadTopic(env), acks: -1, messages: [{
            key: `${record.topic}:${record.partition}:${record.offset}`, value: JSON.stringify(record) }] });
        } }) });
    console.log('Kafka notification consumer started');
  } catch (error) {
    await Promise.allSettled([consumer.disconnect(), dlq.disconnect()]);
    throw error;
  }
  return { close: async () => { closing = true; await consumer.stop(); await consumer.disconnect(); await dlq.disconnect(); } };
}
