import { errorResponse } from './utils';
import { isIsolatedTestMode } from './runtime-env';

export type StaffRole = 'OWNER' | 'RECEPTIONIST';
export type UnifiedStaffRole = 'ADMIN_OWNER' | 'RECEPTIONIST' | 'TECHNICIAN';
export type StationAccessRole = 'SUPER_ADMIN' | 'STATION_OWNER' | 'STATION_OPERATOR';
export type AccountScope = 'INTERNAL' | 'PARTNER';

export interface StaffContext {
  id: number;
  email: string;
  role: StaffRole;
  staffRole: UnifiedStaffRole;
  accountScope: AccountScope;
  defaultStationId: string;
  canAccessAllStations: boolean;
  allowedStationIds: string[];
  stationRoles: Record<string, StationAccessRole>;
}

interface AccessJwtHeader {
  alg?: string;
  kid?: string;
}

interface AccessJwtPayload {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  iat?: number;
  email?: string;
}

interface AccessJwk extends JsonWebKey {
  kid?: string;
  use?: string;
}

let cachedKeys: { issuer: string; keys: AccessJwk[]; expiresAt: number } | undefined;

export const SESSION_COOKIE_NAME = 'hsr_staff_session';

export function isNonProdDevOrTest(): boolean {
  const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean; PROD?: boolean; MODE?: string } }).env;
  if (metaEnv?.PROD) return false;
  if (typeof process !== 'undefined') {
    if (process.env?.NODE_ENV === 'production') return false;
    if (Boolean(process.env?.VITEST) || process.env?.NODE_ENV === 'test') return true;
  }
  return Boolean(metaEnv?.DEV) || metaEnv?.MODE === 'test';
}

function isConfiguredSecret(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'SETUP_REQUIRED' || trimmed.includes('SETUP_REQUIRED')) return false;
  return true;
}

export const STAFF_LOCKOUT_MAX_ATTEMPTS = 5;
export const STAFF_LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

export function getSessionSecret(env: Env): string {
  if (isConfiguredSecret(env?.SESSION_SECRET)) return env.SESSION_SECRET.trim();
  const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean; PROD?: boolean } }).env;
  const isVitest = typeof process !== 'undefined' && Boolean(process.env?.VITEST);
  const isViteDev = Boolean(metaEnv?.DEV) && !metaEnv?.PROD && !isVitest;
  const allowDevOrE2e = (isViteDev && isIsolatedTestMode(env)) && env?.HSR_ENVIRONMENT !== 'preview';
  if ((!env?.HSR_ENVIRONMENT || allowDevOrE2e) && isNonProdDevOrTest()) {
    return 'hsr_dev_test_ephemeral_session_secret_2026';
  }
  throw new Error('SESSION_SECRET must be configured in production');
}

export function validateStaffCredentialPolicy(
  credential: string
): { ok: true; value: string } | { ok: false; message: string } {
  const trimmed = String(credential || '').trim();
  if (!trimmed) {
    return { ok: false, message: 'PIN or password is required' };
  }
  if (trimmed.length > 64) {
    return { ok: false, message: 'PIN or password must be 64 characters or fewer' };
  }
  if (/^\d+$/.test(trimmed)) {
    if (trimmed.length < 6) {
      return { ok: false, message: 'Numeric staff PIN must be at least 6 digits' };
    }
    return { ok: true, value: trimmed };
  }
  if (trimmed.length < 8) {
    return { ok: false, message: 'Staff password must be at least 8 characters' };
  }
  return { ok: true, value: trimmed };
}

export function isStaffAccountLocked(lockedUntil?: string | null, nowMs = Date.now()): boolean {
  if (!lockedUntil) return false;
  const parsed = Date.parse(lockedUntil);
  return Number.isFinite(parsed) && parsed > nowMs;
}

