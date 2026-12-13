import type { APIRoute } from 'astro';
import { addDays } from '../../../lib/booking-wizard-helpers';
import { getDb, queryAll } from '../../../lib/db';
import { todayInIndia } from '../../../lib/expiry';
import {
  resolveStationPricingSummary,
  type FeeRefundPolicy,
  type GstMode,
  type PriceDisplayMode,
  type PriceVisibility,
  type StationPricingSummary,
} from '../../../lib/station-pricing';
import { formatAreaDistrictLabel, safeQueryAll } from '../../../lib/stations-public';
import { errorResponse, jsonResponse } from '../../../lib/utils';

interface StationRecord {
  id: string;
  station_name: string;
  legal_entity_name: string | null;
  is_hsr_flagship: number;
  is_sponsored: number;
  peso_approval_no: string;
  peso_doc_no: string;
  peso_valid_until: string | null;
  peso_valid: boolean;
  gstin: string | null;
  msme_udyam_no: string | null;
  state: string;
  district: string;
  city_or_hub: string;
  address_line: string;
  landmark: string;
  pincode: string;
  lat: number | null;
  lng: number | null;
  car_price_inr: number | null;
  car_station_tariff_inr: number | null;
  truck_price_inr: number | null;
  truck_station_tariff_per_cyl_inr: number | null;
  fee_model: string;
  pricing_display_mode: string;
  price_visibility: PriceVisibility;
  price_display_mode: PriceDisplayMode;
  car_base_inr: number | null;
  car_gst_mode: GstMode;
  car_exact_total_inr: number | null;
  truck_base_inr: number | null;
  truck_gst_mode: GstMode;
  truck_exact_total_inr: number | null;
  bus_base_inr: number | null;
  bus_gst_mode: GstMode;
  bus_exact_total_inr: number | null;
  pricing_summary: StationPricingSummary;
  fee_refund_policy: FeeRefundPolicy | null;
  directions_url: string | null;
  area_district_label: string;
  pricing_label: string;
  price_transparency_note: string;
  platform_fee_inr: number;
  car_platform_fee_inr: number;
  truck_platform_fee_inr: number;
  accepts_maruti_eeco: number;
  supports_heavy_trucks: number;
  max_cylinder_length_mm: number | null;
  booking_consent: string;
  onboarding_status: string;
  can_book_online: boolean;
  next_available_date: string | null;
  next_slot_label: string | null;
  contact_phone_e164: string | null;
  whatsapp_phone_e164: string | null;
  google_maps_url: string | null;
  operating_hours_notes: string | null;
  avg_rating: number | null;
  review_count: number;
  booking_mode_summary: string;
  refund_policy_summary: string;
  deduplication_and_audit_note: string;
  license_verification_badge: string;
}

const HUBS: Record<string, { lat: number; lng: number; label: string }> = {
  'gurugram-rewari': { lat: 28.3245, lng: 76.782, label: 'Pataudi / Rewari–Pataudi Highway Corridor' },
  gurugram: { lat: 28.4595, lng: 77.0266, label: 'Gurugram City (Rajiv Chowk / Sohna Rd)' },
  manesar: { lat: 28.3537, lng: 76.9388, label: 'IMT Manesar / Bilaspur Chowk (NH-48)' },
  dharuhera: { lat: 28.2054, lng: 76.7946, label: 'Dharuhera / Bhiwadi Bypass (NH-48)' },
  rewari: { lat: 28.192, lng: 76.6186, label: 'Rewari City / Mahendergarh Rd / Sec-1' },
  bawal: { lat: 28.0786, lng: 76.5936, label: 'Bawal Industrial Area (NH-48)' },
  bhiwadi: { lat: 28.2084, lng: 76.845, label: 'Bhiwadi Industrial Area' },
  bahadurgarh: { lat: 28.6924, lng: 76.924, label: 'Bahadurgarh / Jhajjar' },
  faridabad: { lat: 28.4089, lng: 77.3178, label: 'Faridabad / Ballabhgarh' },
};

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

