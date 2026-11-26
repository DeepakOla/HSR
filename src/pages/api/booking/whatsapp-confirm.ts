import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getStaffContext } from '../../../lib/auth';
import { getDb } from '../../../lib/db';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, sha256 } from '../../../lib/utils';

const schema = z.object({
  bookingType: z.enum(['STATION', 'HSR']).default('STATION'),
  bookingId: z.string().trim().min(1),
  cancelToken: z.string().trim().optional(),
  statusToken: z.string().trim().optional(),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const raw = await request.json().catch(() => null);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return errorResponse('Invalid WhatsApp confirmation payload', 400);

  const env = getRuntimeEnv(locals);
  const db = getDb({ locals } as any);
  const staff = env ? await getStaffContext(request, env).catch(() => null) : null;
  const { bookingType, bookingId, cancelToken, statusToken } = parsed.data;

  if (bookingType === 'STATION') {
    const existing = await db
      .prepare('SELECT id, cancel_token_hash, status FROM station_bookings WHERE id = ?')
      .bind(bookingId)
      .first<{ id: string; cancel_token_hash: string | null; status: string }>();
    if (!existing) return errorResponse('Station booking not found', 404, 'NOT_FOUND');

    const tokenMatch =
      Boolean(cancelToken && existing.cancel_token_hash) &&
      sha256(cancelToken!) === existing.cancel_token_hash;
    if (!staff && !tokenMatch) {
      return errorResponse('Valid confirmation token or staff session required', 401, 'UNAUTHORIZED');
    }

    await db
      .prepare(
        `UPDATE station_bookings
         SET whatsapp_confirmed_at = COALESCE(whatsapp_confirmed_at, datetime('now')),
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(bookingId)
      .run();
    return jsonResponse({ confirmed: true, bookingId, bookingType: 'STATION' });
  }

  const booking = await db
    .prepare('SELECT id, status_token_hash FROM bookings WHERE booking_code = ? OR CAST(id AS TEXT) = ?')
    .bind(bookingId, bookingId)
    .first<{ id: number; status_token_hash: string }>();
  if (!booking) return errorResponse('Booking not found', 404, 'NOT_FOUND');

  const statusTokenMatch =
    Boolean(statusToken) && sha256(statusToken!) === booking.status_token_hash;
  if (!staff && !statusTokenMatch) {
    return errorResponse('Valid booking status token or staff session required', 401, 'UNAUTHORIZED');
  }

  await db
    .prepare(
      `UPDATE bookings
       SET whatsapp_confirmed_at = COALESCE(whatsapp_confirmed_at, datetime('now')),
           updated_at = datetime('now')
       WHERE id = ?`
    )
    .bind(booking.id)
    .run();
  return jsonResponse({ confirmed: true, bookingId: booking.id, bookingType: 'HSR' });
};
