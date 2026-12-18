import type { APIRoute } from 'astro';
import { z } from 'zod';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse } from '../../../lib/utils';

export const prerender = false;

const identifySchema = z.object({
  identifier: z.string().trim().min(3).max(160),
});

export const POST: APIRoute = async ({ request }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  if (!checkRateLimit(limitKey(request, 'auth-identify'), 30, 60_000)) {
    return errorResponse('Too many lookup requests. Please wait a moment.', 429, 'RATE_LIMITED');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse('Invalid JSON payload', 400, 'INVALID_BODY');
  }

  const parsed = identifySchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse('Please enter a valid 10-digit mobile number or email address.', 400, 'INVALID_IDENTIFIER');
  }

  const raw = parsed.data.identifier.trim();
  const isEmail = raw.includes('@');

  if (!isEmail) {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) {
      return errorResponse('Please enter a valid 10-digit mobile number.', 400, 'INVALID_PHONE');
    }
    return jsonResponse({ kind: 'MOBILE_CUSTOMER' });
  }

  const email = raw.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return errorResponse('Please enter a valid email address.', 400, 'INVALID_EMAIL');
  }

  // Staff use the dedicated sign-in tab. Never query account membership here.
  return jsonResponse({ kind: 'EMAIL_CUSTOMER' });
};
