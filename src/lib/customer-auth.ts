import { getSessionSecret } from './auth';

export const CUSTOMER_SESSION_COOKIE_NAME = 'hsr_customer_session';

export interface CustomerSessionPayload {
  partyId: string;
  fullName: string;
  phoneE164: string;
  email?: string | null;
  exp: number;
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

export async function createCustomerSessionToken(
  payload: Omit<CustomerSessionPayload, 'exp'>,
  env: Env
): Promise<string> {
  const secret = getSessionSecret(env);
  const exp = Math.floor(Date.now() / 1000) + 30 * 24 * 3600; // 30 days
  const sessionData = { ...payload, exp, nonce: crypto.randomUUID() };
  const payloadStr = JSON.stringify(sessionData);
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
  const token = `${payloadB64}.${sigB64}`;
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM auth_sessions WHERE id IN (
      SELECT id FROM auth_sessions WHERE actor_type='CUSTOMER' AND expires_at <= ? LIMIT 100
    )`).bind(new Date().toISOString()),
    env.DB.prepare(`INSERT INTO auth_sessions(session_token_hash, party_id, actor_type, role_scope, expires_at)
      VALUES (?, ?, 'CUSTOMER', 'CUSTOMER', ?)`)
      .bind(await hashSha256(token), payload.partyId, new Date(exp * 1000).toISOString()),
  ]);
  return token;
}

export async function verifyCustomerSessionToken(
  token: string,
  env: Env
): Promise<CustomerSessionPayload | null> {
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

    const payload = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(payloadB64))
    ) as CustomerSessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= now || !payload.partyId || !payload.phoneE164) {
      return null;
    }
    const active = await env.DB.prepare(
      `SELECT 1 FROM auth_sessions WHERE session_token_hash = ? AND party_id = ?
       AND actor_type='CUSTOMER' AND role_scope='CUSTOMER' AND revoked_at IS NULL AND unixepoch(expires_at) > ?`
    ).bind(await hashSha256(token), payload.partyId, now).first();
    return active ? payload : null;
  } catch {
    return null;
  }
}

export async function getCustomerSessionFromCookie(
  request: Request,
  env: Env
): Promise<CustomerSessionPayload | null> {
  const token = customerCookie(request);
  return token ? verifyCustomerSessionToken(token, env) : null;
}

export function customerCookie(request: Request): string | null {
  const cookieHeader = request.headers.get('cookie') || '';
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${CUSTOMER_SESSION_COOKIE_NAME}=([^;]+)`));
  if (!match) return null;
  return match[1].trim();
}

export async function hashSha256(raw: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
