import { normalizeIndianMobileDigits } from '../../../lib/crm-refs';
import { ASSISTED_MAX, ONLINE_MAX } from '../../../lib/booking-policy';
import { effectiveLimits } from '../../../lib/station-quotas';
import { knownRefundPolicy } from '../../../lib/station-pricing';
import { checkoutPrice, workshopAddress } from '../../../lib/stations-shared';
import type { APIRoute } from 'astro';
import QRCode from 'qrcode';
import { z } from 'zod';
import { assertStationAccess, getStaffContext } from '../../../lib/auth';
import { extractAuditIp, prepareAuditLogStatement } from '../../../lib/audit';
import { getBusinessSettings, getDb, queryAll, querySingle } from '../../../lib/db';
import { currentTimeInIndiaHHMM, isValidIsoDate, todayInIndia } from '../../../lib/expiry';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import {
  deriveDefaultReportingSlotTime,
  formatArrivalNote,
  getAllowedReportingHoursForQuota,
  normalizeReportingSlotTime,
} from '../../../lib/reporting-slots';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import {
  projectPublicStationPricing,
  resolveEffectiveFeeRefundPolicy,
} from '../../../lib/station-pricing';
import { errorResponse, jsonResponse, normalizePhoneIndian, nowIso, sha256 } from '../../../lib/utils';
import { validateVehicleRegistration } from '../../../lib/vehicle-registration';

function isValidIndianMobile(raw: string): boolean {
  return /^[6-9]\d{9}$/.test(normalizeIndianMobileDigits(raw));
}

