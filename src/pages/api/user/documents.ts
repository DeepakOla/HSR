import type { APIRoute } from 'astro';
import { getCustomerSessionFromCookie } from '../../../lib/customer-auth';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { errorResponse, jsonResponse } from '../../../lib/utils';

export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('Database unavailable', 500, 'DB_UNAVAILABLE');

  const session = await getCustomerSessionFromCookie(request, env);
  if (!session) return errorResponse('Customer authentication required', 401, 'UNAUTHORIZED');

  const docId = (url.searchParams.get('id') || '').trim();
  if (!docId) return errorResponse('Document id is required', 400, 'MISSING_ID');

  const doc = await env.DB.prepare(
    `SELECT d.id, d.booking_id, d.doc_type, d.r2_object_key, d.file_name, d.mime_type, d.created_at,
            b.booking_token, b.booking_code
     FROM documents d
     JOIN bookings b ON CAST(b.id AS TEXT) = d.booking_id
     LEFT JOIN booking_groups bg ON bg.id = b.booking_group_id
     WHERE d.id = ?
       AND (bg.booker_party_id = ? OR b.rc_owner_party_id = ?)
     LIMIT 1`
  )
    .bind(docId, session.partyId, session.partyId)
    .first<{
      id: string;
      booking_id: string;
      doc_type: string;
      r2_object_key: string;
      file_name: string;
      mime_type: string;
      created_at: string;
      booking_token: string | null;
      booking_code: string | null;
    }>()
    .catch(() => null);

  if (!doc) {
    return errorResponse('Document not found or access denied', 404, 'DOCUMENT_NOT_FOUND');
  }

  if (env.EVIDENCE_BUCKET && doc.r2_object_key) {
    const obj = await env.EVIDENCE_BUCKET.get(doc.r2_object_key).catch(() => null);
    if (obj) {
      return new Response(obj.body, {
        status: 200,
        headers: {
          'content-type': doc.mime_type || 'application/octet-stream',
          'content-disposition': `inline; filename="${doc.file_name.replace(/"/g, '')}"`,
          'cache-control': 'private, no-store',
        },
      });
    }
  }

  return jsonResponse({
    document: {
      id: doc.id,
      docType: doc.doc_type,
      fileName: doc.file_name,
      bookingCode: doc.booking_code,
      statusUrl: doc.booking_token ? `/booking-status/${doc.booking_token}/` : null,
      createdAt: doc.created_at,
    },
    message: 'Cloud R2 archive not attached in this environment; digital status record verified.',
  });
};
