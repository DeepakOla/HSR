import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getDb } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { MAX_CYLINDER_RATE_INR, MIN_CYLINDER_RATE_INR } from '../../../lib/station-pricing';
import { verifyTurnstileRequest } from '../../../lib/turnstile';
import { errorResponse, jsonResponse, sha256 } from '../../../lib/utils';

const reportSchema = z.object({
  stationId: z.string().trim().min(2).max(64),
  vehicleClass: z.enum(['CAR', 'TRUCK', 'BUS', 'AUTO', 'TWIN_CAR', 'LCV', 'TRUCK_BUS']),
  reportedPriceInr: z
    .number()
    .int()
    .min(MIN_CYLINDER_RATE_INR)
    .max(MAX_CYLINDER_RATE_INR),
  includesPlateCert: z.boolean().optional().default(true),
  reporterNote: z.string().trim().max(240).optional(),
  turnstileToken: z.string().max(2048).optional().nullable(),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const originError = validateOrigin(request);
  if (originError) return originError;

  if (!checkRateLimit(limitKey(request, 'station-price-report'), 15, 60_000)) {
    return errorResponse('Too many price reports. Try again shortly.', 429, 'RATE_LIMITED');
  }

  const parsed = reportSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const priceIssue = parsed.error.issues.some((i) => i.path?.[0] === 'reportedPriceInr');
    return errorResponse(
      priceIssue
        ? 'Per-cylinder final rate must be between ₹1,000 and ₹5,000 (typical NCR hydrotesting rate: ₹1,500–₹3,500).'
        : 'Invalid price report',
      400,
      'VALIDATION_ERROR'
    );
  }

  const env = getRuntimeEnv(locals);
  const turnstile = await verifyTurnstileRequest({
    request,
    env,
    token: parsed.data.turnstileToken,
    expectedAction: 'price_report',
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
      message: 'Price report submitted for Admin moderation.',
    },
    201
  );
};
