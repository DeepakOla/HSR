import type { APIRoute } from 'astro';
import { z } from 'zod';
import {
  createStaffSessionToken,
  getStaffContext,
  hashStaffPassword,
  isHttpsRequest,
  SESSION_COOKIE_NAME,
  validateStaffCredentialPolicy,
  verifyStaffPassword,
} from '../../../../lib/auth';
import { getDb } from '../../../../lib/db';
import { getRuntimeEnv } from '../../../../lib/runtime-env';
import { validateOrigin } from '../../../../lib/security';
import { checkRateLimit, limitKey } from '../../../../lib/rate-limit';
import { errorResponse } from '../../../../lib/utils';

export const prerender = false;

const changePinSchema = z.object({
  currentPin: z.string().min(1, 'Current PIN or password is required'),
  newPin: z.string().trim().min(1, 'New PIN or password is required').max(64),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  if (!checkRateLimit(limitKey(request, 'staff-change-pin'), 10, 60_000)) {
    return errorResponse('Too many PIN update attempts. Please try again shortly.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  const staff = await getStaffContext(request, env);
  if (!staff) {
    return errorResponse('Authentication required', 401, 'UNAUTHORIZED');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse('Invalid JSON payload', 400, 'INVALID_BODY');
  }

  const parsed = changePinSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || 'Invalid PIN input', 400, 'VALIDATION_ERROR');
  }

  const policy = validateStaffCredentialPolicy(parsed.data.newPin);
  if (!policy.ok) {
    return errorResponse(policy.message, 400, 'VALIDATION_ERROR');
  }

  const db = getDb({ locals });
  const row = await db
    .prepare('SELECT id, password_hash FROM staff_users WHERE id = ? AND is_active = 1 LIMIT 1')
    .bind(staff.id)
    .first<{ id: number; password_hash: string | null }>();

  if (!row) {
    return errorResponse('Staff account not found', 404, 'NOT_FOUND');
  }

  if (!row.password_hash || row.password_hash.trim().length === 0) {
    return errorResponse(
      'Security PIN/password is not initialized on this account. Ask an owner to reset it.',
      401,
      'INVALID_CURRENT_PIN'
    );
  }

  const valid = await verifyStaffPassword(parsed.data.currentPin, row.password_hash);
  if (!valid) {
    return errorResponse('Current PIN / password is incorrect', 401, 'INVALID_CURRENT_PIN');
  }

  const nextHash = await hashStaffPassword(parsed.data.newPin);
  await db.batch([
    db
      .prepare(
        'UPDATE staff_users SET password_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?'
      )
      .bind(nextHash, row.id),
    db
      .prepare(
        `UPDATE auth_sessions
         SET revoked_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE staff_user_id = ? AND revoked_at IS NULL`
      )
      .bind(String(row.id)),
  ]);

  const updated = await db
    .prepare('SELECT COALESCE(token_version, 1) AS token_version FROM staff_users WHERE id = ?')
    .bind(row.id)
    .first<{ token_version: number }>();
  const newToken = await createStaffSessionToken(
    staff.email,
    staff.role,
    env,
    Number(updated?.token_version ?? 2)
  );
  const secureFlag = isHttpsRequest(request) ? '; Secure' : '';
  const cookieHeader = `${SESSION_COOKIE_NAME}=${newToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}${secureFlag}`;

  return new Response(
    JSON.stringify({
      success: true,
      data: {
        updated: true,
        sessionsRevoked: true,
        message: 'Security PIN updated successfully. Other active sessions have been signed out.',
      },
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': cookieHeader,
        'Cache-Control': 'no-store',
      },
    }
  );
};
