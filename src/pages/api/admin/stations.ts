import { quotaProblem, type WeeklyQuota } from '../../../lib/station-quotas';
import { districts, locationKey } from '../../../lib/station-location';
import { mapEmbed,mapsPlaceId } from '../../../lib/stations-shared';
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { hashStaffPassword, requireRole, validateStaffCredentialPolicy } from '../../../lib/auth';
import { extractAuditIp, prepareAuditLogStatement } from '../../../lib/audit';
import { getDb, queryAll } from '../../../lib/db';
import { todayInIndia } from '../../../lib/expiry';
import { buildHourlyQuotaSeeds } from '../../../lib/reporting-slots';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import {
  computeClassPricing,
  normalizeGstMode,
  normalizePriceDisplayMode,
  normalizePriceVisibility,
} from '../../../lib/station-pricing';
import { errorResponse, generateOpaqueToken, jsonResponse, sha256 } from '../../../lib/utils';

async function validateSchedule(db: D1Database, id: string, changes: WeeklyQuota[]) {
  if (!changes.length) return;
  const existing = await queryAll<WeeklyQuota>(db,
    `SELECT day_of_week AS dayOfWeek, slot_code AS slotCode, slot_start_time AS slotStartTime,
      slot_end_time AS slotEndTime, vehicle_class AS vehicleClass, max_vehicles AS maxVehicles,
      max_cylinders AS maxCylinders, is_enabled AS isEnabled FROM station_weekday_quotas WHERE station_id = ?`, [id]);
  const problem = quotaProblem(existing, changes);
  if (problem) return errorResponse(problem, 400, 'INVALID_SCHEDULE');
}

const quotaItemSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  slotCode: z.string().trim().min(2).max(64),
  slotStartTime: z.string().regex(/^\d{2}:\d{2}$/),
  slotEndTime: z.string().regex(/^\d{2}:\d{2}$/),
  vehicleClass: z.enum(['CAR', 'TRUCK_BUS', 'ANY']).default('CAR'),
  maxVehicles: z.number().int().min(0).max(100),
  maxCylinders: z.number().int().min(0).max(500),
  isEnabled: z.boolean().default(true),
});

const dateOverrideSchema = z.object({
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotCode: z.string().trim().min(2).max(64).default('__ALL__'),
  isClosed: z.boolean().default(true),
  overrideMaxVehicles: z.number().int().min(0).max(100).nullable().optional(),
  overrideMaxCylinders: z.number().int().min(0).max(500).nullable().optional(),
  reason: z.string().trim().max(240).optional().nullable(),
});

