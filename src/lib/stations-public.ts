import { closureReported } from './stations-shared';
import { licenceCurrent, publicVerificationBadge } from './stations-shared';
import type { FeeBasis } from './booking-fee';
import {verifiedPin} from './stations-shared';
import {workshopAddress,workshopDirections,publicCopy} from './stations-shared';
import { stationSearchText } from './station-location';
import { effectiveLimits, supportsQuotaClass } from './station-quotas';
import { mapEmbed, stationRank } from './stations-shared';
import { addDays } from './booking-wizard-helpers';
import { isE2eFixtureStation } from './city-catalog';
import { currentTimeInIndiaHHMM, todayInIndia } from './expiry';
import { queryAll } from './db';
import { isIsolatedTestMode } from './runtime-env';
import {
  projectPublicStationPricing,
  SAFE_PUBLIC_STATION_COLUMNS,
  type FeeRefundPolicy,
  type GstMode,
  type PriceDisplayMode,
  type PriceVisibility,
  type StationPricingSummary,
} from './station-pricing';
import type { BusinessSettings } from './types';

export interface PublicStationItem {
  id: string;
  name: string;
  legalEntityName: string | null;
  pesoLicense: string | null;
  pesoValidUntil: string | null;
  pesoValid: boolean;
  closureReported: boolean;
  gstin: string | null;
  msmeUdyamNo: string | null;
  state: string;
  district: string;
  cityOrHub: string;
  addressLine: string;
  registeredAddress?: string;
  mapsEmbedUrl?: string | null;
  pincode: string;
  latitude: number | null;
  longitude: number | null;
  googleMapsUrl: string | null;
  contactPhone: string | null;
  whatsappPhone: string | null;
  supportsCars: boolean;
  supportsHeavyTrucks: boolean;
  maxCylinderLengthMm: number | null;
  carTariffInr: number | null;
  truckTariffPerCylInr: number | null;
  pricingDisplayMode: 'FIXED' | 'CALL_FOR_PRICE';
  priceVisibility: PriceVisibility;
  priceDisplayMode: PriceDisplayMode;
  carBaseInr: number | null;
  carGstMode: GstMode;
  carExactTotalInr: number | null;
  truckBaseInr: number | null;
  truckGstMode: GstMode;
  truckExactTotalInr: number | null;
  busBaseInr: number | null;
  busGstMode: GstMode;
  busExactTotalInr: number | null;
  pricingSummary: StationPricingSummary;
  feeRefundPolicy: FeeRefundPolicy | null;
  directionsUrl: string | null;
  feeBasis?: FeeBasis;
  carPlatformFeeInr: number;
  truckPlatformFeeInr: number;
  isSponsored: boolean;
  isOwnedByHsr: boolean;
  onboardingStatus: string;
  bookingConsent: string;
  canBookOnline: boolean;
  operatingHoursNotes: string | null;
  nextSlotLabel: string | null;
  avgRating: number | null;
  reviewCount: number;
  searchText: string;
  directoryRefCode: string | null;
  corridorZone: string | null;
  tradeAliases: string | null;
  pesoDocNo: string | null;
  pesoRegistryVintage: string | null;
  verificationBadge: 'VERIFIED_ACTIVE_2027_2028' | 'RENEWAL_CHECK_REQUIRED' | 'AUDIT_ALERT_UNLISTED_SEP2026' | null;
  operationalAlert: string | null;
  highwayLandmark: string | null;
  registeredOrBookingOffice: string | null;
  officePlantSeparated: boolean;
  plusCode: string | null;
  geocodeStatus: string;
  phoneSecondary: string | null;
  websiteUrl: string | null;
  carPriceInrMin: number | null;
  carPriceInrMax: number | null;
  carPriceBasis: string | null;
  commercialPriceNote: string | null;
  turnaroundTimeNote: string | null;
  bookingWorkflowNote: string | null;
  lastVerifiedDate: string | null;
  partnerBookingMode: 'NONE' | 'QUOTA_SLOTS' | 'FULL_CRM';
  approvedPriceReport: {
    reportedPriceInr: number;
    vehicleClass: string;
    includesPlateCert: boolean;
    createdAt: string;
  } | null;
}

