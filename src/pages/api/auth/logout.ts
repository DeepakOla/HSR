import type { APIRoute } from 'astro';
import { CUSTOMER_SESSION_COOKIE_NAME } from '../../../lib/customer-auth';
import { isHttpsRequest, SESSION_COOKIE_NAME } from '../../../lib/auth';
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

export const POST: APIRoute = async ({ request }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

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