const stationUpsertSchema = z
  .object({
    id: z.string().trim().min(2).max(64).regex(/^[a-z0-9-]+$/),
    createOnly: z.boolean().optional(),
    name: z.string().trim().min(2).max(160),
    legalEntityName: z.string().trim().max(160).nullable().optional(),
    pesoLicenseNo: z.string().trim().max(80).nullable().optional(),
    pesoStationCode: z.string().trim().max(60).nullable().optional(),
    pesoValidUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    gstin: z.string().trim().max(24).nullable().optional(),
    msmeUdyamNo: z.string().trim().max(40).nullable().optional(),
    state: z.string().trim().min(2),
    district: z.string().trim().min(2).max(80),
    cityOrHub: z.string().trim().min(2).max(80),
    addressLine: z.string().trim().min(4).max(240),
    pincode: z.string().trim().max(12).nullable().optional(),
    verifyWorkshop: z.boolean().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    contactName: z.string().trim().max(120).nullable().optional(),
    contactPhoneE164: z.string().trim().max(20).nullable().optional(),
    whatsappPhoneE164: z.string().trim().max(20).nullable().optional(),
    supportsCars: z.boolean().default(true),
    supportsHeavyTrucksBuses: z.boolean().default(false),
    maxCylinderLengthMm: z.number().int().min(500).max(5000).nullable().optional(),
    dailyPesoCapCylinders: z.number().int().min(1).max(500).nullable().optional(),
    carStationTariffInr: z.number().int().min(0).max(100_000).nullable().optional(),
    truckStationTariffPerCylInr: z.number().int().min(0).max(100_000).nullable().optional(),
    pricingDisplayMode: z.enum(['FIXED', 'CALL_FOR_PRICE']).optional(),
    bookingConsent: z.enum(['LISTED_ONLY', 'BOOKING_ENABLED']).optional(),
    displayAddress: z.string().trim().max(300).nullable().optional(),
    mapsEmbedUrl: z.string().trim().max(2048).refine(value => Boolean(mapEmbed(value))).nullable().optional(),
    googleMapsUrl: z
      .string()
      .trim()
      .max(500)
      .refine((v) => !v || /^https?:\/\//i.test(v), 'Google Maps URL must start with http:// or https://')
      .nullable()
      .optional(),
    operatingHoursNotes: z.string().trim().max(500).nullable().optional(),
    verificationNotes: z.string().trim().max(500).nullable().optional(),
    pesoVerified: z.boolean().default(false),
    feeModel: z.enum(['CUSTOMER_PLATFORM_FEE', 'WHOLESALE_SPREAD', 'SAAS_SUBSCRIPTION']).default('CUSTOMER_PLATFORM_FEE'),
    bookingCapacityMode: z.enum(['PREALLOCATED_HSR_QUOTA', 'LIVE_INVENTORY', 'MANUAL_APPROVAL']).optional(),
    defaultCarPlatformFeeInr: z.number().int().min(0).max(5000).nullable().optional(),
    defaultTruckPlatformFeePerCylInr: z.number().int().min(0).max(5000).nullable().optional(),
    defaultTruckFlatPlatformFeeInr: z.number().int().min(0).max(10000).nullable().optional(),
    isSponsored: z.boolean().default(false),
    embedAllowedOrigins: z.string().trim().max(500).nullable().optional(),
    onboardingStatus: z.enum(['DRAFT', 'LISTED_UNCLAIMED', 'PARTNER_ACTIVE', 'PAUSED', 'SUSPENDED']).default('DRAFT'),
    isOwnedByHsr: z.boolean().default(false),
    pesoDocNo: z.string().trim().max(80).nullable().optional(),
    corridorZone: z.string().trim().max(120).nullable().optional(),
    highwayLandmark: z.string().trim().max(200).nullable().optional(),
    tradeAliases: z.string().trim().max(240).nullable().optional(),
    verificationBadge: z
      .enum(['VERIFIED_ACTIVE_2027_2028', 'RENEWAL_CHECK_REQUIRED', 'AUDIT_ALERT_UNLISTED_SEP2026'])
      .nullable()
      .optional(),
    partnerBookingMode: z.enum(['NONE', 'QUOTA_SLOTS', 'FULL_CRM']).optional(),
    officePlantSeparated: z.boolean().optional(),
    registeredOrBookingOffice: z.string().trim().max(240).nullable().optional(),
    operationalAlert: z.string().trim().max(300).nullable().optional(),
    carPriceInrMin: z.number().int().min(0).max(100_000).nullable().optional(),
    carPriceInrMax: z.number().int().min(0).max(100_000).nullable().optional(),
    lastVerifiedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    priceVisibility: z.enum(['CONFIRMED', 'INDICATIVE', 'ON_REQUEST']).optional(),
    priceDisplayMode: z.enum(['ROUNDED_100', 'EXACT']).optional(),
    carBaseInr: z.number().int().nullable().optional(),
    carGstMode: z.enum(['EXCL_GST', 'INCL_GST', 'UNCONFIRMED']).optional(),
    truckBaseInr: z.number().int().nullable().optional(),
    truckGstMode: z.enum(['EXCL_GST', 'INCL_GST', 'UNCONFIRMED']).optional(),
    busBaseInr: z.number().int().nullable().optional(),
    busGstMode: z.enum(['EXCL_GST', 'INCL_GST', 'UNCONFIRMED']).optional(),
    feeRefundPolicy: z.enum(['FREE_12H_CANCEL', 'NON_REFUNDABLE_NO_SHOW']).nullable().optional(),
    quotas: z.array(quotaItemSchema).optional(),
    seedDefaultWeekdayQuotas: z.boolean().optional(),
    seedHourlyQuotas: z.boolean().optional(),
  })
  .strict();

const patchSchema = z
  .object({
    action: z.enum([
      'DELETE_STATION',
      'UPDATE_STATUS',
      'UPDATE_TARIFF',
      'UPDATE_CAPACITY_MODE',
      'UPSERT_QUOTAS',
      'SEED_HOURLY_QUOTAS',
      'UPSERT_OVERRIDE',
      'ASSIGN_STAFF',
      'REVOKE_STAFF',
      'UPDATE_STAFF_PREFERENCES',
      'GENERATE_INVITE',
      'MODERATE_PRICE_REPORT',
      'MODERATE_PRICE_CHANGE_REQUEST',
    ]),
    stationId: z.string().trim().min(2).max(64).optional(),
    reportId: z.string().trim().min(4).max(120).optional(),
    changeRequestId: z.string().trim().min(4).max(120).optional(),
    reviewNote: z.string().trim().max(300).optional(),
    decision: z.enum(['APPROVED', 'REJECTED']).optional(),
    onboardingStatus: z.enum(['DRAFT', 'LISTED_UNCLAIMED', 'PARTNER_ACTIVE', 'PAUSED', 'SUSPENDED']).optional(),
    bookingConsent: z.enum(['LISTED_ONLY', 'BOOKING_ENABLED']).optional(),
    bookingCapacityMode: z.enum(['PREALLOCATED_HSR_QUOTA', 'LIVE_INVENTORY', 'MANUAL_APPROVAL']).optional(),
    pesoLicenseNo: z.string().trim().max(80).nullable().optional(),
    pesoValidUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    carStationTariffInr: z.number().int().min(0).max(100_000).optional(),
    truckStationTariffPerCylInr: z.number().int().min(0).max(100_000).nullable().optional(),
    defaultCarPlatformFeeInr: z.number().int().min(0).max(5000).optional(),
    defaultTruckFlatPlatformFeeInr: z.number().int().min(0).max(10000).optional(),
    priceVisibility: z.enum(['CONFIRMED', 'INDICATIVE', 'ON_REQUEST']).optional(),
    priceDisplayMode: z.enum(['ROUNDED_100', 'EXACT']).optional(),
    carBaseInr: z.number().int().nullable().optional(),
    carGstMode: z.enum(['EXCL_GST', 'INCL_GST', 'UNCONFIRMED']).optional(),
    truckBaseInr: z.number().int().nullable().optional(),
    truckGstMode: z.enum(['EXCL_GST', 'INCL_GST', 'UNCONFIRMED']).optional(),
    busBaseInr: z.number().int().nullable().optional(),
    busGstMode: z.enum(['EXCL_GST', 'INCL_GST', 'UNCONFIRMED']).optional(),
    feeRefundPolicy: z.enum(['FREE_12H_CANCEL', 'NON_REFUNDABLE_NO_SHOW']).nullable().optional(),
    isSponsored: z.boolean().optional(),
    quotas: z.array(quotaItemSchema).optional(),
    override: dateOverrideSchema.optional(),
    staffUserId: z.number().int().positive().optional(),
    staffEmailOrPhone: z.string().trim().min(3).max(120).optional(),
    staffRole: z.enum(['SUPER_ADMIN', 'STATION_OWNER', 'STATION_OPERATOR']).optional(),
    unifiedStaffRole: z.enum(['ADMIN_OWNER', 'RECEPTIONIST', 'TECHNICIAN']).optional(),
    staffUserRole: z.enum(['OWNER', 'RECEPTIONIST']).optional(),
    defaultStationId: z.string().trim().min(2).max(64).nullable().optional(),
    setAsDefault: z.boolean().optional(),
    canAccessAllStations: z.boolean().optional(),
    canVerifyPayments: z.boolean().optional(),
    isActive: z.boolean().optional(),
    password: z.string().max(128).optional(),
  })
  .strict();

const FORBIDDEN_PRICE_FIXING_KEYS = new Set([
  'minPriceFloor',
  'min_price_floor',
  'globalMinTariff',
  'global_min_tariff',
  'enforcePriceFloor',
  'enforce_price_floor',
  'priceParity',
  'price_parity',
]);

function hasForbiddenPriceFloorKey(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  return Object.keys(raw as Record<string, unknown>).some((k) => FORBIDDEN_PRICE_FIXING_KEYS.has(k));
}

export const GET: APIRoute = async ({ request, locals }) => {
  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER']);
  if (!auth.ok) return auth.response;

  const db = getDb({ locals } as any);
  const [stations, quotas, overrides, staffAccess, staffUsers, priceReports, priceChangeRequests] = await Promise.all([
    queryAll(db, 'SELECT * FROM stations ORDER BY is_owned_by_hsr DESC, created_at ASC'),
    queryAll(db, 'SELECT * FROM station_weekday_quotas ORDER BY station_id, day_of_week, slot_start_time'),
    queryAll(db, 'SELECT * FROM station_date_overrides ORDER BY slot_date DESC LIMIT 100'),
    queryAll(db, 'SELECT * FROM station_staff_access ORDER BY station_id, user_identifier'),
    queryAll(
      db,
      `SELECT id, email, username_or_email, full_name, phone_e164, role, staff_role,
              default_station_id, can_access_all_stations, can_verify_payments, is_active, last_login_at
       FROM staff_users
       ORDER BY id ASC`
    ),
    queryAll(
      db,
      `SELECT r.*, s.name AS station_name
       FROM station_price_reports r
       LEFT JOIN stations s ON s.id = r.station_id
       ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END, r.created_at DESC
       LIMIT 100`
    ).catch(() => []),
    queryAll(
      db,
      `SELECT pcr.*, s.name AS station_name
       FROM station_price_change_requests pcr
       LEFT JOIN stations s ON s.id = pcr.station_id
       ORDER BY CASE WHEN pcr.status = 'PENDING' THEN 0 ELSE 1 END, pcr.created_at DESC
       LIMIT 100`
    ).catch(() => []),
  ]);

  return jsonResponse({ stations, quotas, overrides, staffAccess, staffUsers, priceReports, priceChangeRequests });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER']);
  if (!auth.ok) return auth.response;

  const rawBody = await request.json().catch(() => null);
  if (hasForbiddenPriceFloorKey(rawBody)) {
    return errorResponse(
      'Competition Act Sec 3 compliance block: Global station price floors or price-parity locks are prohibited. Each partner station sets its gate tariff independently.',
      400,
      'ILLEGAL_PRICE_FLOOR'
    );
  }

  const db = getDb({ locals } as any);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return errorResponse('Invalid station payload.', 400, 'VALIDATION_ERROR');
  }
  const existing = 'id' in rawBody && typeof rawBody.id === 'string' && !('createOnly' in rawBody && rawBody.createOnly)
    ? await db.prepare('SELECT * FROM stations WHERE id = ?').bind(rawBody.id.trim()).first<Record<string, unknown>>()
    : null;
  // Merge before Zod applies create defaults. Required identity and location fields must still be supplied.
  const defaults: Record<string, unknown> = {};
  if (existing) {
    const flags = new Set(['supportsCars', 'supportsHeavyTrucksBuses', 'pesoVerified', 'isSponsored', 'isOwnedByHsr', 'officePlantSeparated']);
    for (const key of Object.keys(stationUpsertSchema.shape)) {
      if (['id','name','state','district','cityOrHub','addressLine','createOnly','quotas','seedHourlyQuotas','seedDefaultWeekdayQuotas'].includes(key)) continue;
      if (key === 'dailyPesoCapCylinders' && !existing.daily_peso_cap_confirmed) continue;
      if (key === 'carBaseInr' && Object.hasOwn(rawBody, 'carStationTariffInr')) continue;
      if (key === 'truckBaseInr' && Object.hasOwn(rawBody, 'truckStationTariffPerCylInr')) continue;
      const column = key.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase());
      const value = existing[column];
      if (value != null) defaults[key] = flags.has(key) ? Boolean(value) : value;
    }
  }
  const parsed = stationUpsertSchema.safeParse(existing ? { ...defaults, ...rawBody } : rawBody);
  if (!parsed.success) {
    return errorResponse('Invalid station payload or disallowed fields present.', 400, 'VALIDATION_ERROR');
  }

  const s = parsed.data;
  const pinChanged = !!existing && (existing.latitude!==(s.latitude??null) || existing.longitude!==(s.longitude??null) ||
    (existing.google_maps_url||null)!==(s.googleMapsUrl||null) || (existing.display_address||null)!==(s.displayAddress||null));
  let geocodeStatus = pinChanged ? 'PENDING_VERIFICATION' : existing?.geocode_status || 'PENDING_VERIFICATION';
  if(s.verifyWorkshop){
    if(mapsPlaceId(s.googleMapsUrl)) geocodeStatus='VERIFIED_PLACE';
    else if(s.latitude && s.longitude && !s.googleMapsUrl?.includes('destination_place_id')) geocodeStatus='VERIFIED_STATION_GPS';
    else return errorResponse('Supply independent coordinates or a valid Google Maps directions URL with destination and destination_place_id.',400,'INVALID_WORKSHOP_PIN');
  }
  const canonical = Object.hasOwn(districts, s.state)
    ? districts[s.state].find(name => locationKey(name) === locationKey(s.district)) : undefined;
  if (canonical) s.district = canonical;
  else if (!existing || existing.state !== s.state || existing.district !== s.district) {
    return errorResponse('Choose a district in the selected state or UT', 400, 'INVALID_DISTRICT');
  }
  if (s.id === 'hsr-primary' && (s.onboardingStatus !== 'DRAFT' || s.bookingConsent === 'BOOKING_ENABLED')) {
    return errorResponse('The primary station is still in pre-launch.', 409, 'PRIMARY_DRAFT');
  }
  if (s.bookingCapacityMode === 'MANUAL_APPROVAL') {
    const approvalTimeout = await getDb({ locals } as any)
      .prepare('SELECT partner_approval_timeout_minutes FROM platform_settings WHERE id = 1')
      .first<{ partner_approval_timeout_minutes: number }>();
    if (!approvalTimeout || approvalTimeout.partner_approval_timeout_minutes <= 0) {
      return errorResponse(
        'Configure a positive manual-approval response timeout before enabling this mode.',
        409,
        'MANUAL_APPROVAL_NOT_CONFIGURED'
      );
    }
  }
  const todayIst = todayInIndia();
  if (s.onboardingStatus === 'PARTNER_ACTIVE') {
    if (!s.pesoLicenseNo || !s.pesoValidUntil || s.pesoValidUntil < todayIst) {
      return errorResponse(
        'Cannot activate PARTNER_ACTIVE station without an active non-expired PESO Form GCT license number and future validity date.',
        400,
        'PESO_LICENSE_REQUIRED_FOR_ACTIVATION'
      );
    }
  }

  const carBaseInput =
    s.carBaseInr !== undefined
      ? s.carBaseInr
      : s.carStationTariffInr != null && s.carStationTariffInr >= 1000 && s.carStationTariffInr <= 5000
        ? s.carStationTariffInr
        : null;
  const truckBaseInput =
    s.truckBaseInr !== undefined
      ? s.truckBaseInr
      : s.truckStationTariffPerCylInr != null &&
          s.truckStationTariffPerCylInr >= 1000 &&
          s.truckStationTariffPerCylInr <= 5000
        ? s.truckStationTariffPerCylInr
        : null;
  const busBaseInput = s.busBaseInr !== undefined ? s.busBaseInr : null;

  const carCheck = computeClassPricing(
    {
      baseInr: carBaseInput,
      gstMode: carBaseInput != null ? normalizeGstMode(s.carGstMode ?? 'INCL_GST') : 'UNCONFIRMED',
    },
    'Car/Auto per-cylinder rate'
  );
  if (!carCheck.ok) return errorResponse(carCheck.error, 400, 'INVALID_PRICE_RANGE');

  const truckCheck = computeClassPricing(
    {
      baseInr: truckBaseInput,
      gstMode: truckBaseInput != null ? normalizeGstMode(s.truckGstMode ?? 'INCL_GST') : 'UNCONFIRMED',
    },
    'Truck per-cylinder rate'
  );
  if (!truckCheck.ok) return errorResponse(truckCheck.error, 400, 'INVALID_PRICE_RANGE');

  const busCheck = computeClassPricing(
    {
      baseInr: busBaseInput,
      gstMode: busBaseInput != null ? normalizeGstMode(s.busGstMode ?? 'INCL_GST') : 'UNCONFIRMED',
    },
    'Bus per-cylinder rate'
  );
  if (!busCheck.ok) return errorResponse(busCheck.error, 400, 'INVALID_PRICE_RANGE');

  const resolvedPriceVisibility = normalizePriceVisibility(
    s.priceVisibility,
    s.pricingDisplayMode ?? (carCheck.value.exactTotalInr != null || (s.carStationTariffInr ?? 0) > 0 ? 'FIXED' : 'CALL_FOR_PRICE')
  );
  const resolvedPriceDisplayMode = normalizePriceDisplayMode(s.priceDisplayMode);
  const resolvedPricingMode =
    (resolvedPriceVisibility === 'CONFIRMED' && (carCheck.value.exactTotalInr != null || (s.carStationTariffInr ?? 0) > 0)
      ? 'FIXED'
      : 'CALL_FOR_PRICE');
  const resolvedBookingConsent = s.bookingConsent ?? 'LISTED_ONLY';
  if (
    resolvedBookingConsent === 'BOOKING_ENABLED' &&
    (s.onboardingStatus === 'DRAFT' || s.onboardingStatus === 'LISTED_UNCLAIMED')
  ) {
    return errorResponse(
      'Cannot enable online bookings (BOOKING_ENABLED) while station onboardingStatus is DRAFT or LISTED_UNCLAIMED.',
      400,
      'INVALID_BOOKING_GOVERNANCE'
    );
  }
  const dailyPesoCapConfirmed = s.dailyPesoCapCylinders != null ? 1 : 0;
  // Satisfy legacy NOT NULL CHECK (> 0) constraint without silently assuming 25; daily_peso_cap_confirmed tracks confirmation.
  const persistedDailyPesoCap = s.dailyPesoCapCylinders ?? 1;
  const persistedCarTariff = carCheck.value.exactTotalInr ?? s.carStationTariffInr ?? 0;
  const persistedTruckTariff = truckCheck.value.exactTotalInr ?? s.truckStationTariffPerCylInr;
  const persistedCarFee = s.defaultCarPlatformFeeInr ?? 0;
  const persistedTruckPerCylFee = s.defaultTruckPlatformFeePerCylInr ?? 0;
  const persistedTruckFlatFee = s.defaultTruckFlatPlatformFeeInr ?? 0;

  const ipAddress = extractAuditIp(request);
  if (s.createOnly && await db.prepare('SELECT id FROM stations WHERE id = ?').bind(s.id).first()) {
    return errorResponse('Choose a new station ID or use Edit.', 409, 'STATION_EXISTS');
  }
  const stationUpsertStmt = db
    .prepare(
      `INSERT INTO stations (
        id, name, legal_entity_name, peso_license_no, peso_station_code, peso_valid_until,
        gstin, msme_udyam_no, state, district, city_or_hub, address_line, pincode,
        latitude, longitude, contact_name, contact_phone_e164, whatsapp_phone_e164,
        supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm,
        daily_peso_cap_cylinders, daily_peso_cap_confirmed,
        car_station_tariff_inr, truck_station_tariff_per_cyl_inr, pricing_display_mode,
        booking_consent, google_maps_url, operating_hours_notes, verification_notes, peso_verified,
        fee_model, default_car_platform_fee_inr, default_truck_platform_fee_per_cyl_inr, default_truck_flat_platform_fee_inr,
        is_sponsored, embed_allowed_origins, onboarding_status, is_owned_by_hsr, booking_capacity_mode,
        peso_doc_no, corridor_zone, highway_landmark, trade_aliases, verification_badge,
        partner_booking_mode, office_plant_separated, registered_or_booking_office,
        operational_alert, car_price_inr_min, car_price_inr_max, last_verified_date,
        price_visibility, price_display_mode,
        car_base_inr, car_gst_mode, car_exact_total_inr,
        truck_base_inr, truck_gst_mode, truck_exact_total_inr,
        bus_base_inr, bus_gst_mode, bus_exact_total_inr,
        fee_refund_policy, display_address, maps_embed_url, geocode_status,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET
        peso_station_code = CASE WHEN ? THEN excluded.peso_station_code ELSE peso_station_code END,
        is_owned_by_hsr = CASE WHEN ? THEN excluded.is_owned_by_hsr ELSE is_owned_by_hsr END,
        fee_model = CASE WHEN ? THEN excluded.fee_model ELSE fee_model END,
        default_truck_platform_fee_per_cyl_inr = CASE WHEN ? THEN excluded.default_truck_platform_fee_per_cyl_inr ELSE default_truck_platform_fee_per_cyl_inr END,
        name = excluded.name,
        legal_entity_name = excluded.legal_entity_name,
        peso_license_no = excluded.peso_license_no,
        peso_valid_until = excluded.peso_valid_until,
        gstin = excluded.gstin,
        msme_udyam_no = excluded.msme_udyam_no,
        state = excluded.state,
        district = excluded.district,
        city_or_hub = excluded.city_or_hub,
        address_line = excluded.address_line,
        pincode = excluded.pincode,
        geocode_status = excluded.geocode_status,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        contact_name = excluded.contact_name,
        contact_phone_e164 = excluded.contact_phone_e164,
        whatsapp_phone_e164 = excluded.whatsapp_phone_e164,
        supports_cars = excluded.supports_cars,
        supports_heavy_trucks_buses = excluded.supports_heavy_trucks_buses,
        max_cylinder_length_mm = excluded.max_cylinder_length_mm,
        daily_peso_cap_cylinders = excluded.daily_peso_cap_cylinders,
        daily_peso_cap_confirmed = excluded.daily_peso_cap_confirmed,
        car_station_tariff_inr = excluded.car_station_tariff_inr,
        truck_station_tariff_per_cyl_inr = excluded.truck_station_tariff_per_cyl_inr,
        pricing_display_mode = excluded.pricing_display_mode,
        booking_consent = excluded.booking_consent,
        google_maps_url = excluded.google_maps_url,
        operating_hours_notes = excluded.operating_hours_notes,
        verification_notes = excluded.verification_notes,
        peso_verified = excluded.peso_verified,
        default_car_platform_fee_inr = excluded.default_car_platform_fee_inr,
        default_truck_flat_platform_fee_inr = excluded.default_truck_flat_platform_fee_inr,
        is_sponsored = excluded.is_sponsored,
        embed_allowed_origins = excluded.embed_allowed_origins,
        onboarding_status = excluded.onboarding_status,
        booking_capacity_mode = COALESCE(?, booking_capacity_mode),
        peso_doc_no = excluded.peso_doc_no,
        corridor_zone = excluded.corridor_zone,
        highway_landmark = excluded.highway_landmark,
        trade_aliases = excluded.trade_aliases,
        verification_badge = excluded.verification_badge,
        partner_booking_mode = COALESCE(excluded.partner_booking_mode, partner_booking_mode),
        office_plant_separated = excluded.office_plant_separated,
        registered_or_booking_office = excluded.registered_or_booking_office,
        operational_alert = excluded.operational_alert,
        car_price_inr_min = excluded.car_price_inr_min,
        car_price_inr_max = excluded.car_price_inr_max,
        last_verified_date = excluded.last_verified_date,
        price_visibility = excluded.price_visibility,
        price_display_mode = excluded.price_display_mode,
        car_base_inr = excluded.car_base_inr,
        car_gst_mode = excluded.car_gst_mode,
        car_exact_total_inr = excluded.car_exact_total_inr,
        truck_base_inr = excluded.truck_base_inr,
        truck_gst_mode = excluded.truck_gst_mode,
        truck_exact_total_inr = excluded.truck_exact_total_inr,
        bus_base_inr = excluded.bus_base_inr,
        bus_gst_mode = excluded.bus_gst_mode,
        bus_exact_total_inr = excluded.bus_exact_total_inr,
        fee_refund_policy = excluded.fee_refund_policy,
        display_address = CASE WHEN ? THEN excluded.display_address ELSE display_address END,
        maps_embed_url = CASE WHEN ? THEN excluded.maps_embed_url ELSE maps_embed_url END,
        updated_at = datetime('now')
      WHERE ? = 0`
    )
    .bind(
      s.id,
      s.name,
      s.legalEntityName ?? null,
      s.pesoLicenseNo ?? null,
      s.pesoStationCode ?? null,
      s.pesoValidUntil ?? null,
      s.gstin ?? null,
      s.msmeUdyamNo ?? null,
      s.state,
      s.district,
      s.cityOrHub,
      s.addressLine,
      s.pincode ?? null,
      s.latitude ?? null,
      s.longitude ?? null,
      s.contactName ?? null,
      s.contactPhoneE164 ?? null,
      s.whatsappPhoneE164 ?? null,
      s.supportsCars ? 1 : 0,
      s.supportsHeavyTrucksBuses ? 1 : 0,
      s.maxCylinderLengthMm ?? null,
      persistedDailyPesoCap,
      dailyPesoCapConfirmed,
      persistedCarTariff,
      persistedTruckTariff ?? null,
      resolvedPricingMode,
      resolvedBookingConsent,
      s.googleMapsUrl || null,
      s.operatingHoursNotes ?? null,
      s.verificationNotes ?? null,
      s.pesoVerified ? 1 : 0,
      s.feeModel,
      persistedCarFee,
      persistedTruckPerCylFee,
      persistedTruckFlatFee,
      s.isSponsored ? 1 : 0,
      s.embedAllowedOrigins ?? null,
      s.onboardingStatus,
      s.isOwnedByHsr ? 1 : 0,
      s.bookingCapacityMode ?? 'PREALLOCATED_HSR_QUOTA',
      s.pesoDocNo ?? null,
      s.corridorZone ?? null,
      s.highwayLandmark ?? null,
      s.tradeAliases ?? null,
      s.verificationBadge ?? null,
      s.partnerBookingMode ?? (s.onboardingStatus === 'PARTNER_ACTIVE' ? 'QUOTA_SLOTS' : 'NONE'),
      s.officePlantSeparated ? 1 : 0,
      s.registeredOrBookingOffice ?? null,
      s.operationalAlert ?? null,
      s.carPriceInrMin ?? null,
      s.carPriceInrMax ?? null,
      s.lastVerifiedDate ?? null,
      resolvedPriceVisibility,
      resolvedPriceDisplayMode,
      carCheck.value.baseInr,
      carCheck.value.gstMode,
      carCheck.value.exactTotalInr,
      truckCheck.value.baseInr,
      truckCheck.value.gstMode,
      truckCheck.value.exactTotalInr,
      busCheck.value.baseInr,
      busCheck.value.gstMode,
      busCheck.value.exactTotalInr,
      s.feeRefundPolicy ?? null,
      s.displayAddress ?? null,
      s.mapsEmbedUrl ?? null,
      geocodeStatus,
      Number(s.pesoStationCode !== undefined),
      Number(Object.hasOwn(rawBody as object, 'isOwnedByHsr')),
      Number(Object.hasOwn(rawBody as object, 'feeModel')),
      Number(s.defaultTruckPlatformFeePerCylInr !== undefined),
      s.bookingCapacityMode ?? null,
      Number(s.displayAddress !== undefined),
      Number(s.mapsEmbedUrl !== undefined),
      s.createOnly ? 1 : 0
    );

  const quotasToInsert: z.infer<typeof quotaItemSchema>[] = s.quotas
    ? s.quotas
    : s.seedHourlyQuotas
      ? buildHourlyQuotaSeeds(s.supportsHeavyTrucksBuses).map((hr) => ({
          dayOfWeek: hr.dayOfWeek,
          slotCode: hr.slotCode,
          slotStartTime: hr.slotStartTime,
          slotEndTime: hr.slotEndTime,
          vehicleClass: hr.vehicleScope === 'ALL_VEHICLES' ? 'ANY' : 'CAR',
          maxVehicles: hr.maxVehicles,
          maxCylinders: hr.maxCylinders,
          isEnabled: true,
        }))
      : s.seedDefaultWeekdayQuotas
      ? [1, 2, 3, 4, 5].flatMap((dow) => [
          ...(s.supportsHeavyTrucksBuses
            ? [
                {
                  dayOfWeek: dow,
                  slotCode: 'AM_0800_TRUCK',
                  slotStartTime: '08:00',
                  slotEndTime: '11:00',
                  vehicleClass: 'TRUCK_BUS' as const,
                  maxVehicles: 1,
                  maxCylinders: 12,
                  isEnabled: true,
                },
              ]
            : []),
          {
            dayOfWeek: dow,
            slotCode: 'AM_1100_CAR',
            slotStartTime: '11:00',
            slotEndTime: '13:30',
            vehicleClass: 'CAR' as const,
            maxVehicles: 2,
            maxCylinders: 4,
            isEnabled: true,
          },
          {
            dayOfWeek: dow,
            slotCode: 'PM_1400_CAR',
            slotStartTime: '14:00',
            slotEndTime: '17:00',
            vehicleClass: 'CAR' as const,
            maxVehicles: 2,
            maxCylinders: 4,
            isEnabled: true,
          },
        ])
      : [];

  const invalid = await validateSchedule(db, s.id, quotasToInsert);
  if (invalid) return invalid;
  const quotaStmts = quotasToInsert.map((q) =>
    db
      .prepare(
        `INSERT INTO station_weekday_quotas (
          station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
          vehicle_class, max_vehicles, max_cylinders, is_enabled, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(station_id, day_of_week, slot_code) DO UPDATE SET
          slot_start_time = excluded.slot_start_time,
          slot_end_time = excluded.slot_end_time,
          vehicle_class = excluded.vehicle_class,
          max_vehicles = excluded.max_vehicles,
          max_cylinders = excluded.max_cylinders,
          is_enabled = excluded.is_enabled,
          updated_at = datetime('now')`
      )
      .bind(
        s.id,
        q.dayOfWeek,
        q.slotCode,
        q.slotStartTime,
        q.slotEndTime,
        q.vehicleClass,
        q.maxVehicles,
        q.maxCylinders,
        q.isEnabled ? 1 : 0
      )
  );

  await db.batch([
    stationUpsertStmt,
    ...quotaStmts,
    prepareAuditLogStatement(db, {
      actorType: 'ADMIN',
      actorId: String(auth.staff.id),
      actionName: 'STATION_UPSERT',
      entityTable: 'stations',
      entityId: s.id,
      after: {
        stationId: s.id,
        name: s.name,
        onboardingStatus: s.onboardingStatus,
        bookingConsent: resolvedBookingConsent,
        pesoValidUntil: s.pesoValidUntil ?? null,
        carStationTariffInr: persistedCarTariff,
        isSponsored: s.isSponsored,
        quotasSaved: quotasToInsert.length,
      },
      ipAddress,
    }),
  ]);

  return jsonResponse({ saved: true, stationId: s.id, quotasSaved: quotasToInsert.length }, 201);
};

