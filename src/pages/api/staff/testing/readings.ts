import { evidenceByteLimit } from '../../../../lib/request-limits';
import { plantOperationBlocked } from '../../../../lib/operations-scope';
import type { APIRoute } from 'astro';
import { assertStationAccess, requireInternalStaff } from '../../../../lib/auth';
import { calculateNextRetestDate, todayInIndia } from '../../../../lib/expiry';
import { evaluatePesoTestOutcome } from '../../../../types/hsr-contracts';
import { jsonResponse, errorResponse } from '../../../../lib/utils';
import { getRuntimeEnv } from '../../../../lib/runtime-env';
import { checkRateLimit, limitKey } from '../../../../lib/rate-limit';
import { validateOrigin } from '../../../../lib/security';
import type { SubmitCylinderTestReadingRequest } from '../../../../types/hsr-contracts';

function detectImageMime(bytes: Uint8Array): { mime: string; ext: string } | null {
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
    return { mime: 'image/png', ext: 'png' };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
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

  if (!checkRateLimit(limitKey(request, 'staff-testing-readings'), 60, 60_000)) {
    return errorResponse('Too many test reading submissions. Please try again shortly.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await requireInternalStaff(request, env);
  if (staff instanceof Response) return staff;

  let uploadedKey = '';
  try {
    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    let body: SubmitCylinderTestReadingRequest & { neckMarkingPhotoBase64?: unknown };
    let photoFile: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const rawPayload = form.get('payload');
      let jsonPart: Record<string, any> = {};
      if (typeof rawPayload === 'string' && rawPayload.trim()) {
        try {
          const parsedPayload = JSON.parse(rawPayload);
          if (!parsedPayload || typeof parsedPayload !== 'object' || Array.isArray(parsedPayload)) {
            return errorResponse('Invalid JSON payload', 400, 'INVALID_JSON');
          }
          jsonPart = parsedPayload as Record<string, any>;
        } catch {
          return errorResponse('Invalid JSON payload', 400, 'INVALID_JSON');
        }
      }
      const f = form.get('neckMarkingPhoto');
      if (f instanceof File && f.size > 0) {
        photoFile = f;
      }
      body = {
        ...jsonPart,
        bookingId: String(form.get('bookingId') ?? jsonPart.bookingId ?? ''),
        serialNumber: String(form.get('serialNumber') ?? jsonPart.serialNumber ?? ''),
        manufacturer: String(form.get('manufacturer') ?? jsonPart.manufacturer ?? ''),
      } as SubmitCylinderTestReadingRequest & { neckMarkingPhotoBase64?: unknown };
    } else {
      let rawJson: unknown;
      try {
        rawJson = await request.json();
      } catch {
        return errorResponse('Invalid JSON request body', 400, 'INVALID_JSON');
      }
      if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
        return errorResponse('Invalid JSON request body', 400, 'INVALID_JSON');
      }
      body = rawJson as SubmitCylinderTestReadingRequest & { neckMarkingPhotoBase64?: unknown };
    }

    let decodedPhotoBytes: Uint8Array | null = null;
    if (body.neckMarkingPhotoBase64 !== undefined && body.neckMarkingPhotoBase64 !== null) {
      if (typeof body.neckMarkingPhotoBase64 !== 'string') {
        return errorResponse('Invalid base64 encoding in neckMarkingPhotoBase64', 400, 'INVALID_BASE64');
      }
      if (body.neckMarkingPhotoBase64.trim().length > 0) {
        decodedPhotoBytes = decodeBase64Bytes(body.neckMarkingPhotoBase64);
        if (!decodedPhotoBytes || decodedPhotoBytes.byteLength === 0) {
          return errorResponse('Invalid base64 encoding in neckMarkingPhotoBase64', 400, 'INVALID_BASE64');
        }
      }
    }

    const rawBookingId = (body.bookingId || '').trim();
    const serialNumber = (body.serialNumber || '').trim();
    const manufacturer = (body.manufacturer || '').trim();

    if (!rawBookingId || !serialNumber || !manufacturer) {
      return errorResponse('Booking ID, cylinder serial number, and manufacturer are required', 400, 'MISSING_FIELDS');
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
      ? await env.DB.prepare('SELECT id, station_id FROM station_bookings WHERE id = ?')
          .bind(rawBookingId)
          .first<{ id: string; station_id: string }>()
      : null;

    if (!hsrBooking && !stationBooking) {
      return errorResponse('Booking not found for cylinder test recording', 404, 'BOOKING_NOT_FOUND');
    }

    const stationId = hsrBooking ? hsrBooking.station_id : stationBooking!.station_id;
    if (!assertStationAccess(staff, stationId)) {
      return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
    }
    if (plantOperationBlocked(stationId, env)) {
      return errorResponse('HSR Plant is in setup. Live testing and certification are unavailable.', 403, 'PLANT_DRAFT');
    }

    const canonicalBookingId = hsrBooking ? String(hsrBooking.id) : stationBooking!.id;
    const staffActorId = String(staff.id);

    // Evaluate mathematical outcome according to statutory PESO Gas Cylinders Rules 2016 / IS 8451
    const evaluation = evaluatePesoTestOutcome({
      visualCheck: body.visualCheck,
      threadCheck: body.threadCheck,
      internalCheck: body.internalCheck,
      valveCheck: body.valveCheck,
      originalTareWeightKg: Number(body.originalTareWeightKg),
      observedWeightKg: Number(body.observedWeightKg),
      minWallThicknessMm: Number(body.minWallThicknessMm),
      maxWallThicknessMm: Number(body.maxWallThicknessMm),
      designMinWallThicknessMm: body.designMinWallThicknessMm ? Number(body.designMinWallThicknessMm) : null,
      totalExpansionCc: Number(body.totalExpansionCc),
      permanentExpansionCc: Number(body.permanentExpansionCc),
    });

    const isPass = evaluation.calculatedOutcome === 'PASS';
    const failureReason = evaluation.failureReasons.length > 0 ? evaluation.failureReasons.join('; ') : null;

    const testedDateIst = todayInIndia();
    const retestDueDate = isPass ? calculateNextRetestDate(testedDateIst) : null;

    const writes: D1PreparedStatement[] = [];
    // Handle optional neck marking photo upload to R2
    let neckPhotoDocumentId: string | null = body.neckMarkingPhotoDocumentId || null;
    if (neckPhotoDocumentId && (typeof neckPhotoDocumentId !== 'string' || photoFile || decodedPhotoBytes)) {
      return errorResponse('Select one photo for this booking', 400, 'INVALID_PHOTO');
    }
    if (photoFile || decodedPhotoBytes) {
      if (!env.EVIDENCE_BUCKET) return errorResponse('Photo storage unavailable', 503, 'R2_UNAVAILABLE');
      const maxBytes = evidenceByteLimit(env.R2_MAX_EVIDENCE_BYTES);
      const photoBytes = photoFile ? new Uint8Array(await photoFile.arrayBuffer()) : decodedPhotoBytes!;

      if (photoBytes.byteLength < 1 || photoBytes.byteLength > maxBytes) {
        return errorResponse('Neck marking photo exceeds maximum size limit', 413, 'FILE_TOO_LARGE');
      }
      const detected = detectImageMime(photoBytes);
      if (!detected || (photoFile?.type && photoFile.type.toLowerCase() !== detected.mime)) {
        return errorResponse('Invalid neck marking image format (PNG, JPEG, or WebP required)', 400, 'INVALID_FILE_CONTENT');
      }

      const year = new Date().getUTCFullYear();
      const r2Key = `neck-photos/${year}/${canonicalBookingId}_${crypto.randomUUID()}.${detected.ext}`;
      await env.EVIDENCE_BUCKET.put(r2Key, photoBytes, {
        httpMetadata: { contentType: detected.mime },
        customMetadata: { bookingId: canonicalBookingId, stationId, serialNumber },
      });

      uploadedKey = r2Key;
      neckPhotoDocumentId = `doc_${crypto.randomUUID()}`;
      writes.push(env.DB.prepare(
        `INSERT INTO documents (
          id, booking_id, doc_type, r2_object_key, file_name, mime_type, file_size_bytes, uploaded_by_staff_id
        ) VALUES (?, ?, 'NECK_MARKING_PHOTO', ?, ?, ?, ?, ?)`
      )
        .bind(
          neckPhotoDocumentId,
          canonicalBookingId,
          r2Key,
          photoFile?.name || `neck_${serialNumber}.${detected.ext}`,
          detected.mime,
          photoBytes.byteLength,
          staffActorId
        ));
    }

    // Find or create cylinder record
    const cylinder = await env.DB.prepare(
      'SELECT id FROM cylinders WHERE manufacturer = ? AND serial_number = ?'
    )
      .bind(manufacturer, serialNumber)
      .first<{ id: string }>();

    let cylinderId = cylinder?.id;
    const vehicleIdStr = hsrBooking?.vehicle_id != null ? String(hsrBooking.vehicle_id) : null;

    if (!cylinderId) {
      cylinderId = `cyl_${crypto.randomUUID()}`;
      writes.push(env.DB.prepare(
        `INSERT INTO cylinders (
          id, vehicle_id, serial_number, manufacturer, country_of_origin, manufacturing_date,
          water_capacity_liters, original_tare_weight_kg, test_pressure_bar,
          current_status, last_tested_at, next_retest_due_date
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          cylinderId,
          vehicleIdStr,
          serialNumber,
          manufacturer,
          body.countryOfOrigin || 'INDIA',
          body.manufacturingDate || null,
          Number(body.waterCapacityLiters || 60),
          Number(body.originalTareWeightKg),
          Number(body.testPressureBar || 300),
          isPass ? 'ACTIVE' : 'CONDEMNED',
          testedDateIst,
          retestDueDate
        ));
    } else {
      writes.push(env.DB.prepare(
        `UPDATE cylinders
         SET vehicle_id = COALESCE(vehicle_id, ?),
             current_status = ?,
             last_tested_at = ?,
             next_retest_due_date = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`
      )
        .bind(
          vehicleIdStr,
          isPass ? 'ACTIVE' : 'CONDEMNED',
          testedDateIst,
          retestDueDate,
          cylinderId
        ));
    }

    // Resolve the photo's booking inside the batch. A missing, foreign or
    // already-linked photo yields NULL and rolls back via booking_id NOT NULL.
    // Never replace an existing signed reading or detach its documents.
    const testRecordId = `ctr_${crypto.randomUUID()}`;
    writes.push(env.DB.prepare(
      `INSERT INTO cylinder_test_records (
        id, booking_id, cylinder_id, hydro_rig_id, tested_by_staff_id,
        visual_check, thread_check, internal_check, valve_check,
        observed_weight_kg, weight_loss_pct, min_wall_thickness_mm, max_wall_thickness_mm, base_thickness_mm,
        applied_test_pressure_bar, total_expansion_cc, permanent_expansion_cc, permanent_expansion_pct,
        internal_drying_done, neck_stamping_done, test_outcome, failure_reason, retest_due_date
      ) VALUES (?, CASE WHEN ? IS NULL THEN ? ELSE (
          SELECT booking_id FROM documents WHERE id = ? AND booking_id = ?
            AND doc_type = 'NECK_MARKING_PHOTO' AND cylinder_test_record_id IS NULL
        ) END, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        testRecordId,
        neckPhotoDocumentId,
        canonicalBookingId,
        neckPhotoDocumentId,
        canonicalBookingId,
        cylinderId,
        body.hydroRigId || 'res-rig-a',
        staffActorId,
        body.visualCheck,
        body.threadCheck,
        body.internalCheck,
        body.valveCheck,
        Number(body.observedWeightKg),
        evaluation.weightLossPct,
        Number(body.minWallThicknessMm),
        Number(body.maxWallThicknessMm),
        Number(body.baseThicknessMm || body.minWallThicknessMm),
        Number(body.appliedTestPressureBar || 300),
        Number(body.totalExpansionCc),
        Number(body.permanentExpansionCc),
        evaluation.permanentExpansionPct,
        body.internalDryingDone ? 1 : 0,
        body.neckStampingDone ? 1 : 0,
        evaluation.calculatedOutcome,
        failureReason,
        retestDueDate
      ));

    if (neckPhotoDocumentId) {
      writes.push(env.DB.prepare(`UPDATE documents SET cylinder_test_record_id = ?
        WHERE id = ? AND booking_id = ? AND cylinder_test_record_id IS NULL`)
        .bind(testRecordId, neckPhotoDocumentId, canonicalBookingId));
    }
    // Update booking testing status
    const nextTestingStatus = isPass ? 'PASS_CERT_PENDING' : 'FAIL_CONDEMNED';
    if (hsrBooking) {
      writes.push(env.DB.prepare(
        `UPDATE bookings
         SET testing_status = ?, testing_completed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`
      )
        .bind(nextTestingStatus, hsrBooking.id));
    } else if (stationBooking) {
      writes.push(env.DB.prepare(
        `UPDATE station_bookings
         SET updated_at = datetime('now')
         WHERE id = ?`
      )
        .bind(stationBooking.id));
    }

    await env.DB.batch(writes);
    uploadedKey = '';
    return jsonResponse(
      {
        success: true,
        testRecordId,
        bookingId: canonicalBookingId,
        stationId,
        outcome: evaluation.calculatedOutcome,
        weightLossPct: evaluation.weightLossPct,
        permanentExpansionPct: evaluation.permanentExpansionPct,
        nextTestingStatus,
        failureReasons: evaluation.failureReasons,
        retestDueDate,
        neckMarkingPhotoDocumentId: neckPhotoDocumentId,
      },
      200
    );
  } catch (error) {
    if (uploadedKey) await env.EVIDENCE_BUCKET?.delete(uploadedKey).catch(() => console.error('Reading photo cleanup failed'));
    if (error instanceof Error && error.message.includes('NOT NULL constraint failed: cylinder_test_records.booking_id')) {
      return errorResponse('Select an unused photo for this booking', 409, 'INVALID_PHOTO');
    }
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed: cylinder_test_records')) {
      return errorResponse('This reading is already recorded', 409, 'READING_EXISTS');
    }
    return errorResponse('Failed to record cylinder test readings', 500, 'SERVER_ERROR');
  }
};
