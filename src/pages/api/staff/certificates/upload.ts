import type { APIRoute } from 'astro';
import type { D1PreparedStatement } from '@cloudflare/workers-types';
import { extractAuditIp, prepareAuditLogStatement } from '../../../../lib/audit';
import { assertStationAccess, getStaffContext } from '../../../../lib/auth';
import { queryAll } from '../../../../lib/db';
import { calculateNextRetestDate, isValidIsoDate, todayInIndia } from '../../../../lib/expiry';
import { jsonResponse, errorResponse, normalizeVehicleRegistration } from '../../../../lib/utils';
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

function toIstIsoDate(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return isValidIsoDate(trimmed) ? trimmed : null;
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
}

function parseTestedTimestamp(rawInput: string | null | undefined): { ok: true; testedDateIst: string; testedAtIso: string } | { ok: false } {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    const now = new Date();
    return {
      ok: true,
      testedDateIst: toIstIsoDate(now.toISOString()) || todayInIndia(),
      testedAtIso: now.toISOString(),
    };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    if (!isValidIsoDate(trimmed)) return { ok: false };
    return {
      ok: true,
      testedDateIst: trimmed,
      testedAtIso: `${trimmed}T12:00:00Z`,
    };
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return { ok: false };
  const dt = new Date(ms);
  const istDate = toIstIsoDate(dt.toISOString());
  if (!istDate) return { ok: false };
  return {
    ok: true,
    testedDateIst: istDate,
    testedAtIso: dt.toISOString(),
  };
}

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await getStaffContext(request, env);
  if (!staff) return errorResponse('Staff authentication required', 401, 'UNAUTHORIZED');

  let r2Uploaded = false;
  let uploadedR2Key = '';

  try {
    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    let rawBookingId = '';
    let pesoCertNo = '';
    let fileName = '';
    let docType = 'PESO_CERTIFICATE_PDF';
    let mimeType = 'application/pdf';
    let requestedRecordId = '';
    let rawTestedAt = '';
    let fileBytes: Uint8Array | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      rawBookingId = String(form.get('bookingId') || '').trim();
      pesoCertNo = String(form.get('pesoCertificateNumber') || '').trim();
      docType = String(form.get('docType') || 'PESO_CERTIFICATE_PDF').trim();
      requestedRecordId = String(form.get('cylinderTestRecordId') || '').trim();
      rawTestedAt = String(form.get('testedAt') || '').trim();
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
      requestedRecordId = String(body.cylinderTestRecordId || '').trim();
      rawTestedAt = String(body.testedAt || '').trim();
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

    if (docType === 'PESO_CERTIFICATE_PDF' && pesoCertNo.length < 3) {
      return errorResponse(
        'Official PESO certificate number is required for release (minimum 3 characters).',
        400,
        'MISSING_PESO_CERTIFICATE_NUMBER'
      );
    }

    const testedAtParsed = parseTestedTimestamp(rawTestedAt);
    if (!testedAtParsed.ok) {
      return errorResponse('Invalid testedAt date/timestamp format', 400, 'INVALID_TESTED_AT');
    }

    // Resolve booking & enforce station scope
    const hsrBooking = await env.DB.prepare(
      `SELECT id, booking_code, vehicle_id, COALESCE(station_id, 'hsr-primary') AS station_id,
              booking_status, reservation_state, testing_status,
              COALESCE(booked_cylinder_count, cylinder_count_snapshot, 1) AS required_cylinders
       FROM bookings
       WHERE CAST(id AS TEXT) = ? OR booking_code = ?`
    )
      .bind(rawBookingId, rawBookingId)
      .first<{
        id: number;
        booking_code: string;
        vehicle_id: number | null;
        station_id: string;
        booking_status: string | null;
        reservation_state: string;
        testing_status: string | null;
        required_cylinders: number;
      }>();

    const stationBooking = !hsrBooking
      ? await env.DB.prepare(
          `SELECT id, station_id, status, booking_state, vehicle_registration, vehicle_id, booked_cylinder_count
           FROM station_bookings WHERE id = ?`
        )
          .bind(rawBookingId)
          .first<{
            id: string;
            station_id: string;
            status: string;
            booking_state: string | null;
            vehicle_registration: string;
            vehicle_id: number | null;
            booked_cylinder_count: number;
          }>()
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

    if (
      hsrBooking &&
      ['CANCELLED', 'EXPIRED', 'REJECTED'].includes(hsrBooking.reservation_state)
    ) {
      return errorResponse(
        `Cannot upload certificate while booking is ${hsrBooking.reservation_state}.`,
        409,
        'INVALID_BOOKING_TRANSITION'
      );
    }

    const canonicalBookingId = hsrBooking ? String(hsrBooking.id) : stationBooking!.id;
    const bookingCodeAlias = hsrBooking ? hsrBooking.booking_code : canonicalBookingId;
    const staffActorId = String(staff.id);
    const actorType = staff.role === 'OWNER' ? 'ADMIN' : 'STAFF';

    const existingRecords = await queryAll<{
      id: string;
      cylinder_id: string;
      test_outcome: 'PASS' | 'FAIL_CONDEMNED';
      tested_at: string;
      retest_due_date: string | null;
      manufacturer: string | null;
    }>(
      env.DB,
      `SELECT ctr.id, ctr.cylinder_id, ctr.test_outcome, ctr.tested_at, ctr.retest_due_date, c.manufacturer
       FROM cylinder_test_records ctr
       LEFT JOIN cylinders c ON c.id = ctr.cylinder_id
       WHERE ctr.booking_id = ? OR ctr.booking_id = ?
       ORDER BY ctr.tested_at DESC, ctr.rowid DESC`,
      [canonicalBookingId, bookingCodeAlias]
    );

    if (requestedRecordId && !existingRecords.some((r) => r.id === requestedRecordId)) {
      return errorResponse('Referenced cylinder test record does not belong to this booking', 400, 'INVALID_TEST_RECORD');
    }

    const passRecords = existingRecords.filter((r) => r.test_outcome === 'PASS');
    const failRecords = existingRecords.filter((r) => r.test_outcome === 'FAIL_CONDEMNED');
    const requiredCylinders = hsrBooking
      ? Math.max(1, Number(hsrBooking.required_cylinders || 1))
      : Math.max(1, Number(stationBooking!.booked_cylinder_count || 1));

    // Enforce server-side test outcome integrity before any R2 write on final release
    if (docType === 'PESO_CERTIFICATE_PDF') {
      if (hsrBooking?.testing_status === 'FAIL_CONDEMNED' || failRecords.length > 0) {
        return errorResponse(
          'Cannot release vehicle or advance due date when a cylinder failed or is condemned.',
          409,
          'CONDEMNED_CYLINDER_PRESENT'
        );
      }

      if (hsrBooking) {
        if (passRecords.length === 0) {
          return errorResponse(
            'Verified server-side PASS cylinder_test_records entry is required before PESO certificate release.',
            409,
            'TEST_PASS_REQUIRED'
          );
        }
        if (passRecords.length < requiredCylinders) {
          return errorResponse(
            `All ${requiredCylinders} scheduled cylinders must pass before PESO certificate release (${passRecords.length} passed).`,
            409,
            'INCOMPLETE_TEST_RECORDS'
          );
        }
      } else if (
        stationBooking &&
        existingRecords.some((r) => r.manufacturer !== 'PESO_PARTNER') &&
        passRecords.length < requiredCylinders
      ) {
        return errorResponse(
          `All ${requiredCylinders} scheduled cylinders must pass before PESO certificate release (${passRecords.length} passed).`,
          409,
          'INCOMPLETE_TEST_RECORDS'
        );
      }
    }

    const maxBytes = Number(env.R2_MAX_EVIDENCE_BYTES ?? '1048576');
    let fileSizeBytes: number | null = null;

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

    const docId = `doc_${crypto.randomUUID()}`;
    const ext = extensionForMime(mimeType);
    const labelToken = pesoCertNo || `${docType.toLowerCase()}_${docId.slice(4, 12)}`;
    const resolvedFileName =
      fileName ||
      (docType === 'NECK_MARKING_PHOTO'
        ? `Neck_Marking_${labelToken}.${ext}`
        : `${docType === 'CONDEMNATION_CERT_PDF' ? 'Condemnation_Cert' : docType === 'TAX_INVOICE_PDF' ? 'Tax_Invoice' : 'PESO_Certificate'}_${labelToken}.${ext}`);

    const safeCertSlug = labelToken.replace(/[^a-zA-Z0-9._-]/g, '_');
    const r2Key = `certificates/${new Date().getUTCFullYear()}/${canonicalBookingId}_${safeCertSlug}_${docId.slice(0, 12)}.${ext}`;
    uploadedR2Key = r2Key;

    if (fileBytes) {
      if (!env.EVIDENCE_BUCKET) {
        return errorResponse('R2 evidence storage is unavailable in this environment', 503, 'R2_UNAVAILABLE');
      }
      await env.EVIDENCE_BUCKET.put(r2Key, fileBytes, {
        httpMetadata: { contentType: mimeType },
        customMetadata: {
          bookingId: canonicalBookingId,
          stationId,
          docType,
          ...(pesoCertNo ? { pesoCertificateNumber: pesoCertNo } : {}),
        },
      });
      r2Uploaded = true;
    }

    const batchStmts: D1PreparedStatement[] = [];
    const ipAddress = extractAuditIp(request);

    // Non-release attachments (Condemnation Cert, Neck Photo, Tax Invoice):
    // NEVER mark COMPLETED and NEVER advance vehicles.next_test_due_date.
    if (docType !== 'PESO_CERTIFICATE_PDF') {
      const linkedTestRecordId =
        requestedRecordId ||
        (docType === 'CONDEMNATION_CERT_PDF'
          ? failRecords[0]?.id ?? existingRecords[0]?.id ?? null
          : existingRecords[0]?.id ?? null);

      batchStmts.push(
        env.DB.prepare(
          `INSERT INTO documents (
            id, booking_id, cylinder_test_record_id, doc_type, r2_object_key, file_name, mime_type, file_size_bytes, uploaded_by_staff_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          docId,
          canonicalBookingId,
          linkedTestRecordId,
          docType,
          r2Key,
          resolvedFileName,
          mimeType,
          fileSizeBytes,
          staffActorId
        )
      );

      if (docType === 'CONDEMNATION_CERT_PDF') {
        if (pesoCertNo && failRecords.length > 0) {
          batchStmts.push(
            env.DB.prepare(
              `UPDATE cylinder_test_records
               SET peso_certificate_number = ?,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
               WHERE (booking_id = ? OR booking_id = ?) AND test_outcome = 'FAIL_CONDEMNED'`
            ).bind(pesoCertNo, canonicalBookingId, bookingCodeAlias)
          );
        }
        if (hsrBooking) {
          batchStmts.push(
            env.DB.prepare(
              `UPDATE bookings
               SET testing_status = 'FAIL_CONDEMNED',
                   testing_completed_at = COALESCE(testing_completed_at, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                   updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
               WHERE id = ?`
            ).bind(hsrBooking.id)
          );
        }
        batchStmts.push(
          env.DB.prepare(
            `UPDATE station_resources
             SET status = 'ONLINE',
                 current_booking_id = NULL,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE current_booking_id = ? OR current_booking_id = ?`
          ).bind(canonicalBookingId, bookingCodeAlias)
        );
      }

      const resultingStatus = hsrBooking
        ? hsrBooking.booking_status || hsrBooking.reservation_state
        : stationBooking!.status;
      const resultingTestingStatus =
        docType === 'CONDEMNATION_CERT_PDF' && hsrBooking
          ? 'FAIL_CONDEMNED'
          : hsrBooking?.testing_status ?? null;

      batchStmts.push(
        prepareAuditLogStatement(env.DB, {
          actorType,
          actorId: staffActorId,
          actionName: `CERT_${docType}_UPLOADED`,
          entityTable: hsrBooking ? 'bookings' : 'station_bookings',
          entityId: canonicalBookingId,
          before: hsrBooking
            ? {
                bookingStatus: hsrBooking.booking_status || hsrBooking.reservation_state,
                testingStatus: hsrBooking.testing_status,
              }
            : { status: stationBooking!.status },
          after: {
            documentId: docId,
            docType,
            stationId,
            cylinderTestRecordId: linkedTestRecordId,
            pesoCertificateNumber: pesoCertNo || null,
            bookingStatus: resultingStatus,
            testingStatus: resultingTestingStatus,
          },
          ipAddress,
        })
      );

      try {
        await env.DB.batch(batchStmts);
      } catch (dbErr) {
        if (r2Uploaded && env.EVIDENCE_BUCKET) {
          await env.EVIDENCE_BUCKET.delete(uploadedR2Key).catch(() => {});
        }
        throw dbErr;
      }

      return jsonResponse(
        {
          success: true,
          documentId: docId,
          cylinderTestRecordId: linkedTestRecordId,
          bookingId: canonicalBookingId,
          stationId,
          docType,
          r2ObjectKey: r2Key,
          r2Uploaded,
          fileSizeBytes,
          pesoCertificateNumber: pesoCertNo || null,
          bookingStatus: resultingStatus,
          testingStatus: resultingTestingStatus,
          nextDueDate: null,
        },
        200
      );
    }

    // Final release path (PESO_CERTIFICATE_PDF with verified PASS outcome)
    const authoritativeTestedDateIst =
      passRecords.length > 0
        ? toIstIsoDate(passRecords[0].tested_at) || testedAtParsed.testedDateIst
        : testedAtParsed.testedDateIst;
    const nextDueDate = calculateNextRetestDate(authoritativeTestedDateIst);

    let linkedTestRecordId: string | null = requestedRecordId || passRecords[0]?.id || null;

    if (stationBooking) {
      let normalizedReg = '';
      try {
        normalizedReg = normalizeVehicleRegistration(stationBooking.vehicle_registration);
      } catch {
        normalizedReg = stationBooking.vehicle_registration.toUpperCase().replace(/[^A-Z0-9]/g, '');
      }

      if (normalizedReg && stationBooking.vehicle_id == null) {
        batchStmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO vehicles (
              registration_normalized, registration_display, normalized_reg_no, display_reg_no
            ) VALUES (?, ?, ?, ?)`
          ).bind(
            normalizedReg,
            stationBooking.vehicle_registration,
            normalizedReg,
            stationBooking.vehicle_registration
          )
        );
      }

      if (existingRecords.length === 0) {
        const cylId = `cyl_${crypto.randomUUID()}`;
        const newTestRecordId = `ctr_${crypto.randomUUID()}`;
        linkedTestRecordId = newTestRecordId;

        batchStmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO cylinders (
              id, vehicle_id, serial_number, manufacturer, country_of_origin,
              test_pressure_bar, current_status, peso_filling_permission_no, last_tested_at, next_retest_due_date
            ) VALUES (
              ?,
              COALESCE(CAST(? AS TEXT), (SELECT CAST(id AS TEXT) FROM vehicles WHERE registration_normalized = ? LIMIT 1)),
              ?, 'PESO_PARTNER', 'INDIA',
              300.0, 'ACTIVE', ?, ?, ?
            )`
          ).bind(
            cylId,
            stationBooking.vehicle_id,
            normalizedReg,
            stationBooking.id,
            pesoCertNo,
            authoritativeTestedDateIst,
            nextDueDate
          )
        );

        batchStmts.push(
          env.DB.prepare(
            `INSERT INTO cylinder_test_records (
              id, booking_id, cylinder_id, hydro_rig_id, tested_by_staff_id, approved_by_staff_id,
              visual_check, thread_check, internal_check, valve_check,
              observed_weight_kg, weight_loss_pct, min_wall_thickness_mm, max_wall_thickness_mm, base_thickness_mm,
              applied_test_pressure_bar, total_expansion_cc, permanent_expansion_cc, permanent_expansion_pct,
              internal_drying_done, neck_stamping_done, test_outcome, peso_certificate_number, retest_due_date, tested_at
            ) VALUES (
              ?, ?, (SELECT id FROM cylinders WHERE manufacturer = 'PESO_PARTNER' AND serial_number = ? LIMIT 1),
              NULL, ?, ?,
              'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY',
              50.0, 0.0, 3.5, 3.5, 3.5,
              300.0, 100.0, 0.0, 0.0,
              1, 1, 'PASS', ?, ?, ?
            )`
          ).bind(
            newTestRecordId,
            canonicalBookingId,
            stationBooking.id,
            staffActorId,
            staffActorId,
            pesoCertNo,
            nextDueDate,
            testedAtParsed.testedAtIso
          )
        );
      } else {
        batchStmts.push(
          env.DB.prepare(
            `UPDATE cylinder_test_records
             SET peso_certificate_number = ?,
                 retest_due_date = ?,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE (booking_id = ? OR booking_id = ?) AND test_outcome = 'PASS'`
          ).bind(pesoCertNo, nextDueDate, canonicalBookingId, bookingCodeAlias)
        );
      }

      batchStmts.push(
        env.DB.prepare(
          `INSERT INTO documents (
            id, booking_id, cylinder_test_record_id, doc_type, r2_object_key, file_name, mime_type, file_size_bytes, uploaded_by_staff_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          docId,
          canonicalBookingId,
          linkedTestRecordId,
          docType,
          r2Key,
          resolvedFileName,
          mimeType,
          fileSizeBytes,
          staffActorId
        )
      );

      batchStmts.push(
        env.DB.prepare(
          `UPDATE station_bookings
           SET status = 'COMPLETED',
               vehicle_id = COALESCE(vehicle_id, (SELECT id FROM vehicles WHERE registration_normalized = ? LIMIT 1)),
               updated_at = datetime('now')
           WHERE id = ? AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED')`
        ).bind(normalizedReg, stationBooking.id)
      );

      if (stationBooking.vehicle_id != null) {
        batchStmts.push(
          env.DB.prepare(
            `UPDATE vehicles
             SET last_test_date = ?,
                 next_test_due_date = ?,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?`
          ).bind(authoritativeTestedDateIst, nextDueDate, stationBooking.vehicle_id)
        );
      } else if (normalizedReg) {
        batchStmts.push(
          env.DB.prepare(
            `UPDATE vehicles
             SET last_test_date = ?,
                 next_test_due_date = ?,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE registration_normalized = ?`
          ).bind(authoritativeTestedDateIst, nextDueDate, normalizedReg)
        );
      }
    } else if (hsrBooking) {
      batchStmts.push(
        env.DB.prepare(
          `INSERT INTO documents (
            id, booking_id, cylinder_test_record_id, doc_type, r2_object_key, file_name, mime_type, file_size_bytes, uploaded_by_staff_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          docId,
          canonicalBookingId,
          linkedTestRecordId,
          docType,
          r2Key,
          resolvedFileName,
          mimeType,
          fileSizeBytes,
          staffActorId
        )
      );

      batchStmts.push(
        env.DB.prepare(
          `UPDATE cylinder_test_records
           SET peso_certificate_number = ?,
               retest_due_date = ?,
               updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
           WHERE (booking_id = ? OR booking_id = ?) AND test_outcome = 'PASS'`
        ).bind(pesoCertNo, nextDueDate, canonicalBookingId, bookingCodeAlias)
      );

      batchStmts.push(
        env.DB.prepare(
          `UPDATE bookings
           SET testing_status = 'RELEASED',
               booking_status = 'COMPLETED',
               released_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
               updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
           WHERE id = ?`
        ).bind(hsrBooking.id)
      );

      if (hsrBooking.vehicle_id != null) {
        batchStmts.push(
          env.DB.prepare(
            `UPDATE vehicles
             SET last_test_date = ?,
                 next_test_due_date = ?,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?`
          ).bind(authoritativeTestedDateIst, nextDueDate, hsrBooking.vehicle_id)
        );
      }
    }

    // Free any assigned bay
    batchStmts.push(
      env.DB.prepare(
        `UPDATE station_resources
         SET status = 'ONLINE',
             current_booking_id = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE current_booking_id = ? OR current_booking_id = ?`
      ).bind(canonicalBookingId, bookingCodeAlias)
    );

    batchStmts.push(
      prepareAuditLogStatement(env.DB, {
        actorType,
        actorId: staffActorId,
        actionName: 'CERT_PESO_RELEASED',
        entityTable: hsrBooking ? 'bookings' : 'station_bookings',
        entityId: canonicalBookingId,
        before: hsrBooking
          ? {
              bookingStatus: hsrBooking.booking_status || hsrBooking.reservation_state,
              testingStatus: hsrBooking.testing_status,
            }
          : { status: stationBooking!.status },
        after: {
          documentId: docId,
          cylinderTestRecordId: linkedTestRecordId,
          stationId,
          pesoCertificateNumber: pesoCertNo,
          testedDateIst: authoritativeTestedDateIst,
          nextDueDate,
          bookingStatus: 'COMPLETED',
          testingStatus: 'RELEASED',
        },
        ipAddress,
      })
    );

    try {
      await env.DB.batch(batchStmts);
    } catch (dbErr) {
      if (r2Uploaded && env.EVIDENCE_BUCKET) {
        await env.EVIDENCE_BUCKET.delete(uploadedR2Key).catch(() => {});
      }
      throw dbErr;
    }

    return jsonResponse(
      {
        success: true,
        documentId: docId,
        cylinderTestRecordId: linkedTestRecordId,
        bookingId: canonicalBookingId,
        stationId,
        docType,
        r2ObjectKey: r2Key,
        r2Uploaded,
        fileSizeBytes,
        pesoCertificateNumber: pesoCertNo,
        testedDateIst: authoritativeTestedDateIst,
        nextDueDate,
        bookingStatus: 'COMPLETED',
        testingStatus: 'RELEASED',
      },
      200
    );
  } catch (err: any) {
    if (r2Uploaded && env.EVIDENCE_BUCKET && uploadedR2Key) {
      await env.EVIDENCE_BUCKET.delete(uploadedR2Key).catch(() => {});
    }
    return errorResponse(err?.message || 'Failed to upload certificate', 500, 'SERVER_ERROR');
  }
};