export interface StationRow {
  has_schedule?: number;
  platform_enabled?: number;
  daily_peso_cap_confirmed: number;
  daily_peso_cap_cylinders: number | null;
  id: string;
  name: string;
  legal_entity_name: string | null;
  peso_license_no: string | null;
  peso_valid_until: string | null;
  gstin: string | null;
  msme_udyam_no: string | null;
  state: string | null;
  district: string;
  city_or_hub: string;
  address_line: string;
  display_address?: string;
  maps_embed_url?: string;
  fee_basis?: FeeBasis;
  fee_model?: string;
  pincode: string | null;
  latitude: number | null;
  longitude: number | null;
  contact_phone_e164: string | null;
  whatsapp_phone_e164: string | null;
  supports_cars: number;
  supports_heavy_trucks_buses: number;
  max_cylinder_length_mm: number | null;
  car_station_tariff_inr: number | null;
  truck_station_tariff_per_cyl_inr: number | null;
  pricing_display_mode: string | null;
  default_car_platform_fee_inr: number | null;
  default_truck_flat_platform_fee_inr: number | null;
  is_sponsored: number;
  is_owned_by_hsr: number;
  onboarding_status: string;
  booking_consent: string | null;
  google_maps_url: string | null;
  operating_hours_notes: string | null;
  avg_rating: number | null;
  review_count: number | null;
  directory_ref_code?: string | null;
  corridor_zone?: string | null;
  trade_aliases?: string | null;
  peso_doc_no?: string | null;
  peso_registry_vintage?: string | null;
  verification_badge?: 'VERIFIED_ACTIVE_2027_2028' | 'RENEWAL_CHECK_REQUIRED' | 'AUDIT_ALERT_UNLISTED_SEP2026' | null;
  operational_alert?: string | null;
  highway_landmark?: string | null;
  registered_or_booking_office?: string | null;
  office_plant_separated?: number | null;
  plus_code?: string | null;
  geocode_status?: string | null;
  phone_secondary?: string | null;
  website_url?: string | null;
  car_price_inr_min?: number | null;
  car_price_inr_max?: number | null;
  car_price_basis?: 'QUOTED_VERIFIED' | 'CORRIDOR_BENCHMARK' | null;
  commercial_price_note?: string | null;
  vehicle_scope_json?: string | null;
  turnaround_time_note?: string | null;
  booking_workflow_note?: string | null;
  last_verified_date?: string | null;
  partner_booking_mode?: 'NONE' | 'QUOTA_SLOTS' | 'FULL_CRM' | null;
  price_visibility?: string | null;
  price_display_mode?: string | null;
  car_base_inr?: number | null;
  car_gst_mode?: string | null;
  car_exact_total_inr?: number | null;
  truck_base_inr?: number | null;
  truck_gst_mode?: string | null;
  truck_exact_total_inr?: number | null;
  bus_base_inr?: number | null;
  bus_gst_mode?: string | null;
  bus_exact_total_inr?: number | null;
  fee_refund_policy?: string | null;
}

interface QuotaRow {
  vehicle_class: string;
  station_id: string;
  day_of_week: number;
  slot_code: string;
  slot_start_time: string;
  slot_end_time: string;
  max_vehicles: number;
  max_cylinders: number;
}

interface OverrideRow {
  station_id: string;
  slot_date: string;
  slot_code: string;
  is_closed: number;
  override_max_vehicles: number | null;
  override_max_cylinders: number | null;
}

interface AllocationRow {
  station_id: string;
  slot_date: string;
  slot_code: string;
  booked_vehicles: number;
  booked_cylinders: number;
}

interface ApprovedPriceReportRow {
  station_id: string;
  reported_price_inr: number;
  vehicle_class: string;
  includes_plate_cert: number;
  created_at: string;
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  if (/no such table/i.test(msg)) return true;
  if (/no such column/i.test(msg)) return true;
  if (err && typeof err === 'object' && 'cause' in err) {
    const cause = (err as { cause?: unknown }).cause;
    if (cause) {
      const causeMsg = cause instanceof Error ? cause.message : String(cause);
      if (/no such table/i.test(causeMsg)) return true;
    }
  }
  return false;
}

export async function safeQueryAll<T>(
  db: D1Database,
  sql: string,
  bindings: unknown[] = []
): Promise<T[]> {
  try {
    return await queryAll<T>(db, sql, bindings);
  } catch (err) {
    if (isMissingTableError(err)) {
      return [];
    }
    throw err;
  }
}

