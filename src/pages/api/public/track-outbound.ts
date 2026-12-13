import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getDb } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { verifyTurnstileRequest } from '../../../lib/turnstile';
import { errorResponse, jsonResponse } from '../../../lib/utils';

const outboundSchema = z.object({
  refCode: z.string().trim().min(4).max(40),
  stationId: z.string().trim().min(2).max(64),
  channel: z.enum(['WHATSAPP', 'CALL', 'DIRECTIONS', 'BOOK_NOW']),
  vehicleFilter: z.string().trim().max(32).optional().nullable(),
  pagePath: z.string().trim().max(200).optional().nullable(),
  turnstileToken: z.string().max(2048).optional().nullable(),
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

  const env = getRuntimeEnv(locals);
  const turnstile = await verifyTurnstileRequest({
    request,
    env,
    token: parsed.data.turnstileToken,
    expectedAction: 'track_outbound',
  });
  if (!turnstile.ok) {
    return errorResponse(turnstile.error || 'Verification check failed', turnstile.status || 403, 'TURNSTILE_FAILED');
  }

  const db = getDb({ locals } as any);
  const station = await db
    .prepare('SELECT id FROM stations WHERE id = ?')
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
  } catch (err) {
    return errorResponse(
      err instanceof Error ? err.message : 'Unable to track outbound event',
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
