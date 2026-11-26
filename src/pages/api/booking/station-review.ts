import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getDb } from '../../../lib/db';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, sha256 } from '../../../lib/utils';

const schema = z
  .object({
    stationId: z.string().trim().min(2).max(64),
    bookingId: z.string().trim().min(2).max(80),
    cancelToken: z.string().trim().min(8).max(160),
    rating: z.number().int().min(1).max(5),
    turnaroundMinutes: z.number().int().min(10).max(600).nullable().optional(),
    priceMatchedQuote: z.boolean().default(true),
    reviewText: z.string().trim().min(5).max(800),
  })
  .strict();

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const raw = await request.json().catch(() => null);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return errorResponse('Invalid verified review payload', 400);

  const p = parsed.data;
  const db = getDb({ locals } as any);

  const booking = await db
    .prepare(
      `SELECT id, station_id, status, cancel_token_hash
       FROM station_bookings WHERE id = ? AND station_id = ?`
    )
    .bind(p.bookingId, p.stationId)
    .first<{ id: string; station_id: string; status: string; cancel_token_hash: string | null }>();

  if (!booking) return errorResponse('Booking record not found for station', 404, 'NOT_FOUND');
  if (!booking.cancel_token_hash || sha256(p.cancelToken) !== booking.cancel_token_hash) {
    return errorResponse('Valid booking verification token required to review', 401, 'UNAUTHORIZED');
  }
  if (booking.status !== 'COMPLETED') {
    return errorResponse('Only COMPLETED testing visits can submit a verified station review.', 409, 'VISIT_NOT_COMPLETED');
  }

  try {
    await db
      .prepare(
        `INSERT INTO station_reviews (
          station_id, booking_id, rating, turnaround_minutes, price_matched_quote, review_text, verified_via, is_published
        ) VALUES (?, ?, ?, ?, ?, ?, 'BOOKING_OTP', 1)`
      )
      .bind(
        p.stationId,
        p.bookingId,
        p.rating,
        p.turnaroundMinutes ?? null,
        p.priceMatchedQuote ? 1 : 0,
        p.reviewText
      )
      .run();
  } catch {
    return errorResponse('A verified review already exists for this completed booking.', 409, 'DUPLICATE_REVIEW');
  }

  await db
    .prepare(
      `UPDATE stations
       SET avg_rating = COALESCE((SELECT ROUND(AVG(rating), 2) FROM station_reviews WHERE station_id = ? AND is_published = 1), 0),
           review_count = (SELECT COUNT(*) FROM station_reviews WHERE station_id = ? AND is_published = 1),
           updated_at = datetime('now')
       WHERE id = ?`
    )
    .bind(p.stationId, p.stationId, p.stationId)
    .run();

  return jsonResponse({ submitted: true, bookingId: p.bookingId }, 201);
};
