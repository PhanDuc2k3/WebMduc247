import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
const domain = process.argv[2] || 'mduc247.site';
if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw Error('Invalid public domain');
const hex = () => randomBytes(32).toString('hex');
const env = {
  PUBLIC_DOMAIN: domain,
  NODE_ENV: 'production',
  POSTGRES_PASSWORD: hex(),
  CHAT_MONGO_USER: 'chatapp',
  CHAT_MONGO_PASSWORD: hex(),
  IDENTITY_JWT_SECRET: hex(),
  IDENTITY_MAIL_KEY: randomBytes(32).toString('base64'),
  ADMIN_MFA_KEY: randomBytes(32).toString('base64'),
  FRONTEND_ORIGIN: `https://${domain}`,
  REQUIRE_EMAIL_VERIFICATION: 'true',
  PAYMENT_PUBLIC_URL: `https://payment.${domain}`,
  CHAT_PUBLIC_URL: `https://chat.${domain}`,
  S3_BUCKET: 'demo-media',
  CHAT_S3_BUCKET: 'chat-attachments',
  S3_REGION: 'us-east-1',
  S3_ENDPOINT_DOCKER: 'http://identity-objects:9000',
  S3_PUBLIC_ENDPOINT: `https://files.${domain}`,
  S3_ACCESS_KEY: 'demo-storage',
  S3_SECRET_KEY: hex(),
  S3_AUTO_CREATE_BUCKET: 'true',
  CLAMAV_HOST_DOCKER: 'identity-scanner',
  CLAMAV_PORT_DOCKER: '3310',
  // Mailpit catches demo email. Replace SMTP settings to deliver real email.
  SMTP_HOST_DOCKER: 'identity-mail',
  SMTP_PORT_DOCKER: '1025',
  SMTP_SECURE: 'false',
  SMTP_USER: 'demo',
  SMTP_PASSWORD: hex(),
  MAIL_FROM: `demo@${domain}`,
  PHONE_OTP_MODE: 'email',
  EVENT_TRANSPORT: 'kafka',
  KAFKA_TOPIC_PREFIX: 'mduc247',
  KAFKA_NOTIFICATION_GROUP: 'engagement-notifications-v1',
  ORDER_ONLINE_METHODS: '',
};
for (const name of ['CATALOG_SYNC_SECRET', 'INVENTORY_INTERNAL_TOKEN', 'ADMIN_AUTHORIZATION_TOKEN',
  'ORDER_DELIVERY_TOKEN', 'ORDER_PAYMENT_TOKEN', 'PAYMENT_INTERNAL_TOKEN', 'PAYMENT_SETTLEMENT_TOKEN',
  'PROMOTION_INTERNAL_TOKEN', 'PROMOTION_ADMIN_TOKEN', 'CHAT_ORDER_TOKEN', 'CHAT_ATTACHMENT_SECRET',
  'NOTIFICATION_ORDER_TOKEN', 'NOTIFICATION_PAYMENT_TOKEN', 'NOTIFICATION_CHAT_TOKEN',
  'NOTIFICATION_IDENTITY_TOKEN', 'IDENTITY_EVENT_WEBHOOK_TOKEN', 'NOTIFICATION_ADMIN_TOKEN']) env[name] = hex();
env.CATALOG_DATABASE_URL = `postgresql://identity:${env.POSTGRES_PASSWORD}@identity-db:5432/identity`;
// Never overwrite the keys of an existing deployment or include generated secrets in output.
await writeFile(new URL('.env', import.meta.url), Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { flag: 'wx', mode: 0o600 });
console.log('Created deploy/vps/.env with independent secrets. Existing files are never overwritten.');
