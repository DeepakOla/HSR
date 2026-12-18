import type { APIRoute } from 'astro';
import { getDb } from '../../../../lib/db';
import { getRuntimeEnv } from '../../../../lib/runtime-env';
import {
  createStaffSessionToken,
  denyStaffLogin,
  getSessionSecret,
  sessionConfigurationError,
  getStaffContext,
  isHttpsRequest,
  isStaffAccountLocked,
  recordFailedStaffLogin,
  resetStaffLoginLockout,
  revokeStaffSession,
  SESSION_COOKIE_NAME,
  verifyAccessJwt,
  verifyStaffPassword,
  type StaffRole,
} from '../../../../lib/auth';
import { validateOrigin } from '../../../../lib/security';
import { checkRateLimit, limitKey } from '../../../../lib/rate-limit';
import { jsonResponse, errorResponse } from '../../../../lib/utils';

export const prerender = false;

export const GET: APIRoute = async ({ request, locals }) => {
  const env = getRuntimeEnv(locals);
  const staff = await getStaffContext(request, env);
  return jsonResponse({
    authenticated: !!staff,
    staff: staff || null,
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  if (!checkRateLimit(limitKey(request, 'staff-session'), 15, 60_000)) {
    return errorResponse('Too many login attempts. Please try again shortly.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  try {
    getSessionSecret(env);
  } catch {
    return sessionConfigurationError(request, env);
  }

  const db = getDb({ locals });

  let body: any = null;
  try {
    const raw = await request.text();
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return errorResponse('Invalid JSON payload', 400, 'INVALID_BODY');
  }

  const accessEmail = await verifyAccessJwt(request, env);
  const requestedEmail = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const email = requestedEmail || accessEmail || '';

  if (!email || !email.includes('@')) {
    return errorResponse('Please provide a valid staff email address', 400, 'INVALID_EMAIL');
  }

  let staffUser: {
    id: number;
    email: string;
    role: StaffRole;
    account_scope?: string;
    staff_role?: string | null;
    password_hash?: string | null;
    locked_until?: string | null;
    token_version?: number | null;
  } | null = null;

  try {
    staffUser = await db
      .prepare('SELECT id, email, role, staff_role, account_scope, password_hash, locked_until, COALESCE(token_version, 1) AS token_version FROM staff_users WHERE lower(email) = ? AND is_active = 1')
      .bind(email)
      .first();
  } catch {
    console.error('[admin/auth/session] Failed to load staff lockout state');
    return errorResponse('Unable to verify account security state', 500, 'LOCKOUT_STATE_ERROR');
  }

  if (!staffUser) {
    return denyStaffLogin();
  }

  const accessVerified = Boolean(accessEmail && accessEmail === staffUser.email.toLowerCase());
  if (!accessVerified) {
    if (isStaffAccountLocked(staffUser.locked_until)) {
      return denyStaffLogin();
    }
    const credential =
      typeof body?.password === 'string' && body.password.length > 0
        ? body.password
        : typeof body?.pin === 'string'
          ? body.pin
          : '';
    const passwordVerified = await verifyStaffPassword(credential, staffUser.password_hash);
    if (!passwordVerified) {
      try {
        await recordFailedStaffLogin(db, staffUser.id);
      } catch {
        console.error('[admin/auth/session] Failed to record failed staff attempt');
        return errorResponse('Unable to persist account lockout state', 500, 'LOCKOUT_UPDATE_ERROR');
      }
      return errorResponse('Invalid credentials', 401, 'INVALID_CREDENTIALS');
    }
  }

  try {
    await resetStaffLoginLockout(db, staffUser.id);
  } catch {
    console.error('[admin/auth/session] Failed to reset staff lockout state');
    return errorResponse('Unable to reset account lockout state', 500, 'LOCKOUT_RESET_ERROR');
  }

  const token = await createStaffSessionToken(
    staffUser.email,
    staffUser.role,
    env,
    Number(staffUser.token_version ?? 1)
  );
  const secureFlag = isHttpsRequest(request) ? '; Secure' : '';
  const cookie = `${SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secureFlag}`;

  const effectiveRole = staffUser.staff_role || (staffUser.role === 'OWNER' ? 'ADMIN_OWNER' : 'RECEPTIONIST');
  let workspaces: Array<{ label: string; url: string; role: string }> = [];
  const partner = staffUser.account_scope === 'PARTNER';
  if (!partner && staffUser.role === 'OWNER') {
    workspaces = [
      { label: 'HSR Owner Executive Console', url: '/admin/owner/', role: 'OWNER' },
      { label: 'Partner Station Portal', url: '/partner/', role: 'STATION_OWNER' },
      { label: 'Reception Desk', url: '/admin/reception/', role: 'RECEPTIONIST' },
    ];
  } else {
    try {
      const assigned = await db
        .prepare(
          `SELECT ssa.station_id, ssa.role AS station_role, s.name AS station_name
           FROM station_staff_access ssa
           LEFT JOIN stations s ON s.id = ssa.station_id
           WHERE lower(ssa.user_identifier) = ? AND ssa.is_active = 1
           ORDER BY s.name ASC`
        )
        .bind(staffUser.email.toLowerCase())
        .all<{ station_id: string; station_role: string; station_name: string | null }>();
      for (const row of assigned.results || []) {
        workspaces.push({
          label: `${row.station_name || row.station_id} (${row.station_role === 'STATION_OWNER' ? 'Station Owner' : 'Operator'})`,
          url: `/partner/?stationId=${encodeURIComponent(row.station_id)}`,
          role: row.station_role,
        });
      }
    } catch {
      // Partial test schemas may not include station_staff_access
    }
    if (partner) {
      if (!workspaces.length) return errorResponse('No assigned station', 403, 'NO_STATION');
    } else if (effectiveRole === 'TECHNICIAN') {
      workspaces.push({ label: '300-Bar Testing Workbench', url: '/staff/testing/', role: 'TECHNICIAN' });
    } else {
      workspaces.push({ label: 'Reception Desk', url: '/admin/reception/', role: 'RECEPTIONIST' });
    }
  }

  const redirect = partner ? workspaces[0].url
    : staffUser.role === 'OWNER' ? '/admin/owner/'
    : effectiveRole === 'TECHNICIAN' ? '/staff/testing/' : '/admin/reception/';

  return new Response(
    JSON.stringify({
      success: true,
      message: 'Authentication successful',
      redirect,
      workspaces,
      staff: {
        id: Number(staffUser.id),
        email: staffUser.email,
        role: staffUser.role,
        staffRole: effectiveRole,
        accountScope: partner ? 'PARTNER' : 'INTERNAL',
      },
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': cookie,
        'Cache-Control': 'no-store',
      },
    }
  );
};

export const DELETE: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const secureFlag = isHttpsRequest(request) ? '; Secure' : '';
  try {
    await revokeStaffSession(request, getRuntimeEnv(locals));
  } catch {
    return errorResponse('Sign out unavailable. Please retry.', 503, 'LOGOUT_FAILED');
  }
  const clearCookie = `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secureFlag}`;
  return new Response(
    JSON.stringify({
      success: true,
      message: 'Logged out successfully',
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': clearCookie,
        'Cache-Control': 'no-store',
      },
    }
  );
};
