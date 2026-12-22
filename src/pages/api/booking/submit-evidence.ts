import { getRuntimeEnv } from '../../../lib/runtime-env';
import { alertOps } from '../../../lib/telegram-ops';
import { STATION_DEADLINE_SQL } from '../../../lib/payment-deadline';
import type { APIRoute } from 'astro';
import { submitPaymentEvidence } from '../../../lib/booking-engine';
import { getDb } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { submitEvidenceSchema } from '../../../lib/schemas';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, normalizeUtr, nowIso, sha256 } from '../../../lib/utils';

export const POST: APIRoute = async ({ request, locals }) => {
  const originError = validateOrigin(request);
  if (originError) return originError;

  if (!checkRateLimit(limitKey(request, 'submit-evidence'), 30, 60_000)) {
    return errorResponse('Too many requests, try again shortly', 429, 'RATE_LIMITED');
  }

  const body = await request.json().catch(() => null);
  const parsed = submitEvidenceSchema.safeParse(body);
  if (!parsed.success) return errorResponse('Invalid evidence payload', 400);

  try {
    const db = getDb({ locals } as any);
    if (!parsed.data.utr) return errorResponse('Full UTR/reference number is required', 400);

    if (parsed.data.bookingCode.startsWith('sb_')) {
      const normalizedUtr = normalizeUtr(parsed.data.utr);
      if (normalizedUtr.length < 8) {
        return errorResponse('Please enter a valid UTR/reference number', 400, 'INVALID_UTR');
      }

      const submittedAt = nowIso();
      const tokenHash = sha256(parsed.data.statusToken);
      const results = await db.batch([
        db
          .prepare(
            `UPDATE station_bookings
             SET payment_utr_normalized = ?,
                 payment_submitted_at = ?,
                 updated_at = ?
             WHERE id = ?
               AND status_token_hash = ?
               AND status = 'PENDING'
               AND payment_state = 'PENDING'
               AND payment_submitted_at IS NULL
               AND payment_utr_normalized IS NULL
               AND partner_commitment_state != 'MANUAL_PENDING'
               AND platform_fee_inr > 0
               AND ${STATION_DEADLINE_SQL} > julianday('now')`
          )
          .bind(normalizedUtr, submittedAt, submittedAt, parsed.data.bookingCode, tokenHash),
        db
          .prepare(
            `UPDATE booking_platform_fees
             SET payment_channel = 'UPI_QR',
                 payment_ref = ?,
                 updated_at = ?
             WHERE booking_id = ?
               AND payment_status = 'PENDING'
               AND payment_ref IS NULL
               AND EXISTS (
                 SELECT 1 FROM station_bookings
                 WHERE id = ?
                   AND status_token_hash = ?
                   AND payment_submitted_at = ?
                   AND payment_utr_normalized = ?
               )`
          )
          .bind(
            normalizedUtr,
            submittedAt,
            parsed.data.bookingCode,
            parsed.data.bookingCode,
            tokenHash,
            submittedAt,
            normalizedUtr
          ),
        db
          .prepare(
            `INSERT INTO station_booking_events (booking_id, event_type, actor_type, actor_id, event_payload_json)
             SELECT id, 'PAYMENT_EVIDENCE_SUBMITTED', 'CUSTOMER', ?, ?
             FROM station_bookings
             WHERE id = ?
               AND status_token_hash = ?
               AND payment_submitted_at = ?
               AND payment_utr_normalized = ?`
          )
          .bind(
            parsed.data.source,
            JSON.stringify({ utrLast4: normalizedUtr.slice(-4) }),
            parsed.data.bookingCode,
            tokenHash,
            submittedAt,
            normalizedUtr
          ),
      ]);

      if ((results[0]?.meta.changes ?? 0) < 1) {
        const existing = await db
          .prepare(
            `SELECT payment_submitted_at, payment_utr_normalized
             FROM station_bookings
             WHERE id = ? AND status_token_hash = ?`
          )
          .bind(parsed.data.bookingCode, tokenHash)
          .first<{ payment_submitted_at: string | null; payment_utr_normalized: string | null }>()
          .catch(() => null);
        if (existing && (existing.payment_submitted_at || existing.payment_utr_normalized)) {
          return errorResponse('Payment evidence has already been submitted for this booking.', 409, 'EVIDENCE_ALREADY_SUBMITTED');
        }
        return errorResponse('Booking not found, expired, or no longer accepting payment evidence', 404, 'EVIDENCE_FAILED');
      }
      alertOps(getRuntimeEnv(locals), locals.cfContext, 'evidence', undefined, parsed.data.bookingCode);
      return jsonResponse({ paymentState: 'EVIDENCE_SUBMITTED', reservationState: 'PENDING_VERIFICATION' }, 200);
    }

    const result = await submitPaymentEvidence(db, parsed.data.bookingCode, parsed.data.statusToken, {
      utr: parsed.data.utr,
      source: parsed.data.source,
    });
    return jsonResponse(result, 200);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not submit payment evidence';
    if (message.includes('UNIQUE constraint failed') && message.includes('payment_utr_normalized')) {
      return errorResponse('This UTR/reference number is already linked to another booking.', 409, 'DUPLICATE_UTR');
    }
    return errorResponse('Could not submit payment evidence. Check the booking and reference.', 400, 'EVIDENCE_FAILED');
  }
};