export async function recordFailedStaffLogin(
  db: D1Database,
  staffUserId: number | string,
  nowMs = Date.now()
): Promise<{ attempts: number; lockedUntil: string | null }> {
  const nowIso = new Date(nowMs).toISOString();
  const nextLockIso = new Date(nowMs + STAFF_LOCKOUT_DURATION_MS).toISOString();
  const results = await db.batch([
    db
      .prepare(
        `UPDATE staff_users
         SET failed_login_attempts = CASE
               WHEN locked_until IS NOT NULL AND locked_until <= ? THEN 1
               ELSE COALESCE(failed_login_attempts, 0) + 1
             END,
             locked_until = CASE
               WHEN (
                 CASE
                   WHEN locked_until IS NOT NULL AND locked_until <= ? THEN 1
                   ELSE COALESCE(failed_login_attempts, 0) + 1
                 END
               ) >= ? THEN ?
               WHEN locked_until IS NOT NULL AND locked_until <= ? THEN NULL
               ELSE locked_until
             END
         WHERE id = ?`
      )
      .bind(nowIso, nowIso, STAFF_LOCKOUT_MAX_ATTEMPTS, nextLockIso, nowIso, staffUserId),
    db.prepare('SELECT failed_login_attempts, locked_until FROM staff_users WHERE id = ?').bind(staffUserId),
  ]);
  const row = (results[1]?.results?.[0] ?? null) as
    | { failed_login_attempts?: number; locked_until?: string | null }
    | null;
  if (!row) {
    throw new Error('Failed to persist staff login attempt state');
  }
  return {
    attempts: Number(row.failed_login_attempts ?? 1),
    lockedUntil: row.locked_until ?? null,
  };
}

export async function resetStaffLoginLockout(
  db: D1Database,
  staffUserId: number | string
): Promise<void> {
  await db
    .prepare(
      `UPDATE staff_users
       SET failed_login_attempts = 0,
           locked_until = NULL,
           last_login_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?`
    )
    .bind(staffUserId)
    .run();
}

export function isHttpsRequest(request: Request): boolean {
  try {
    if (new URL(request.url).protocol === 'https:') return true;
  } catch {
    // ignore malformed URL
  }
  return (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase() === 'https';
}

function decodeBase64Url(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function hashStaffPassword(plain: string): Promise<string> {
  if (!plain) throw new Error('Password cannot be empty');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 100_000;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(plain),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256$${iterations}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(derived))}`;
}

// Keep the expensive password step on negative paths as well. Never use the
// generated value for authentication or write it to the database.
export async function denyStaffLogin() {
  await hashStaffPassword('invalid-credential');
  return errorResponse('Invalid credentials', 401, 'INVALID_CREDENTIALS');
}

export async function verifyStaffPassword(plain: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!plain || !storedHash || !storedHash.trim()) return false;
  const hashStr = storedHash.trim();

  if (hashStr.startsWith('pbkdf2_sha256$')) {
    const parts = hashStr.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 1_000_000) return false;
    try {
      const salt = new Uint8Array(decodeBase64Url(parts[2]));
      const expected = new Uint8Array(decodeBase64Url(parts[3]));
      const keyMaterial = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(plain),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const derived = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
        keyMaterial,
        expected.length * 8
      );
      return timingSafeEqualBytes(new Uint8Array(derived), expected);
    } catch {
      return false;
    }
  }

  if (hashStr.startsWith('sha256$')) {
    const parts = hashStr.split('$');
    if (parts.length !== 3) return false;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${parts[1]}:${plain}`));
    const actualHex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return timingSafeEqualBytes(
      new TextEncoder().encode(actualHex),
      new TextEncoder().encode(parts[2].toLowerCase())
    );
  }

  if (/^[0-9a-f]{64}$/i.test(hashStr)) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(plain));
    const actualHex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return timingSafeEqualBytes(
      new TextEncoder().encode(actualHex),
      new TextEncoder().encode(hashStr.toLowerCase())
    );
  }

  return false;
}

function decodeJsonPart<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as T;
}

async function loadAccessKeys(issuer: string): Promise<AccessJwk[]> {
  if (cachedKeys && cachedKeys.issuer === issuer && cachedKeys.expiresAt > Date.now()) {
    return cachedKeys.keys;
  }

  const response = await fetch(`${issuer}/cdn-cgi/access/certs`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error('Could not load Cloudflare Access signing keys');

  const body = (await response.json()) as { keys?: AccessJwk[] };
  if (!Array.isArray(body.keys) || body.keys.length === 0) {
    throw new Error('Cloudflare Access returned no signing keys');
  }

  cachedKeys = { issuer, keys: body.keys, expiresAt: Date.now() + 5 * 60_000 };
  return body.keys;
}

export async function verifyAccessJwt(request: Request, env: Env): Promise<string | null> {
  const configuredDomain = (env.ACCESS_TEAM_DOMAIN ?? '').trim().replace('https://', '').replace('http://', '').replace(/\/+$/, '');
  const audience = env.ACCESS_AUDIENCE?.trim();
  const token = request.headers.get('cf-access-jwt-assertion');

  if (!configuredDomain || !audience || configuredDomain.includes('SETUP_REQUIRED') || audience === 'SETUP_REQUIRED' || !token) {
    return null;
  }
  if (!/^[a-zA-Z0-9.-]+$/.test(configuredDomain)) return null;

  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const header = decodeJsonPart<AccessJwtHeader>(parts[0]);
    const payload = decodeJsonPart<AccessJwtPayload>(parts[1]);
    if (header.alg !== 'RS256' || !header.kid) return null;

    const issuer = `https://${configuredDomain}`;
    if (payload.iss !== issuer) return null;

    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audiences.includes(audience)) return null;

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
    if (typeof payload.nbf === 'number' && payload.nbf > now) return null;
    if (typeof payload.iat === 'number' && payload.iat > now + 60) return null;

    const jwk = (await loadAccessKeys(issuer)).find(
      (key) => key.kid === header.kid && key.kty === 'RSA' && (!key.use || key.use === 'sig')
    );
    if (!jwk) return null;

    const publicKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid || typeof payload.email !== 'string' || !payload.email.includes('@')) return null;

    return payload.email.trim().toLowerCase();
  } catch {
    return null;
  }
}

