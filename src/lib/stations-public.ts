import { todayInIndia } from './expiry';
import { queryAll } from './db';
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
}

interface StationRow {
  id: string;
  name: string;
  legal_entity_name: string | null;
  peso_license_no: string | null;
  peso_valid_until: string | null;
  gstin: string | null;
  msme_udyam_no: string | null;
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
}

interface QuotaRow {
  station_id: string;
  day_of_week: number;
  slot_start_time: string;
  slot_end_time: string;
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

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

function resolveNextSlotLabel(quotas: QuotaRow[] | undefined, todayIst: string, nowTime: string): string | null {
  if (!quotas || quotas.length === 0) return null;
  const todayDow = new Date(`${todayIst}T00:00:00Z`).getUTCDay();

  for (let offset = 0; offset < 7; offset++) {
    const targetDow = (todayDow + offset) % 7;
    const daySlots = quotas.filter((q) => {
      if (Number(q.day_of_week) !== targetDow) return false;
      if (offset === 0) return q.slot_start_time > nowTime;
      return true;
    });
    if (daySlots.length > 0) {
      const first = daySlots[0];
      const prefix = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : SHORT_DAYS[targetDow];
      return `${prefix}, ${first.slot_start_time}–${first.slot_end_time}`;
    }
  }
  return null;
}

export async function fetchPublicStations(
  db: D1Database,
  settings?: Partial<BusinessSettings> | null
): Promise<PublicStationItem[]> {
  const todayIst = todayInIndia();
  const nowTime = currentTimeInIndiaHHMM();

  const [stationRows, quotaRows] = await Promise.all([
    queryAll<StationRow>(
      db,
      `SELECT id, name, legal_entity_name, peso_license_no, peso_valid_until,
              gstin, msme_udyam_no, district, city_or_hub, address_line, pincode,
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
    ).catch(() => []),
    queryAll<QuotaRow>(
      db,
      `SELECT station_id, day_of_week, slot_start_time, slot_end_time
       FROM station_weekday_quotas
       WHERE is_enabled = 1
       ORDER BY day_of_week ASC, slot_start_time ASC`
    ).catch(() => []),
  ]);

  const quotasByStation = new Map<string, QuotaRow[]>();
  for (const q of quotaRows) {
    const existing = quotasByStation.get(q.station_id);
    if (existing) existing.push(q);
    else quotasByStation.set(q.station_id, [q]);
  }

  const deskPhone =
    settings?.contact_phone && settings.contact_phone !== 'SETUP_REQUIRED'
      ? settings.contact_phone
      : null;
  const deskWhatsapp =
    settings?.whatsapp_number && settings.whatsapp_number !== 'SETUP_REQUIRED'
      ? settings.whatsapp_number
      : null;

  const items: PublicStationItem[] = stationRows.map((row) => {
    const pesoValid = Boolean(
      row.peso_license_no && row.peso_valid_until && String(row.peso_valid_until) >= todayIst
    );
    const bookingConsent = row.booking_consent || 'LISTED_ONLY';
    const canBookOnline =
      row.onboarding_status === 'PARTNER_ACTIVE' &&
      pesoValid &&
      bookingConsent !== 'LISTED_ONLY';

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

    const lat = row.latitude != null ? Number(row.latitude) : null;
    const lng = row.longitude != null ? Number(row.longitude) : null;
    const googleMapsUrl =
      row.google_maps_url ||
      (lat != null && lng != null
        ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
        : null);

    const reviewCount = Number(row.review_count ?? 0);
    const avgRating = reviewCount > 0 && row.avg_rating != null ? Number(row.avg_rating) : null;

    const nextSlotLabel = canBookOnline
      ? resolveNextSlotLabel(quotasByStation.get(row.id), todayIst, nowTime)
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
      district: row.district,
      cityOrHub: row.city_or_hub,
      addressLine: row.address_line,
      pincode: row.pincode || '',
      latitude: lat,
      longitude: lng,
      googleMapsUrl,
      contactPhone: row.contact_phone_e164 || deskPhone,
      whatsappPhone: row.whatsapp_phone_e164 || deskWhatsapp,
      supportsCars: Number(row.supports_cars ?? 1) === 1,
      supportsHeavyTrucks: Number(row.supports_heavy_trucks_buses ?? 0) === 1,
      maxCylinderLengthMm:
        row.max_cylinder_length_mm != null ? Number(row.max_cylinder_length_mm) : null,
      carTariffInr,
      truckTariffPerCylInr,
      pricingDisplayMode: showPrice ? 'FIXED' : 'CALL_FOR_PRICE',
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
      searchText: [
        row.name,
        row.district,
        row.city_or_hub,
        row.address_line,
        row.peso_license_no || '',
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
