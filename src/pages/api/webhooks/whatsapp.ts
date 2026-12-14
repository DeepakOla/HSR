import type { APIRoute } from 'astro';
import { maskVehicleRegistration } from '../../../lib/audit';
import { getDb } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import {
  sendMetaFreeServiceReply,
  timingSafeEqualStrings,
  verifyMetaWebhookSignature,
} from '../../../lib/zero-cost-messaging';

function textResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function isConfiguredSecret(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  return Boolean(trimmed) && trimmed !== 'SETUP_REQUIRED' && !trimmed.includes('SETUP_REQUIRED');
}

function normalizeLast10Digits(phone: string | null | undefined): string {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

// 1. Meta Webhook Verification Handshake (GET)
export const GET: APIRoute = async ({ request, url, locals }) => {
  if (!checkRateLimit(limitKey(request, 'whatsapp-webhook-get'), 120, 60_000)) {
    return textResponse('Too many webhook verification requests', 429);
  }

  const env = getRuntimeEnv(locals);
  const expectedToken = env?.WHATSAPP_VERIFY_TOKEN;
  if (!isConfiguredSecret(expectedToken)) {
    return textResponse('Webhook verification token is not configured', 503);
  }

  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token') || '';
  const challenge = url.searchParams.get('hub.challenge') || '';

  if (mode === 'subscribe' && token && timingSafeEqualStrings(token, expectedToken.trim())) {
    return textResponse(challenge, 200);
  }
  return textResponse('Forbidden', 403);
};

// 2. Inbound Customer Message & Status Callback Receiver (POST)
export const POST: APIRoute = async ({ request, locals }) => {
  if (!checkRateLimit(limitKey(request, 'whatsapp-webhook-post'), 120, 60_000)) {
    return textResponse('Too many webhook requests', 429);
  }

  const env = getRuntimeEnv(locals);
  const appSecret = env?.WHATSAPP_APP_SECRET;
  if (!isConfiguredSecret(appSecret)) {
    return textResponse('Webhook signature secret is not configured', 503);
  }

  // Verify Meta X-Hub-Signature-256 against the exact raw body BEFORE JSON.parse
  const rawBody = await request.text();
  const signatureHeader = request.headers.get('x-hub-signature-256');
  const signatureValid = await verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret);
  if (!signatureValid) {
    return textResponse('Invalid webhook signature', 401);
  }

  let payload: any;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    return new Response(
      JSON.stringify({ success: false, error: { code: 'INVALID_BODY', message: 'Invalid JSON payload' } }),
      {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      }
    );
  }

  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  const incomingMessages: any[] = [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const valueMessages = change?.value?.messages;
      if (Array.isArray(valueMessages)) {
        for (const msg of valueMessages) {
          if (msg && msg.type === 'text') {
            incomingMessages.push(msg);
          }
        }
      }
    }
  }

  // Cleanly acknowledge Meta delivery/read status callbacks with zero DB churn
  if (incomingMessages.length === 0) {
    return textResponse('OK', 200);
  }

  const db = getDb({ locals } as any);
  if (!db) {
    console.error(JSON.stringify({ event: 'whatsapp_dedup_db_unavailable' }));
    return textResponse('Service temporarily unavailable', 503);
  }

  try {
    await db
      .prepare("DELETE FROM whatsapp_webhook_dedup WHERE created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')")
      .run();
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'whatsapp_dedup_cleanup_failed',
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return textResponse('Service temporarily unavailable', 503);
  }

  const siteBase = (env?.PUBLIC_SITE_URL || env?.APP_BASE_URL || 'https://hsrcng.app').replace(/\/$/, '');

  for (const messageObj of incomingMessages) {
    const messageId = typeof messageObj.id === 'string' ? messageObj.id.trim() : '';
    if (!messageId) {
      console.warn(JSON.stringify({ event: 'whatsapp_missing_message_id' }));
      continue;
    }

    try {
      const dedupRes = await db
        .prepare('INSERT OR IGNORE INTO whatsapp_webhook_dedup (message_id) VALUES (?)')
        .bind(messageId)
        .run();
      if ((dedupRes.meta?.changes ?? 0) === 0) {
        continue;
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'whatsapp_dedup_failed',
          messageId,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return textResponse('Service temporarily unavailable', 503);
    }

    const senderWaDigits = String(messageObj.from || '').replace(/\D/g, '');
    const senderLast10 = normalizeLast10Digits(senderWaDigits);
    const incomingText = String(messageObj.text?.body || '');

    const bookingMatch = incomingText.match(/\b(sb_[a-zA-Z0-9_-]+)\b/i);
    if (!bookingMatch || !senderLast10) {
      continue;
    }

    const stationBookingId = bookingMatch[1];
    try {
      const sb = await db
        .prepare(
          `SELECT sb.id, sb.customer_mobile, sb.vehicle_registration,
                  sb.slot_date, sb.slot_code, sb.status, sb.payment_state,
                  s.name AS station_name,
                  q.slot_start_time, q.slot_end_time
           FROM station_bookings sb
           LEFT JOIN stations s ON s.id = sb.station_id
           LEFT JOIN station_weekday_quotas q
             ON q.station_id = sb.station_id
            AND q.day_of_week = CAST(strftime('%w', sb.slot_date) AS INTEGER)
            AND q.slot_code = sb.slot_code
           WHERE lower(sb.id) = lower(?)
           LIMIT 1`
        )
        .bind(stationBookingId)
        .first<{
          id: string;
          customer_mobile: string | null;
          vehicle_registration: string | null;
          slot_date: string;
          slot_code: string;
          status: string;
          payment_state: string;
          station_name: string | null;
          slot_start_time: string | null;
          slot_end_time: string | null;
        }>();

      if (!sb) continue;

      // Strict sender ownership check: only respond if WhatsApp sender matches the booked mobile
      const bookedLast10 = normalizeLast10Digits(sb.customer_mobile);
      if (!bookedLast10 || bookedLast10 !== senderLast10) {
        continue;
      }

      const maskedReg = maskVehicleRegistration(sb.vehicle_registration);
      const slotWindow =
        sb.slot_start_time && sb.slot_end_time ? `${sb.slot_start_time}-${sb.slot_end_time}` : sb.slot_code;

      const replyText =
        `HSR CNG Network — Booking Status\n` +
        `• Booking ID: ${sb.id}\n` +
        `• Station: ${sb.station_name || 'Authorized Testing Station'}\n` +
        `• Vehicle: ${maskedReg}\n` +
        `• Slot: ${sb.slot_date} (${slotWindow})\n` +
        `• Status: ${sb.status}\n` +
        `Portal: ${siteBase}/login/`;

      const replySent = await sendMetaFreeServiceReply(env, senderWaDigits, replyText);
      if (!replySent) {
        console.warn(
          JSON.stringify({
            event: 'whatsapp_reply_dispatch_failed',
            messageId,
            bookingId: sb.id,
          })
        );
      }
    } catch (err) {
      console.warn('WhatsApp webhook booking lookup error:', err);
    }
  }

  return textResponse('OK', 200);
};
