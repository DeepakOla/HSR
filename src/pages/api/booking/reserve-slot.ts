import type { APIRoute } from 'astro';
import QRCode from 'qrcode';
import { z } from 'zod';
import { assertStationAccess, getStaffContext } from '../../../lib/auth';
import { getBusinessSettings, getDb, queryAll, querySingle } from '../../../lib/db';
import { isValidIsoDate, todayInIndia } from '../../../lib/expiry';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, normalizePhoneIndian, nowIso, sha256 } from '../../../lib/utils';
import { validateVehicleRegistration } from '../../../lib/vehicle-registration';

const postSchema = z.object({
  stationId: z.string().trim().min(2).max(64),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotCode: z.string().trim().min(2).max(64),
  vehicleRegistration: z.string().trim().min(4).max(20),
  vehicleClass: z.enum(['CAR', 'TRUCK_BUS']),
  bookedCylinderCount: z.number().int().min(1).max(12),
  cylinderLengthMm: z.number().positive().max(10000).optional().nullable(),
  customerName: z.string().trim().max(120).optional().nullable(),
  customerMobile: z.string().trim().max(20).optional().nullable(),
  fleetPartyId: z.string().trim().max(80).optional().nullable(),
  ownerLegalName: z.string().trim().max(120).optional().nullable(),
  driverName: z.string().trim().max(120).optional().nullable(),
  driverMobile: z.string().trim().max(20).optional().nullable(),
  companyName: z.string().trim().max(160).optional().nullable(),
  gstin: z.string().trim().max(20).optional().nullable(),
  emptyTankConfirmed: z.boolean().optional().default(true),
  bookingSource: z.enum(['DIRECT_WEB', 'EMBED_WIDGET', 'FLEET_DESK']).default('DIRECT_WEB'),
  acceptedDisclosures: z.boolean().optional(),
});

const deleteSchema = z.object({
  bookingId: z.string().trim().min(3).max(80),
  cancelToken: z.string().trim().min(8).max(160).optional(),
  reason: z.string().trim().max(240).optional(),
  stationFault: z.boolean().optional().default(false),
});

function resolveAllowedCorsHeader(request: Request, stationAllowedOrigins: string | null): HeadersInit {
  const origin = request.headers.get('origin');
  if (!origin) return {};
  try {
    if (origin === new URL(request.url).origin) return {};
  } catch {
    return {};
  }
  if (!stationAllowedOrigins) return {};
  const list = stationAllowedOrigins
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.includes(origin) || list.includes('*')) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
  }
  return {};
}

function checkWriteOrigin(request: Request, stationAllowedOrigins: string | null, bookingSource?: string): Response | null {
  const origin = request.headers.get('origin');
  if (!origin) return errorResponse('Missing request origin', 403, 'INVALID_ORIGIN');

  try {
    const reqOrigin = new URL(request.url).origin;
    if (origin === reqOrigin) return null;
  } catch {
    return errorResponse('Invalid request URL', 400, 'INVALID_ORIGIN');
  }

  if (bookingSource === 'EMBED_WIDGET' && stationAllowedOrigins) {
    const allowed = stationAllowedOrigins
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowed.includes(origin)) return null;
  }

  return errorResponse('Invalid origin', 403, 'INVALID_ORIGIN');
}

export const OPTIONS: APIRoute = async ({ request, locals }) => {
  const origin = request.headers.get('origin');
  if (!origin) return new Response(null, { status: 204 });
  let reqOrigin = '';
  try {
    reqOrigin = new URL(request.url).origin;
  } catch {
    return new Response(null, { status: 400 });
  }
  if (origin === reqOrigin) {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }
  const url = new URL(request.url);
  const stationId = (url.searchParams.get('stationId') || '').trim();
  if (stationId) {
    const db = getDb({ locals } as any);
    const st = await db
      .prepare('SELECT embed_allowed_origins FROM stations WHERE id = ?')
      .bind(stationId)
      .first<{ embed_allowed_origins: string | null }>()
      .catch(() => null);
    const cors = resolveAllowedCorsHeader(request, st?.embed_allowed_origins ?? null);
    if (Object.keys(cors).length > 0) {
      return new Response(null, { status: 204, headers: cors });
    }
  }
  return new Response(null, { status: 403 });
};