export async function createStaffSessionToken(
  email: string,
  role: StaffRole,
  env: Env,
  tokenVersion = 1
): Promise<string> {
  const secret = getSessionSecret(env);
  const exp = Math.floor(Date.now() / 1000) + 7 * 24 * 3600; // 7 days
  const tv = Number.isInteger(tokenVersion) && tokenVersion >= 1 ? tokenVersion : 1;
  const payloadObj = { email: email.trim().toLowerCase(), role, exp, tv };
  const payloadStr = JSON.stringify(payloadObj);
  const encoder = new TextEncoder();
  const payloadB64 = toBase64Url(encoder.encode(payloadStr));

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

export async function verifyStaffSessionToken(
  token: string,
  env: Env
): Promise<{ email: string; role: StaffRole; tokenVersion: number } | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sigB64] = parts;
    const secret = getSessionSecret(env);
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = decodeBase64Url(sigB64);
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(payloadB64));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(payloadB64))) as {
      email?: string;
      role?: StaffRole;
      exp?: number;
      tv?: number;
    };
    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= now || !payload.email || !payload.role) return null;
    return {
      email: payload.email.trim().toLowerCase(),
      role: payload.role,
      tokenVersion: typeof payload.tv === 'number' && Number.isInteger(payload.tv) ? payload.tv : 1,
    };
  } catch {
    return null;
  }
}

// Staff credentials share a version. Signing out ends all sessions for this account.
export async function revokeStaffSession(request: Request, env: Env): Promise<void> {
  const session = await getStaffSessionFromCookie(request, env);
  if (!session) return;
  await env.DB.prepare(
    'UPDATE staff_users SET token_version = COALESCE(token_version,1)+1 WHERE lower(email) = ? AND COALESCE(token_version,1) = ?'
  ).bind(session.email.toLowerCase(), session.tokenVersion).run();
}

