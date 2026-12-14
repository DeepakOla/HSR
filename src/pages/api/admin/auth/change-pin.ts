import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getStaffContext, hashStaffPassword, validateStaffCredentialPolicy, verifyStaffPassword } from '../../../../lib/auth';
import { getDb } from '../../../../lib/db';
import { getRuntimeEnv } from '../../../../lib/runtime-env';
import { validateOrigin } from '../../../../lib/security';
import { checkRateLimit, limitKey } from '../../../../lib/rate-limit';
import { errorResponse, jsonResponse } from '../../../../lib/utils';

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
  await db
    .prepare('UPDATE staff_users SET password_hash = ? WHERE id = ?')
    .bind(nextHash, row.id)
    .run();

  return jsonResponse({ updated: true, message: 'Security PIN updated successfully.' });
};