export const GET: APIRoute = async ({ url, locals }) => {
  const db = getDb({ locals } as any);
  const stationId = (url.searchParams.get('stationId') || '').trim();
  const dateParam = (url.searchParams.get('date') || todayInIndia()).trim();

  if (!stationId) {
    return errorResponse('stationId query parameter is required', 400, 'MISSING_STATION_ID');
  }
  if (!isValidIsoDate(dateParam)) {
    return errorResponse('Valid YYYY-MM-DD date is required', 400, 'INVALID_DATE');
  }

  const station = await db
    .prepare('SELECT * FROM stations WHERE id = ?')
    .bind(stationId)
    .first<any>();
  if (!station) return errorResponse('Station not found', 404, 'STATION_NOT_FOUND');

  const platform = await db
    .prepare('SELECT * FROM platform_settings WHERE id = 1')
    .first<any>()
    .catch(() => null);

  const dayOfWeek = new Date(`${dateParam}T00:00:00Z`).getUTCDay();
  const quotas = await queryAll<any>(
    db,
    `SELECT slot_code, slot_start_time, slot_end_time, vehicle_class, max_vehicles, max_cylinders, is_enabled
     FROM station_weekday_quotas
     WHERE station_id = ? AND day_of_week = ? AND is_enabled = 1
     ORDER BY slot_start_time ASC`,
    [stationId, dayOfWeek]
  );

  const overrides = await queryAll<any>(
    db,
    `SELECT slot_code, is_closed, override_max_vehicles, override_max_cylinders, reason
     FROM station_date_overrides
     WHERE station_id = ? AND slot_date = ?`,
    [stationId, dateParam]
  );

  const allocs = await queryAll<any>(
    db,
    `SELECT slot_code, booked_vehicles, booked_cylinders
     FROM station_slot_allocations
     WHERE station_id = ? AND slot_date = ?`,
    [stationId, dateParam]
  );

  const bookingConsent = station.booking_consent || 'LISTED_ONLY';
  const dayClosedOverride = overrides.find((o) => o.slot_code === '__ALL__' && o.is_closed === 1);
  const allocByCode = new Map(allocs.map((a) => [a.slot_code, a]));
  const overrideByCode = new Map(overrides.map((o) => [o.slot_code, o]));

  const slots =
    dayClosedOverride || bookingConsent === 'LISTED_ONLY'
      ? []
      : quotas
        .map((q) => {
          const ov = overrideByCode.get(q.slot_code);
          if (ov?.is_closed === 1) return null;
          const maxVehicles = ov?.override_max_vehicles ?? q.max_vehicles;
          const maxCylinders = ov?.override_max_cylinders ?? q.max_cylinders;
          const alloc = allocByCode.get(q.slot_code);
          const bookedVehicles = Number(alloc?.booked_vehicles ?? 0);
          const bookedCylinders = Number(alloc?.booked_cylinders ?? 0);
          return {
            slotCode: q.slot_code,
            slotStartTime: q.slot_start_time,
            slotEndTime: q.slot_end_time,
            vehicleClass: q.vehicle_class,
            maxVehicles,
            maxCylinders,
            remainingVehicles: Math.max(0, maxVehicles - bookedVehicles),
            remainingCylinders: Math.max(0, maxCylinders - bookedCylinders),
            isAvailable: maxVehicles - bookedVehicles > 0 && maxCylinders - bookedCylinders > 0,
          };
        })
        .filter(Boolean);

  return jsonResponse({
    station: {
      id: station.id,
      name: station.name,
      legalEntityName: station.legal_entity_name,
      pesoLicenseNo: station.peso_license_no,
      pesoValidUntil: station.peso_valid_until,
      gstin: station.gstin,
      msmeUdyamNo: station.msme_udyam_no,
      district: station.district,
      addressLine: station.address_line,
      supportsCars: Boolean(station.supports_cars),
      supportsHeavyTrucksBuses: Boolean(station.supports_heavy_trucks_buses),
      maxCylinderLengthMm: station.max_cylinder_length_mm,
      carStationTariffInr: station.car_station_tariff_inr,
      truckStationTariffPerCylInr: station.truck_station_tariff_per_cyl_inr,
      feeModel: station.fee_model,
      defaultCarPlatformFeeInr: station.default_car_platform_fee_inr,
      defaultTruckFlatPlatformFeeInr: station.default_truck_flat_platform_fee_inr,
      onboardingStatus: station.onboarding_status,
      bookingConsent,
      isSponsored: Boolean(station.is_sponsored),
    },
    platform: {
      bookingEnabled: platform?.booking_enabled !== 0,
      truckNoshowStationShareInr: platform?.truck_noshow_station_share_inr ?? 250,
      gstEnabled: Boolean(platform?.gst_enabled),
      gstRateBps: platform?.gst_enabled ? platform?.gst_rate_bps ?? 1800 : 0,
      carFeeLabelEn: platform?.car_fee_label_en || 'Express Slot Pass',
      carFeeLabelHi: platform?.car_fee_label_hi || 'एक्सप्रेस स्लॉट पास',
      truckFeeLabelEn:
        platform?.truck_fee_label_en || 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee',
      truckFeeLabelHi:
        platform?.truck_fee_label_hi || 'सेम-डे ट्रक बे आरक्षण एवं वाहन समन्वय शुल्क',
    },
    slotDate: dateParam,
    dayOfWeek,
    dayClosedReason: dayClosedOverride?.reason ?? null,
    slots,
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  if (!checkRateLimit(limitKey(request, 'reserve-slot'), 30, 60_000)) {
    return errorResponse('Too many slot reservation requests. Try again shortly.', 429, 'RATE_LIMITED');
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = postSchema.safeParse(rawBody);
  if (!parsed.success) {
    return errorResponse('Invalid multi-station reservation payload', 400, 'VALIDATION_ERROR');
  }

  const input = parsed.data;
  if (input.bookingSource !== 'FLEET_DESK' && input.bookedCylinderCount > 6) {
    return errorResponse(
      'Public online booking is limited to 1–6 cylinders. For fleets or >6 cylinders, contact our concierge desk.',
      400,
      'PUBLIC_CYLINDER_LIMIT_EXCEEDED'
    );
  }
  if (input.acceptedDisclosures === false) {
    return errorResponse(
      'You must review and accept station identity, PESO license, empty-tank, and cancellation disclosures before booking.',
      400,
      'DISCLOSURE_REQUIRED'
    );
  }

  const env = getRuntimeEnv(locals);
  if (input.bookingSource === 'FLEET_DESK') {
    const staff = env ? await getStaffContext(request, env).catch(() => null) : null;
    if (!staff) {
      return errorResponse('Staff authentication is required for fleet concierge desk reservations.', 401, 'UNAUTHORIZED');
    }
    if (!assertStationAccess(staff, input.stationId)) {
      return errorResponse('Forbidden: staff account is not assigned to this station.', 403, 'STATION_FORBIDDEN');
    }
  }

  const db = getDb({ locals } as any);
  const todayIst = todayInIndia();

  if (!isValidIsoDate(input.slotDate) || input.slotDate < todayIst) {
    return errorResponse('Cannot reserve slots in the past.', 400, 'PAST_DATE');
  }

  const regValidation = validateVehicleRegistration(input.vehicleRegistration, 'en');
  if (!regValidation.valid) {
    return errorResponse(regValidation.error || 'Invalid vehicle registration number', 400, 'INVALID_REGISTRATION');
  }

  const station = await db
    .prepare('SELECT * FROM stations WHERE id = ?')
    .bind(input.stationId)
    .first<any>();

  if (!station) {
    return errorResponse('Selected testing station not found.', 404, 'STATION_NOT_FOUND');
  }

  const originErr = checkWriteOrigin(request, station.embed_allowed_origins ?? null, input.bookingSource);
  if (originErr) return originErr;

  const corsHeaders = resolveAllowedCorsHeader(request, station.embed_allowed_origins ?? null);

  const jsonWithCors = (data: unknown, status = 200) => {
    const res = jsonResponse(data, status);
    for (const [k, v] of Object.entries(corsHeaders)) {
      res.headers.set(k, v);
    }
    return res;
  };

  const errWithCors = (msg: string, status = 400, code = 'ERROR') => {
    const res = errorResponse(msg, status, code);
    for (const [k, v] of Object.entries(corsHeaders)) {
      res.headers.set(k, v);
    }
    return res;
  };

  const platform = await db
    .prepare('SELECT * FROM platform_settings WHERE id = 1')
    .first<any>()
    .catch(() => null);

  if (platform && platform.booking_enabled === 0) {
    return errWithCors('Online multi-station bookings are temporarily paused by administrator.', 503, 'BOOKINGS_DISABLED');
  }

  if (station.onboarding_status !== 'PARTNER_ACTIVE') {
    return errWithCors(
      'This station is not currently active for online booking.',
      403,
      'STATION_NOT_ACTIVE'
    );
  }

  if (!station.peso_license_no || !station.peso_valid_until || String(station.peso_valid_until) < todayIst) {
    return errWithCors(
      'Station PESO Form GCT license is expired or pending verification. Online booking is blocked for safety compliance.',
      403,
      'PESO_LICENSE_EXPIRED'
    );
  }

  if ((station.booking_consent || 'LISTED_ONLY') === 'LISTED_ONLY') {
    return errWithCors(
      'Station is listed only and has not enabled online bookings.',
      403,
      'BOOKING_CONSENT_REQUIRED'
    );
  }

  if (input.vehicleClass === 'CAR' && !station.supports_cars) {
    return errWithCors('This station does not accept passenger cars.', 400, 'VEHICLE_CLASS_UNSUPPORTED');
  }
  if (input.vehicleClass === 'TRUCK_BUS' && !station.supports_heavy_trucks_buses) {
    return errWithCors(
      'This station is not equipped for heavy commercial truck/bus cylinders.',
      400,
      'VEHICLE_CLASS_UNSUPPORTED'
    );
  }
  if (
    input.cylinderLengthMm &&
    station.max_cylinder_length_mm &&
    input.cylinderLengthMm > Number(station.max_cylinder_length_mm)
  ) {
    return errWithCors(
      `Cylinder length (${input.cylinderLengthMm} mm) exceeds this station's rig limit (${station.max_cylinder_length_mm} mm).`,
      400,
      'CYLINDER_LENGTH_EXCEEDED'
    );
  }

  const dayOfWeek = new Date(`${input.slotDate}T00:00:00Z`).getUTCDay();
  const quota = await db
    .prepare(
      `SELECT * FROM station_weekday_quotas
       WHERE station_id = ? AND day_of_week = ? AND slot_code = ? AND is_enabled = 1`
    )
    .bind(input.stationId, dayOfWeek, input.slotCode)
    .first<any>();

  if (!quota) {
    return errWithCors(
      'No testing slot quota is open for this day or time (weekends closed by default).',
      409,
      'SLOT_UNAVAILABLE'
    );
  }

  if (quota.vehicle_class !== 'ANY' && quota.vehicle_class !== input.vehicleClass) {
    return errWithCors(
      `Slot ${input.slotCode} is reserved for ${quota.vehicle_class} vehicles only.`,
      409,
      'SLOT_CLASS_MISMATCH'
    );
  }

  const overrides = await queryAll<any>(
    db,
    `SELECT * FROM station_date_overrides
     WHERE station_id = ? AND slot_date = ? AND slot_code IN ('__ALL__', ?)`,
    [input.stationId, input.slotDate, input.slotCode]
  );

  if (overrides.some((o) => o.is_closed === 1)) {
    return errWithCors('Selected date/slot is marked closed by station override.', 409, 'DATE_CLOSED');
  }

  const specificOverride = overrides.find((o) => o.slot_code === input.slotCode);
  const effectiveMaxVehicles = Number(specificOverride?.override_max_vehicles ?? quota.max_vehicles);
  const effectiveMaxCylinders = Number(specificOverride?.override_max_cylinders ?? quota.max_cylinders);

  if (input.bookedCylinderCount > effectiveMaxCylinders) {
    return errWithCors(
      `Requested ${input.bookedCylinderCount} cylinders exceed slot capacity limit (${effectiveMaxCylinders}).`,
      409,
      'SLOT_CYLINDER_LIMIT_EXCEEDED'
    );
  }

  // Compute server-authoritative tariffs & isolated HSR platform fee
  const stationPayableInr =
    input.vehicleClass === 'CAR'
      ? Number(station.car_station_tariff_inr)
      : Number(station.truck_station_tariff_per_cyl_inr ?? station.car_station_tariff_inr) *
        input.bookedCylinderCount;

  const platformFeeInr =
    station.fee_model === 'CUSTOMER_PLATFORM_FEE'
      ? input.vehicleClass === 'CAR'
        ? Number(station.default_car_platform_fee_inr ?? 0)
        : Number(station.default_truck_flat_platform_fee_inr ?? platform?.truck_flat_fee_inr ?? 499)
      : 0;

  const gstActive = Boolean(platform?.gst_enabled);
  const gstRateBps = gstActive ? Number(platform?.gst_rate_bps ?? 1800) : 0;
  const grossFeePaise = platformFeeInr * 100;
  const taxableValuePaise =
    gstRateBps > 0 ? Math.round((grossFeePaise * 10_000) / (10_000 + gstRateBps)) : grossFeePaise;
  const gstTotalPaise = Math.max(0, grossFeePaise - taxableValuePaise);
  const cgstPaise = Math.floor(gstTotalPaise / 2);
  const sgstPaise = gstTotalPaise - cgstPaise;

  // Atomic capacity lock using conditional UPDATE (safe against concurrent double-booking)
  await db
    .prepare(
      `INSERT OR IGNORE INTO station_slot_allocations (station_id, slot_date, slot_code, booked_vehicles, booked_cylinders)
       VALUES (?, ?, ?, 0, 0)`
    )
    .bind(input.stationId, input.slotDate, input.slotCode)
    .run();

  const allocUpdate = await db
    .prepare(
      `UPDATE station_slot_allocations
       SET booked_vehicles = booked_vehicles + 1,
           booked_cylinders = booked_cylinders + ?,
           updated_at = datetime('now')
       WHERE station_id = ?
         AND slot_date = ?
         AND slot_code = ?
         AND booked_vehicles + 1 <= ?
         AND booked_cylinders + ? <= ?`
    )
    .bind(
      input.bookedCylinderCount,
      input.stationId,
      input.slotDate,
      input.slotCode,
      effectiveMaxVehicles,
      input.bookedCylinderCount,
      effectiveMaxCylinders
    )
    .run();

  if ((allocUpdate.meta?.changes ?? 0) !== 1) {
    return errWithCors('Selected appointment slot quota is already full.', 409, 'SLOT_FULL');
  }

  const bookingId = `sb_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const cancelToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const cancelTokenHash = sha256(cancelToken);
  const initialStatus = platformFeeInr === 0 ? 'CONFIRMED' : 'PENDING';
  const feePaymentStatus = platformFeeInr === 0 ? 'WAIVED' : 'PENDING';
  let mobileNormalized: string | null = null;
  if (input.customerMobile && input.customerMobile.trim()) {
    try {
      mobileNormalized = normalizePhoneIndian(input.customerMobile);
    } catch {
      return errWithCors('Please enter a valid 10-digit Indian mobile number.', 400, 'INVALID_PHONE');
    }
  }
  const cleanCustomerName = input.customerName?.trim() || null;
  const emptyTankConfirmedAt = input.emptyTankConfirmed !== false ? nowIso() : null;
  const platformFeeLabelSnapshot =
    input.vehicleClass === 'TRUCK_BUS'
      ? (platform?.truck_fee_label_en || 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee')
      : (platform?.car_fee_label_en || 'Express Slot Pass');

  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO station_bookings (
            id, station_id, slot_date, slot_code, vehicle_registration, vehicle_class,
            booked_cylinder_count, customer_name, customer_mobile,
            station_payable_inr, platform_fee_inr, booking_source, status, cancel_token_hash,
            fleet_party_id, empty_tank_confirmed_at, platform_fee_label_snapshot
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          bookingId,
          input.stationId,
          input.slotDate,
          input.slotCode,
          regValidation.normalized,
          input.vehicleClass,
          input.bookedCylinderCount,
          cleanCustomerName,
          mobileNormalized,
          stationPayableInr,
          platformFeeInr,
          input.bookingSource,
          initialStatus,
          cancelTokenHash,
          input.fleetPartyId ?? null,
          emptyTankConfirmedAt,
          platformFeeLabelSnapshot
        ),
      db
        .prepare(
          `INSERT INTO booking_platform_fees (
            booking_id, station_id, fee_type, gross_fee_inr,
            taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
            gst_rate_bps, payment_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .bind(
          bookingId,
          input.stationId,
          input.vehicleClass === 'TRUCK_BUS' ? 'FLEET_COORDINATION_FEE' : 'PLATFORM_CONVENIENCE_FEE',
          platformFeeInr,
          taxableValuePaise,
          cgstPaise,
          sgstPaise,
          gstRateBps,
          feePaymentStatus
        ),
    ]);
  } catch (err: any) {
    // Compensating rollback so quota is never orphaned on insert error
    await db
      .prepare(
        `UPDATE station_slot_allocations
         SET booked_vehicles = MAX(0, booked_vehicles - 1),
             booked_cylinders = MAX(0, booked_cylinders - ?),
             updated_at = datetime('now')
         WHERE station_id = ? AND slot_date = ? AND slot_code = ?`
      )
      .bind(input.bookedCylinderCount, input.stationId, input.slotDate, input.slotCode)
      .run()
      .catch(() => null);
    return errWithCors(err?.message || 'Could not finalize slot reservation', 500, 'RESERVATION_FAILED');
  }

  let upiUri: string | null = null;
  let upiQrDataUrl: string | null = null;
  if (initialStatus === 'PENDING' && platformFeeInr > 0) {
    const biz = await getBusinessSettings(db).catch(() => null);
    const vpa = biz?.vpa_id?.trim() || '';
    const payee = biz?.vpa_payee_name?.trim() || '';
    if (vpa && vpa !== 'SETUP_REQUIRED' && payee && payee !== 'SETUP_REQUIRED') {
      const upiParams = new URLSearchParams({
        pa: vpa,
        pn: payee,
        cu: 'INR',
        tn: `${bookingId} ${regValidation.normalized}`.slice(0, 60),
        am: platformFeeInr.toFixed(2),
      });
      upiUri = `upi://pay?${upiParams.toString()}`;
      upiQrDataUrl = await QRCode.toDataURL(upiUri, { width: 280, margin: 1 }).catch(() => null);
    }
  }

  return jsonWithCors(
    {
      bookingId,
      cancelToken,
      status: initialStatus,
      stationId: station.id,
      stationName: station.name,
      legalEntityName: station.legal_entity_name,
      pesoLicenseNo: station.peso_license_no,
      pesoValidUntil: station.peso_valid_until,
      slotDate: input.slotDate,
      slotCode: input.slotCode,
      slotTimeWindow: `${quota.slot_start_time} - ${quota.slot_end_time}`,
      vehicleRegistration: regValidation.normalized,
      vehicleClass: input.vehicleClass,
      bookedCylinderCount: input.bookedCylinderCount,
      customerName: cleanCustomerName,
      customerMobile: mobileNormalized,
      stationPayableInr,
      platformFeeInr,
      platformFeeLabelSnapshot,
      upiUri,
      upiQrDataUrl,
      gstEnabled: gstActive,
      gstRateBps,
      truckNoshowStationShareInr: platform?.truck_noshow_station_share_inr ?? 250,
    },
    201
  );
};

export const DELETE: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const rawBody = await request.json().catch(() => null);
  const parsed = deleteSchema.safeParse(rawBody);
  if (!parsed.success) {
    return errorResponse('bookingId is required for cancellation', 400, 'VALIDATION_ERROR');
  }

  const { bookingId, cancelToken, reason, stationFault } = parsed.data;
  const env = getRuntimeEnv(locals);
  const db = getDb({ locals } as any);

  const existing = await querySingle<{
    id: string;
    station_id: string;
    slot_date: string;
    slot_code: string;
    booked_cylinder_count: number;
    status: string;
    cancel_token_hash: string | null;
  }>(
    db,
    `SELECT id, station_id, slot_date, slot_code, booked_cylinder_count, status, cancel_token_hash
     FROM station_bookings WHERE id = ?`,
    [bookingId]
  ).catch(() => null);

  if (!existing) {
    return errorResponse('Station booking not found', 404, 'NOT_FOUND');
  }

  const staff = env ? await getStaffContext(request, env).catch(() => null) : null;
  let authorized = false;
  if (staff) {
    authorized = assertStationAccess(staff, existing.station_id);
  } else if (cancelToken && existing.cancel_token_hash) {
    const providedHash = sha256(cancelToken);
    authorized = providedHash === existing.cancel_token_hash;
  }

  if (!authorized) {
    return errorResponse('Valid staff session or booking cancellation token is required.', 401, 'UNAUTHORIZED');
  }

  if (!['PENDING', 'CONFIRMED', 'CHECKED_IN'].includes(existing.status)) {
    return errorResponse(
      `Booking is already ${existing.status} and cannot be cancelled again.`,
      409,
      'ALREADY_FINALIZED'
    );
  }

  const cancelTransition = await db
    .prepare(
      `UPDATE station_bookings
       SET status = 'CANCELLED',
           cancellation_reason = ?,
           updated_at = datetime('now')
       WHERE id = ? AND status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')`
    )
    .bind(reason ?? (stationFault ? 'Station-side fault (100% reciprocal refund)' : 'Customer cancelled'), bookingId)
    .run();

  if ((cancelTransition.meta?.changes ?? 0) !== 1) {
    return errorResponse('Booking was concurrently modified and already finalized.', 409, 'ALREADY_FINALIZED');
  }

  await db.batch([
    db
      .prepare(
        `UPDATE station_slot_allocations
         SET booked_vehicles = MAX(0, booked_vehicles - 1),
             booked_cylinders = MAX(0, booked_cylinders - ?),
             updated_at = datetime('now')
         WHERE station_id = ? AND slot_date = ? AND slot_code = ?`
      )
      .bind(existing.booked_cylinder_count, existing.station_id, existing.slot_date, existing.slot_code),
    db
      .prepare(
        `UPDATE booking_platform_fees
         SET payment_status = CASE WHEN payment_status = 'PAID' THEN 'REFUNDED' WHEN payment_status = 'PENDING' THEN 'FAILED' ELSE payment_status END,
             refunded_at = CASE WHEN payment_status = 'PAID' THEN datetime('now') ELSE refunded_at END,
             updated_at = datetime('now')
         WHERE booking_id = ?`
      )
      .bind(bookingId),
  ]);

  return jsonResponse({
    cancelled: true,
    bookingId,
    reciprocalFullRefund: Boolean(stationFault),
    quotaReleased: true,
  });
};