interface QuotaItem {
  station_id: string;
  day_of_week: number;
  slot_code: string;
  slot_start_time: string;
  slot_end_time: string;
  vehicle_class: string;
  max_vehicles: number;
  max_cylinders: number;
}

interface OverrideItem {
  station_id: string;
  slot_date: string;
  slot_code: string;
  is_closed: number;
  override_max_vehicles: number | null;
  override_max_cylinders: number | null;
}

interface AllocationItem {
  station_id: string;
  slot_date: string;
  slot_code: string;
  booked_vehicles: number;
  booked_cylinders: number;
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

function resolveNextAvailability(
  stationId: string,
  quotas: QuotaItem[] | undefined,
  overrideMap: Map<string, OverrideItem>,
  allocMap: Map<string, AllocationItem>,
  todayIst: string,
  nowTime: string,
  vehicleFilter: string
): { nextAvailableDate: string | null; nextSlotLabel: string | null } {
  if (!quotas || quotas.length === 0) {
    return { nextAvailableDate: null, nextSlotLabel: null };
  }

  for (let offset = 0; offset < 14; offset++) {
    const dateStr = addDays(todayIst, offset);
    const dow = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
    const dayClosed = overrideMap.get(`${stationId}|${dateStr}|__ALL__`);
    if (dayClosed && Number(dayClosed.is_closed) === 1) continue;

    const matchingQuotas = quotas.filter((q) => {
      if (Number(q.day_of_week) !== dow) return false;
      if (offset === 0 && q.slot_start_time <= nowTime) return false;
      if (vehicleFilter === 'TRUCK_BUS') {
        return q.vehicle_class === 'TRUCK_BUS' || q.vehicle_class === 'ANY';
      }
      if (vehicleFilter === 'CAR' || vehicleFilter === 'EECO') {
        return q.vehicle_class === 'CAR' || q.vehicle_class === 'ANY';
      }
      return true;
    });

    for (const q of matchingQuotas) {
      const ov = overrideMap.get(`${stationId}|${dateStr}|${q.slot_code}`);
      if (ov && Number(ov.is_closed) === 1) continue;
      const maxVehicles = Number(ov?.override_max_vehicles ?? q.max_vehicles);
      const maxCylinders = Number(ov?.override_max_cylinders ?? q.max_cylinders);
      const alloc = allocMap.get(`${stationId}|${dateStr}|${q.slot_code}`);
      const remVehicles = maxVehicles - Number(alloc?.booked_vehicles ?? 0);
      const remCylinders = maxCylinders - Number(alloc?.booked_cylinders ?? 0);
      if (remVehicles > 0 && remCylinders > 0) {
        const prefix = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : SHORT_DAYS[dow];
        return {
          nextAvailableDate: dateStr,
          nextSlotLabel: `${prefix}, ${q.slot_start_time}–${q.slot_end_time}`,
        };
      }
    }
  }

  return { nextAvailableDate: null, nextSlotLabel: null };
}

const FEEDER_WARNINGS = [
  {
    business_name: 'Unregistered Roadside Retrofit Garages',
    claimed_location: 'Highway Bypasses & Unlisted Workshops',
    consumer_risk_explanation: 'Garages without an active PESO Form GCT hydrotesting plant often outsource cylinder transport for a markup and add 24–48 hours of vehicle downtime.',
  },
  {
    business_name: 'Unverified Compliance Plates Without Form C',
    claimed_location: 'Verify Always via online.peso.gov.in',
    consumer_risk_explanation: 'Ensure every tested cylinder receives an official PESO Form C / digital endorsement traceable to an active Form GCT plant license.',
  },
];

// Approximate straight-line Haversine * 1.28 curvature estimate — NOT actual road routing or live drive time.
function calculateApproxDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 1.28 * 10) / 10;
}

