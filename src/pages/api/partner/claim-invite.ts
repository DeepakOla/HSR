import type { APIRoute } from 'astro';
import { z } from 'zod';
import {
  createStaffSessionToken,
  hashStaffPassword,
  isHttpsRequest,
  SESSION_COOKIE_NAME,
} from '../../../lib/auth';
import { getDb } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, normalizePhoneIndian, sha256 } from '../../../lib/utils';

export const prerender = false;

const claimInviteSchema = z.object({
  token: z.string().trim().min(8).max(256),
  email: z.string().trim().email().max(160),
  fullName: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(20).optional().nullable(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  if (!checkRateLimit(limitKey(request, 'partner-claim-invite'), 15, 60_000)) {
    return errorResponse('Too many claim attempts. Please try again shortly.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('Database unavailable', 500, 'DB_UNAVAILABLE');

  const rawBody = await request.json().catch(() => null);
  const parsed = claimInviteSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const msg =
      firstIssue?.path[0] === 'password'
        ? 'Password must be at least 8 characters long.'
        : 'Please provide a valid invite token, email address, and 8+ character password.';
    return errorResponse(msg, 400, 'VALIDATION_ERROR');
  }

  const cleanEmail = parsed.data.email.trim().toLowerCase();
  const cleanName = (parsed.data.fullName || '').trim() || cleanEmail.split('@')[0];
  let cleanPhone = '';
  if (parsed.data.phone && parsed.data.phone.trim()) {
    try {
      cleanPhone = normalizePhoneIndian(parsed.data.phone);
    } catch {
      return errorResponse('Please enter a valid 10-digit Indian mobile number.', 400, 'INVALID_PHONE');
    }
  }

  const tokenHash = sha256(parsed.data.token.trim());
  const db = getDb({ locals } as any);

  const station = await db
    .prepare(
      `SELECT id, name, invite_token_hash, invite_token_expires_at, invite_claimed_at
       FROM stations
       WHERE invite_token_hash = ?
       LIMIT 1`
    )
    .bind(tokenHash)
    .first<{
      id: string;
      name: string;
      invite_token_hash: string | null;
      invite_token_expires_at: string | null;
      invite_claimed_at: string | null;
    }>();

  if (!station) {
    return errorResponse('Invalid or unrecognized partner invite token.', 400, 'INVALID_INVITE_TOKEN');
  }

  if (station.invite_claimed_at) {
    return errorResponse('This partner invite link has already been claimed.', 409, 'INVITE_ALREADY_CLAIMED');
  }

  // Prevent partner invite claim from hijacking or overwriting an internal HSR staff/owner account
  const existingStaff = await db
    .prepare('SELECT id, role, staff_role, account_scope FROM staff_users WHERE lower(email) = ? LIMIT 1')
    .bind(cleanEmail)
    .first<{ id: number; role: string; staff_role: string | null; account_scope: string | null }>();

  if (
    existingStaff &&
    (existingStaff.role === 'OWNER' ||
      existingStaff.staff_role === 'ADMIN_OWNER' ||
      existingStaff.account_scope === 'INTERNAL')
  ) {
    return errorResponse(
      'This email belongs to an internal HSR account and cannot claim a partner invite.',
      409,
      'EMAIL_CONFLICT'
    );
  }

  // Atomic one-time claim gate: only succeeds when unclaimed and not expired
  const claimRes = await db
    .prepare(
      `UPDATE stations
       SET invite_claimed_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ?
         AND invite_token_hash = ?
         AND invite_claimed_at IS NULL
         AND invite_token_expires_at IS NOT NULL
         AND invite_token_expires_at > datetime('now')`
    )
    .bind(station.id, tokenHash)
    .run();

  if ((claimRes.meta?.changes ?? 0) < 1) {
    const recheck = await db
      .prepare(
        `SELECT invite_claimed_at,
                CASE WHEN invite_token_expires_at IS NULL OR invite_token_expires_at <= datetime('now') THEN 1 ELSE 0 END AS is_expired
         FROM stations WHERE id = ?`
      )
      .bind(station.id)
      .first<{ invite_claimed_at: string | null; is_expired: number }>();

    if (recheck?.invite_claimed_at) {
      return errorResponse('This partner invite link has already been claimed.', 409, 'INVITE_ALREADY_CLAIMED');
    }
    if (recheck?.is_expired === 1) {
      return errorResponse('This partner invite link has expired. Please request a fresh invite from HSR.', 400, 'INVITE_EXPIRED');
    }
    return errorResponse('Invalid or expired partner invite token.', 400, 'INVALID_INVITE_TOKEN');
  }

  const passwordHash = await hashStaffPassword(parsed.data.password);

  if (existingStaff) {
    await db
      .prepare(
        `UPDATE staff_users
         SET username_or_email = COALESCE(username_or_email, ?),
             full_name = CASE WHEN ? != '' THEN ? ELSE full_name END,
             phone_e164 = CASE WHEN ? != '' THEN ? ELSE phone_e164 END,
             role = 'RECEPTIONIST',
             staff_role = 'RECEPTIONIST',
             account_scope = 'PARTNER',
             password_hash = ?,
             default_station_id = ?,
             can_access_all_stations = 0,
             can_verify_payments = 1,
             is_active = 1,
             token_version = COALESCE(token_version, 1) + 1,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`
      )
      .bind(
        cleanEmail,
        cleanName,
        cleanName,
        cleanPhone,
        cleanPhone,
        passwordHash,
        station.id,
        existingStaff.id
      )
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO staff_users (
          email, username_or_email, full_name, phone_e164, role, staff_role, account_scope,
          password_hash, default_station_id, can_access_all_stations, can_verify_payments, is_active, updated_at
        ) VALUES (?, ?, ?, ?, 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', ?, ?, 0, 1, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`
      )
      .bind(cleanEmail, cleanEmail, cleanName, cleanPhone, passwordHash, station.id)
      .run();
  }

  // Scope station_staff_access exclusively to this station as STATION_OWNER
  await db
    .prepare(
      `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
       VALUES (?, ?, 'STATION_OWNER', 1)
       ON CONFLICT(station_id, user_identifier) DO UPDATE SET
         role = 'STATION_OWNER',
         is_active = 1`
    )
    .bind(station.id, cleanEmail)
    .run();

  const staffRow = await db
    .prepare('SELECT COALESCE(token_version, 1) AS token_version FROM staff_users WHERE lower(email) = ? LIMIT 1')
    .bind(cleanEmail)
    .first<{ token_version: number }>();

  const sessionToken = await createStaffSessionToken(
    cleanEmail,
    'RECEPTIONIST',
    env,
    Number(staffRow?.token_version ?? 1)
  );
  const secureFlag = isHttpsRequest(request) ? '; Secure' : '';
  const cookie = `${SESSION_COOKIE_NAME}=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secureFlag}`;

  const res = jsonResponse({
    claimed: true,
    stationId: station.id,
    stationName: station.name,
    email: cleanEmail,
    accountScope: 'PARTNER',
    redirect: `/partner/?stationId=${encodeURIComponent(station.id)}`,
  });
  res.headers.set('Set-Cookie', cookie);
  return res;
};
