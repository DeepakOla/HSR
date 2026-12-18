import type { BusinessSettings } from './types';

export const WHATSAPP_GRAPH_API_VERSION = 'v27.0';

function isConfiguredSecret(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  return Boolean(trimmed) && trimmed !== 'SETUP_REQUIRED' && !trimmed.includes('SETUP_REQUIRED');
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  return timingSafeEqualBytes(enc.encode(a), enc.encode(b));
}

export async function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  appSecret: string | undefined
): Promise<boolean> {
  if (!isConfiguredSecret(appSecret) || !signatureHeader) return false;
  const trimmedSig = signatureHeader.trim();
  if (!trimmedSig.toLowerCase().startsWith('sha256=')) return false;
  const hexSig = trimmedSig.slice(7).trim();
  if (!/^[a-fA-F0-9]{64}$/.test(hexSig)) return false;

  const expectedBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    expectedBytes[i] = parseInt(hexSig.slice(i * 2, i * 2 + 2), 16);
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(appSecret.trim()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  return timingSafeEqualBytes(new Uint8Array(sigBuf), expectedBytes);
}

export interface WhatsAppMessagePayload {
  toPhoneE164: string;    // e.g. '+919876543210'
  customerName?: string;
  vehicleReg?: string;
  bookingRef?: string;
  appointmentTime?: string;
  messageText: string;
}

export function generateDirectWaMeLink(phoneE164: string, message: string): string {
  const cleanPhone = phoneE164.replace(/[^0-9]/g, '');
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

export function generateDirectTelLink(phone: string): string {
  const cleanPhone = phone.replace(/[^0-9+]/g, '');
  return `tel:${cleanPhone}`;
}

function resolveWhatsAppAccessToken(env?: Partial<Env>): string {
  return isConfiguredSecret(env?.WHATSAPP_ACCESS_TOKEN) ? env.WHATSAPP_ACCESS_TOKEN.trim() : '';
}

export async function dispatchWhatsAppNotification(
  settings: BusinessSettings,
  payload: WhatsAppMessagePayload,
  env?: Partial<Env>
): Promise<{ success: boolean; mode: 'STANDARD' | 'CLOUD_API'; link?: string; messageId?: string; error?: string }> {
  const cleanTo = payload.toPhoneE164.replace(/[^0-9]/g, '');
  const accessToken = env?.HSR_ENVIRONMENT === 'production' ? resolveWhatsAppAccessToken(env) : '';
  const phoneNumberId = (
    env?.WHATSAPP_PHONE_NUMBER_ID ||
    env?.META_WA_PHONE_NUMBER_ID ||
    settings.whatsapp_phone_number_id ||
    ''
  ).trim();
  const templateName = (env?.WHATSAPP_TEMPLATE_NAME || settings.whatsapp_template_name || '').trim();

  // 1. Official Meta WhatsApp Cloud API (credentials strictly from Worker secrets, never D1 business_settings)
  if (settings.whatsapp_mode === 'CLOUD_API' && accessToken && phoneNumberId) {
    try {
      const endpoint = `https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/${phoneNumberId}/messages`;

      const body = templateName
        ? {
            messaging_product: 'whatsapp',
            to: cleanTo,
            type: 'template',
            template: {
              name: templateName,
              language: { code: 'en' },
              components: [
                {
                  type: 'body',
                  parameters: [
                    { type: 'text', text: payload.customerName || 'Customer' },
                    { type: 'text', text: payload.vehicleReg || 'Vehicle' },
                    { type: 'text', text: payload.appointmentTime || 'Today' },
                    { type: 'text', text: payload.bookingRef || 'HSR-BK' },
                  ],
                },
              ],
            },
          }
        : {
            messaging_product: 'whatsapp',
            to: cleanTo,
            type: 'text',
            text: { body: payload.messageText },
          };

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (response.ok) {
        const data: any = await response.json();
        const messageId = data?.messages?.[0]?.id;
        return { success: true, mode: 'CLOUD_API', messageId };
      } else {
        const errData = await response.text();
        console.warn('Meta WhatsApp Cloud API failed, falling back to Standard link:', errData);
      }
    } catch (err) {
      console.error('Meta WhatsApp Cloud API error:', err);
    }
  }

  // 2. Default Zero-Cost Mode: Generate wa.me deep-link
  const link = generateDirectWaMeLink(payload.toPhoneE164, payload.messageText);
  return {
    success: true,
    mode: 'STANDARD',
    link,
  };
}

export function buildWhatsAppDeepLinks(params: {
  stationWaDigits: string;
  customerPhoneE164: string;
  groupReference: string;
  displayRegNo: string;
  slotDate: string;
  slotTime: string;
  statusTrackerUrl: string;
}) {
  const cleanDigits = params.stationWaDigits.replace(/\D/g, '');
  const message = `Hello HSR CNG Network, I would like to track my booking ${params.groupReference} for vehicle ${params.displayRegNo} on ${params.slotDate}.`;
  return {
    customerClickToChatUrl: `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message)}`,
    message,
  };
}

export async function sendMetaFreeServiceReply(env: Partial<Env> | undefined, toDigits: string, text: string): Promise<boolean> {
  if (env?.HSR_ENVIRONMENT !== 'production') return false;
  const token = resolveWhatsAppAccessToken(env);
  const phoneId = (env?.WHATSAPP_PHONE_NUMBER_ID || env?.META_WA_PHONE_NUMBER_ID || '').trim();
  if (!token || !phoneId) return false;
  try {
    const res = await fetch(`https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toDigits.replace(/\D/g, ''),
        type: 'text',
        text: { body: text },
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface OtpDispatchOptions {
  identifier: string;
  channel: 'SMS_OTP' | 'WHATSAPP_OTP' | 'EMAIL_MAGIC_LINK';
  code: string;
  magicToken?: string | null;
  idempotencyKey?: string;
}

export interface OtpDispatchResult {
  dispatched: boolean;
  provider: 'CLOUDFLARE_EMAIL' | 'RESEND' | 'META_CLOUD_API' | 'SMS_GATEWAY' | 'WA_ME_FALLBACK' | 'NONE';
  fallbackLink?: string;
}

function parseEmailSender(rawFrom?: string): { formatted: string; email: string; name: string } {
  const fallbackEmail = 'noreply@hsrcng.app';
  const fallbackName = 'HSR CNG Network';
  const raw = (rawFrom || '').trim();
  if (!raw) {
    return { formatted: `${fallbackName} <${fallbackEmail}>`, email: fallbackEmail, name: fallbackName };
  }
  const match = raw.match(/^(.*?)\s*<([^<>@\s]+@[^<>@\s]+)>$/);
  if (match) {
    const name = match[1].trim() || fallbackName;
    const email = match[2].trim();
    return { formatted: `${name} <${email}>`, email, name };
  }
  if (raw.includes('@')) {
    return { formatted: `${fallbackName} <${raw}>`, email: raw, name: fallbackName };
  }
  return { formatted: `${fallbackName} <${fallbackEmail}>`, email: fallbackEmail, name: fallbackName };
}

export async function sendTransactionalEmail(
  env: Partial<Env> | undefined,
  options: { to: string; subject: string; text: string; html?: string; idempotencyKey?: string }
): Promise<{ dispatched: boolean; provider: 'CLOUDFLARE_EMAIL' | 'RESEND' | 'SMS_GATEWAY' | 'NONE' }> {
  if (env?.HSR_ENVIRONMENT !== 'production') return { dispatched: false, provider: 'NONE' };
  const sender = parseEmailSender(env?.EMAIL_FROM);

  // 1. Primary: Resend REST API whenever RESEND_API_KEY secret is configured (avoids CF Workers Free E_RECIPIENT_PLAN_RESTRICTED)
  if (env?.RESEND_API_KEY && env.RESEND_API_KEY.trim().length > 0) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`,
          'Idempotency-Key': options.idempotencyKey || crypto.randomUUID(),
        },
        body: JSON.stringify({
          from: sender.formatted,
          to: [options.to],
          subject: options.subject,
          text: options.text,
          ...(options.html ? { html: options.html } : {}),
        }),
      });
      if (res.ok) return { dispatched: true, provider: 'RESEND' };
    } catch {
      // Fall through to Cloudflare Email / gateway fallback
    }
  }

  // 2. Fallback: Cloudflare Email Service (`send_email` Worker binding)
  if (env?.EMAIL && typeof env.EMAIL.send === 'function') {
    try {
      await env.EMAIL.send({
        from: { email: sender.email, name: sender.name },
        to: options.to,
        subject: options.subject,
        text: options.text,
        ...(options.html ? { html: options.html } : {}),
      });
      return { dispatched: true, provider: 'CLOUDFLARE_EMAIL' };
    } catch {
      // Domain/recipient restrictions may apply on Workers Free — fall through cleanly
    }
  }

  // 3. Optional generic webhook/SMS gateway bridge if configured
  if (env?.SMS_GATEWAY_URL) {
    try {
      const res = await fetch(env.SMS_GATEWAY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.SMS_API_KEY ? { Authorization: `Bearer ${env.SMS_API_KEY}` } : {}),
        },
        body: JSON.stringify({
          channel: 'EMAIL',
          to: options.to,
          subject: options.subject,
          message: options.text,
        }),
      });
      if (res.ok) return { dispatched: true, provider: 'SMS_GATEWAY' };
    } catch {
      // Fall through cleanly
    }
  }

  return { dispatched: false, provider: 'NONE' };
}

