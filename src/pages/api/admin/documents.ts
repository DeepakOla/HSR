import type { APIRoute } from 'astro';
import { assertStationAccess, getStaffContext } from '../../../lib/auth';
import { getDb, querySingle } from '../../../lib/db';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { errorResponse, jsonResponse } from '../../../lib/utils';

export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('Database unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await getStaffContext(request, env);
  if (!staff) return errorResponse('Authentication required', 401, 'UNAUTHORIZED');
  if (staff.accountScope === 'PARTNER') {
    return errorResponse('Forbidden: HSR internal access only', 403, 'FORBIDDEN');
  }

  const docId = (url.searchParams.get('id') || '').trim();
  const mode = (url.searchParams.get('mode') || 'json').trim().toLowerCase();
  const bookingId = (url.searchParams.get('bookingId') || '').trim();

  if (!docId && !bookingId) {
    return errorResponse('Document id or bookingId is required', 400, 'MISSING_ID');
  }

  const db = getDb({ locals } as any);

  const doc = docId
    ? await querySingle<{
        id: string;
        booking_id: string;
        doc_type: string;
        r2_object_key: string;
        file_name: string;
        mime_type: string;
        file_size_bytes: number | null;
        uploaded_by_staff_id: string | null;
        created_at: string;
        station_id: string | null;
      }>(
        db,
        `SELECT d.*, COALESCE(b.station_id, 'hsr-primary') AS station_id
         FROM documents d
         LEFT JOIN bookings b ON CAST(b.id AS TEXT) = d.booking_id
         WHERE d.id = ?
         LIMIT 1`,
        [docId]
      ).catch(() => null)
    : await querySingle<{
        id: string;
        booking_id: string;
        doc_type: string;
        r2_object_key: string;
        file_name: string;
        mime_type: string;
        file_size_bytes: number | null;
        uploaded_by_staff_id: string | null;
        created_at: string;
        station_id: string | null;
      }>(
        db,
        `SELECT d.*, COALESCE(b.station_id, 'hsr-primary') AS station_id
         FROM documents d
         LEFT JOIN bookings b ON CAST(b.id AS TEXT) = d.booking_id
         WHERE d.booking_id = ?
         ORDER BY d.created_at DESC
         LIMIT 1`,
        [bookingId]
      ).catch(() => null);

  if (!doc) {
    return errorResponse('Document record not found', 404, 'DOCUMENT_NOT_FOUND');
  }

  if (doc.station_id && !assertStationAccess(staff, doc.station_id)) {
    return errorResponse('Forbidden: station access denied for this document', 403, 'STATION_FORBIDDEN');
  }

  const bucket = env.EVIDENCE_BUCKET;
  const r2Available = Boolean(bucket && doc.r2_object_key && !doc.r2_object_key.startsWith('pending/'));

  if (mode === 'raw') {
    if (bucket && doc.r2_object_key) {
      const object = await bucket.get(doc.r2_object_key).catch(() => null);
      if (object) {
        return new Response(object.body, {
          status: 200,
          headers: {
            'content-type': doc.mime_type || 'application/octet-stream',
            'content-disposition': `inline; filename="${doc.file_name.replace(/"/g, '')}"`,
            'cache-control': 'private, no-store',
          },
        });
      }
    }
    return errorResponse('Binary object unavailable in R2; inspect metadata preview instead', 404, 'R2_OBJECT_UNAVAILABLE');
  }

  return jsonResponse({
    document: {
      id: doc.id,
      bookingId: doc.booking_id,
      docType: doc.doc_type,
      r2ObjectKey: doc.r2_object_key,
      fileName: doc.file_name,
      mimeType: doc.mime_type,
      fileSizeBytes: doc.file_size_bytes ?? 0,
      uploadedByStaffId: doc.uploaded_by_staff_id,
      createdAt: doc.created_at,
      stationId: doc.station_id || 'hsr-primary',
      r2Available,
      rawUrl: r2Available ? `/api/admin/documents/?id=${encodeURIComponent(doc.id)}&mode=raw` : null,
    },
  });
};
