import type { APIRoute } from 'astro';
import { assertStationAccess, getStaffContext } from '../../../../lib/auth';
import { calculateNextRetestDate, todayInIndia } from '../../../../lib/expiry';
import { jsonResponse, errorResponse } from '../../../../lib/utils';
import { getRuntimeEnv } from '../../../../lib/runtime-env';
import { validateOrigin } from '../../../../lib/security';

const ALLOWED_DOC_TYPES = new Set([
  'PESO_CERTIFICATE_PDF',
  'CONDEMNATION_CERT_PDF',
  'TAX_INVOICE_PDF',
  'NECK_MARKING_PHOTO',
]);

function isPdfMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function detectImageMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function extensionForMime(mime: string): string {
  switch (mime.toLowerCase()) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    default:
      return 'pdf';
  }
}

function decodeBase64Bytes(b64: string): Uint8Array | null {
  const raw = b64.includes(',') ? b64.split(',').pop() || '' : b64;
  const clean = raw.replace(/\s+/g, '');
  if (!clean) return null;
  try {
    const bin = atob(clean);
    if (bin.length === 0) return null;
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await getStaffContext(request, env);
  if (!staff) return errorResponse('Staff authentication required', 401, 'UNAUTHORIZED');

  try {
    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    let rawBookingId = '';
    let pesoCertNo = '';
    let fileName = '';
    let docType = 'PESO_CERTIFICATE_PDF';
    let mimeType = 'application/pdf';
    let fileBytes: Uint8Array | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      rawBookingId = String(form.get('bookingId') || '').trim();
      pesoCertNo = String(form.get('pesoCertificateNumber') || '').trim();
      docType = String(form.get('docType') || 'PESO_CERTIFICATE_PDF').trim();
      const uploaded = form.get('file');
      if (uploaded instanceof File) {
        fileName = String(form.get('fileName') || uploaded.name || '').trim();
        mimeType = uploaded.type || 'application/pdf';
        fileBytes = new Uint8Array(await uploaded.arrayBuffer());
      }
    } else {
      const parsedBody = await request.json().catch(() => null);
      const body = (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody) ? parsedBody : {}) as Record<
        string,
        any
      >;
      rawBookingId = String(body.bookingId || '').trim();
      pesoCertNo = String(body.pesoCertificateNumber || '').trim();
      fileName = String(body.fileName || '').trim();
      docType = String(body.docType || 'PESO_CERTIFICATE_PDF').trim();
      mimeType = String(body.mimeType || 'application/pdf').trim();
      if (body.fileBase64 !== undefined && body.fileBase64 !== null) {
        if (typeof body.fileBase64 !== 'string') {
          return errorResponse('Invalid base64 encoding in fileBase64', 400, 'INVALID_BASE64');
        }
        if (body.fileBase64.trim().length > 0) {
          const decoded = decodeBase64Bytes(body.fileBase64);
          if (!decoded || decoded.byteLength === 0) {
            return errorResponse('Invalid base64 encoding in fileBase64', 400, 'INVALID_BASE64');
          }
          fileBytes = decoded;
        }
      }
    }

    if (!rawBookingId) return errorResponse('Booking ID is required', 400, 'MISSING_BOOKING_ID');
    if (!ALLOWED_DOC_TYPES.has(docType)) {
      return errorResponse('Unsupported document type', 400, 'INVALID_DOC_TYPE');
    }

    // Resolve booking & enforce station scope
    const hsrBooking = await env.DB.prepare(
      `SELECT id, booking_code, vehicle_id, COALESCE(station_id, 'hsr-primary') AS station_id
       FROM bookings
       WHERE CAST(id AS TEXT) = ? OR booking_code = ?`
    )
      .bind(rawBookingId, rawBookingId)
      .first<{ id: number; booking_code: string; vehicle_id: number | null; station_id: string }>();

    const stationBooking = !hsrBooking
      ? await env.DB.prepare('SELECT id, station_id, status FROM station_bookings WHERE id = ?')
          .bind(rawBookingId)
          .first<{ id: string; station_id: string; status: string }>()
      : null;

    if (!hsrBooking && !stationBooking) {
      return errorResponse('Booking not found for certificate upload', 404, 'BOOKING_NOT_FOUND');
    }

    const stationId = hsrBooking ? hsrBooking.station_id : stationBooking!.station_id;
    if (!assertStationAccess(staff, stationId)) {
      return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
    }

    if (stationBooking && !['CONFIRMED', 'CHECKED_IN', 'COMPLETED'].includes(stationBooking.status)) {
      return errorResponse(
        `Cannot complete certificate upload while station booking is ${stationBooking.status}.`,
        409,
        'INVALID_BOOKING_TRANSITION'
      );
    }

    const canonicalBookingId = hsrBooking ? String(hsrBooking.id) : stationBooking!.id;
    const safePesoCertNo = pesoCertNo || `PESO-HR-${Date.now().toString().slice(-6)}`;
    const staffActorId = String(staff.id);

    const maxBytes = Number(env.R2_MAX_EVIDENCE_BYTES ?? '1048576');
    let fileSizeBytes: number | null = null;
    let r2Uploaded = false;

    if (fileBytes) {
      if (fileBytes.byteLength < 1 || fileBytes.byteLength > maxBytes) {
        return errorResponse('Uploaded certificate exceeds the size limit', 413, 'FILE_TOO_LARGE');
      }
      if (docType === 'NECK_MARKING_PHOTO') {
        const imgMime = detectImageMime(fileBytes);
        if (!imgMime) {
          return errorResponse('Invalid image file bytes for neck marking photo', 400, 'INVALID_FILE_CONTENT');
        }
        mimeType = imgMime;
      } else {
        if (!isPdfMagic(fileBytes)) {
          return errorResponse('Uploaded file is not a valid PDF document', 400, 'INVALID_FILE_CONTENT');
        }
        mimeType = 'application/pdf';
      }
      fileSizeBytes = fileBytes.byteLength;
    } else if (docType === 'NECK_MARKING_PHOTO') {
      const normalizedMime = mimeType.toLowerCase();
      mimeType =
        normalizedMime === 'image/png' || normalizedMime === 'image/jpeg' || normalizedMime === 'image/webp'
          ? normalizedMime
          : 'image/jpeg';
    } else {
      mimeType = 'application/pdf';
    }

    const ext = extensionForMime(mimeType);
    const resolvedFileName =
      fileName ||
      (docType === 'NECK_MARKING_PHOTO'
        ? `Neck_Marking_${safePesoCertNo}.${ext}`
        : `PESO_Certificate_${safePesoCertNo}.${ext}`);

    const docId = `doc_${crypto.randomUUID()}`;
    const safeCertSlug = safePesoCertNo.replace(/[^a-zA-Z0-9._-]/g, '_');
    const r2Key = `certificates/${new Date().getUTCFullYear()}/${canonicalBookingId}_${safeCertSlug}_${docId.slice(0, 12)}.${ext}`;

    if (fileBytes) {
      if (!env.EVIDENCE_BUCKET) {
        return errorResponse('R2 evidence storage is unavailable in this environment', 503, 'R2_UNAVAILABLE');
      }
      await env.EVIDENCE_BUCKET.put(r2Key, fileBytes, {
        httpMetadata: { contentType: mimeType },
        customMetadata: {
          bookingId: canonicalBookingId,
          stationId,
          pesoCertificateNumber: safePesoCertNo,
        },
      });
      r2Uploaded = true;
    }

    // Attach document record
    await env.DB.prepare(
      `INSERT INTO documents (
        id, booking_id, doc_type, r2_object_key, file_name, mime_type, file_size_bytes, uploaded_by_staff_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        docId,
        canonicalBookingId,
        docType,
        r2Key,
        resolvedFileName,
        mimeType,
        fileSizeBytes,
        staffActorId
      )
      .run();

    // Update cylinder test records certificate number (no double-quoted SQLite string literals!)
    const bookingCodeAlias = hsrBooking ? hsrBooking.booking_code : canonicalBookingId;
    await env.DB.prepare(
      `UPDATE cylinder_test_records
       SET peso_certificate_number = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE booking_id = ? OR booking_id = ?`
    )
      .bind(safePesoCertNo, canonicalBookingId, bookingCodeAlias)
      .run();

    // Update booking status to COMPLETED / RELEASED
    if (hsrBooking) {
      await env.DB.prepare(
        `UPDATE bookings
         SET testing_status = 'RELEASED',
             booking_status = 'COMPLETED',
             released_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`
      )
        .bind(hsrBooking.id)
        .run();
    } else if (stationBooking) {
      await env.DB.prepare(
        `UPDATE station_bookings
         SET status = 'COMPLETED',
             updated_at = datetime('now')
         WHERE id = ? AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED')`
      )
        .bind(stationBooking.id)
        .run();
    }

    // Free the station bay
    await env.DB.prepare(
      `UPDATE station_resources
       SET status = 'ONLINE',
           current_booking_id = NULL,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE current_booking_id = ? OR current_booking_id = ?`
    )
      .bind(canonicalBookingId, bookingCodeAlias)
      .run();

    // Update 3-year retest date on vehicle whenever vehicle_id exists (even if rc_owner_party_id is NULL)
    if (hsrBooking?.vehicle_id != null) {
      const todayIst = todayInIndia();
      const nextDueDate = calculateNextRetestDate(todayIst);
      await env.DB.prepare(
        `UPDATE vehicles
         SET last_test_date = ?,
             next_test_due_date = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`
      )
        .bind(todayIst, nextDueDate, hsrBooking.vehicle_id)
        .run();
    }

    return jsonResponse(
      {
        success: true,
        documentId: docId,
        bookingId: canonicalBookingId,
        stationId,
        r2ObjectKey: r2Key,
        r2Uploaded,
        fileSizeBytes,
        pesoCertificateNumber: safePesoCertNo,
        bookingStatus: 'COMPLETED',
        testingStatus: 'RELEASED',
      },
      200
    );
  } catch (err: any) {
    return errorResponse(err?.message || 'Failed to upload certificate', 500, 'SERVER_ERROR');
  }
};