function resolveNextSlotLabel(
  stationId: string,
  quotas: QuotaRow[] | undefined,
  overrideMap: Map<string, OverrideRow>,
  allocMap: Map<string, AllocationRow>,
  todayIst: string,
  nowTime: string, validUntil: string | null
): string | null {
  if (!quotas || quotas.length === 0) return null;

  for (let offset = 0; offset < 14; offset++) {
    const slotDate = addDays(todayIst, offset);
    if (!validUntil || slotDate > validUntil) break;
    const targetDow = new Date(`${slotDate}T00:00:00Z`).getUTCDay();
    const allOverride = overrideMap.get(`${stationId}|${slotDate}|__ALL__`);
    if (allOverride && Number(allOverride.is_closed) === 1) continue;

    const daySlots = quotas.filter((q) => {
      if (Number(q.day_of_week) !== targetDow) return false;
      if (offset === 0) return q.slot_start_time > nowTime;
      return true;
    });

    for (const q of daySlots) {
      const slotOverride = overrideMap.get(`${stationId}|${slotDate}|${q.slot_code}`);
      if (slotOverride && Number(slotOverride.is_closed) === 1) continue;

      const { maxVehicles, maxCylinders } = effectiveLimits(q, slotOverride, allOverride);
      const alloc = allocMap.get(`${stationId}|${slotDate}|${q.slot_code}`);
      const remVehicles = maxVehicles - Number(alloc?.booked_vehicles ?? 0);
      const remCylinders = maxCylinders - Number(alloc?.booked_cylinders ?? 0);

      if (remVehicles > 0 && remCylinders > 0) {
        const prefix =
          offset === 0
            ? 'Today'
            : offset === 1
              ? 'Tomorrow'
              : offset <= 6
                ? SHORT_DAYS[targetDow]
                : `Next ${SHORT_DAYS[targetDow]}`;
        return `${prefix}, ${q.slot_start_time}–${q.slot_end_time}`;
      }
    }
  }
  return null;
}

import {
  DEFAULT_TILE_CONFIG,
  formatAreaDistrictLabel,
  formatDeduplicatedAddress,
  type StationTileConfig,
} from './stations-shared';

export { DEFAULT_TILE_CONFIG, formatAreaDistrictLabel, formatDeduplicatedAddress, type StationTileConfig };

export async function fetchStationTileConfig(db: D1Database): Promise<StationTileConfig> {
  try {
    const row = await db
      .prepare(
        `SELECT tile_show_price, tile_show_vehicle_tag, tile_show_licence_code, tile_show_landmark
         FROM platform_settings WHERE id = 1`
      )
      .first<{
        tile_show_price?: number;
        tile_show_vehicle_tag?: number;
        tile_show_licence_code?: number;
        tile_show_landmark?: number;
      }>();
    if (!row) return { ...DEFAULT_TILE_CONFIG };
    return {
      showPrice: row.tile_show_price !== 0,
      showVehicleTag: row.tile_show_vehicle_tag !== 0,
      showLicenceCode: row.tile_show_licence_code === 1,
      showLandmark: row.tile_show_landmark === 1,
    };
  } catch {
    return { ...DEFAULT_TILE_CONFIG };
  }
}

// Bound history lookups by the leading station_id in the existing composite indexes.
// Only active booking partners can use capacity. All public listings can have reviews.
export function directoryData(db: D1Database, todayIst: string, endDate14: string, includeTest: boolean) {
  const exclude = includeTest ? '' : " AND lower(id) NOT LIKE 'e2e-%' AND lower(name) NOT LIKE 'e2e %'";
  const directory = "SELECT id FROM stations WHERE onboarding_status IN ('PARTNER_ACTIVE','LISTED_UNCLAIMED') AND id <> 'hsr-primary'" + exclude;
  const eligible = "SELECT id FROM stations WHERE onboarding_status='PARTNER_ACTIVE' AND booking_consent='BOOKING_ENABLED' AND id <> 'hsr-primary'" + exclude;
  return Promise.all([
    safeQueryAll<QuotaRow>(
      db,
      `SELECT station_id, day_of_week, slot_code, slot_start_time, slot_end_time, vehicle_class,
              max_vehicles, max_cylinders
       FROM station_weekday_quotas
       WHERE station_id IN (${eligible}) AND is_enabled = 1
       ORDER BY day_of_week ASC, slot_start_time ASC`
    ),
    safeQueryAll<OverrideRow>(
      db,
      `SELECT station_id, slot_date, slot_code, is_closed,
              override_max_vehicles, override_max_cylinders
       FROM station_date_overrides
       WHERE station_id IN (${eligible}) AND slot_date >= ? AND slot_date <= ?`,
      [todayIst, endDate14]
    ),
    safeQueryAll<AllocationRow>(
      db,
      `SELECT station_id, slot_date, slot_code, booked_vehicles, booked_cylinders
       FROM station_slot_allocations
       WHERE station_id IN (${eligible}) AND slot_date >= ? AND slot_date <= ?`,
      [todayIst, endDate14]
    ),
    safeQueryAll<ApprovedPriceReportRow>(
      db,
      `SELECT r.station_id, r.reported_price_inr, r.vehicle_class, r.includes_plate_cert, r.created_at
       FROM stations s JOIN station_price_reports r ON r.rowid = (
         SELECT pr.rowid FROM station_price_reports pr
         WHERE pr.station_id = s.id AND pr.status = 'APPROVED'
         ORDER BY pr.created_at DESC LIMIT 1
       ) WHERE s.id IN (${directory})`
    ),
    safeQueryAll<{ station_id: string; review_count: number; avg_rating: number | null }>(
      db,
      `SELECT station_id, COUNT(*) AS review_count, ROUND(AVG(rating), 2) AS avg_rating
       FROM station_reviews
       WHERE station_id IN (${directory}) AND is_published = 1
       GROUP BY station_id`
    ),
  ] as const);
}

