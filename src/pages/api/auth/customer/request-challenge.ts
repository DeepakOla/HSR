import type { APIRoute } from 'astro';
import { z } from 'zod';
import { hashSha256 } from '../../../../lib/customer-auth';
import { isNonProdDevOrTest } from '../../../../lib/auth';
import { dispatchOtpChallenge } from '../../../../lib/zero-cost-messaging';
import { jsonResponse, errorResponse } from '../../../../lib/utils';
import { getRuntimeEnv } from '../../../../lib/runtime-env';
import { validateOrigin } from '../../../../lib/security';
import { checkRateLimit, limitKey } from '../../../../lib/rate-limit';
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
  if (request.headers.has('origin')) {
    const originErr = validateOrigin(request);
    if (originErr) return originErr;
  }

  if (!checkRateLimit(limitKey(request, 'customer-otp'), 10, 60_000)) {
    return errorResponse('Too many OTP requests. Please wait a minute and try again.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  if (!env?.DB) {
    return errorResponse('Database connection unavailable', 500, 'DB_UNAVAILABLE');
  }

  try {
    const body = (await request.json()) as RequestCustomerChallengeRequest;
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

    const recentActive = await env.DB.prepare(
      `SELECT id FROM auth_challenges
       WHERE identifier = ?
         AND consumed_at IS NULL
         AND expires_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-30 seconds')
       LIMIT 1`
    )
      .bind(identifier)
      .first<{ id: string }>();

    if (recentActive) {
      return errorResponse('Please wait 30 seconds before requesting a new verification code.', 429, 'OTP_COOLDOWN');
    }

    let isWorkersDev = false;
    try {
      isWorkersDev = new URL(request.url).hostname.endsWith('.workers.dev');
    } catch {
      isWorkersDev = false;
    }

    const allowStaticDevOtp =
      isNonProdDevOrTest() && !isWorkersDev && env.DEV_OTP_ENABLED !== 'false';
    const code = allowStaticDevOtp ? '123456' : generateSixDigitOtp();
    const codeHash = await hashSha256(code);
    const magicToken = isEmail ? `hsr_magic_${crypto.randomUUID()}` : null;
    const magicTokenHash = magicToken ? await hashSha256(magicToken) : null;

    const challengeId = `chal_${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString(); // 10 minutes

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE auth_challenges
         SET consumed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE identifier = ? AND consumed_at IS NULL`
      ).bind(identifier),
      env.DB.prepare(
        `INSERT INTO auth_challenges (
          id, target_channel, identifier, code_hash, magic_token_hash, vehicle_reg_context, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        challengeId,
        channel,
        identifier,
        codeHash,
        magicTokenHash,
        body.vehicleRegContext ? body.vehicleRegContext.toUpperCase().replace(/[^A-Z0-9]/g, '') : null,
        expiresAt
      ),
    ]);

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
  } catch (err: any) {
    return errorResponse(err?.message || 'Failed to request authentication code', 500, 'SERVER_ERROR');
  }
};