export async function getStaffSessionFromCookie(
  request: Request,
  env: Env
): Promise<{ email: string; role: StaffRole; tokenVersion: number } | null> {
  const cookieHeader = request.headers.get('cookie') || '';
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE_NAME}=([^;]+)`));
  if (!match) return null;
  const token = match[1].trim();
  return verifyStaffSessionToken(token, env);
}

interface StaffUserRow {
  id: number;
  email: string;
  username_or_email?: string | null;
  phone_e164?: string | null;
  role: StaffRole;
  staff_role?: string | null;
  default_station_id?: string | null;
  can_access_all_stations?: number | null;
  token_version?: number | null;
}

export async function getStaffContext(request: Request, env: Env): Promise<StaffContext | null> {
  if (!env?.DB) return null;
  const hasAccessHeader = request.headers.has('cf-access-jwt-assertion');
  let email: string | null = null;
  let sessionRole: StaffRole | null = null;
  let sessionTokenVersion: number | null = null;

  if (hasAccessHeader) {
    email = await verifyAccessJwt(request, env);
    if (!email) return null;
  } else {
    const session = await getStaffSessionFromCookie(request, env);
    if (session) {
      email = session.email;
      sessionRole = session.role;
      sessionTokenVersion = session.tokenVersion;
    }
  }

  if (!email) return null;

  let staff: StaffUserRow | null = null;
  try {
    staff = await env.DB.prepare(
      `SELECT id, email, username_or_email, phone_e164, role, staff_role, account_scope,
              default_station_id, can_access_all_stations, COALESCE(token_version, 1) AS token_version
       FROM staff_users
       WHERE lower(email) = ? AND is_active = 1`
    )
      .bind(email)
      .first<StaffUserRow>();
  } catch {
    // Missing scope or token-version data must never grant a legacy session.
    return null;
  }

  if (!staff || (staff.role !== 'OWNER' && staff.role !== 'RECEPTIONIST')) return null;
  if (sessionRole && staff.role !== sessionRole) return null;
  const dbTokenVersion = typeof staff.token_version === 'number' ? staff.token_version : 1;
  if (sessionTokenVersion !== null && dbTokenVersion !== sessionTokenVersion) return null;

  const staffRole: UnifiedStaffRole =
    staff.staff_role === 'ADMIN_OWNER' || staff.staff_role === 'RECEPTIONIST' || staff.staff_role === 'TECHNICIAN'
      ? staff.staff_role
      : staff.role === 'OWNER'
        ? 'ADMIN_OWNER'
        : 'RECEPTIONIST';

  const stationRoles: Record<string, StationAccessRole> = {};
  const activeStationIds: string[] = [];
  const revokedStations = new Set<string>();

  const identifiers = Array.from(
    new Set(
      [staff.email, staff.username_or_email, staff.phone_e164]
        .map((val) => (val || '').trim().toLowerCase())
        .filter(Boolean)
    )
  );

  if (identifiers.length > 0) {
    try {
      const placeholders = identifiers.map(() => '?').join(', ');
      const accessRes = await env.DB.prepare(
        `SELECT station_id, role, is_active
         FROM station_staff_access
         WHERE lower(user_identifier) IN (${placeholders})`
      )
        .bind(...identifiers)
        .all<{ station_id: string; role: StationAccessRole; is_active: number }>();

      for (const row of accessRes.results || []) {
        if (row.is_active === 1) {
          stationRoles[row.station_id] = row.role;
          if (!activeStationIds.includes(row.station_id)) {
            activeStationIds.push(row.station_id);
          }
          revokedStations.delete(row.station_id);
        } else if (!stationRoles[row.station_id]) {
          revokedStations.add(row.station_id);
        }
      }
    } catch {
      return null;
    }
  }

  const accountScope: AccountScope = (staff as any).account_scope === 'PARTNER' ? 'PARTNER' : 'INTERNAL';
  const hasSuperAdminRole = Object.values(stationRoles).includes('SUPER_ADMIN');
  const canAccessAllStations =
    accountScope !== 'PARTNER' &&
    (staff.role === 'OWNER' ||
      staffRole === 'ADMIN_OWNER' ||
      staff.can_access_all_stations === 1 ||
      hasSuperAdminRole);

  const rawDefault = (staff.default_station_id || '').trim();
  let defaultStationId = '';
  let allowedStationIds: string[] = [];

  if (canAccessAllStations) {
    allowedStationIds = ['*'];
    defaultStationId = rawDefault || activeStationIds[0] || 'hsr-primary';
  } else {
    const merged = [...activeStationIds];
    if (rawDefault && !revokedStations.has(rawDefault) && !merged.includes(rawDefault)) {
      merged.unshift(rawDefault);
    }
    allowedStationIds = merged;
    defaultStationId = rawDefault && !revokedStations.has(rawDefault) ? rawDefault : (activeStationIds[0] || '');
  }

  return {
    id: Number(staff.id),
    email: staff.email.trim().toLowerCase(),
    role: staff.role,
    staffRole,
    accountScope,
    defaultStationId,
    canAccessAllStations,
    allowedStationIds,
    stationRoles,
  };
}

export async function requireInternalStaff(request: Request, env: Env) {
  const staff = await getStaffContext(request, env);
  if (!staff) return errorResponse('Staff authentication required', 401, 'UNAUTHORIZED');
  if (staff.accountScope === 'PARTNER') return errorResponse('Internal staff only', 403, 'FORBIDDEN');
  return staff;
}

export function assertStationAccess(staff: StaffContext, stationId: string): boolean {
  const cleanId = (stationId || '').trim();
  if (!cleanId) return false;
  if (staff.canAccessAllStations || staff.allowedStationIds.includes('*')) return true;
  return staff.allowedStationIds.includes(cleanId);
}

/**
 * requireOwnerOnly – fail-closed internal-only guard.
 * Returns 403 for ANY session that is not role='OWNER' (including legacy
 * role='RECEPTIONIST' partner cookies). Use on every /admin/* and /api/admin/*
 * handler that must remain internal-only.
 */
export async function requireOwnerOnly(
  request: Request,
  env: Env
): Promise<{ ok: true; staff: StaffContext } | { ok: false; response: Response }> {
  const staff = await getStaffContext(request, env);
  if (!staff) {
    const accept = request.headers.get('accept') || '';
    if (accept.includes('text/html') && request.method === 'GET') {
      const url = new URL(request.url);
      const redirectUrl = `/login/?role=admin&redirect=${encodeURIComponent(url.pathname + url.search)}`;
      return {
        ok: false,
        response: new Response(null, {
          status: 302,
          headers: { Location: redirectUrl, 'Cache-Control': 'no-store' },
        }),
      };
    }
    return { ok: false, response: errorResponse('Authentication required', 401, 'UNAUTHORIZED') };
  }
  if (staff.accountScope === 'PARTNER' || staff.role !== 'OWNER') {
    return { ok: false, response: errorResponse('Forbidden: internal-only endpoint', 403, 'FORBIDDEN') };
  }
  return { ok: true, staff };
}

export async function requireRole(request: Request, env: Env, allowedRoles: StaffRole[]) {
  const staff = await getStaffContext(request, env);
  if (!staff) {
    const accept = request.headers.get('accept') || '';
    if (accept.includes('text/html') && request.method === 'GET') {
      const url = new URL(request.url);
      const roleParam = url.pathname.startsWith('/partner')
        ? 'partner'
        : allowedRoles.length === 1 && allowedRoles[0] === 'OWNER'
          ? 'admin'
          : 'staff';
      const redirectUrl = `/login/?role=${roleParam}&redirect=${encodeURIComponent(url.pathname + url.search)}`;
      return {
        ok: false as const,
        response: new Response(null, {
          status: 302,
          headers: { Location: redirectUrl, 'Cache-Control': 'no-store' },
        }),
      };
    }
    return { ok: false as const, response: errorResponse('Authentication required', 401, 'UNAUTHORIZED') };
  }
  const pathname = new URL(request.url).pathname;
  if (
    staff.accountScope === 'PARTNER' &&
    (pathname.startsWith('/admin') || pathname.startsWith('/api/admin'))
  ) {
    return {
      ok: false as const,
      response: errorResponse('Forbidden: HSR internal access only', 403, 'FORBIDDEN'),
    };
  }
  if (!allowedRoles.includes(staff.role)) {
    return { ok: false as const, response: errorResponse('Forbidden', 403, 'FORBIDDEN') };
  }
  return { ok: true as const, staff };
}

export async function requireStationScope(
  request: Request,
  env: Env,
  stationId: string,
  allowedRoles?: StaffRole[]
): Promise<{ staff: StaffContext } | Response> {
  const staff = await getStaffContext(request, env);
  if (!staff) {
    const accept = request.headers.get('accept') || '';
    if (accept.includes('text/html') && request.method === 'GET') {
      const url = new URL(request.url);
      const roleParam = url.pathname.startsWith('/partner')
        ? 'partner'
        : allowedRoles && allowedRoles.length === 1 && allowedRoles[0] === 'OWNER'
          ? 'admin'
          : 'staff';
      const redirectUrl = `/login/?role=${roleParam}&redirect=${encodeURIComponent(url.pathname + url.search)}`;
      return new Response(null, {
        status: 302,
        headers: { Location: redirectUrl, 'Cache-Control': 'no-store' },
      });
    }
    return errorResponse('Authentication required', 401, 'UNAUTHORIZED');
  }
  if (allowedRoles?.length && !allowedRoles.includes(staff.role)) {
    return errorResponse('Forbidden', 403, 'FORBIDDEN');
  }
  if (!assertStationAccess(staff, stationId)) {
    return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
  }
  return { staff };
}

export function sessionConfigurationError(request: Request, env: Env): Response {
  const reference = crypto.randomUUID();
  const environment = env?.HSR_ENVIRONMENT === 'preview' ? 'preview'
    : env?.HSR_ENVIRONMENT === 'production' ? 'production' : 'unknown';
  console.error('AUTH_CONFIG_ERROR', { reference, environment, reason: 'session_signing_unavailable' });
  const message = request.headers.get('accept-language')?.startsWith('hi')
    ? 'अभी साइन इन नहीं हो पा रहा है। HSR डेस्क को यह कोड बताएं'
    : 'Sign-in is temporarily unavailable. Please give HSR Desk this reference';
  return errorResponse(message + ' ' + reference, 500, 'AUTH_CONFIG_ERROR');
}