export async function fetchPublicStations(
  db: D1Database,
  _settings?: Partial<BusinessSettings> | null,
  options?: { includeTest?: boolean }
): Promise<PublicStationItem[]> {
  const todayIst = todayInIndia();
  const endDate14 = addDays(todayIst, 13);
  const nowTime = currentTimeInIndiaHHMM();
  const includeTest = options?.includeTest ?? isIsolatedTestMode();
  const e2eExclusionSql = includeTest
    ? ''
    : `AND LOWER(id) NOT LIKE 'e2e-%' AND LOWER(name) NOT LIKE 'e2e %'`;

  let stationRows: StationRow[];
  try {
    stationRows = await queryAll<StationRow>(
      db,
      `SELECT ${SAFE_PUBLIC_STATION_COLUMNS}
       FROM stations
       WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
         ${e2eExclusionSql}
       ORDER BY CASE WHEN onboarding_status = 'PARTNER_ACTIVE' THEN 0 ELSE 1 END ASC,
                is_sponsored DESC,
                avg_rating DESC,
                name ASC`
    );
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    stationRows = await safeQueryAll<StationRow>(
      db,
      `SELECT 0 AS platform_enabled, id, name, legal_entity_name, peso_license_no, peso_valid_until,
              gstin, msme_udyam_no, state, district, city_or_hub, address_line, pincode,
              latitude, longitude, contact_phone_e164, whatsapp_phone_e164,
              supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm,
              car_station_tariff_inr, truck_station_tariff_per_cyl_inr, pricing_display_mode,
              default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
              is_sponsored, is_owned_by_hsr, onboarding_status, booking_consent,
              google_maps_url, operating_hours_notes, avg_rating, review_count
       FROM stations
       WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
         ${e2eExclusionSql}
       ORDER BY CASE WHEN onboarding_status = 'PARTNER_ACTIVE' THEN 0 ELSE 1 END ASC,
                is_sponsored DESC,
                avg_rating DESC,
                name ASC`
    );
  }

  stationRows = stationRows.filter((row) => includeTest || !isE2eFixtureStation(row));

  const [quotaRows, overrideRows, allocRows, approvedPriceRows, reviewAggRows] =
    await directoryData(db, todayIst, endDate14, includeTest);

  const quotasByStation = new Map<string, QuotaRow[]>();
  for (const q of quotaRows) {
    const existing = quotasByStation.get(q.station_id);
    if (existing) existing.push(q);
    else quotasByStation.set(q.station_id, [q]);
  }
  const overrideMap = new Map<string, OverrideRow>();
  for (const ov of overrideRows) {
    overrideMap.set(`${ov.station_id}|${ov.slot_date}|${ov.slot_code}`, ov);
  }
  const allocMap = new Map<string, AllocationRow>();
  for (const al of allocRows) {
    allocMap.set(`${al.station_id}|${al.slot_date}|${al.slot_code}`, al);
  }
  const approvedPriceMap = new Map<string, ApprovedPriceReportRow>();
  for (const report of approvedPriceRows) {
    if (!approvedPriceMap.has(report.station_id)) {
      approvedPriceMap.set(report.station_id, report);
    }
  }
  const reviewAggMap = new Map<string, { reviewCount: number; avgRating: number | null }>();
  for (const rev of reviewAggRows) {
    const cnt = Number(rev.review_count ?? 0);
    reviewAggMap.set(rev.station_id, {
      reviewCount: cnt,
      avgRating: cnt > 0 && rev.avg_rating != null ? Number(rev.avg_rating) : null,
    });
  }

  const items = stationRows.map(row => projectStation(row, todayIst, {
    revAgg: reviewAggMap.get(row.id),
    approvedPriceReport: approvedPriceMap.get(row.id),
    nextSlotLabel: resolveNextSlotLabel(
      row.id,
      quotasByStation.get(row.id)?.filter(q => supportsQuotaClass(row, q.vehicle_class)),
      overrideMap, allocMap, todayIst, nowTime, row.peso_valid_until
    ),
  }));

  return items.sort(comparePublicStations);
}

