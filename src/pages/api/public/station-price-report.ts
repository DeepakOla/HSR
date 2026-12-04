import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getDb } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, sha256 } from '../../../lib/utils';

const reportSchema = z.object({
  stationId: z.string().trim().min(2).max(64),
  vehicleClass: z.enum(['CAR', 'AUTO', 'TWIN_CAR', 'LCV', 'TRUCK_BUS']),
  reportedPriceInr: z.number().int().min(300).max(15000),
  includesPlateCert: z.boolean().optional().default(true),
  reporterNote: z.string().trim().max(240).optional(),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const originError = validateOrigin(request);
  if (originError) return originError;

  if (!checkRateLimit(limitKey(request, 'station-price-report'), 15, 60_000)) {
    return errorResponse('Too many price reports. Try again shortly.', 429, 'RATE_LIMITED');
  }

  const parsed = reportSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return errorResponse('Invalid price report', 400, 'VALIDATION_ERROR');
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

  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const reportId = `spr_${crypto.randomUUID().replace(/-/g, '')}`;
  try {
    await db
      .prepare(
        `INSERT INTO station_price_reports (
          id, station_id, vehicle_class, reported_price_inr, includes_plate_cert,
          reporter_note, reporter_ip_hash, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')`
      )
      .bind(
        reportId,
        parsed.data.stationId,
        parsed.data.vehicleClass,
        parsed.data.reportedPriceInr,
        parsed.data.includesPlateCert ? 1 : 0,
        parsed.data.reporterNote || null,
        sha256(ip)
      )
      .run();
  } catch (err) {
    return errorResponse(
      err instanceof Error ? err.message : 'Could not submit price report',
      500,
      'SERVER_ERROR'
    );
  }

  return jsonResponse(
    {
      success: true,
      reportId,
      status: 'PENDING',
      message: 'Price report submitted for review.',
    },
    201
  );
};