export async function dispatchOtpChallenge(
  env: Partial<Env> | undefined,
  options: OtpDispatchOptions
): Promise<OtpDispatchResult> {
  if (env?.HSR_ENVIRONMENT !== 'production') return { dispatched: false, provider: 'NONE' };
  const { identifier, channel, code, magicToken, idempotencyKey } = options;

  if (channel === 'EMAIL_MAGIC_LINK') {
    const siteBase = (env?.PUBLIC_SITE_URL || env?.APP_BASE_URL || 'https://hsrcng.app').replace(/\/$/, '');
    const magicLink = magicToken
      ? `${siteBase}/login/?token=${encodeURIComponent(magicToken)}${
          idempotencyKey ? `&challengeId=${encodeURIComponent(idempotencyKey)}` : ''
        }`
      : '';
    const text = [
      `Your HSR CNG verification code is ${code}. Valid for 10 minutes.`,
      magicLink ? `Or click to sign in directly: ${magicLink}` : '',
      'Do not share this code with anyone.',
    ]
      .filter(Boolean)
      .join('\n\n');
    const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">
      <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:#ea580c;letter-spacing:0.06em;">HSR CNG HYDROTESTING</p>
      <h2 style="margin:0 0 12px;color:#0a1128;font-size:20px;">Your Verification Code</h2>
      <p style="font-size:28px;font-weight:800;letter-spacing:6px;color:#0a1128;background:#f8fafc;padding:12px 16px;border-radius:8px;display:inline-block;margin:0 0 14px;">${code}</p>
      <p style="color:#475569;font-size:14px;margin:0 0 14px;">This code is valid for 10 minutes. Do not share it with anyone.</p>
      ${magicLink ? `<p style="margin:0;"><a href="${magicLink}" style="display:inline-block;background:#ea580c;color:#fff;text-decoration:none;font-weight:700;padding:10px 16px;border-radius:8px;">Sign In Automatically</a></p>` : ''}
    </div>`;

    return sendTransactionalEmail(env, {
      to: identifier,
      subject: `${code} is your HSR CNG verification code`,
      text,
      html,
      idempotencyKey,
    });
  }

  const digits = identifier.replace(/\D/g, '');
  const messageText = `Your HSR CNG Hydrotesting verification OTP is ${code}. Valid for 10 minutes. Do not share with anyone.`;

  const hasWaSecrets =
    Boolean(resolveWhatsAppAccessToken(env)) &&
    Boolean((env?.WHATSAPP_PHONE_NUMBER_ID || env?.META_WA_PHONE_NUMBER_ID || '').trim());

  // 1. WhatsApp via Meta Cloud API when configured
  if (channel === 'WHATSAPP_OTP' && hasWaSecrets) {
    const sent = await sendMetaFreeServiceReply(env, digits, messageText);
    if (sent) {
      return { dispatched: true, provider: 'META_CLOUD_API' };
    }
  }

  // 2. SMS Gateway when configured
  if (env?.SMS_GATEWAY_URL) {
    try {
      const res = await fetch(env.SMS_GATEWAY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.SMS_API_KEY ? { Authorization: `Bearer ${env.SMS_API_KEY}` } : {}),
        },
        body: JSON.stringify({
          to: identifier,
          channel,
          message: messageText,
        }),
      });
      if (res.ok) {
        return { dispatched: true, provider: 'SMS_GATEWAY' };
      }
    } catch {
      // Fall through to WhatsApp/wa.me fallback
    }
  }

  // 3. Fallback to Meta Cloud API even if SMS_OTP was requested, if Meta WA is configured
  if (hasWaSecrets) {
    const sent = await sendMetaFreeServiceReply(env, digits, messageText);
    if (sent) {
      return { dispatched: true, provider: 'META_CLOUD_API' };
    }
  }

  // 4. Zero-cost wa.me fallback link (never returned to client in production)
  const fallbackLink = generateDirectWaMeLink(identifier, messageText);
  return { dispatched: false, provider: 'WA_ME_FALLBACK', fallbackLink };
}