// The list projection intentionally avoids map, pricing and address formatting.
export function stationSummary(row: StationRow, todayIst: string, revAgg?: {reviewCount: number; avgRating: number | null}) {
  const pesoValid = licenceCurrent(row, todayIst);
  const bookingConsent = row.booking_consent || 'LISTED_ONLY';
  const canBookOnline =
    row.onboarding_status === 'PARTNER_ACTIVE' &&
    pesoValid && !closureReported(row) && row.platform_enabled !== 0 && row.has_schedule !== 0 &&
    row.id !== 'hsr-primary' && bookingConsent === 'BOOKING_ENABLED';

  const feeRefundPolicy: FeeRefundPolicy | null =
    row.fee_refund_policy === 'NON_REFUNDABLE_NO_SHOW' || row.fee_refund_policy === 'FREE_12H_CANCEL'
      ? row.fee_refund_policy
      : null;


  const reviewCount = revAgg ? revAgg.reviewCount : Number(row.review_count ?? 0);
  const avgRating =
    reviewCount > 0 ? (revAgg ? revAgg.avgRating : row.avg_rating != null ? Number(row.avg_rating) : null) : null;


  return {
    id: row.id,
    name: row.name,
    pesoValid,
    closureReported: closureReported(row),
    district: row.district,
    cityOrHub: row.city_or_hub,
    supportsCars: Number(row.supports_cars ?? 1) === 1,
    supportsHeavyTrucks: Number(row.supports_heavy_trucks_buses ?? 0) === 1,
    feeRefundPolicy,
    ...(row.fee_basis ? { feeBasis: row.fee_basis } : {}),
    carPlatformFeeInr: row.fee_model !== 'CUSTOMER_PLATFORM_FEE' ? 0 : Number(row.default_car_platform_fee_inr ?? 0),
    truckPlatformFeeInr: row.fee_model !== 'CUSTOMER_PLATFORM_FEE' ? 0 : Number(row.default_truck_flat_platform_fee_inr ?? 0),
    isSponsored: Number(row.is_sponsored ?? 0) === 1,
    bookingConsent,
    canBookOnline,
    avgRating,
    reviewCount,
  };
}

export function comparePublicStations(a: ReturnType<typeof stationSummary>, b: ReturnType<typeof stationSummary>) {
    if (a.closureReported !== b.closureReported) return Number(a.closureReported) - Number(b.closureReported);
    if (a.pesoValid !== b.pesoValid) return Number(b.pesoValid) - Number(a.pesoValid);
    const rank = stationRank(a.district) - stationRank(b.district);
    if (rank) return rank;
    if (a.canBookOnline !== b.canBookOnline) return Number(b.canBookOnline) - Number(a.canBookOnline);
    if ('priceVisibility' in a && 'priceVisibility' in b) {
      const priority = Number(b.priceVisibility === 'CONFIRMED') - Number(a.priceVisibility === 'CONFIRMED');
      if (priority) return priority;
    }
    if (a.isSponsored !== b.isSponsored) return Number(b.isSponsored) - Number(a.isSponsored);
    const ratingDiff = (b.avgRating ?? 0) - (a.avgRating ?? 0);
    if (ratingDiff !== 0) return ratingDiff;
    return a.name.localeCompare(b.name);
}