export const GET: APIRoute = async ({ request, url, locals }) => {
  const hubParam = (url.searchParams.get('hub') || 'gurugram-rewari').trim().toLowerCase();
  const stateParam = (url.searchParams.get('state') || '').trim();
  const districtParam = (url.searchParams.get('district') || '').trim();
  const areaParam = (url.searchParams.get('area') || '').trim().toLowerCase();
  const qParam = (url.searchParams.get('q') || '').trim();
  const rawVehicle = (url.searchParams.get('vehicle') || 'ALL').trim().toUpperCase();
  const vehicleFilter = rawVehicle === 'TRUCK' ? 'TRUCK_BUS' : rawVehicle;
  const sortParam = (url.searchParams.get('sort') || '').trim().toLowerCase();
  const bookableOnly =
    url.searchParams.get('bookableOnly') === '1' ||
    url.searchParams.get('bookableOnly') === 'true' ||
    vehicleFilter === 'BOOKABLE';
  const pageRaw = Number.parseInt(url.searchParams.get('page') || '1', 10);
  const limitRaw = Number.parseInt(url.searchParams.get('limit') || '20', 10);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
  const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(limitRaw, 50) : 20;

  const latParam = url.searchParams.get('lat');
  const lngParam = url.searchParams.get('lng');
  const todayIst = todayInIndia();
  const endDate14 = addDays(todayIst, 13);
  const nowTime = currentTimeInIndiaHHMM();

  let liveStations: StationRecord[] = [];
  let states: string[] = [];
  let districtsByState: Record<string, string[]> = {};

  try {
    const db = getDb({ locals } as any);

    const whereClauses: string[] = [`onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')`];
    const bindParams: unknown[] = [];

    if (stateParam) {
      whereClauses.push(`LOWER(state) = LOWER(?)`);
      bindParams.push(stateParam);
    }
    if (districtParam) {
      whereClauses.push(
        `(LOWER(district) = LOWER(?) OR LOWER(city_or_hub) LIKE LOWER(?) OR LOWER(address_line) LIKE LOWER(?))`
      );
      bindParams.push(districtParam, `%${districtParam}%`, `%${districtParam}%`);
    }
    if (vehicleFilter === 'EECO' || vehicleFilter === 'CAR') {
      whereClauses.push(`supports_cars = 1`);
    } else if (vehicleFilter === 'TRUCK_BUS') {
      whereClauses.push(`supports_heavy_trucks_buses = 1`);
    }
    if (areaParam && areaParam !== 'all' && areaParam !== 'ncr') {
      const areaLike = `%${areaParam}%`;
      whereClauses.push(
        `(LOWER(city_or_hub) LIKE ? OR LOWER(district) LIKE ? OR LOWER(state) LIKE ? OR LOWER(address_line) LIKE ? OR LOWER(COALESCE(corridor_zone, '')) LIKE ? OR LOWER(COALESCE(trade_aliases, '')) LIKE ?)`
      );
      bindParams.push(areaLike, areaLike, areaLike, areaLike, areaLike, areaLike);
    }
    if (qParam) {
      const tokens = qParam.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
      for (const token of tokens) {
        const likeTerm = `%${token}%`;
        whereClauses.push(
          `(LOWER(name) LIKE ? OR LOWER(city_or_hub) LIKE ? OR LOWER(district) LIKE ? OR LOWER(state) LIKE ? OR LOWER(address_line) LIKE ? OR LOWER(COALESCE(trade_aliases, '')) LIKE ? OR LOWER(COALESCE(corridor_zone, '')) LIKE ? OR LOWER(COALESCE(peso_license_no, '')) LIKE ? OR LOWER(COALESCE(peso_doc_no, '')) LIKE ?)`
        );
        bindParams.push(
          likeTerm,
          likeTerm,
          likeTerm,
          likeTerm,
          likeTerm,
          likeTerm,
          likeTerm,
          likeTerm,
          likeTerm
        );
      }
    }

    const [facetRows, dbRows, quotaRows, overrideRows, allocRows, approvedReportRows] = await Promise.all([
      queryAll<{ state: string | null; district: string | null }>(
        db,
        `SELECT DISTINCT state, district
         FROM stations
         WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
         ORDER BY state ASC, district ASC`
      ),
      queryAll<any>(
        db,
        `SELECT id, name, legal_entity_name, peso_license_no, peso_doc_no, peso_valid_until,
                gstin, msme_udyam_no, state, district, city_or_hub, address_line, pincode,
                corridor_zone, highway_landmark, trade_aliases, verification_badge,
                partner_booking_mode, office_plant_separated, registered_or_booking_office,
                operational_alert, car_price_inr_min, car_price_inr_max, last_verified_date,
                latitude, longitude, car_station_tariff_inr, truck_station_tariff_per_cyl_inr,
                fee_model, pricing_display_mode, default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
                price_visibility, price_display_mode,
                car_base_inr, car_gst_mode, car_exact_total_inr,
                truck_base_inr, truck_gst_mode, truck_exact_total_inr,
                bus_base_inr, bus_gst_mode, bus_exact_total_inr,
                fee_refund_policy,
                supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm,
                onboarding_status, booking_consent, contact_phone_e164, whatsapp_phone_e164,
                google_maps_url, operating_hours_notes, is_owned_by_hsr, is_sponsored,
                avg_rating, review_count
         FROM stations
         WHERE ${whereClauses.join(' AND ')}
         ORDER BY CASE WHEN onboarding_status = 'PARTNER_ACTIVE' THEN 0 ELSE 1 END ASC,
                  is_sponsored DESC,
                  avg_rating DESC,
                  name ASC`,
        bindParams
      ),
      safeQueryAll<QuotaItem>(
        db,
        `SELECT station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
                vehicle_class, max_vehicles, max_cylinders
         FROM station_weekday_quotas
         WHERE is_enabled = 1
         ORDER BY day_of_week ASC, slot_start_time ASC`
      ),
      safeQueryAll<OverrideItem>(
        db,
        `SELECT station_id, slot_date, slot_code, is_closed,
                override_max_vehicles, override_max_cylinders
         FROM station_date_overrides
         WHERE slot_date >= ? AND slot_date <= ?`,
        [todayIst, endDate14]
      ),
      safeQueryAll<AllocationItem>(
        db,
        `SELECT station_id, slot_date, slot_code, booked_vehicles, booked_cylinders
         FROM station_slot_allocations
         WHERE slot_date >= ? AND slot_date <= ?`,
        [todayIst, endDate14]
      ),
      safeQueryAll<{
        station_id: string;
        reported_price_inr: number;
        includes_plate_cert: number | null;
        created_at: string;
      }>(
        db,
        `SELECT station_id, reported_price_inr, includes_plate_cert, created_at
         FROM station_price_reports
         WHERE status = 'APPROVED'
         ORDER BY created_at DESC`
      ),
    ]);

    const stateSet = new Set<string>();
    const districtMap = new Map<string, Set<string>>();
    for (const f of facetRows) {
      const stName = (f.state || 'Haryana').trim();
      const distName = (f.district || '').trim();
      if (!stName) continue;
      stateSet.add(stName);
      if (distName) {
        if (!districtMap.has(stName)) districtMap.set(stName, new Set());
        districtMap.get(stName)!.add(distName);
      }
    }
    states = Array.from(stateSet).sort((a, b) => a.localeCompare(b));
    districtsByState = Object.fromEntries(
      Array.from(districtMap.entries()).map(([k, v]) => [k, Array.from(v).sort((a, b) => a.localeCompare(b))])
    );

    const quotasByStation = new Map<string, QuotaItem[]>();
    for (const q of quotaRows) {
      const list = quotasByStation.get(q.station_id);
      if (list) list.push(q);
      else quotasByStation.set(q.station_id, [q]);
    }
    const overrideMap = new Map<string, OverrideItem>();
    for (const ov of overrideRows) {
      overrideMap.set(`${ov.station_id}|${ov.slot_date}|${ov.slot_code}`, ov);
    }
    const allocMap = new Map<string, AllocationItem>();
    for (const al of allocRows) {
      allocMap.set(`${al.station_id}|${al.slot_date}|${al.slot_code}`, al);
    }
    const approvedReportMap = new Map<string, { reported_price_inr: number; includes_plate_cert: boolean | null; created_at: string }>();
    for (const rep of approvedReportRows) {
      if (!approvedReportMap.has(rep.station_id)) {
        approvedReportMap.set(rep.station_id, {
          reported_price_inr: Number(rep.reported_price_inr),
          includes_plate_cert: rep.includes_plate_cert == null ? null : Number(rep.includes_plate_cert) === 1,
          created_at: rep.created_at,
        });
      }
    }

    liveStations = dbRows.map((row) => {
      const pesoValid = Boolean(row.peso_license_no && row.peso_valid_until && String(row.peso_valid_until) >= todayIst);
      const bookingConsent = row.booking_consent || 'LISTED_ONLY';
      const canBookOnline =
        row.onboarding_status === 'PARTNER_ACTIVE' &&
        pesoValid &&
        bookingConsent !== 'LISTED_ONLY';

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

      const pricingMode =
        row.pricing_display_mode === 'CALL_FOR_PRICE' || !row.car_station_tariff_inr
          ? 'CALL_FOR_PRICE'
          : 'FIXED';
      const carPrice =
        pricingSummary.classes.CAR.exactTotalInr ??
        (pricingMode === 'FIXED' ? Number(row.car_station_tariff_inr) : null);
      const truckPrice =
        pricingSummary.classes.TRUCK.exactTotalInr ??
        (pricingMode === 'FIXED' &&
        row.truck_station_tariff_per_cyl_inr != null &&
        Number(row.truck_station_tariff_per_cyl_inr) > 0
          ? Number(row.truck_station_tariff_per_cyl_inr)
          : null);
      const lat = row.latitude != null && !Number.isNaN(Number(row.latitude)) ? Number(row.latitude) : null;
      const lng = row.longitude != null && !Number.isNaN(Number(row.longitude)) ? Number(row.longitude) : null;
      const directionsUrl =
        lat != null && lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}` : null;

      const carPlatformFeeInr = Number(row.default_car_platform_fee_inr ?? 0);
      const truckPlatformFeeInr = Number(row.default_truck_flat_platform_fee_inr ?? 0);
      const platformFeeInr = vehicleFilter === 'TRUCK_BUS' ? truckPlatformFeeInr : carPlatformFeeInr;

      const availability = canBookOnline
        ? resolveNextAvailability(
            row.id,
            quotasByStation.get(row.id),
            overrideMap,
            allocMap,
            todayIst,
            nowTime,
            vehicleFilter
          )
        : { nextAvailableDate: null, nextSlotLabel: null };

      const reviewCount = Number(row.review_count ?? 0);
      const avgRating = reviewCount > 0 && row.avg_rating != null ? Number(row.avg_rating) : null;

      return {
        id: row.id,
        station_name: row.name,
        legal_entity_name: row.legal_entity_name || null,
        is_hsr_flagship: Number(row.is_owned_by_hsr ?? 0),
        is_sponsored: Number(row.is_sponsored ?? 0),
        peso_approval_no: row.peso_license_no || 'PENDING_VERIFICATION',
        peso_doc_no: row.peso_doc_no || 'FORM-GCT',
        peso_valid_until: row.peso_valid_until || null,
        peso_valid: pesoValid,
        gstin: row.gstin || null,
        msme_udyam_no: row.msme_udyam_no || null,
        state: row.state || 'Haryana',
        district: row.district,
        city_or_hub: row.city_or_hub,
        address_line: row.address_line,
        landmark: row.highway_landmark || `${row.city_or_hub}, ${row.district}`,
        highway_landmark: row.highway_landmark || null,
        corridor_zone: row.corridor_zone || null,
        trade_aliases: row.trade_aliases || null,
        verification_badge: row.verification_badge || null,
        partner_booking_mode: row.partner_booking_mode || null,
        office_plant_separated: Number(row.office_plant_separated ?? 0) === 1,
        registered_or_booking_office: row.registered_or_booking_office || null,
        operational_alert: row.operational_alert || null,
        car_price_inr_min: row.car_price_inr_min != null ? Number(row.car_price_inr_min) : null,
        car_price_inr_max: row.car_price_inr_max != null ? Number(row.car_price_inr_max) : null,
        last_verified_date: row.last_verified_date || null,
        approved_price_report: approvedReportMap.get(row.id) ?? null,
        pincode: row.pincode || '',
        lat,
        lng,
        car_price_inr: carPrice,
        car_station_tariff_inr: carPrice,
        truck_price_inr: truckPrice,
        truck_station_tariff_per_cyl_inr: truckPrice,
        fee_model: row.fee_model || 'CUSTOMER_PLATFORM_FEE',
        pricing_display_mode: pricingMode,
        price_visibility: pricingSummary.priceVisibility,
        price_display_mode: pricingSummary.priceDisplayMode,
        car_base_inr: pricingSummary.classes.CAR.baseInr,
        car_gst_mode: pricingSummary.classes.CAR.gstMode,
        car_exact_total_inr: pricingSummary.classes.CAR.exactTotalInr,
        truck_base_inr: pricingSummary.classes.TRUCK.baseInr,
        truck_gst_mode: pricingSummary.classes.TRUCK.gstMode,
        truck_exact_total_inr: pricingSummary.classes.TRUCK.exactTotalInr,
        bus_base_inr: pricingSummary.classes.BUS.baseInr,
        bus_gst_mode: pricingSummary.classes.BUS.gstMode,
        bus_exact_total_inr: pricingSummary.classes.BUS.exactTotalInr,
        pricing_summary: pricingSummary,
        fee_refund_policy:
          row.fee_refund_policy === 'NON_REFUNDABLE_NO_SHOW' || row.fee_refund_policy === 'FREE_12H_CANCEL'
            ? row.fee_refund_policy
            : null,
        directions_url: directionsUrl,
        area_district_label: formatAreaDistrictLabel(row.city_or_hub, row.district, row.state),
        pricing_label: pricingSummary.classes.CAR.primaryLabel,
        price_transparency_note: 'Station gate tariff shown separately from any platform booking fee',
        platform_fee_inr: platformFeeInr,
        car_platform_fee_inr: carPlatformFeeInr,
        truck_platform_fee_inr: truckPlatformFeeInr,
        accepts_maruti_eeco: Number(row.supports_cars ?? 1),
        supports_heavy_trucks: Number(row.supports_heavy_trucks_buses ?? 0),
        max_cylinder_length_mm: row.max_cylinder_length_mm != null ? Number(row.max_cylinder_length_mm) : null,
        booking_consent: bookingConsent,
        onboarding_status: row.onboarding_status,
        can_book_online: canBookOnline,
        next_available_date: availability.nextAvailableDate,
        next_slot_label: availability.nextSlotLabel,
        contact_phone_e164: row.contact_phone_e164 || null,
        whatsapp_phone_e164: row.whatsapp_phone_e164 || null,
        google_maps_url: row.google_maps_url || null,
        operating_hours_notes: row.operating_hours_notes || null,
        avg_rating: avgRating,
        review_count: reviewCount,
        booking_mode_summary: canBookOnline ? 'Online slot booking enabled' : 'Verified station · Call or WhatsApp',
        refund_policy_summary: '12-hour free cancellation; full refund if station cancels',
        deduplication_and_audit_note: row.peso_valid_until ? `PESO License Valid Until ${row.peso_valid_until}` : 'PESO verification in progress',
        license_verification_badge: row.onboarding_status,
      };
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/D1 binding DB is missing/i.test(msg)) {
      console.error('[search-cng] D1 binding unavailable:', err);
      return errorResponse('Station search database unavailable', 503, 'DB_UNAVAILABLE');
    }
    console.error('[search-cng] D1 query failed:', err);
    return errorResponse('Unable to load testing stations right now', 500, 'DB_ERROR');
  }

  let originLat: number;
  let originLng: number;
  let originLabel: string;

  if (latParam && lngParam && !isNaN(Number(latParam)) && !isNaN(Number(lngParam))) {
    originLat = Number(latParam);
    originLng = Number(lngParam);
    originLabel = 'Your Current GPS Location';
  } else {
    const hub = HUBS[hubParam] || HUBS['gurugram-rewari'];
    originLat = hub.lat;
    originLng = hub.lng;
    originLabel = hub.label;
  }

  const filtered = liveStations.filter((s) => {
    if (bookableOnly && !s.can_book_online) return false;
    if ((vehicleFilter === 'EECO' || vehicleFilter === 'CAR') && s.accepts_maruti_eeco !== 1) return false;
    if (vehicleFilter === 'TRUCK_BUS' && s.supports_heavy_trucks !== 1) return false;
    return true;
  });

  const enriched = filtered.map((st) => {
    const approxDistanceKm =
      st.lat != null && st.lng != null
        ? calculateApproxDistanceKm(originLat, originLng, st.lat, st.lng)
        : null;
    return {
      ...st,
      approxDistanceKm,
    };
  });

  enriched.sort((a, b) => {
    if (sortParam === 'price') {
      const pa = a.car_price_inr ?? Number.MAX_SAFE_INTEGER;
      const pb = b.car_price_inr ?? Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      if (a.can_book_online !== b.can_book_online) return a.can_book_online ? -1 : 1;
    } else if (sortParam === 'next_available') {
      const da = a.next_available_date ?? '9999-12-31';
      const dbDate = b.next_available_date ?? '9999-12-31';
      if (da !== dbDate) return da.localeCompare(dbDate);
      if (a.can_book_online !== b.can_book_online) return a.can_book_online ? -1 : 1;
    } else if (sortParam === 'distance') {
      if (a.approxDistanceKm == null && b.approxDistanceKm != null) return 1;
      if (a.approxDistanceKm != null && b.approxDistanceKm == null) return -1;
      if (a.approxDistanceKm != null && b.approxDistanceKm != null && a.approxDistanceKm !== b.approxDistanceKm) {
        return a.approxDistanceKm - b.approxDistanceKm;
      }
      if (a.can_book_online !== b.can_book_online) return a.can_book_online ? -1 : 1;
    } else {
      if (a.can_book_online !== b.can_book_online) return a.can_book_online ? -1 : 1;
      if (a.is_sponsored !== b.is_sponsored) return b.is_sponsored - a.is_sponsored;
    }

    if (a.approxDistanceKm == null && b.approxDistanceKm == null) {
      return a.station_name.localeCompare(b.station_name);
    }
    if (a.approxDistanceKm == null) return 1;
    if (b.approxDistanceKm == null) return -1;
    return a.approxDistanceKm - b.approxDistanceKm;
  });

  const total = enriched.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  const safePage = totalPages > 0 ? Math.min(page, totalPages) : 1;
  const startIdx = (safePage - 1) * limit;
  const pagedStations = enriched.slice(startIdx, startIdx + limit);

  return jsonResponse(
    {
      origin: {
        lat: originLat,
        lng: originLng,
        label: originLabel,
      },
      filter: {
        hub: hubParam,
        state: stateParam || null,
        district: districtParam || null,
        area: areaParam || null,
        q: qParam || null,
        vehicle: vehicleFilter,
        sort: sortParam || 'default',
        bookableOnly,
      },
      distanceDisclaimer: 'Distances shown are approximate estimates, not live road routing.',
      pagination: {
        page: safePage,
        limit,
        total,
        totalPages,
      },
      facets: {
        states,
        districtsByState,
      },
      stations: pagedStations,
      feederWarnings: FEEDER_WARNINGS,
    },
    200,
    !request || request.method === 'GET'
      ? { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300' }
      : { 'Cache-Control': 'no-store' }
  );
};