const postSchema = z.object({
  stationId: z.string().trim().min(2).max(64),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotCode: z.string().trim().min(2).max(64),
  reportingSlotTime: z.string().trim().max(32).optional().nullable(),
  vehicleRegistration: z.string().trim().min(4).max(20),
  vehicleClass: z.enum(['CAR', 'TRUCK', 'BUS', 'TRUCK_BUS']),
  pricingClass: z.enum(['CAR', 'TRUCK', 'BUS']).optional(),
  bookedCylinderCount: z.number().int().min(1).max(12),
  cylinderLengthMm: z.number().positive().max(10000).optional().nullable(),
  customerName: z.string().trim().max(120).optional().nullable(),
  customerMobile: z
    .string({ message: 'Please enter a valid 10-digit Indian mobile number starting with 6–9.' })
    .trim()
    .max(20)
    .refine(isValidIndianMobile, {
      message: 'Please enter a valid 10-digit Indian mobile number starting with 6–9.',
    }),
  fleetPartyId: z.string().trim().max(80).optional().nullable(),
  ownerLegalName: z.string().trim().max(120).optional().nullable(),
  driverName: z.string().trim().min(2).max(120).optional().nullable(),
  driverMobile: z.string().trim().max(20).refine(isValidIndianMobile).optional().nullable(),
  companyName: z.string().trim().max(160).optional().nullable(),
  gstin: z.string().trim().max(20).optional().nullable(),
  emptyTankConfirmed: z.boolean().optional().default(true),
  bookingSource: z.enum(['DIRECT_WEB', 'EMBED_WIDGET', 'FLEET_DESK']).default('DIRECT_WEB'),
  acceptedDisclosures: z.boolean().optional(),
  reviewedTerms: z.object({
    stationTotal: z.number().nullable(),
    platformFee: z.number(),
    policy: z.enum(['NON_REFUNDABLE_NO_SHOW','FREE_12H_CANCEL']).nullable(),
  }).optional(),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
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

async function authorizeDesk(request: Request, env: Env, stationId: string) {
  const staff = env && request ? await getStaffContext(request, env).catch(() => null) : null;
  if (!staff) return errorResponse('Staff authentication required for desk reservations.', 401, 'UNAUTHORIZED');
  if (staff.accountScope === 'PARTNER' || !assertStationAccess(staff, stationId)) {
    return errorResponse('Forbidden: internal station access required.', 403, 'STATION_FORBIDDEN');
  }
  return null;
}

export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = getRuntimeEnv(locals);
  const db = getDb({ locals } as any);
  const stationId = (url.searchParams.get('stationId') || '').trim();
  const dateParam = (url.searchParams.get('date') || todayInIndia()).trim();
  const rawCylParam = url.searchParams.get('cylinderCount') ?? url.searchParams.get('cylinders');
  const desk = url.searchParams.get('bookingSource') === 'FLEET_DESK';
  if (desk) {
    const denial = await authorizeDesk(request, env, stationId);
    if (denial) return denial;
  }
  const limit = desk ? ASSISTED_MAX : ONLINE_MAX;
  let requestedCylinders = 1;
  if (rawCylParam !== null && rawCylParam.trim() !== '') {
    const parsedCyl = Number(rawCylParam);
    if (!Number.isInteger(parsedCyl) || parsedCyl < 1 || parsedCyl > limit) {
      return errorResponse(`cylinderCount must be an integer between 1 and ${limit}`, 400, 'INVALID_CYLINDER_COUNT');
    }
    requestedCylinders = parsedCyl;
  }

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
  const biz = await getBusinessSettings(db).catch(() => null);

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
  const bookedStationCylinders = await db
    .prepare(
      `SELECT COALESCE(SUM(booked_cylinder_count), 0) AS booked_cylinders
       FROM station_bookings
       WHERE station_id = ? AND slot_date = ?
         AND status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')`
    )
    .bind(stationId, dateParam)
    .first<{ booked_cylinders: number }>();

  const bookingConsent = station.booking_consent || 'LISTED_ONLY';
  const requestedClass = url.searchParams.get('vehicleClass')?.toUpperCase();
  const capacityClass = requestedClass === 'CAR' ? 'CAR' : requestedClass ? 'TRUCK_BUS' : null;
  const unsupported = capacityClass === 'CAR' ? !station.supports_cars :
    capacityClass === 'TRUCK_BUS' && !station.supports_heavy_trucks_buses;
  const dayClosedOverride = overrides.find((o) => o.slot_code === '__ALL__' && o.is_closed === 1);
  const allDayOverride = overrides.find((o) => o.slot_code === '__ALL__');
  const remainingDailyCylinders = station.daily_peso_cap_confirmed
    ? Math.max(0, Number(station.daily_peso_cap_cylinders) - Number(bookedStationCylinders?.booked_cylinders ?? 0))
    : Number.POSITIVE_INFINITY;
  const allocByCode = new Map(allocs.map((a) => [a.slot_code, a]));
  const overrideByCode = new Map(overrides.map((o) => [o.slot_code, o]));

  const nowIst = currentTimeInIndiaHHMM();
  const today = todayInIndia();
  const slots =
    unsupported || platform?.booking_enabled === 0 || dayClosedOverride || bookingConsent !== 'BOOKING_ENABLED' || station.id === 'hsr-primary' ||
    station.onboarding_status !== 'PARTNER_ACTIVE' || !station.peso_license_no ||
    !station.peso_valid_until || station.peso_valid_until < todayInIndia()
      ? []
      : quotas
        .filter(q => dateParam > today || (dateParam === today && q.slot_start_time > nowIst))
        .filter(q => !capacityClass || q.vehicle_class === 'ANY' || q.vehicle_class === capacityClass)
        .map((q) => {
          const ov = overrideByCode.get(q.slot_code);
          if (ov?.is_closed === 1) return null;
          const { maxVehicles, maxCylinders } = effectiveLimits(q, ov, allDayOverride);
          const alloc = allocByCode.get(q.slot_code);
          const bookedVehicles = Number(alloc?.booked_vehicles ?? 0);
          const bookedCylinders = Number(alloc?.booked_cylinders ?? 0);
          const remainingCylinders = Math.min(
            Math.max(0, maxCylinders - bookedCylinders),
            remainingDailyCylinders
          );
          return {
            slotCode: q.slot_code,
            slotStartTime: q.slot_start_time,
            slotEndTime: q.slot_end_time,
            vehicleClass: q.vehicle_class,
            maxVehicles,
            maxCylinders,
            remainingVehicles: Math.max(0, maxVehicles - bookedVehicles),
            remainingCylinders,
            isAvailable: maxVehicles - bookedVehicles > 0 && remainingCylinders >= requestedCylinders,
            reportingHours: getAllowedReportingHoursForQuota(q.slot_start_time, q.slot_end_time, q.slot_code),
            defaultReportingSlotTime: deriveDefaultReportingSlotTime(q.slot_code, q.slot_start_time),
          };
        })
        .filter(Boolean);

  const effectiveRefundPolicy = knownRefundPolicy(
    station.fee_refund_policy,
    platform?.fee_refund_policy
  );
  const projectedPricing = projectPublicStationPricing(station);
  const pricingSummary = projectedPricing.pricingSummary;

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
      addressLine: workshopAddress(station),
      supportsCars: Boolean(station.supports_cars),
      supportsHeavyTrucksBuses: Boolean(station.supports_heavy_trucks_buses),
      maxCylinderLengthMm: station.max_cylinder_length_mm,
      carStationTariffInr: projectedPricing.carTariffInr,
      truckStationTariffPerCylInr: projectedPricing.truckTariffPerCylInr,
      busStationTariffPerCylInr: projectedPricing.busTariffPerCylInr,
      pricingDisplayMode: projectedPricing.legacyPricingDisplayMode,
      priceVisibility: projectedPricing.priceVisibility,
      pricingSummary,
      feeRefundPolicy: effectiveRefundPolicy,
      feeModel: station.fee_model,
      defaultCarPlatformFeeInr: station.default_car_platform_fee_inr,
      defaultTruckFlatPlatformFeeInr: station.default_truck_flat_platform_fee_inr,
      onboardingStatus: station.onboarding_status,
      bookingConsent,
      isSponsored: Boolean(station.is_sponsored),
    },
    platform: {
      bookingEnabled: platform?.booking_enabled !== 0,
      r2UploadAvailable: Boolean(env?.EVIDENCE_BUCKET),
      pendingSlotExpiryMinutes: Number(platform?.pending_slot_expiry_minutes ?? 15),
      truckNoshowStationShareInr: Number(platform?.truck_noshow_station_share_inr ?? 0),
      feeRefundPolicy: effectiveRefundPolicy,
      gstEnabled: Boolean(platform?.gst_enabled),
      gstRateBps: platform?.gst_enabled ? platform?.gst_rate_bps ?? 1800 : 0,
      carFeeLabelEn: platform?.car_fee_label_en || 'Express Slot Pass',
      carFeeLabelHi: platform?.car_fee_label_hi || 'एक्सप्रेस स्लॉट पास',
      truckFeeLabelEn:
        platform?.truck_fee_label_en || 'Truck Slot Reservation Fee',
      truckFeeLabelHi:
        platform?.truck_fee_label_hi || 'ट्रक स्लॉट आरक्षण शुल्क',
      grievanceOfficerName: biz?.grievance_officer_name || platform?.grievance_officer_name || 'Deepak Ola',
      grievanceOfficerEmail: biz?.grievance_officer_email || platform?.grievance_officer_email || 'contact@hsrcng.app',
      grievanceOfficerPhone: biz?.grievance_officer_phone || platform?.grievance_officer_phone || '+919910055355',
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
    const firstIssue = parsed.error.issues[0];
    if (firstIssue?.path?.[0] === 'customerMobile') {
      return errorResponse(
        'Please enter a valid 10-digit Indian mobile number starting with 6–9.',
        400,
        'INVALID_PHONE'
      );
    }
    return errorResponse('Invalid multi-station reservation payload', 400, 'VALIDATION_ERROR');
  }

  const input = parsed.data;
  // Separate Car/Truck/Bus pricing class while keeping D1 CHECK ('CAR' | 'TRUCK_BUS') intact without schema rewrite
  const effectivePricingClass: 'CAR' | 'TRUCK' | 'BUS' =
    input.pricingClass ??
    (input.vehicleClass === 'BUS'
      ? 'BUS'
      : input.vehicleClass === 'TRUCK' || input.vehicleClass === 'TRUCK_BUS'
        ? 'TRUCK'
        : 'CAR');
  const dbVehicleClass: 'CAR' | 'TRUCK_BUS' = effectivePricingClass === 'CAR' ? 'CAR' : 'TRUCK_BUS';

  if (input.vehicleClass !== 'TRUCK_BUS' && input.vehicleClass !== effectivePricingClass ||
      input.vehicleClass === 'TRUCK_BUS' && effectivePricingClass === 'CAR') {
    return errorResponse('Vehicle and pricing class must match.', 400, 'INVALID_VEHICLE_CLASS');
  }
  if (input.bookingSource !== 'FLEET_DESK' && input.bookedCylinderCount > ONLINE_MAX) {
    return errorResponse(
      'Public online booking is limited to 1–8 cylinders. For 9 or more cylinders, contact our concierge desk.',
      400,
      'PUBLIC_CYLINDER_LIMIT_EXCEEDED'
    );
  }
  if (input.acceptedDisclosures !== true) {
    return errorResponse(
      'You must review and accept station identity, PESO license, empty-tank, and cancellation disclosures before booking.',
      400,
      'DISCLOSURE_REQUIRED'
    );
  }

  const env = getRuntimeEnv(locals);
  if (input.bookingSource === 'FLEET_DESK') {
    const denial = await authorizeDesk(request, env, input.stationId);
    if (denial) return denial;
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
    res.headers.set('Cache-Control','private, no-store');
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
  const biz = await getBusinessSettings(db).catch(() => null);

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

  if (station.id === 'hsr-primary' || station.booking_consent !== 'BOOKING_ENABLED') {
    return errWithCors(
      'Station is listed only and has not enabled online bookings.',
      403,
      'BOOKING_CONSENT_REQUIRED'
    );
  }

  if (dbVehicleClass === 'CAR' && !station.supports_cars) {
    return errWithCors('This station does not accept passenger cars.', 400, 'VEHICLE_CLASS_UNSUPPORTED');
  }
  if (dbVehicleClass === 'TRUCK_BUS' && !station.supports_heavy_trucks_buses) {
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

  // Atomic capacity note (preserving D1 schema): station_weekday_quotas + station_slot_allocations enforce BOTH
  // booked_vehicles < max_vehicles AND booked_cylinders + N <= max_cylinders inside atomic D1 INSERT triggers.
  // If a slot configures e.g. max_vehicles=1 and max_cylinders=6, a 1-cylinder vehicle consumes the sole vehicle slot
  // while leaving 5 cylinder units unused; vice versa, a 4-cylinder truck can consume cylinder units before vehicle slots.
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

  if (input.slotDate === todayInIndia() && quota.slot_start_time <= currentTimeInIndiaHHMM()) {
    return errWithCors('This reporting window has already started.', 409, 'SLOT_ELAPSED');
  }

  if (quota.vehicle_class !== 'ANY' && quota.vehicle_class !== dbVehicleClass) {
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
  const allDayOverride = overrides.find((o) => o.slot_code === '__ALL__');
  const { maxCylinders: effectiveMaxCylinders } = effectiveLimits(quota, specificOverride, allDayOverride);

  if (input.bookedCylinderCount > effectiveMaxCylinders) {
    return errWithCors(
      `Requested ${input.bookedCylinderCount} cylinders exceed slot capacity limit (${effectiveMaxCylinders}).`,
      409,
      'SLOT_CYLINDER_LIMIT_EXCEEDED'
    );
  }

  // Compute server-authoritative tariffs & isolated HSR platform fee
  const allowedHours = getAllowedReportingHoursForQuota(quota.slot_start_time, quota.slot_end_time, input.slotCode);
  const resolvedReportingSlotTime = input.reportingSlotTime
    ? normalizeReportingSlotTime(input.reportingSlotTime)
    : allowedHours[0];

  if (!resolvedReportingSlotTime || !allowedHours.includes(resolvedReportingSlotTime)) {
    return errWithCors(
      'Please select a valid 1-hour reporting slot within the selected station schedule.',
      400,
      'INVALID_REPORTING_SLOT'
    );
  }

  const effectiveRefundPolicy = resolveEffectiveFeeRefundPolicy(
    station.fee_refund_policy,
    platform?.fee_refund_policy
  );
  const projectedPricing = projectPublicStationPricing(station);
  const stationPricingSummary = projectedPricing.pricingSummary;

  const quote = checkoutPrice(projectedPricing.priceVisibility === 'CONFIRMED'
    ? stationPricingSummary.classes[effectivePricingClass] : null, input.bookedCylinderCount);
  const stationPayableInr = quote.total ?? 0;
  const publicStationPayableInr = quote.total;
  const stationPayableDisplay =
    publicStationPayableInr != null
      ? `₹${publicStationPayableInr.toLocaleString('en-IN')}`
      : projectedPricing.bookingChargeLabel;

  const platformFeeInr =
    station.fee_model === 'CUSTOMER_PLATFORM_FEE'
      ? effectivePricingClass === 'CAR'
        ? Number(station.default_car_platform_fee_inr ?? 0)
        : Number(station.default_truck_flat_platform_fee_inr ?? 0)
      : 0;

  const gstActive = Boolean(platform?.gst_enabled);
  const gstRateBps = gstActive ? Number(platform?.gst_rate_bps ?? 1800) : 0;
  if (platformFeeInr > 0 && !knownRefundPolicy(station.fee_refund_policy, platform?.fee_refund_policy)) {
    return errWithCors('Refund terms unavailable. Please retry.', 503, 'POLICY_UNAVAILABLE');
  }
  const reviewed = input.reviewedTerms;
  if (reviewed && (reviewed.platformFee !== platformFeeInr || reviewed.stationTotal !== publicStationPayableInr ||
      (platformFeeInr > 0 && reviewed.policy !== effectiveRefundPolicy))) {
    return errWithCors('Rates or terms changed. Review the updated details and select your time again.', 409, 'TERMS_CHANGED');
  }
  const grossFeePaise = platformFeeInr * 100;
  const taxableValuePaise =
    gstRateBps > 0 ? Math.round((grossFeePaise * 10_000) / (10_000 + gstRateBps)) : grossFeePaise;
  const gstTotalPaise = Math.max(0, grossFeePaise - taxableValuePaise);
  const cgstPaise = Math.floor(gstTotalPaise / 2);
  const sgstPaise = gstTotalPaise - cgstPaise;

  let mobileNormalized: string | null = null;
  if (input.customerMobile && input.customerMobile.trim()) {
    try {
      mobileNormalized = normalizePhoneIndian(normalizeIndianMobileDigits(input.customerMobile));
    } catch {
      return errWithCors('Please enter a valid 10-digit Indian mobile number.', 400, 'INVALID_PHONE');
    }
  }
  const cleanCustomerName = input.ownerLegalName?.trim() || input.customerName?.trim() || null;
  if (!cleanCustomerName || cleanCustomerName.length < 2) {
    return errWithCors('Enter the vehicle owner name as on RC.', 400, 'OWNER_REQUIRED');
  }
  const driverMobile = input.driverMobile ? normalizePhoneIndian(normalizeIndianMobileDigits(input.driverMobile)) : null;
  const emptyTankConfirmedAt = input.emptyTankConfirmed !== false ? nowIso() : null;
  const capacityMode =
    station.booking_capacity_mode === 'LIVE_INVENTORY' || station.booking_capacity_mode === 'MANUAL_APPROVAL'
      ? station.booking_capacity_mode
      : 'PREALLOCATED_HSR_QUOTA';
  const manualApproval = capacityMode === 'MANUAL_APPROVAL';
  const manualTimeoutMinutes = Number(platform?.partner_approval_timeout_minutes ?? 0);
  if (manualApproval && manualTimeoutMinutes <= 0) {
    return errWithCors(
      'Manual approval is not configured for this station. Select preallocated capacity or configure an approval timeout.',
      409,
      'MANUAL_APPROVAL_NOT_CONFIGURED'
    );
  }
  const idempotencyKey = input.idempotencyKey ?? request.headers.get('Idempotency-Key')?.trim() ?? '';
  const requestFingerprint = sha256(
    JSON.stringify({
      stationId: input.stationId,
      slotDate: input.slotDate,
      slotCode: input.slotCode,
      vehicleRegistration: regValidation.normalized,
      vehicleClass: dbVehicleClass,
      pricingClass: effectivePricingClass,
      bookedCylinderCount: input.bookedCylinderCount,
      customerMobile: mobileNormalized,
      owner: cleanCustomerName, driverName: input.driverName, driverMobile,
    })
  );
  const requestIdentity = JSON.stringify({
    stationId: input.stationId,
    slotDate: input.slotDate,
    slotCode: input.slotCode,
    vehicleRegistration: regValidation.normalized,
  });
  const idempotencyKeyHash = sha256(idempotencyKey || requestIdentity);
  {
    const previous = await db
      .prepare(
        `SELECT id, request_fingerprint FROM station_bookings
         WHERE idempotency_key_hash = ? AND status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')`
      )
      .bind(idempotencyKeyHash)
      .first<{ id: string; request_fingerprint: string | null }>();
    if (previous) {
      const sameRequest = previous.request_fingerprint === requestFingerprint;
      return errWithCors(
        sameRequest
          ? `This request already created booking ${previous.id}.`
          : 'This idempotency key was already used for a different booking request.',
        409,
        sameRequest ? 'IDEMPOTENCY_REPLAY' : 'IDEMPOTENCY_KEY_REUSED'
      );
    }
  }

  const bookingId = `sb_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const cancelToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const cancelTokenHash = sha256(cancelToken);
  const statusToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const statusTokenHash = sha256(statusToken);
  const initialStatus = manualApproval || platformFeeInr > 0 ? 'PENDING' : 'CONFIRMED';
  const partnerStatus = manualApproval ? 'PENDING_PARTNER' : 'ACCEPTED';
  const partnerCommitmentState = manualApproval
    ? 'MANUAL_PENDING'
    : capacityMode === 'LIVE_INVENTORY'
      ? 'LIVE_INVENTORY'
      : 'PREALLOCATED';
  const paymentState = manualApproval
    ? 'NOT_REQUESTED'
    : platformFeeInr > 0
      ? 'PENDING'
      : 'NOT_REQUIRED';
  const feePaymentStatus = manualApproval && platformFeeInr > 0
    ? 'WAIVED'
    : platformFeeInr === 0
      ? 'WAIVED'
      : 'PENDING';
  const holdMinutes = manualApproval
    ? manualTimeoutMinutes
    : Number(platform?.pending_slot_expiry_minutes ?? 15);
  const holdExpiresAt =
    initialStatus === 'PENDING'
      ? new Date(Date.now() + holdMinutes * 60_000).toISOString()
      : null;
  const platformFeeLabelSnapshot =
    dbVehicleClass === 'TRUCK_BUS'
      ? (platform?.truck_fee_label_en || 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee')
      : (platform?.car_fee_label_en || 'Express Slot Pass');

  let configuredVpaId = '';
  let configuredPayeeName = '';
  if (platformFeeInr > 0) {
    configuredVpaId = biz?.vpa_id?.trim() || '';
    configuredPayeeName = biz?.vpa_payee_name?.trim() || '';
    if (
      !configuredVpaId ||
      configuredVpaId === 'SETUP_REQUIRED' ||
      !configuredPayeeName ||
      configuredPayeeName === 'SETUP_REQUIRED'
    ) {
      return errWithCors(
        'Online UPI payment is currently being configured. Book at a ₹0 fee station or contact our phone concierge desk.',
        422,
        'ONLINE_PAYMENT_UNAVAILABLE'
      );
    }
  }

  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO station_bookings (
            id, station_id, slot_date, slot_code, reporting_slot_time, vehicle_registration, vehicle_class, pricing_class, driver_name, driver_mobile,
            booked_cylinder_count, customer_name, customer_mobile,
            station_payable_inr, platform_fee_inr, booking_source, status, cancel_token_hash, status_token_hash,
            fleet_party_id, empty_tank_confirmed_at, platform_fee_label_snapshot, fee_refund_policy_snapshot,
            partner_status, capacity_mode_snapshot, partner_commitment_state, payment_state,
            hold_expires_at, uses_hsr_allocation, idempotency_key_hash, request_fingerprint
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          bookingId,
          input.stationId,
          input.slotDate,
          input.slotCode,
          resolvedReportingSlotTime,
          regValidation.normalized,
          dbVehicleClass,
          effectivePricingClass,
          input.driverName ?? null,
          driverMobile,
          input.bookedCylinderCount,
          cleanCustomerName,
          mobileNormalized,
          stationPayableInr,
          platformFeeInr,
          input.bookingSource,
          initialStatus,
          cancelTokenHash,
          statusTokenHash,
          input.fleetPartyId ?? null,
          emptyTankConfirmedAt,
          platformFeeLabelSnapshot,
          effectiveRefundPolicy,
          partnerStatus,
          capacityMode,
          partnerCommitmentState,
          paymentState,
          holdExpiresAt,
          1,
          idempotencyKeyHash,
          requestFingerprint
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
          dbVehicleClass === 'TRUCK_BUS' ? 'FLEET_COORDINATION_FEE' : 'PLATFORM_CONVENIENCE_FEE',
          platformFeeInr,
          taxableValuePaise,
          cgstPaise,
          sgstPaise,
          gstRateBps,
          feePaymentStatus
        ),
    ]);
  } catch (err: any) {
    if (String(err?.message || '').includes('SLOT_CAPACITY_EXCEEDED')) {
      return errWithCors('Selected appointment slot quota is already full.', 409, 'SLOT_FULL');
    }
    if (String(err?.message || '').includes('DAILY_CAPACITY_EXCEEDED')) {
      return errWithCors('The station has reached its confirmed daily cylinder capacity.', 409, 'DAILY_CAPACITY_FULL');
    }
    if (String(err?.message || '').includes('UNIQUE constraint failed: station_bookings.idempotency_key_hash')) {
      return errWithCors('This request already created a booking.', 409, 'IDEMPOTENCY_REPLAY');
    }
    return errWithCors('Could not finalize slot reservation', 500, 'RESERVATION_FAILED');
  }

  let upiUri: string | null = null;
  let upiQrDataUrl: string | null = null;
  if (initialStatus === 'PENDING' && platformFeeInr > 0 && !manualApproval && configuredVpaId && configuredPayeeName) {
    const upiParams = new URLSearchParams({
      pa: configuredVpaId,
      pn: configuredPayeeName,
      cu: 'INR',
      tn: `${bookingId} ${regValidation.normalized}`.slice(0, 60),
      am: platformFeeInr.toFixed(2),
    });
    upiUri = `upi://pay?${upiParams.toString()}`;
    upiQrDataUrl = await QRCode.toDataURL(upiUri, { width: 280, margin: 1 }).catch(() => null);
  }

  const grievanceOfficer = {
    name: biz?.grievance_officer_name || platform?.grievance_officer_name || 'Deepak Ola',
    email: biz?.grievance_officer_email || platform?.grievance_officer_email || 'contact@hsrcng.app',
    phone: biz?.grievance_officer_phone || platform?.grievance_officer_phone || '+919910055355',
  };
  const configuredNoshow = Number(platform?.truck_noshow_station_share_inr ?? 0);
  const effectiveNoshowShare =
    platformFeeInr > 0 && dbVehicleClass === 'TRUCK_BUS' && configuredNoshow > 0
      ? Math.min(platformFeeInr, configuredNoshow)
      : 0;

  return jsonWithCors(
    {
      bookingId,
      cancelToken,
      statusToken,
      statusTrackerUrl: `/booking-status/${statusToken}/`,
      status: initialStatus,
      bookingState: manualApproval ? 'PARTNER_PENDING' : platformFeeInr > 0 ? 'PAYMENT_PENDING' : 'CONFIRMED',
      partnerCommitmentState,
      paymentState,
      stationId: station.id,
      stationName: station.name,
      legalEntityName: station.legal_entity_name,
      pesoLicenseNo: station.peso_license_no,
      pesoValidUntil: station.peso_valid_until,
      slotDate: input.slotDate,
      slotCode: input.slotCode,
      reportingSlotTime: resolvedReportingSlotTime,
      arrivalNote: formatArrivalNote(resolvedReportingSlotTime),
      slotTimeWindow: `${quota.slot_start_time} - ${quota.slot_end_time}`,
      feeRefundPolicy: effectiveRefundPolicy,
      stationPricingSummary,
      vehicleRegistration: regValidation.normalized,
      vehicleClass: dbVehicleClass,
      pricingClass: effectivePricingClass,
      bookedCylinderCount: input.bookedCylinderCount,
      customerName: cleanCustomerName,
      customerMobile: mobileNormalized,
      stationPayableInr: publicStationPayableInr,
      stationPayableDisplay,
      platformFeeInr,
      platformFeeLabelSnapshot,
      upiUri,
      upiQrDataUrl,
      r2UploadAvailable: Boolean(env?.EVIDENCE_BUCKET),
      grievanceOfficer,
      gstEnabled: gstActive,
      gstRateBps,
      truckNoshowStationShareInr: effectiveNoshowShare,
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
    payment_state: string;
    cancel_token_hash: string | null;
    fee_refund_policy_snapshot: string | null;
    station_fee_refund_policy: string | null;
  }>(
    db,
    `SELECT sb.id, sb.station_id, sb.slot_date, sb.slot_code, sb.booked_cylinder_count, sb.status,
            sb.payment_state, sb.cancel_token_hash, sb.fee_refund_policy_snapshot,
            s.fee_refund_policy AS station_fee_refund_policy
     FROM station_bookings sb
     LEFT JOIN stations s ON s.id = sb.station_id
     WHERE sb.id = ?`,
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

  if (stationFault && !staff) {
    return errorResponse('Staff authorization is required to record a station-fault refund.', 403, 'FORBIDDEN');
  }

  if (!['PENDING', 'CONFIRMED', 'CHECKED_IN'].includes(existing.status)) {
    return errorResponse(
      `Booking is already ${existing.status} and cannot be cancelled again.`,
      409,
      'ALREADY_FINALIZED'
    );
  }

  const platformRow = await db
    .prepare('SELECT fee_refund_policy FROM platform_settings WHERE id = 1')
    .first<{ fee_refund_policy?: string | null }>()
    .catch(() => null);
  const effectivePolicy = resolveEffectiveFeeRefundPolicy(
    existing.fee_refund_policy_snapshot || existing.station_fee_refund_policy,
    platformRow?.fee_refund_policy
  );
  const refundAllowed = Boolean(stationFault) || effectivePolicy === 'FREE_12H_CANCEL';
  const faultType = stationFault ? 'STATION_FAULT_REFUND' : 'CUSTOMER_CANCEL';

  const stmts = [
    db
      .prepare(
        `UPDATE station_bookings
         SET status = 'CANCELLED',
             payment_state = CASE
               WHEN payment_state = 'PENDING' THEN 'FAILED'
               WHEN payment_state = 'VERIFIED' AND ? = 1 THEN 'REFUND_PENDING'
               ELSE payment_state
             END,
             cancellation_fault_type = ?,
             cancellation_reason = ?,
             updated_at = datetime('now')
         WHERE id = ? AND status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')`
      )
      .bind(
        refundAllowed ? 1 : 0,
        faultType,
        reason ?? (stationFault ? 'Station-side fault (100% reciprocal refund)' : 'Customer cancelled'),
        bookingId
      ),
    db
      .prepare(
        `UPDATE booking_platform_fees
         SET payment_status = CASE
               WHEN payment_status = 'PAID' AND ? = 1 THEN 'REFUND_PENDING'
               WHEN payment_status = 'PENDING' THEN 'FAILED'
               WHEN payment_status = 'WAIVED' AND gross_fee_inr > 0 THEN 'FAILED'
               ELSE payment_status
             END,
             updated_at = datetime('now')
         WHERE booking_id = ?
           AND payment_status IN ('PENDING', 'PAID', 'WAIVED')
           AND EXISTS (
             SELECT 1 FROM station_bookings
             WHERE station_bookings.id = booking_platform_fees.booking_id
               AND station_bookings.status = 'CANCELLED'
           )`
      )
      .bind(refundAllowed ? 1 : 0, bookingId),
  ];

  if (staff) {
    stmts.push(
      prepareAuditLogStatement(db, {
        actorType: staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
        actorId: String(staff.id),
        actionName: stationFault ? 'BOOKING_STATION_FAULT_REFUND' : 'BOOKING_CANCELLED',
        entityTable: 'station_bookings',
        entityId: bookingId,
        before: { status: existing.status, paymentState: existing.payment_state },
        after: {
          stationId: existing.station_id,
          status: 'CANCELLED',
          faultType,
          refundEligible: refundAllowed,
        },
        ipAddress: extractAuditIp(request),
      })
    );
  }

  const cancelResults = await db.batch(stmts);

  if ((cancelResults[0]?.meta?.changes ?? 0) < 1) {
    return errorResponse('Booking was concurrently modified and already finalized.', 409, 'ALREADY_FINALIZED');
  }

  return jsonResponse({
    cancelled: true,
    bookingId,
    reciprocalFullRefund: Boolean(stationFault),
    refundEligible: refundAllowed,
    feeRefundPolicy: effectivePolicy,
    quotaReleased: true,
  });
};
