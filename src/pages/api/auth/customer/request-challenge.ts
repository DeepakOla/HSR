import type { APIRoute } from 'astro';
import { z } from 'zod';
import { hashSha256 } from '../../../../lib/customer-auth';
import { isNonProdDevOrTest } from '../../../../lib/auth';
import { dispatchOtpChallenge } from '../../../../lib/zero-cost-messaging';
import { jsonResponse, errorResponse } from '../../../../lib/utils';
import { getRuntimeEnv } from '../../../../lib/runtime-env';
import { validateOrigin } from '../../../../lib/security';
import { otpWindowCount, checkOtpD1RateLimit, checkRateLimit, limitKey } from '../../../../lib/rate-limit';
import type {
  RequestCustomerChallengeRequest,
  RequestCustomerChallengeResponse,
  AuthChallengeChannel,
} from '../../../../types/hsr-contracts';

function generateSixDigitOtp(): string {
  const range = 1_000_000;
  const maxUnbiased = Math.floor(0x1_0000_0000 / range) * range;
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < maxUnbiased) {
      return String(buf[0] % range).padStart(6, '0');
    }
  }
}

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  if (!checkRateLimit(limitKey(request, 'customer-otp'), 10, 60_000)) {
    return errorResponse('Too many OTP requests. Please wait a minute and try again.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  if (!env?.DB) {
    return errorResponse('Database connection unavailable', 500, 'DB_UNAVAILABLE');
  }

  try {
    const body = (await request.json().catch(() => null)) as RequestCustomerChallengeRequest | null;
    if (typeof body?.identifier !== 'string' || body.identifier.length > 300 ||
        (body.vehicleRegContext != null && (typeof body.vehicleRegContext !== 'string' || body.vehicleRegContext.length > 32))) {
      return errorResponse('Invalid verification details', 400, 'INVALID_IDENTIFIER');
    }
    const rawIdentifier = (body.identifier || '').trim();

    if (!rawIdentifier) {
      return errorResponse('Mobile number or email is required', 400, 'INVALID_IDENTIFIER');
    }

    const isEmail = rawIdentifier.includes('@');
    let identifier = rawIdentifier;
    let channel: AuthChallengeChannel = 'SMS_OTP';

    if (isEmail) {
      const normalizedEmail = rawIdentifier.toLowerCase();
      const emailCheck = z.email().safeParse(normalizedEmail);
      if (!emailCheck.success || normalizedEmail.length > 254) {
        return errorResponse('Please enter a valid email address', 400, 'INVALID_EMAIL');
      }
      identifier = normalizedEmail;
      channel = 'EMAIL_MAGIC_LINK';
    } else {
      if (/[a-zA-Z]/.test(rawIdentifier)) {
        return errorResponse('Please enter a valid 10-digit Indian mobile number', 400, 'INVALID_PHONE');
      }
      const digits = rawIdentifier.replace(/\D/g, '');
      const validTenDigit = /^[6-9]\d{9}$/.test(digits);
      const validWithCountryCode = /^91[6-9]\d{9}$/.test(digits);
      if (!validTenDigit && !validWithCountryCode) {
        return errorResponse('Please enter a valid 10-digit mobile number', 400, 'INVALID_PHONE');
      }
      const cleanTenDigit = validWithCountryCode ? digits.slice(2) : digits;
      identifier = `+91${cleanTenDigit}`;
      channel = body.preferredChannel === 'WHATSAPP_OTP' ? 'WHATSAPP_OTP' : 'SMS_OTP';
    }

    const windowMinutes = 15;
    const maxRequests = 5;
    const host = new URL(request.url).hostname;
    const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    const fixture = import.meta.env.MODE === 'test' && !env.HSR_ENVIRONMENT && host.endsWith('.example');
    const allowStaticDevOtp = isNonProdDevOrTest() && env.HSR_ENVIRONMENT !== 'preview' &&
      (local || fixture) && env.DEV_OTP_ENABLED !== 'false';
    const code = allowStaticDevOtp ? '123456' : generateSixDigitOtp();
    const codeHash = await hashSha256(code);
    const magicToken = isEmail ? `hsr_magic_${crypto.randomUUID()}` : null;
    const magicTokenHash = magicToken ? await hashSha256(magicToken) : null;

    const challengeId = `chal_${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString(); // 10 minutes

    // The conditional insert and invalidation share a D1 transaction. A losing
    // request must neither consume the winner nor dispatch a second code.
    const [created] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO auth_challenges (
          id, target_channel, identifier, code_hash, magic_token_hash, vehicle_reg_context, expires_at
        ) SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM auth_challenges
          WHERE identifier = ? AND consumed_at IS NULL AND julianday(expires_at) > julianday('now')
          AND julianday(created_at) > julianday('now', '-30 seconds'))
          AND (${otpWindowCount}) < ?`
      ).bind(challengeId, channel, identifier, codeHash, magicTokenHash,
        body.vehicleRegContext ? body.vehicleRegContext.toUpperCase().replace(/[^A-Z0-9]/g, '') : null,
        expiresAt, identifier, identifier, `-${windowMinutes} minutes`, maxRequests),
      env.DB.prepare(
        `UPDATE auth_challenges SET consumed_at = datetime('now')
         WHERE identifier = ? AND consumed_at IS NULL AND id != ?
           AND EXISTS (SELECT 1 FROM auth_challenges WHERE id = ?)`
      ).bind(identifier, challengeId, challengeId),
    ]);
    if (!created.meta.changes) {
      const allowedByD1 = await checkOtpD1RateLimit(env.DB, identifier, maxRequests, windowMinutes);
      if (!allowedByD1) {
        return errorResponse('Too many verification requests for this contact. Please wait 15 minutes and try again.', 429, 'RATE_LIMITED');
      }
      return errorResponse('Please wait 30 seconds before requesting a new verification code.', 429, 'OTP_COOLDOWN');
    }

    // Dispatch OTP via Resend / Cloudflare Email / SMS / WhatsApp provider (non-blocking if fallback mode)
    const dispatchResult = await dispatchOtpChallenge(env, {
      identifier,
      channel,
      code,
      magicToken,
      idempotencyKey: challengeId,
    }).catch(() => ({ dispatched: false, provider: 'NONE' as const }));

    // Mask identifier for safe client display
    let maskedIdentifier = identifier;
    if (isEmail) {
      const [user, domain] = identifier.split('@');
      maskedIdentifier = `${user.slice(0, 2)}***@${domain}`;
    } else {
      maskedIdentifier = `+91 ******${identifier.slice(-4)}`;
    }

    const responsePayload: RequestCustomerChallengeResponse & { deliveryProvider?: string } = {
      challengeId,
      channelUsed: channel,
      maskedIdentifier,
      expiresInSeconds: 600,
      deliveryProvider: dispatchResult.provider,
    };

    return jsonResponse(responsePayload, 200);
  } catch {
    return errorResponse('Failed to request authentication code', 500, 'SERVER_ERROR');
  }
};
