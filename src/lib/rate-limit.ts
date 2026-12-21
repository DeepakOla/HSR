import { isIsolatedTestMode } from './runtime-env';

const bucket = new Map<string, { count: number; resetAt: number }>();

function pruneExpiredBuckets(now: number): void {
  if (bucket.size <= 1000) return;
  for (const [entryKey, entry] of bucket.entries()) {
    if (entry.resetAt <= now) {
      bucket.delete(entryKey);
    }
  }
}

function isLoopbackRequest(request: Request | undefined | null): boolean {
  if (!request?.url) return false;
  try {
    const hostname = new URL(request.url).hostname.toLowerCase();
    return hostname === '127.0.0.1' || hostname === 'localhost';
  } catch {
    return false;
  }
}

export function limitKey(request: Request | undefined | null, suffix: string) {
  const e2eClient =
    !import.meta.env?.PROD &&
    isIsolatedTestMode() &&
    isLoopbackRequest(request) &&
    request?.headers?.get('x-hsr-e2e-client')?.trim();
  const ip = e2eClient || request?.headers?.get('cf-connecting-ip') || 'local';
  return `${suffix}:${ip}`;
}

export function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  pruneExpiredBuckets(now);
  const current = bucket.get(key);
  if (!current || current.resetAt <= now) {
    bucket.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}

/**
 * Cross-isolate D1-backed OTP throttling using the existing `auth_challenges` table
 * (zero extra schema migration required). Returns true if allowed, false if over limit.
 */
export const otpWindowCount = `SELECT COUNT(*) AS cnt
       FROM auth_challenges
       WHERE identifier = ?
         AND julianday(created_at) > julianday('now', ?)`;

export async function checkOtpD1RateLimit(
  db: D1Database,
  identifier: string,
  maxRequests = 5,
  windowMinutes = 15
): Promise<boolean> {
  const row = await db
    .prepare(otpWindowCount)
    .bind(identifier, `-${Math.max(1, Math.trunc(windowMinutes))} minutes`)
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0) < maxRequests;
}
