import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

export type AuditActorType = 'CUSTOMER' | 'STAFF' | 'ADMIN' | 'SYSTEM_CRON';

export interface AuditLogInput {
  actorType: AuditActorType;
  actorId: string;
  actionName: string;
  entityTable: string;
  entityId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  allowedKeys?: readonly string[];
  ipAddress?: string | null;
}

const SENSITIVE_KEY_RE =
  /password|secret|token|hash|signature|pin\b|credential|api_?key|filebase64|screenshot|raw_?payload|body|cookie/i;
const PHONE_KEY_RE = /phone|mobile|whatsapp/i;
const REG_KEY_RE = /registration|reg_?no|reg_?number|vehicle_?reg|plate/i;

/**
 * Masks an Indian vehicle registration while preserving state/RTO prefix and last 4 characters,
 * e.g., `HR26DK1234` -> `HR26••••1234`.
 */
export function maskVehicleRegistration(reg?: string | null): string {
  const clean = String(reg || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!clean) return '••••';
  if (clean.length <= 4) return '••••';
  if (clean.length <= 6) {
    return `${clean.slice(0, 2)}••••${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

/**
 * Masks a mobile/phone number leaving only the final 4 digits visible.
 */
export function maskPhoneNumber(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '••••••';
  return `******${digits.slice(-4)}`;
}

function sanitizeValue(key: string, value: unknown, depth = 0): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (SENSITIVE_KEY_RE.test(key)) {
    return '[REDACTED]';
  }
  if (typeof value === 'string') {
    if (PHONE_KEY_RE.test(key)) return maskPhoneNumber(value);
    if (REG_KEY_RE.test(key)) return maskVehicleRegistration(value);
    return value.length > 240 ? `${value.slice(0, 240)}...` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    if (depth >= 2) return `[Array(${value.length})]`;
    return value.slice(0, 25).map((item) => sanitizeValue(key, item, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth >= 2) return '[Object]';
    const out: Record<string, unknown> = {};
    for (const [subKey, subVal] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(subKey)) continue;
      const sanitized = sanitizeValue(subKey, subVal, depth + 1);
      if (sanitized !== undefined) {
        out[subKey] = sanitized;
      }
    }
    return out;
  }
  return String(value);
}

export function sanitizeAuditRecord(
  record: Record<string, unknown> | null | undefined,
  allowedKeys?: readonly string[]
): string | null {
  if (!record || typeof record !== 'object') return null;

  const entries = allowedKeys
    ? allowedKeys
        .filter((k) => Object.prototype.hasOwnProperty.call(record, k) && !SENSITIVE_KEY_RE.test(k))
        .map((k) => [k, record[k]] as const)
    : Object.entries(record).filter(([k]) => !SENSITIVE_KEY_RE.test(k));

  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    const sanitized = sanitizeValue(k, v, 0);
    if (sanitized !== undefined) {
      out[k] = sanitized;
    }
  }
  if (Object.keys(out).length === 0) return null;
  const json = JSON.stringify(out);
  return json.length > 4000 ? json.slice(0, 4000) : json;
}

export function extractAuditIp(request?: Request | null): string | null {
  if (!request) return null;
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp.slice(0, 64);
  const xff = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return xff ? xff.slice(0, 64) : null;
}

/**
 * Prepares an allowlisted, redacted INSERT statement into append-only `audit_logs`
 * for inclusion inside the exact `db.batch([...])` as the business mutation.
 */
export function prepareAuditLogStatement(
  db: D1Database,
  input: AuditLogInput
): D1PreparedStatement {
  const beforeJson = sanitizeAuditRecord(input.before, input.allowedKeys);
  const afterJson = sanitizeAuditRecord(input.after, input.allowedKeys);
  const actorId = (input.actorId || 'unknown').trim().slice(0, 120);
  const entityId = (input.entityId || 'unknown').trim().slice(0, 120);

  return db
    .prepare(
      `INSERT INTO audit_logs (
         actor_type, actor_id, action_name, entity_table, entity_id,
         before_json, after_json, ip_address
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      input.actorType,
      actorId,
      input.actionName,
      input.entityTable,
      entityId,
      beforeJson,
      afterJson,
      input.ipAddress ? input.ipAddress.slice(0, 64) : null
    );
}
