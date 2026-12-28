import { SESSION_COOKIE_NAME } from '../../../lib/auth';
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getDb } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse } from '../../../lib/utils';

const outboundSchema = z.object({
  refCode: z.string().trim().min(4).max(40),
  stationId: z.string().trim().min(2).max(64),
  channel: z.enum(['WHATSAPP', 'CALL', 'DIRECTIONS', 'BOOK_NOW']),
  vehicleFilter: z.string().trim().max(32).optional().nullable(),
  pagePath: z.string().trim().max(200).optional().nullable(),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const originError = validateOrigin(request);
  if (originError) return originError;

  if (!checkRateLimit(limitKey(request, 'track-outbound'), 60, 60_000)) {
    return errorResponse('Too many outbound tracking events.', 429, 'RATE_LIMITED');
  }

  const parsed = outboundSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return errorResponse('Invalid outbound tracking payload', 400, 'VALIDATION_ERROR');
  }

  // Analytics opt-out only, never an authorization check. Skip even expired staff
  // cookies to avoid internal contamination without JWT verification or a DB read.
  if (request.headers.has('cf-access-jwt-assertion') ||
      request.headers.get('cookie')?.split(';').some(c => c.trimStart().startsWith(SESSION_COOKIE_NAME + '='))) {
    return jsonResponse({ tracked: false });
  }
  const db = getDb({ locals } as any);
  const station = await db
    .prepare("SELECT id FROM stations WHERE id = ? AND id <> 'hsr-primary' AND onboarding_status IN ('PARTNER_ACTIVE','LISTED_UNCLAIMED')")
    .bind(parsed.data.stationId)
    .first<{ id: string }>()
    .catch(() => null);
  if (!station) {
    return errorResponse('Station not found', 404, 'STATION_NOT_FOUND');
  }

  const eventId = `soe_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  try {
    await db
      .prepare(
        `INSERT INTO station_outbound_events (
          id, ref_code, station_id, channel, vehicle_filter, page_path
        ) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(
        eventId,
        parsed.data.refCode,
        parsed.data.stationId,
        parsed.data.channel,
        parsed.data.vehicleFilter || null,
        parsed.data.pagePath || null
      )
      .run();
  } catch {
    return errorResponse(
      'Unable to track outbound event',
      500,
      'SERVER_ERROR'
    );
  }

  return jsonResponse(
    {
      tracked: true,
      eventId,
      refCode: parsed.data.refCode,
      stationId: parsed.data.stationId,
      channel: parsed.data.channel,
    },
    201
  );
};
