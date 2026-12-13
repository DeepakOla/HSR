import { addDays } from './booking-wizard-helpers';
import { todayInIndia } from './expiry';
import { queryAll } from './db';
import {
  resolveStationPricingSummary,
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
  gstin: string | null;
  msmeUdyamNo: string | null;
  state: string;
  district: string;
  cityOrHub: string;
  addressLine: string;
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
  carPriceBasis: 'QUOTED_VERIFIED' | 'CORRIDOR_BENCHMARK' | null;
  commercialPriceNote: string | null;
  vehicleScopeJson: string | null;
  turnaroundTimeNote: string | null;
  bookingWorkflowNote: string | null;
  publicRatingSummary: string | null;
  lastVerifiedDate: string | null;
  partnerBookingMode: 'NONE' | 'QUOTA_SLOTS' | 'FULL_CRM';
  approvedPriceReport: {
    reportedPriceInr: number;
    vehicleClass: string;
    includesPlateCert: boolean;
    createdAt: string;
  } | null;
}

interface StationRow {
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
  public_rating_summary?: string | null;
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

function currentTimeInIndiaHHMM(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.hour}:${map.minute}`;
}

function resolveNextSlotLabel(
  stationId: string,
  quotas: QuotaRow[] | undefined,
  overrideMap: Map<string, OverrideRow>,
  allocMap: Map<string, AllocationRow>,
  todayIst: string,
  nowTime: string
): string | null {
  if (!quotas || quotas.length === 0) return null;

  for (let offset = 0; offset < 14; offset++) {
    const slotDate = addDays(todayIst, offset);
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

      const maxVehicles = Number(
        slotOverride?.override_max_vehicles ?? allOverride?.override_max_vehicles ?? q.max_vehicles
      );
      const maxCylinders = Number(
        slotOverride?.override_max_cylinders ?? allOverride?.override_max_cylinders ?? q.max_cylinders
      );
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

export async function fetchPublicStations(
  db: D1Database,
  _settings?: Partial<BusinessSettings> | null
): Promise<PublicStationItem[]> {
  const todayIst = todayInIndia();
  const endDate14 = addDays(todayIst, 13);
  const nowTime = currentTimeInIndiaHHMM();

  let stationRows: StationRow[];
  try {
    stationRows = await queryAll<StationRow>(
      db,
      `SELECT id, name, legal_entity_name, peso_license_no, peso_valid_until,
              gstin, msme_udyam_no, state, district, city_or_hub, address_line, pincode,
              latitude, longitude, contact_phone_e164, whatsapp_phone_e164,
              supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm,
              car_station_tariff_inr, truck_station_tariff_per_cyl_inr, pricing_display_mode,
              default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
              is_sponsored, is_owned_by_hsr, onboarding_status, booking_consent,
              google_maps_url, operating_hours_notes, avg_rating, review_count,
              directory_ref_code, corridor_zone, trade_aliases, peso_doc_no,
              peso_registry_vintage, verification_badge, operational_alert,
              highway_landmark, registered_or_booking_office, office_plant_separated,
              plus_code, geocode_status, phone_secondary, website_url,
              car_price_inr_min, car_price_inr_max, car_price_basis,
              commercial_price_note, vehicle_scope_json, turnaround_time_note,
              booking_workflow_note, public_rating_summary, last_verified_date,
              partner_booking_mode,
              price_visibility, price_display_mode,
              car_base_inr, car_gst_mode, car_exact_total_inr,
              truck_base_inr, truck_gst_mode, truck_exact_total_inr,
              bus_base_inr, bus_gst_mode, bus_exact_total_inr,
              fee_refund_policy
       FROM stations
       WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
       ORDER BY CASE WHEN onboarding_status = 'PARTNER_ACTIVE' THEN 0 ELSE 1 END ASC,
                is_sponsored DESC,
                avg_rating DESC,
                name ASC`
    );
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    stationRows = await safeQueryAll<StationRow>(
      db,
      `SELECT id, name, legal_entity_name, peso_license_no, peso_valid_until,
              gstin, msme_udyam_no, state, district, city_or_hub, address_line, pincode,
              latitude, longitude, contact_phone_e164, whatsapp_phone_e164,
              supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm,
              car_station_tariff_inr, truck_station_tariff_per_cyl_inr, pricing_display_mode,
              default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
              is_sponsored, is_owned_by_hsr, onboarding_status, booking_consent,
              google_maps_url, operating_hours_notes, avg_rating, review_count
       FROM stations
       WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
       ORDER BY CASE WHEN onboarding_status = 'PARTNER_ACTIVE' THEN 0 ELSE 1 END ASC,
                is_sponsored DESC,
                avg_rating DESC,
                name ASC`
    );
  }

  const [quotaRows, overrideRows, allocRows, approvedPriceRows] = await Promise.all([
    safeQueryAll<QuotaRow>(
      db,
      `SELECT station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
              max_vehicles, max_cylinders
       FROM station_weekday_quotas
       WHERE is_enabled = 1
       ORDER BY day_of_week ASC, slot_start_time ASC`
    ),
    safeQueryAll<OverrideRow>(
      db,
      `SELECT station_id, slot_date, slot_code, is_closed,
              override_max_vehicles, override_max_cylinders
       FROM station_date_overrides
       WHERE slot_date >= ? AND slot_date <= ?`,
      [todayIst, endDate14]
    ),
    safeQueryAll<AllocationRow>(
      db,
      `SELECT station_id, slot_date, slot_code, booked_vehicles, booked_cylinders
       FROM station_slot_allocations
       WHERE slot_date >= ? AND slot_date <= ?`,
      [todayIst, endDate14]
    ),
    safeQueryAll<ApprovedPriceReportRow>(
      db,
      `SELECT station_id, reported_price_inr, vehicle_class, includes_plate_cert, created_at
       FROM station_price_reports
       WHERE status = 'APPROVED'
       ORDER BY created_at DESC`
    ),
  ]);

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

  const items: PublicStationItem[] = stationRows.map((row) => {
    const pesoValid = Boolean(
      row.peso_license_no && row.peso_valid_until && String(row.peso_valid_until) >= todayIst
    );
    const bookingConsent = row.booking_consent || 'LISTED_ONLY';
    const canBookOnline =
      row.onboarding_status === 'PARTNER_ACTIVE' &&
      pesoValid &&
      bookingConsent === 'BOOKING_ENABLED';

    const showPrice =
      row.pricing_display_mode !== 'CALL_FOR_PRICE' &&
      Number(row.car_station_tariff_inr) > 0;
    const carTariffInr = showPrice ? Number(row.car_station_tariff_inr) : null;
    const truckTariffPerCylInr =
      showPrice &&
      row.truck_station_tariff_per_cyl_inr != null &&
      Number(row.truck_station_tariff_per_cyl_inr) > 0
        ? Number(row.truck_station_tariff_per_cyl_inr)
        : null;

    const lat = row.latitude != null && !Number.isNaN(Number(row.latitude)) ? Number(row.latitude) : null;
    const lng = row.longitude != null && !Number.isNaN(Number(row.longitude)) ? Number(row.longitude) : null;
    const directionsUrl =
      lat != null && lng != null
        ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
        : null;
    const googleMapsUrl = row.google_maps_url || directionsUrl;

    const pricingSummary = resolveStationPricingSummary({
      priceVisibility: row.price_visibility,
      priceDisplayMode: row.price_display_mode,
      carBaseInr: row.car_base_inr != null ? Number(row.car_base_inr) : null,
      carGstMode: row.car_gst_mode,
      carExactTotalInr: row.car_exact_total_inr != null ? Number(row.car_exact_total_inr) : null,
      truckBaseInr: row.truck_base_inr != null ? Number(row.truck_base_inr) : null,
      truckGstMode: row.truck_gst_mode,
      truckExactTotalInr: row.truck_exact_total_inr != null ? Number(row.truck_exact_total_inr) : null,
      busBaseInr: row.bus_base_inr != null ? Number(row.bus_base_inr) : null,
      busGstMode: row.bus_gst_mode,
      busExactTotalInr: row.bus_exact_total_inr != null ? Number(row.bus_exact_total_inr) : null,
      legacyCarTariffInr: row.car_station_tariff_inr != null ? Number(row.car_station_tariff_inr) : null,
      legacyTruckTariffInr:
        row.truck_station_tariff_per_cyl_inr != null ? Number(row.truck_station_tariff_per_cyl_inr) : null,
      legacyPricingDisplayMode: row.pricing_display_mode,
    });
    const feeRefundPolicy =
      row.fee_refund_policy === 'NON_REFUNDABLE_NO_SHOW' || row.fee_refund_policy === 'FREE_12H_CANCEL'
        ? row.fee_refund_policy
        : null;

    const reviewCount = Number(row.review_count ?? 0);
    const avgRating = reviewCount > 0 && row.avg_rating != null ? Number(row.avg_rating) : null;
    const approvedPriceReport = approvedPriceMap.get(row.id);

    const nextSlotLabel = canBookOnline
      ? resolveNextSlotLabel(
          row.id,
          quotasByStation.get(row.id),
          overrideMap,
          allocMap,
          todayIst,
          nowTime
        )
      : null;

    return {
      id: row.id,
      name: row.name,
      legalEntityName: row.legal_entity_name || null,
      pesoLicense: row.peso_license_no || null,
      pesoValidUntil: row.peso_valid_until || null,
      pesoValid,
      gstin: row.gstin || null,
      msmeUdyamNo: row.msme_udyam_no || null,
      state: row.state || 'Haryana',
      district: row.district,
      cityOrHub: row.city_or_hub,
      addressLine: row.address_line,
      pincode: row.pincode || '',
      latitude: lat,
      longitude: lng,
      googleMapsUrl,
      directionsUrl,
      contactPhone: row.contact_phone_e164 || null,
      whatsappPhone: row.whatsapp_phone_e164 || null,
      supportsCars: Number(row.supports_cars ?? 1) === 1,
      supportsHeavyTrucks: Number(row.supports_heavy_trucks_buses ?? 0) === 1,
      maxCylinderLengthMm:
        row.max_cylinder_length_mm != null ? Number(row.max_cylinder_length_mm) : null,
      carTariffInr,
      truckTariffPerCylInr,
      pricingDisplayMode: showPrice ? 'FIXED' : 'CALL_FOR_PRICE',
      priceVisibility: pricingSummary.priceVisibility,
      priceDisplayMode: pricingSummary.priceDisplayMode,
      carBaseInr: pricingSummary.classes.CAR.baseInr,
      carGstMode: pricingSummary.classes.CAR.gstMode,
      carExactTotalInr: pricingSummary.classes.CAR.exactTotalInr,
      truckBaseInr: pricingSummary.classes.TRUCK.baseInr,
      truckGstMode: pricingSummary.classes.TRUCK.gstMode,
      truckExactTotalInr: pricingSummary.classes.TRUCK.exactTotalInr,
      busBaseInr: pricingSummary.classes.BUS.baseInr,
      busGstMode: pricingSummary.classes.BUS.gstMode,
      busExactTotalInr: pricingSummary.classes.BUS.exactTotalInr,
      pricingSummary,
      feeRefundPolicy,
      carPlatformFeeInr: Number(row.default_car_platform_fee_inr ?? 0),
      truckPlatformFeeInr: Number(row.default_truck_flat_platform_fee_inr ?? 0),
      isSponsored: Number(row.is_sponsored ?? 0) === 1,
      isOwnedByHsr: Number(row.is_owned_by_hsr ?? 0) === 1,
      onboardingStatus: row.onboarding_status,
      bookingConsent,
      canBookOnline,
      operatingHoursNotes: row.operating_hours_notes || null,
      nextSlotLabel,
      avgRating,
      reviewCount,
      directoryRefCode: row.directory_ref_code || null,
      corridorZone: row.corridor_zone || null,
      tradeAliases: row.trade_aliases || null,
      pesoDocNo: row.peso_doc_no || null,
      pesoRegistryVintage: row.peso_registry_vintage || null,
      verificationBadge: row.verification_badge || null,
      operationalAlert: row.operational_alert || null,
      highwayLandmark: row.highway_landmark || null,
      registeredOrBookingOffice: row.registered_or_booking_office || null,
      officePlantSeparated: Number(row.office_plant_separated ?? 0) === 1,
      plusCode: row.plus_code || null,
      geocodeStatus: row.geocode_status || 'PENDING_VERIFICATION',
      phoneSecondary: row.phone_secondary || null,
      websiteUrl: row.website_url || null,
      carPriceInrMin: row.car_price_inr_min != null ? Number(row.car_price_inr_min) : null,
      carPriceInrMax: row.car_price_inr_max != null ? Number(row.car_price_inr_max) : null,
      carPriceBasis: row.car_price_basis || null,
      commercialPriceNote: row.commercial_price_note || null,
      vehicleScopeJson: row.vehicle_scope_json || null,
      turnaroundTimeNote: row.turnaround_time_note || null,
      bookingWorkflowNote: row.booking_workflow_note || null,
      publicRatingSummary: row.public_rating_summary || null,
      lastVerifiedDate: row.last_verified_date || null,
      partnerBookingMode: row.partner_booking_mode || 'NONE',
      approvedPriceReport: approvedPriceReport
        ? {
            reportedPriceInr: Number(approvedPriceReport.reported_price_inr),
            vehicleClass: approvedPriceReport.vehicle_class,
            includesPlateCert: Number(approvedPriceReport.includes_plate_cert) === 1,
            createdAt: approvedPriceReport.created_at,
          }
        : null,
      searchText: [
        row.name,
        row.trade_aliases || '',
        row.corridor_zone || '',
        row.state || 'Haryana',
        row.district,
        row.city_or_hub,
        row.address_line,
        row.highway_landmark || '',
        row.peso_license_no || '',
        row.peso_doc_no || '',
      ]
        .join(' ')
        .toLowerCase(),
    };
  });

  items.sort((a, b) => {
    if (a.canBookOnline !== b.canBookOnline) return Number(b.canBookOnline) - Number(a.canBookOnline);
    if (a.isSponsored !== b.isSponsored) return Number(b.isSponsored) - Number(a.isSponsored);
    if (a.pesoValid !== b.pesoValid) return Number(b.pesoValid) - Number(a.pesoValid);
    const ratingDiff = (b.avgRating ?? 0) - (a.avgRating ?? 0);
    if (ratingDiff !== 0) return ratingDiff;
    return a.name.localeCompare(b.name);
  });

  return items;
}