// The public projection always omits direct contacts. Only the dedicated page passes
// its additional contact information to the server-rendered station view.
export function projectStation(
  row: StationRow, todayIst: string,
  { revAgg, approvedPriceReport, nextSlotLabel = null }: {
    revAgg?: { reviewCount: number; avgRating: number | null };
    approvedPriceReport?: ApprovedPriceReportRow;
    nextSlotLabel?: string | null;
  } = {}
): PublicStationItem {
  const summary = stationSummary(row, todayIst, revAgg);
  const projectedPricing = projectPublicStationPricing(row, false, todayIst);
  const pricingSummary = projectedPricing.pricingSummary;
  const carTariffInr = projectedPricing.carTariffInr;
  const truckTariffPerCylInr = projectedPricing.truckTariffPerCylInr;

  const pin=verifiedPin(row);
  const lat=pin?.lat??null, lng=pin?.lng??null;
  const directionsUrl = workshopDirections(row);
  const googleMapsUrl = directionsUrl;

  return {
    ...summary,
    legalEntityName: row.legal_entity_name || null,
    pesoLicense: row.peso_license_no || null,
    pesoValidUntil: row.peso_valid_until || null,
    gstin: row.gstin || null,
    msmeUdyamNo: row.msme_udyam_no || null,
    state: row.state || '',
    addressLine: workshopAddress(row),
    registeredAddress: publicCopy(row.address_line) || '',
    mapsEmbedUrl: mapEmbed(row.maps_embed_url),
    pincode: row.pincode || '',
    latitude: lat,
    longitude: lng,
    googleMapsUrl,
    directionsUrl,
    contactPhone: null,
    whatsappPhone: null,
    maxCylinderLengthMm:
      row.max_cylinder_length_mm != null ? Number(row.max_cylinder_length_mm) : null,
    carTariffInr,
    truckTariffPerCylInr,
    pricingDisplayMode: projectedPricing.legacyPricingDisplayMode,
    priceVisibility: projectedPricing.priceVisibility,
    priceDisplayMode: projectedPricing.priceDisplayMode,
    carBaseInr: projectedPricing.carBaseInr,
    carGstMode: projectedPricing.carGstMode,
    carExactTotalInr: projectedPricing.carExactTotalInr,
    truckBaseInr: projectedPricing.truckBaseInr,
    truckGstMode: projectedPricing.truckGstMode,
    truckExactTotalInr: projectedPricing.truckExactTotalInr,
    busBaseInr: projectedPricing.busBaseInr,
    busGstMode: projectedPricing.busGstMode,
    busExactTotalInr: projectedPricing.busExactTotalInr,
    pricingSummary,
    isOwnedByHsr: Number(row.is_owned_by_hsr ?? 0) === 1,
    onboardingStatus: row.onboarding_status,
    operatingHoursNotes: publicCopy(row.operating_hours_notes),
    nextSlotLabel: summary.canBookOnline ? nextSlotLabel : null,
    directoryRefCode: row.directory_ref_code || null,
    corridorZone: row.corridor_zone || null,
    tradeAliases: publicCopy(row.trade_aliases),
    pesoDocNo: row.peso_doc_no || null,
    pesoRegistryVintage: row.peso_registry_vintage || null,
    verificationBadge: publicVerificationBadge(row.verification_badge, summary.pesoValid),
    operationalAlert: null,
    highwayLandmark: publicCopy(row.highway_landmark),
    registeredOrBookingOffice: null,
    officePlantSeparated: Number(row.office_plant_separated ?? 0) === 1,
    plusCode: row.plus_code || null,
    geocodeStatus: row.geocode_status || 'PENDING_VERIFICATION',
    phoneSecondary: null,
    websiteUrl: row.website_url || null,
    carPriceInrMin: projectedPricing.carPriceInrMin,
    carPriceInrMax: projectedPricing.carPriceInrMax,
    carPriceBasis: projectedPricing.carPriceBasis,
    commercialPriceNote: projectedPricing.commercialPriceNote,
    turnaroundTimeNote: null,
    bookingWorkflowNote: null,
    lastVerifiedDate: row.last_verified_date || null,
    partnerBookingMode: row.partner_booking_mode || 'NONE',
    approvedPriceReport: !closureReported(row) && approvedPriceReport
      ? {
          reportedPriceInr: Number(approvedPriceReport.reported_price_inr),
          vehicleClass: approvedPriceReport.vehicle_class,
          includesPlateCert: Number(approvedPriceReport.includes_plate_cert) === 1,
          createdAt: approvedPriceReport.created_at,
        }
      : null,
    searchText: stationSearchText(row),
  };
}
