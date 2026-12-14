import type { APIRoute } from 'astro';
import { assertStationAccess, requireRole } from '../../../lib/auth';
import { getDb } from '../../../lib/db';
import { errorResponse } from '../../../lib/utils';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { buildSafeDownloadHeaders } from '../../../lib/safe-download';

export const GET: APIRoute = async ({ request, locals, url }) => {
  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER', 'RECEPTIONIST']);
  if (!auth.ok) return auth.response;

  const bookingCode = (url.searchParams.get('bookingCode') || '').trim();
  if (!bookingCode) return errorResponse('bookingCode is required', 400);

  const db = getDb({ locals } as any);
  let evidence: { objectKey: string; mimeType: string } | null = null;

  if (bookingCode.startsWith('sb_')) {
    const mpEvidence = await db
      .prepare(
        `SELECT spe.object_key AS objectKey, spe.mime_type AS mimeType, sb.station_id AS stationId
         FROM station_payment_evidence spe
         JOIN station_bookings sb ON sb.id = spe.booking_id
         WHERE sb.id = ?
         ORDER BY spe.uploaded_at DESC
         LIMIT 1`
      )
      .bind(bookingCode)
      .first<{ objectKey: string; mimeType: string; stationId: string }>();

    if (!mpEvidence) return errorResponse('No evidence found', 404);
    if (!assertStationAccess(auth.staff, mpEvidence.stationId)) {
      return errorResponse('Forbidden: station access denied', 403, 'STATION_FORBIDDEN');
    }
    evidence = { objectKey: mpEvidence.objectKey, mimeType: mpEvidence.mimeType };
  } else {
    if (auth.staff.accountScope === 'PARTNER' && !assertStationAccess(auth.staff, 'hsr-primary')) {
      return errorResponse('Forbidden: station access denied', 403, 'STATION_FORBIDDEN');
    }
    evidence = await db
      .prepare(
        `SELECT pe.object_key AS objectKey, pe.mime_type AS mimeType
         FROM payment_evidence pe
         JOIN bookings b ON b.id = pe.booking_id
         WHERE b.booking_code = ?
         ORDER BY pe.uploaded_at DESC
         LIMIT 1`
      )
      .bind(bookingCode)
      .first<{ objectKey: string; mimeType: string }>();
  }

  if (!evidence) return errorResponse('No evidence found', 404);

  const bucket = env.EVIDENCE_BUCKET;
  if (!bucket) return errorResponse('R2 bucket not configured', 503);

  const object = await bucket.get(evidence.objectKey);
  if (!object) return errorResponse('Evidence object missing', 404);

  return new Response(object.body, {
    headers: buildSafeDownloadHeaders(evidence.mimeType, `evidence-${bookingCode}`, 'evidence'),
  });
};