export const PATCH: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER']);
  if (!auth.ok) return auth.response;

  const rawBody = await request.json().catch(() => null);
  if (hasForbiddenPriceFloorKey(rawBody)) {
    return errorResponse(
      'Global minimum station price floor / parity overrides are prohibited under Competition Act Sec 3.',
      400,
      'ILLEGAL_PRICE_FLOOR'
    );
  }

  const parsed = patchSchema.safeParse(rawBody);
  if (!parsed.success) return errorResponse('Invalid station update request', 400, 'VALIDATION_ERROR');

  const p = parsed.data;
  const db = getDb({ locals } as any);
  const ipAddress = extractAuditIp(request);

  if (p.action === 'MODERATE_PRICE_REPORT') {
    if (!p.reportId || !p.decision) {
      return errorResponse('reportId and decision are required', 400, 'VALIDATION_ERROR');
    }
    const existingReport = await db
      .prepare('SELECT id, station_id, status FROM station_price_reports WHERE id = ?')
      .bind(p.reportId)
      .first<{ id: string; station_id: string; status: string }>();
    if (!existingReport) {
      return errorResponse('Price report not found', 404, 'NOT_FOUND');
    }
    await db.batch([
      db
        .prepare(
          `UPDATE station_price_reports
           SET status = ?,
               reviewed_by = ?,
               reviewed_at = datetime('now')
           WHERE id = ?`
        )
        .bind(p.decision, auth.staff.email, p.reportId),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'PRICE_REPORT_MODERATED',
        entityTable: 'station_price_reports',
        entityId: p.reportId,
        before: { status: existingReport.status, stationId: existingReport.station_id },
        after: { status: p.decision, stationId: existingReport.station_id },
        ipAddress,
      }),
    ]);
    return jsonResponse({ updated: true, reportId: p.reportId, status: p.decision });
  }

  if (p.action === 'MODERATE_PRICE_CHANGE_REQUEST') {
    if (!p.changeRequestId || !p.decision) {
      return errorResponse('changeRequestId and decision are required', 400, 'VALIDATION_ERROR');
    }
    const existingReq = await db
      .prepare('SELECT * FROM station_price_change_requests WHERE id = ?')
      .bind(p.changeRequestId)
      .first<any>();
    if (!existingReq) {
      return errorResponse('Price change request not found', 404, 'NOT_FOUND');
    }
    if (existingReq.status !== 'PENDING') {
      return errorResponse(`Price change request is already ${existingReq.status}.`, 409, 'ALREADY_MODERATED');
    }

    if (p.decision === 'APPROVED') {
      const legacyDisplay = existingReq.price_visibility === 'CONFIRMED' ? 'FIXED' : 'CALL_FOR_PRICE';
      await db.batch([
        db
          .prepare(
            `UPDATE stations
             SET price_visibility = ?,
                 price_display_mode = ?,
                 car_base_inr = ?,
                 car_gst_mode = ?,
                 car_exact_total_inr = ?,
                 truck_base_inr = ?,
                 truck_gst_mode = ?,
                 truck_exact_total_inr = ?,
                 bus_base_inr = ?,
                 bus_gst_mode = ?,
                 bus_exact_total_inr = ?,
                 car_station_tariff_inr = COALESCE(?, car_station_tariff_inr),
                 truck_station_tariff_per_cyl_inr = COALESCE(?, truck_station_tariff_per_cyl_inr),
                 pricing_display_mode = ?,
                 last_verified_date = ?,
                 updated_at = datetime('now')
             WHERE id = ?`
          )
          .bind(
            existingReq.price_visibility,
            existingReq.price_display_mode,
            existingReq.car_base_inr ?? null,
            existingReq.car_gst_mode ?? 'UNCONFIRMED',
            existingReq.car_exact_total_inr ?? null,
            existingReq.truck_base_inr ?? null,
            existingReq.truck_gst_mode ?? 'UNCONFIRMED',
            existingReq.truck_exact_total_inr ?? null,
            existingReq.bus_base_inr ?? null,
            existingReq.bus_gst_mode ?? 'UNCONFIRMED',
            existingReq.bus_exact_total_inr ?? null,
            existingReq.car_exact_total_inr ?? null,
            existingReq.truck_exact_total_inr ?? null,
            legacyDisplay,
            todayInIndia(),
            existingReq.station_id
          ),
        db
          .prepare(
            `UPDATE station_price_change_requests
             SET status = 'APPROVED',
                 reviewed_by = ?,
                 reviewed_at = datetime('now'),
                 review_note = ?
             WHERE id = ? AND status = 'PENDING'`
          )
          .bind(auth.staff.email, p.reviewNote || null, p.changeRequestId),
        prepareAuditLogStatement(db, {
          actorType: 'ADMIN',
          actorId: String(auth.staff.id),
          actionName: 'PRICE_CHANGE_REQUEST_APPROVED',
          entityTable: 'station_price_change_requests',
          entityId: p.changeRequestId,
          before: { status: 'PENDING', stationId: existingReq.station_id },
          after: {
            status: 'APPROVED',
            stationId: existingReq.station_id,
            priceVisibility: existingReq.price_visibility,
            carExactTotalInr: existingReq.car_exact_total_inr,
            truckExactTotalInr: existingReq.truck_exact_total_inr,
            busExactTotalInr: existingReq.bus_exact_total_inr,
          },
          ipAddress,
        }),
      ]);
    } else {
      await db.batch([
        db
          .prepare(
            `UPDATE station_price_change_requests
             SET status = 'REJECTED',
                 reviewed_by = ?,
                 reviewed_at = datetime('now'),
                 review_note = ?
             WHERE id = ? AND status = 'PENDING'`
          )
          .bind(auth.staff.email, p.reviewNote || null, p.changeRequestId),
        prepareAuditLogStatement(db, {
          actorType: 'ADMIN',
          actorId: String(auth.staff.id),
          actionName: 'PRICE_CHANGE_REQUEST_REJECTED',
          entityTable: 'station_price_change_requests',
          entityId: p.changeRequestId,
          before: { status: 'PENDING', stationId: existingReq.station_id },
          after: { status: 'REJECTED', stationId: existingReq.station_id, reviewNote: p.reviewNote || null },
          ipAddress,
        }),
      ]);
    }

    return jsonResponse({
      updated: true,
      changeRequestId: p.changeRequestId,
      stationId: existingReq.station_id,
      status: p.decision,
    });
  }

  if (p.action !== 'UPDATE_STAFF_PREFERENCES' && !p.stationId) {
    return errorResponse('stationId is required for this action', 400, 'VALIDATION_ERROR');
  }

  if (p.action === 'UPDATE_STAFF_PREFERENCES') {
    if (!p.staffUserId && !p.staffEmailOrPhone) {
      return errorResponse('staffUserId or staffEmailOrPhone is required', 400, 'VALIDATION_ERROR');
    }

    const staffIdentifier = (p.staffEmailOrPhone || '').trim().toLowerCase();
    const staffRow = p.staffUserId
      ? await db.prepare('SELECT id, email, role, staff_role, default_station_id FROM staff_users WHERE id = ?').bind(p.staffUserId).first<any>()
      : await db
          .prepare(
            `SELECT id, email, role, staff_role, default_station_id
             FROM staff_users
             WHERE lower(email) = ? OR lower(COALESCE(username_or_email, '')) = ? OR lower(phone_e164) = ?`
          )
          .bind(staffIdentifier, staffIdentifier, staffIdentifier)
          .first<any>();

    if (!staffRow) {
      return errorResponse('Staff user not found', 404, 'STAFF_NOT_FOUND');
    }

    if (p.defaultStationId) {
      const targetStation = await db.prepare('SELECT id FROM stations WHERE id = ?').bind(p.defaultStationId).first();
      if (!targetStation) {
        return errorResponse('Default station not found', 404, 'STATION_NOT_FOUND');
      }
    }

    let nextPasswordHash: string | null = null;
    if (p.password !== undefined) {
      const policy = validateStaffCredentialPolicy(p.password);
      if (!policy.ok) {
        return errorResponse(policy.message, 400, 'VALIDATION_ERROR');
      }
      nextPasswordHash = await hashStaffPassword(policy.value);
    }
    const nextDefaultStation = p.defaultStationId !== undefined ? p.defaultStationId : staffRow.default_station_id;

    let nextRoleUpdate: 'OWNER' | 'RECEPTIONIST' | null = null;
    let nextUnifiedRoleUpdate: 'ADMIN_OWNER' | 'RECEPTIONIST' | 'TECHNICIAN' | null = null;

    if (p.unifiedStaffRole !== undefined) {
      nextUnifiedRoleUpdate = p.unifiedStaffRole;
      nextRoleUpdate = p.unifiedStaffRole === 'ADMIN_OWNER' ? 'OWNER' : 'RECEPTIONIST';
    } else if (p.staffUserRole !== undefined) {
      nextRoleUpdate = p.staffUserRole;
      if (p.staffUserRole === 'OWNER') {
        nextUnifiedRoleUpdate = 'ADMIN_OWNER';
      } else if (staffRow.staff_role === 'ADMIN_OWNER' || !staffRow.staff_role) {
        nextUnifiedRoleUpdate = 'RECEPTIONIST';
      }
    }

    const effectiveRole = nextRoleUpdate ?? staffRow.role;
    const effectiveUnifiedRole = nextUnifiedRoleUpdate ?? staffRow.staff_role;

    const staffUpdateStmts = [
      db
        .prepare(
          `UPDATE staff_users
           SET default_station_id = ?,
               can_access_all_stations = COALESCE(?, can_access_all_stations),
               staff_role = COALESCE(?, staff_role),
               role = COALESCE(?, role),
               can_verify_payments = COALESCE(?, can_verify_payments),
               is_active = COALESCE(?, is_active),
               password_hash = COALESCE(?, password_hash),
               updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
           WHERE id = ?`
        )
        .bind(
          nextDefaultStation ?? null,
          p.canAccessAllStations !== undefined ? (p.canAccessAllStations ? 1 : 0) : null,
          nextUnifiedRoleUpdate,
          nextRoleUpdate,
          p.canVerifyPayments !== undefined ? (p.canVerifyPayments ? 1 : 0) : null,
          p.isActive !== undefined ? (p.isActive ? 1 : 0) : null,
          nextPasswordHash,
          staffRow.id
        ),
    ];

    if (p.defaultStationId) {
      const accessRole =
        p.staffRole ??
        (effectiveRole === 'OWNER' || effectiveUnifiedRole === 'ADMIN_OWNER' ? 'SUPER_ADMIN' : 'STATION_OPERATOR');
      const conflictRoleUpdate =
        p.staffRole ?? (nextRoleUpdate !== null || nextUnifiedRoleUpdate !== null ? accessRole : null);
      staffUpdateStmts.push(
        db
          .prepare(
            `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
             VALUES (?, ?, ?, 1)
             ON CONFLICT(station_id, user_identifier) DO UPDATE SET
               role = COALESCE(?, role),
               is_active = 1`
          )
          .bind(p.defaultStationId, staffRow.email.toLowerCase(), accessRole, conflictRoleUpdate)
      );
    }

    staffUpdateStmts.push(
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'STAFF_PREFERENCES_UPDATED',
        entityTable: 'staff_users',
        entityId: String(staffRow.id),
        before: {
          defaultStationId: staffRow.default_station_id,
          role: staffRow.role,
          staffRole: staffRow.staff_role,
        },
        after: {
          defaultStationId: nextDefaultStation ?? null,
          role: effectiveRole,
          staffRole: effectiveUnifiedRole,
          passwordUpdated: Boolean(nextPasswordHash),
          isActive: p.isActive ?? null,
        },
        ipAddress,
      })
    );

    await db.batch(staffUpdateStmts);

    return jsonResponse({
      updated: true,
      staffUserId: Number(staffRow.id),
      email: staffRow.email,
      defaultStationId: nextDefaultStation ?? null,
    });
  }

  if (!p.stationId) {
    return errorResponse('stationId is required', 400, 'VALIDATION_ERROR');
  }

  const current = await db.prepare('SELECT * FROM stations WHERE id = ?').bind(p.stationId).first<any>();
  if (!current) return errorResponse('Station not found', 404, 'STATION_NOT_FOUND');

  if (p.action === 'DELETE_STATION') {
    const result = await db.prepare(
      `DELETE FROM stations WHERE id = ? AND id <> 'hsr-primary' AND onboarding_status = 'DRAFT'
       AND NOT EXISTS (SELECT 1 FROM bookings WHERE station_id = stations.id)
       AND NOT EXISTS (SELECT 1 FROM station_bookings WHERE station_id = stations.id)`
    ).bind(p.stationId).run().catch((error: unknown) => {
      if (String(error).includes('FOREIGN KEY constraint failed')) return null;
      throw error;
    });
    if (!result?.meta.changes) return errorResponse('Only non-primary drafts without bookings or linked records can be deleted.', 409, 'STATION_PROTECTED');
    return jsonResponse({ deleted: true, stationId: p.stationId });
  }

  if (p.action === 'UPDATE_CAPACITY_MODE' && p.bookingCapacityMode) {
    if (p.bookingCapacityMode === 'MANUAL_APPROVAL') {
      const settings = await db
        .prepare('SELECT partner_approval_timeout_minutes FROM platform_settings WHERE id = 1')
        .first<{ partner_approval_timeout_minutes: number }>();
      if (!settings || settings.partner_approval_timeout_minutes <= 0) {
        return errorResponse(
          'Configure a positive manual-approval response timeout before enabling this mode.',
          409,
          'MANUAL_APPROVAL_NOT_CONFIGURED'
        );
      }
    }
    await db.batch([
      db
        .prepare("UPDATE stations SET booking_capacity_mode = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(p.bookingCapacityMode, p.stationId),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'STATION_CAPACITY_MODE_UPDATED',
        entityTable: 'stations',
        entityId: p.stationId,
        before: { bookingCapacityMode: current.booking_capacity_mode },
        after: { bookingCapacityMode: p.bookingCapacityMode },
        ipAddress,
      }),
    ]);
    return jsonResponse({ updated: true, stationId: p.stationId, bookingCapacityMode: p.bookingCapacityMode });
  }

  if (p.action === 'UPDATE_STATUS' && p.onboardingStatus) {
    if (p.stationId === 'hsr-primary' && (p.onboardingStatus !== 'DRAFT' || p.bookingConsent === 'BOOKING_ENABLED')) {
      return errorResponse('The primary station is still in pre-launch.', 409, 'PRIMARY_DRAFT');
    }
    const licNo = p.pesoLicenseNo !== undefined ? p.pesoLicenseNo : current.peso_license_no;
    const validUntil = p.pesoValidUntil !== undefined ? p.pesoValidUntil : current.peso_valid_until;
    if (p.onboardingStatus === 'PARTNER_ACTIVE') {
      const todayIst = todayInIndia();
      if (!licNo || !validUntil || String(validUntil) < todayIst) {
        return errorResponse(
          'Cannot set PARTNER_ACTIVE without an active PESO license and valid future expiry date.',
          400,
          'PESO_LICENSE_REQUIRED_FOR_ACTIVATION'
        );
      }
    }
    const nextBookingConsent =
      p.bookingConsent !== undefined
        ? p.bookingConsent
        : p.onboardingStatus === 'DRAFT' || p.onboardingStatus === 'LISTED_UNCLAIMED'
          ? 'LISTED_ONLY'
          : current.booking_consent;

    if (
      nextBookingConsent === 'BOOKING_ENABLED' &&
      (p.onboardingStatus === 'DRAFT' || p.onboardingStatus === 'LISTED_UNCLAIMED')
    ) {
      return errorResponse(
        'Cannot enable online bookings (BOOKING_ENABLED) while station onboardingStatus is DRAFT or LISTED_UNCLAIMED.',
        400,
        'INVALID_BOOKING_GOVERNANCE'
      );
    }

    await db.batch([
      db
        .prepare(
          `UPDATE stations
           SET onboarding_status = ?, booking_consent = ?, peso_license_no = ?, peso_valid_until = ?, updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(p.onboardingStatus, nextBookingConsent, licNo ?? null, validUntil ?? null, p.stationId),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'STATION_STATUS_UPDATED',
        entityTable: 'stations',
        entityId: p.stationId,
        before: {
          onboardingStatus: current.onboarding_status,
          bookingConsent: current.booking_consent,
          pesoValidUntil: current.peso_valid_until,
        },
        after: {
          onboardingStatus: p.onboardingStatus,
          bookingConsent: nextBookingConsent,
          pesoValidUntil: validUntil ?? null,
        },
        ipAddress,
      }),
    ]);
    return jsonResponse({
      updated: true,
      stationId: p.stationId,
      onboardingStatus: p.onboardingStatus,
      bookingConsent: nextBookingConsent,
    });
  }

  if (p.action === 'UPDATE_TARIFF') {
    const carStructuredCheck =
      p.carBaseInr !== undefined
        ? computeClassPricing(
            { baseInr: p.carBaseInr, gstMode: normalizeGstMode(p.carGstMode ?? 'INCL_GST') },
            'Car/Auto per-cylinder rate'
          )
        : null;
    if (carStructuredCheck && !carStructuredCheck.ok) {
      return errorResponse(carStructuredCheck.error, 400, 'INVALID_PRICE_RANGE');
    }

    const truckStructuredCheck =
      p.truckBaseInr !== undefined
        ? computeClassPricing(
            { baseInr: p.truckBaseInr, gstMode: normalizeGstMode(p.truckGstMode ?? 'INCL_GST') },
            'Truck per-cylinder rate'
          )
        : null;
    if (truckStructuredCheck && !truckStructuredCheck.ok) {
      return errorResponse(truckStructuredCheck.error, 400, 'INVALID_PRICE_RANGE');
    }

    const busStructuredCheck =
      p.busBaseInr !== undefined
        ? computeClassPricing(
            { baseInr: p.busBaseInr, gstMode: normalizeGstMode(p.busGstMode ?? 'INCL_GST') },
            'Bus per-cylinder rate'
          )
        : null;
    if (busStructuredCheck && !busStructuredCheck.ok) {
      return errorResponse(busStructuredCheck.error, 400, 'INVALID_PRICE_RANGE');
    }

    const nextVisibility = p.priceVisibility ?? current.price_visibility ?? 'ON_REQUEST';
    const nextDisplayMode = p.priceDisplayMode ?? current.price_display_mode ?? 'ROUNDED_100';
    const nextCarBase = carStructuredCheck ? carStructuredCheck.value.baseInr : current.car_base_inr;
    const nextCarGstMode = carStructuredCheck ? carStructuredCheck.value.gstMode : current.car_gst_mode ?? 'UNCONFIRMED';
    const nextCarExact = carStructuredCheck ? carStructuredCheck.value.exactTotalInr : current.car_exact_total_inr;
    const nextTruckBase = truckStructuredCheck ? truckStructuredCheck.value.baseInr : current.truck_base_inr;
    const nextTruckGstMode = truckStructuredCheck ? truckStructuredCheck.value.gstMode : current.truck_gst_mode ?? 'UNCONFIRMED';
    const nextTruckExact = truckStructuredCheck ? truckStructuredCheck.value.exactTotalInr : current.truck_exact_total_inr;
    const nextBusBase = busStructuredCheck ? busStructuredCheck.value.baseInr : current.bus_base_inr;
    const nextBusGstMode = busStructuredCheck ? busStructuredCheck.value.gstMode : current.bus_gst_mode ?? 'UNCONFIRMED';
    const nextBusExact = busStructuredCheck ? busStructuredCheck.value.exactTotalInr : current.bus_exact_total_inr;

    const syncedCarTariff = p.carStationTariffInr ?? nextCarExact ?? null;
    const syncedTruckTariff =
      p.truckStationTariffPerCylInr !== undefined ? p.truckStationTariffPerCylInr : nextTruckExact ?? null;
    const syncedLegacyMode =
      p.priceVisibility !== undefined ? (nextVisibility === 'CONFIRMED' ? 'FIXED' : 'CALL_FOR_PRICE') : null;
    const nextFeeRefundPolicy =
      p.feeRefundPolicy !== undefined ? p.feeRefundPolicy : current.fee_refund_policy ?? null;

    await db.batch([
      db
        .prepare(
          `UPDATE stations
           SET car_station_tariff_inr = COALESCE(?, car_station_tariff_inr),
               truck_station_tariff_per_cyl_inr = COALESCE(?, truck_station_tariff_per_cyl_inr),
               default_car_platform_fee_inr = COALESCE(?, default_car_platform_fee_inr),
               default_truck_flat_platform_fee_inr = COALESCE(?, default_truck_flat_platform_fee_inr),
               is_sponsored = COALESCE(?, is_sponsored),
               price_visibility = ?,
               price_display_mode = ?,
               car_base_inr = ?,
               car_gst_mode = ?,
               car_exact_total_inr = ?,
               truck_base_inr = ?,
               truck_gst_mode = ?,
               truck_exact_total_inr = ?,
               bus_base_inr = ?,
               bus_gst_mode = ?,
               bus_exact_total_inr = ?,
               pricing_display_mode = COALESCE(?, pricing_display_mode),
               fee_refund_policy = ?,
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(
          syncedCarTariff,
          syncedTruckTariff,
          p.defaultCarPlatformFeeInr ?? null,
          p.defaultTruckFlatPlatformFeeInr ?? null,
          p.isSponsored !== undefined ? (p.isSponsored ? 1 : 0) : null,
          nextVisibility,
          nextDisplayMode,
          nextCarBase,
          nextCarGstMode,
          nextCarExact,
          nextTruckBase,
          nextTruckGstMode,
          nextTruckExact,
          nextBusBase,
          nextBusGstMode,
          nextBusExact,
          syncedLegacyMode,
          nextFeeRefundPolicy,
          p.stationId
        ),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'STATION_TARIFF_UPDATED',
        entityTable: 'stations',
        entityId: p.stationId,
        before: {
          carStationTariffInr: current.car_station_tariff_inr,
          truckStationTariffPerCylInr: current.truck_station_tariff_per_cyl_inr,
          priceVisibility: current.price_visibility,
          carExactTotalInr: current.car_exact_total_inr,
          defaultCarPlatformFeeInr: current.default_car_platform_fee_inr,
          defaultTruckFlatPlatformFeeInr: current.default_truck_flat_platform_fee_inr,
          feeRefundPolicy: current.fee_refund_policy ?? null,
          isSponsored: current.is_sponsored,
        },
        after: {
          carStationTariffInr: syncedCarTariff ?? current.car_station_tariff_inr,
          truckStationTariffPerCylInr: syncedTruckTariff ?? current.truck_station_tariff_per_cyl_inr,
          priceVisibility: nextVisibility,
          priceDisplayMode: nextDisplayMode,
          carExactTotalInr: nextCarExact,
          truckExactTotalInr: nextTruckExact,
          busExactTotalInr: nextBusExact,
          defaultCarPlatformFeeInr: p.defaultCarPlatformFeeInr ?? current.default_car_platform_fee_inr,
          defaultTruckFlatPlatformFeeInr:
            p.defaultTruckFlatPlatformFeeInr ?? current.default_truck_flat_platform_fee_inr,
          feeRefundPolicy: nextFeeRefundPolicy,
          isSponsored: p.isSponsored !== undefined ? (p.isSponsored ? 1 : 0) : current.is_sponsored,
        },
        ipAddress,
      }),
    ]);
    return jsonResponse({ updated: true, stationId: p.stationId });
  }

  if (p.action === 'SEED_HOURLY_QUOTAS') {
    const hourlyRows = buildHourlyQuotaSeeds(Boolean(current.supports_heavy_trucks_buses));
    const invalid = await validateSchedule(db, p.stationId, hourlyRows.map(hr => ({
      ...hr, vehicleClass: hr.vehicleScope === 'ALL_VEHICLES' ? 'ANY' : 'CAR', isEnabled: true
    })));
    if (invalid) return invalid;
    await db.batch([
      ...hourlyRows.map((hr) =>
        db
          .prepare(
            `INSERT INTO station_weekday_quotas (
              station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
              vehicle_class, max_vehicles, max_cylinders, is_enabled, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
            ON CONFLICT(station_id, day_of_week, slot_code) DO UPDATE SET
              slot_start_time = excluded.slot_start_time,
              slot_end_time = excluded.slot_end_time,
              vehicle_class = excluded.vehicle_class,
              max_vehicles = excluded.max_vehicles,
              max_cylinders = excluded.max_cylinders,
              is_enabled = 1,
              updated_at = datetime('now')`
          )
          .bind(
            p.stationId,
            hr.dayOfWeek,
            hr.slotCode,
            hr.slotStartTime,
            hr.slotEndTime,
            hr.vehicleScope === 'ALL_VEHICLES' ? 'ANY' : 'CAR',
            hr.maxVehicles,
            hr.maxCylinders
          )
      ),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'STATION_HOURLY_QUOTAS_SEEDED',
        entityTable: 'station_weekday_quotas',
        entityId: p.stationId,
        after: { stationId: p.stationId, quotasSeeded: hourlyRows.length },
        ipAddress,
      }),
    ]);
    return jsonResponse({ updated: true, stationId: p.stationId, quotasSaved: hourlyRows.length });
  }

  if (p.action === 'UPSERT_QUOTAS' && p.quotas?.length) {
    const invalid = await validateSchedule(db, p.stationId, p.quotas);
    if (invalid) return invalid;
    await db.batch([
      ...p.quotas.map((q) =>
        db
          .prepare(
            `INSERT INTO station_weekday_quotas (
              station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
              vehicle_class, max_vehicles, max_cylinders, is_enabled, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(station_id, day_of_week, slot_code) DO UPDATE SET
              slot_start_time = excluded.slot_start_time,
              slot_end_time = excluded.slot_end_time,
              vehicle_class = excluded.vehicle_class,
              max_vehicles = excluded.max_vehicles,
              max_cylinders = excluded.max_cylinders,
              is_enabled = excluded.is_enabled,
              updated_at = datetime('now')`
          )
          .bind(
            p.stationId,
            q.dayOfWeek,
            q.slotCode,
            q.slotStartTime,
            q.slotEndTime,
            q.vehicleClass,
            q.maxVehicles,
            q.maxCylinders,
            q.isEnabled ? 1 : 0
          )
      ),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'STATION_QUOTAS_UPDATED',
        entityTable: 'stations',
        entityId: p.stationId,
        after: { quotasUpdated: p.quotas.length },
        ipAddress,
      }),
    ]);
    return jsonResponse({ updated: true, stationId: p.stationId, quotasUpdated: p.quotas.length });
  }

  if (p.action === 'UPSERT_OVERRIDE' && p.override) {
    const ov = p.override;
    await db.batch([
      db
        .prepare(
          `INSERT INTO station_date_overrides (
            station_id, slot_date, slot_code, is_closed, override_max_vehicles, override_max_cylinders, reason
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(station_id, slot_date, slot_code) DO UPDATE SET
            is_closed = excluded.is_closed,
            override_max_vehicles = excluded.override_max_vehicles,
            override_max_cylinders = excluded.override_max_cylinders,
            reason = excluded.reason`
        )
        .bind(
          p.stationId,
          ov.slotDate,
          ov.slotCode,
          ov.isClosed ? 1 : 0,
          ov.overrideMaxVehicles ?? null,
          ov.overrideMaxCylinders ?? null,
          ov.reason ?? null
        ),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'STATION_OVERRIDE_UPSERTED',
        entityTable: 'station_date_overrides',
        entityId: `${p.stationId}:${ov.slotDate}:${ov.slotCode}`,
        after: {
          stationId: p.stationId,
          slotDate: ov.slotDate,
          slotCode: ov.slotCode,
          isClosed: ov.isClosed,
          overrideMaxVehicles: ov.overrideMaxVehicles ?? null,
          overrideMaxCylinders: ov.overrideMaxCylinders ?? null,
        },
        ipAddress,
      }),
    ]);
    return jsonResponse({ updated: true, stationId: p.stationId, overrideDate: ov.slotDate });
  }

  if (p.action === 'ASSIGN_STAFF' && p.staffEmailOrPhone) {
    const identifier = p.staffEmailOrPhone.toLowerCase();
    const isActive = p.isActive ?? true;
    const matchingStaff = await db
      .prepare(
        `SELECT id, default_station_id
         FROM staff_users
         WHERE lower(email) = ? OR lower(COALESCE(username_or_email, '')) = ? OR lower(phone_e164) = ?`
      )
      .bind(identifier, identifier, identifier)
      .first<{ id: number; default_station_id: string | null }>();

    let nextPasswordHash: string | null = null;
    if (matchingStaff && p.password !== undefined) {
      const policy = validateStaffCredentialPolicy(p.password);
      if (!policy.ok) {
        return errorResponse(policy.message, 400, 'VALIDATION_ERROR');
      }
      nextPasswordHash = await hashStaffPassword(policy.value);
    }

    const assignStmts = [
      db
        .prepare(
          `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(station_id, user_identifier) DO UPDATE SET
             role = excluded.role,
             is_active = excluded.is_active`
        )
        .bind(p.stationId, identifier, p.staffRole ?? 'STATION_OPERATOR', isActive ? 1 : 0),
    ];

    if (matchingStaff) {
      const shouldSetDefault = p.setAsDefault === true || (isActive && !matchingStaff.default_station_id);
      assignStmts.push(
        db
          .prepare(
            `UPDATE staff_users
             SET default_station_id = CASE WHEN ? = 1 THEN ? ELSE default_station_id END,
                 can_access_all_stations = COALESCE(?, can_access_all_stations),
                 password_hash = COALESCE(?, password_hash),
                 is_active = CASE WHEN ? = 1 THEN 1 ELSE is_active END,
                 token_version = CASE WHEN ? = 0 THEN COALESCE(token_version, 1) + 1 ELSE COALESCE(token_version, 1) END,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?`
          )
          .bind(
            shouldSetDefault ? 1 : 0,
            p.stationId,
            p.canAccessAllStations !== undefined ? (p.canAccessAllStations ? 1 : 0) : null,
            nextPasswordHash,
            isActive ? 1 : 0,
            isActive ? 1 : 0,
            matchingStaff.id
          )
      );
    }

    assignStmts.push(
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'STATION_STAFF_ASSIGNED',
        entityTable: 'station_staff_access',
        entityId: `${p.stationId}:${identifier}`,
        after: {
          stationId: p.stationId,
          staffRole: p.staffRole ?? 'STATION_OPERATOR',
          isActive,
          passwordUpdated: Boolean(nextPasswordHash),
        },
        ipAddress,
      })
    );

    await db.batch(assignStmts);

    return jsonResponse({
      updated: true,
      stationId: p.stationId,
      assigned: identifier,
      isActive,
    });
  }

  if (p.action === 'REVOKE_STAFF' && p.staffEmailOrPhone) {
    const identifier = p.staffEmailOrPhone.toLowerCase();
    await db.batch([
      db
        .prepare(
          `UPDATE station_staff_access
           SET is_active = 0
           WHERE station_id = ? AND lower(user_identifier) = ?`
        )
        .bind(p.stationId, identifier),
      db
        .prepare(
          `UPDATE staff_users
           SET default_station_id = CASE WHEN default_station_id = ? THEN NULL ELSE default_station_id END,
               token_version = COALESCE(token_version, 1) + 1,
               is_active = CASE
                 WHEN COALESCE(can_access_all_stations, 0) = 0
                   AND role != 'OWNER'
                   AND NOT EXISTS (
                     SELECT 1 FROM station_staff_access ssa
                     WHERE ssa.station_id != ?
                       AND ssa.is_active = 1
                       AND (
                         lower(ssa.user_identifier) = lower(staff_users.email)
                         OR (staff_users.username_or_email IS NOT NULL AND lower(ssa.user_identifier) = lower(staff_users.username_or_email))
                         OR (staff_users.phone_e164 IS NOT NULL AND lower(ssa.user_identifier) = lower(staff_users.phone_e164))
                       )
                   )
                 THEN 0
                 ELSE is_active
               END,
               updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
           WHERE lower(email) = ? OR lower(COALESCE(username_or_email, '')) = ? OR lower(COALESCE(phone_e164, '')) = ?`
        )
        .bind(p.stationId, p.stationId, identifier, identifier, identifier),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'STATION_STAFF_REVOKED',
        entityTable: 'station_staff_access',
        entityId: `${p.stationId}:${identifier}`,
        after: { stationId: p.stationId, isActive: false },
        ipAddress,
      }),
    ]);

    return jsonResponse({ updated: true, stationId: p.stationId, revoked: identifier });
  }

  if (p.action === 'GENERATE_INVITE') {
    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256(rawToken);
    await db.batch([
      db
        .prepare(
          `UPDATE stations
           SET invite_token_hash = ?,
               invite_token_expires_at = datetime('now', '+7 days'),
               invite_claimed_at = NULL,
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(tokenHash, p.stationId),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(auth.staff.id),
        actionName: 'PARTNER_INVITE_GENERATED',
        entityTable: 'stations',
        entityId: p.stationId,
        after: { stationId: p.stationId, inviteGenerated: true },
        ipAddress,
      }),
    ]);

    const updated = await db
      .prepare('SELECT invite_token_expires_at FROM stations WHERE id = ?')
      .bind(p.stationId)
      .first<{ invite_token_expires_at: string | null }>();

    const invitePath = `/partner/invite/?token=${encodeURIComponent(rawToken)}`;
    let origin = '';
    try {
      origin = new URL(request.url).origin;
    } catch {
      origin = '';
    }

    return jsonResponse({
      generated: true,
      stationId: p.stationId,
      invitePath,
      inviteUrl: origin ? `${origin}${invitePath}` : invitePath,
      expiresAt: updated?.invite_token_expires_at ?? null,
    });
  }

  return errorResponse('Unsupported station update action', 400);
};
