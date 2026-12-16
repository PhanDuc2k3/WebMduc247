import { createHmac } from 'node:crypto';
import { requireAdminScope } from '../../../packages/contracts/admin-rbac.js';
import { OrderError } from './service.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u;
const invalid = () => new OrderError(400, 'INVALID_SUPPORT_REQUEST', 'Vui lòng kiểm tra họ tên, email, chủ đề và nội dung yêu cầu.');

function supportText(input, min, max, multiline = false) {
  if (typeof input !== 'string') throw invalid();
  const value = input.trim();
  const controls = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u : /[\u0000-\u001f\u007f]/u;
  if (value.length < min || value.length > max || controls.test(value)) throw invalid();
  return value;
}

export class SupportRequestService {
  constructor(order, secret) {
    this.order = order;
    this.secret = secret;
  }

  async create(input, remoteAddress) {
    if (typeof input.requestKey !== 'string' || !uuid.test(input.requestKey)) throw invalid();
    const requestKey = input.requestKey.toLowerCase();
    const fullName = supportText(input.fullName, 2, 120);
    const email = supportText(input.email, 3, 254).toLowerCase();
    const subject = supportText(input.subject, 3, 160);
    const message = supportText(input.message, 10, 4000, true);
    if (!emailPattern.test(email)) throw invalid();
    const sourceKey = createHmac('sha256', this.secret).update(`support:${remoteAddress || ''}`).digest('hex');

    return this.order.transaction(async db => {
      await db.query('SELECT pg_advisory_xact_lock(89101, hashtext($1))', [requestKey]);
      const existing = (await db.query(`SELECT id, full_name, email, subject, message
        FROM order_service.support_requests WHERE request_key=$1`, [requestKey])).rows[0];
      if (existing) {
        if (existing.full_name !== fullName || existing.email !== email || existing.subject !== subject || existing.message !== message)
          throw new OrderError(409, 'SUPPORT_REQUEST_CONFLICT', 'Mã gửi đã được dùng cho yêu cầu khác.');
        return { id: existing.id, created: false };
      }

      await db.query('SELECT pg_advisory_xact_lock(89102, hashtext($1))', [email]);
      await db.query('SELECT pg_advisory_xact_lock(89103, hashtext($1))', [sourceKey]);
      const limit = (await db.query(`SELECT
        (SELECT count(*) >= 5 FROM order_service.support_requests WHERE email=$1 AND created_at >= now()-interval '1 hour') AS email_limited,
        (SELECT count(*) >= 300 FROM order_service.support_requests WHERE source_key=$2 AND created_at >= now()-interval '1 hour') AS source_limited`, [email, sourceKey])).rows[0];
      if (limit.email_limited || limit.source_limited)
        throw new OrderError(429, 'SUPPORT_RATE_LIMITED', 'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau.');

      const { rows } = await db.query(`INSERT INTO order_service.support_requests
        (request_key, source_key, full_name, email, subject, message) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [requestKey, sourceKey, fullName, email, subject, message]);
      return { id: rows[0].id, created: true };
    });
  }

  async list(user, query) {
    requireAdminScope(user, 'support.manage', {});
    const status = query.status ?? 'open';
    const page = Number(query.page ?? 1);
    const limit = 20;
    const offset = (page - 1) * limit;
    if (!['open', 'handled'].includes(status) || !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset))
      throw new OrderError(400, 'INVALID_SUPPORT_FILTER', 'Bộ lọc yêu cầu hỗ trợ không hợp lệ.');
    const { rows } = await this.order.pool.query(`SELECT id, full_name AS "fullName", email, subject, message,
        created_at AS "createdAt", handled_at AS "handledAt"
      FROM order_service.support_requests WHERE (handled_at IS NULL) = $1
      ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`, [status === 'open', limit + 1, offset]);
    return { requests: rows.slice(0, limit), hasNext: rows.length > limit };
  }

  async markHandled(user, id) {
    requireAdminScope(user, 'support.manage', {});
    const { rowCount } = await this.order.pool.query(`UPDATE order_service.support_requests
      SET handled_at=coalesce(handled_at, now()), handled_by=coalesce(handled_by, $2) WHERE id=$1`, [id, user.id]);
    if (!rowCount) throw new OrderError(404, 'SUPPORT_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu hỗ trợ.');
    return { handled: true };
  }
}
