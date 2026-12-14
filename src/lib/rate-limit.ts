const bucket = new Map<string, { count: number; resetAt: number }>();

function pruneExpiredBuckets(now: number): void {
  if (bucket.size <= 1000) return;
  for (const [entryKey, entry] of bucket.entries()) {
    if (entry.resetAt <= now) {
      bucket.delete(entryKey);
    }
  }
}

export function limitKey(request: Request | undefined | null, suffix: string) {
  const ip = request?.headers?.get('cf-connecting-ip') ?? 'local';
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
