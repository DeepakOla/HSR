import type { APIRoute } from 'astro';
import {
  createStaffSessionToken,
  isHttpsRequest,
  SESSION_COOKIE_NAME,
  type StaffRole as AuthStaffRole,
  verifyAccessJwt,
  verifyStaffPassword,
} from '../../../../lib/auth';
import { errorResponse } from '../../../../lib/utils';
import { getRuntimeEnv } from '../../../../lib/runtime-env';
import { validateOrigin } from '../../../../lib/security';
import { checkRateLimit, limitKey } from '../../../../lib/rate-limit';
import type { StaffLoginRequest, StaffLoginResponse, StaffRole } from '../../../../types/hsr-contracts';

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  if (!checkRateLimit(limitKey(request, 'staff-login'), 15, 60_000)) {
    return errorResponse('Too many login attempts. Please wait and try again.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  if (!env?.DB) {
    return errorResponse('Database connection unavailable', 500, 'DB_UNAVAILABLE');
  }

  try {
    const body = (await request.json()) as StaffLoginRequest & { pin?: string };
    const accessEmail = await verifyAccessJwt(request, env);
    const identifier = (body.usernameOrEmail || accessEmail || '').trim().toLowerCase();

    if (!identifier) {
      return errorResponse('Username or email is required', 400, 'MISSING_CREDENTIALS');
    }

    const staff = await env.DB.prepare(
      `SELECT id, email, username_or_email, full_name, role, staff_role, password_hash, is_active, can_verify_payments
       FROM staff_users
       WHERE (lower(email) = ? OR lower(COALESCE(username_or_email, '')) = ?) AND is_active = 1`
    )
      .bind(identifier, identifier)
      .first<{
        id: string | number;
        email: string;
        username_or_email: string | null;
        full_name: string | null;
        role: string;
        staff_role: string | null;
        password_hash: string | null;
        is_active: number;
        can_verify_payments: number;
      }>();

    if (!staff) {
      return errorResponse('Invalid username or unauthorized staff account', 401, 'INVALID_CREDENTIALS');
    }

    const accessMatches =
      Boolean(accessEmail) &&
      (accessEmail === staff.email.toLowerCase() ||
        (staff.username_or_email && accessEmail === staff.username_or_email.toLowerCase()));

    if (!accessMatches) {
      const credential =
        typeof body.password === 'string' && body.password.length > 0
          ? body.password
          : typeof body.pin === 'string'
            ? body.pin
            : '';
      const validPassword = await verifyStaffPassword(credential, staff.password_hash);
      if (!validPassword) {
        return errorResponse('Invalid password or unauthorized staff credentials', 401, 'INVALID_CREDENTIALS');
      }
    }

    if (staff.role !== 'OWNER' && staff.role !== 'RECEPTIONIST') {
      return errorResponse('Invalid staff account role configuration', 401, 'INVALID_CREDENTIALS');
    }
    const sessionRole: AuthStaffRole = staff.role;
    const effectiveRole = (staff.staff_role || staff.role) as StaffRole;

    // Check expected workspace if provided
    if (body.expectedWorkspace === 'ADMIN' && effectiveRole !== 'ADMIN_OWNER' && effectiveRole !== 'OWNER') {
      return errorResponse('Admin console access requires Owner credentials', 403, 'FORBIDDEN_WORKSPACE');
    }

    try {
      await env.DB.prepare("UPDATE staff_users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
        .bind(staff.id)
        .run();
    } catch {
      // Ignore if column absent
    }

    let redirectUrl: '/staff/reception/' | '/staff/testing/' | '/admin/' = '/staff/reception/';
    if (effectiveRole === 'ADMIN_OWNER' || effectiveRole === 'OWNER') {
      redirectUrl = '/admin/';
    } else if (effectiveRole === 'TECHNICIAN') {
      redirectUrl = '/staff/testing/';
    }

    const sessionToken = await createStaffSessionToken(staff.email, sessionRole, env);

    const secureFlag = isHttpsRequest(request) ? '; Secure' : '';
    const cookieHeader = `${SESSION_COOKIE_NAME}=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secureFlag}`;

    const responsePayload: StaffLoginResponse = {
      staffUserId: String(staff.id),
      fullName: staff.full_name || staff.email,
      role: effectiveRole,
      canVerifyPayments: staff.can_verify_payments === 1,
      redirectUrl,
    };

    return new Response(JSON.stringify({ success: true, data: responsePayload }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': cookieHeader,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    return errorResponse(err?.message || 'Authentication error', 500, 'SERVER_ERROR');
  }
};
