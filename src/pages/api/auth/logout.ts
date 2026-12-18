import type { APIRoute } from 'astro';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { CUSTOMER_SESSION_COOKIE_NAME, customerCookie, hashSha256 } from '../../../lib/customer-auth';
import { isHttpsRequest, revokeStaffSession, SESSION_COOKIE_NAME } from '../../../lib/auth';
import { validateOrigin } from '../../../lib/security';

function buildClearCookiesHeaders(request: Request): Headers {
  const secureFlag = isHttpsRequest(request) ? '; Secure' : '';
  const headers = new Headers();
  headers.append(
    'Set-Cookie',
    `${CUSTOMER_SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secureFlag}`
  );
  headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secureFlag}`
  );
  headers.set('Cache-Control', 'no-store');
  return headers;
}

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  try {
    const env = getRuntimeEnv(locals);
    const token = customerCookie(request);
    if (token) await env.DB.prepare(`UPDATE auth_sessions SET revoked_at = datetime('now')
      WHERE actor_type = 'CUSTOMER' AND session_token_hash = ? AND revoked_at IS NULL`)
      .bind(await hashSha256(token)).run();
    await revokeStaffSession(request, env);
  } catch {
    return Response.json({ success: false, message: 'Sign out unavailable. Please retry.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const headers = buildClearCookiesHeaders(request);
  headers.set('Content-Type', 'application/json');

  return new Response(JSON.stringify({ success: true, message: 'Logged out successfully' }), {
    status: 200,
    headers,
  });
};

export const GET: APIRoute = async () => {
  return new Response(
    JSON.stringify({
      success: false,
      error: {
        code: 'METHOD_NOT_ALLOWED',
        message: 'Use POST /api/auth/logout/ to sign out.',
      },
    }),
    {
      status: 405,
      headers: {
        Allow: 'POST',
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    }
  );
};
