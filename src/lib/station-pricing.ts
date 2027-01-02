import { FEE_BASIS_SQL } from './booking-fee';
import { todayInIndia } from './expiry';
import {closureReported, licenceCurrent, publicCopy} from './stations-shared';
export type VehiclePricingClass = 'CAR' | 'TRUCK' | 'BUS';
export type PriceVisibility = 'CONFIRMED' | 'INDICATIVE' | 'ON_REQUEST';
export type PriceDisplayMode = 'ROUNDED_100' | 'EXACT';
export type GstMode = 'EXCL_GST' | 'INCL_GST' | 'UNCONFIRMED';
export type FeeRefundPolicy = 'FREE_12H_CANCEL' | 'NON_REFUNDABLE_NO_SHOW';

export const MIN_CYLINDER_RATE_INR = 1000;
export const MAX_CYLINDER_RATE_INR = 5000;
export const MAX_EXACT_TOTAL_INR = 5900;

export const INDICATIVE_NCR_RATE_INR: Record<VehiclePricingClass, number> = {
  CAR: 2000,
  TRUCK: 2500,
  BUS: 3000,
};

export interface ClassPricingInput {
  baseInr: number | null;
  gstMode: GstMode;
}

export interface ComputedClassPricing {
  baseInr: number | null;
  gstMode: GstMode;
  exactTotalInr: number | null;
}

export interface FormattedClassPrice {
  vehicleClass: VehiclePricingClass;
  hasConfirmedRate: boolean;
  isIndicativeFallback: boolean;
  priceVisibility: PriceVisibility;
  priceDisplayMode: PriceDisplayMode;
  baseInr: number | null;
  gstMode: GstMode;
  exactTotalInr: number | null;
  shownInr: number | null;
  primaryLabel: string;
  detailLabel: string;
  noteLabel: string;
}

export interface ConfidenceBadgeStyle {
  visibility: PriceVisibility;
  label: string;
  labelHi: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
}

export interface StationStructuredPricingInput {
  priceVisibility?: PriceVisibility | string | null;
  priceDisplayMode?: PriceDisplayMode | string | null;
  carBaseInr?: number | null;
  carGstMode?: GstMode | string | null;
  carExactTotalInr?: number | null;
  truckBaseInr?: number | null;
  truckGstMode?: GstMode | string | null;
  truckExactTotalInr?: number | null;
  busBaseInr?: number | null;
  busGstMode?: GstMode | string | null;
  busExactTotalInr?: number | null;
  legacyCarTariffInr?: number | null;
  legacyTruckTariffInr?: number | null;
  legacyPricingDisplayMode?: string | null;
}

export interface StationPricingSummary {
  priceVisibility: PriceVisibility;
  priceDisplayMode: PriceDisplayMode;
  badge: ConfidenceBadgeStyle;
  classes: Record<VehiclePricingClass, FormattedClassPrice>;
}

const formatInr = (value: number): string => Math.round(value).toLocaleString('en-IN');

export function normalizePricingVehicleClass(raw?: string | null): VehiclePricingClass {
  const upper = String(raw || 'CAR').trim().toUpperCase();
  if (upper === 'BUS') return 'BUS';
  if (upper === 'TRUCK' || upper === 'TRUCK_BUS') return 'TRUCK';
  return 'CAR';
}

export function normalizePriceVisibility(raw?: string | null, legacyDisplayMode?: string | null): PriceVisibility {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'CONFIRMED' || upper === 'INDICATIVE' || upper === 'ON_REQUEST') {
    return upper;
  }
  if (String(legacyDisplayMode || '').trim().toUpperCase() === 'FIXED') {
    return 'CONFIRMED';
  }
  return 'ON_REQUEST';
}

export function normalizePriceDisplayMode(raw?: string | null): PriceDisplayMode {
  return String(raw || '').trim().toUpperCase() === 'EXACT' ? 'EXACT' : 'ROUNDED_100';
}

export function normalizeGstMode(raw?: string | null): GstMode {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'EXCL_GST' || upper === 'INCL_GST' || upper === 'UNCONFIRMED') {
    return upper;
  }
  return 'UNCONFIRMED';
}

export function knownRefundPolicy(station?: string | null, platform?: string | null): FeeRefundPolicy | null {
  for (const value of [station, platform]) {
    if (value === 'FREE_12H_CANCEL' || value === 'NON_REFUNDABLE_NO_SHOW') return value;
  }
  return null;
}

export function resolveEffectiveFeeRefundPolicy(
  stationPolicy?: string | null,
  platformPolicy?: string | null
): FeeRefundPolicy {
  const stationUpper = String(stationPolicy || '').trim().toUpperCase();
  if (stationUpper === 'NON_REFUNDABLE_NO_SHOW' || stationUpper === 'FREE_12H_CANCEL') {
    return stationUpper;
  }
  const platformUpper = String(platformPolicy || '').trim().toUpperCase();
  return platformUpper === 'NON_REFUNDABLE_NO_SHOW' ? 'NON_REFUNDABLE_NO_SHOW' : 'FREE_12H_CANCEL';
}

export function validateCylinderRateRange(
  rate: number | null | undefined,
  label = 'Per-cylinder rate'
): { ok: true; value: number } | { ok: false; error: string } {
  if (rate === null || rate === undefined || Number.isNaN(rate) || !Number.isInteger(rate)) {
    return {
      ok: false,
      error: `${label} must be a whole rupee amount.`,
    };
  }
  if (rate < MIN_CYLINDER_RATE_INR || rate > MAX_CYLINDER_RATE_INR) {
    return {
      ok: false,
      error: `${label} (₹${formatInr(rate)}) is outside the supported storage range. Use confirm on call for this rate.`,
    };
  }
  return { ok: true, value: rate };
}

export function computeClassPricing(
  input: ClassPricingInput,
  label = 'Per-cylinder rate'
): { ok: true; value: ComputedClassPricing } | { ok: false; error: string } {
  if (input.baseInr === null || input.baseInr === undefined) {
    return {
      ok: true,
      value: { baseInr: null, gstMode: 'UNCONFIRMED', exactTotalInr: null },
    };
  }
  const check = validateCylinderRateRange(input.baseInr, label);
  if (!check.ok) return check;
  const gstMode = input.gstMode === 'EXCL_GST' || input.gstMode === 'INCL_GST' ? input.gstMode : 'INCL_GST';
  const exactTotalInr = gstMode === 'EXCL_GST' ? Math.round(check.value * 1.18) : check.value;
  return {
    ok: true,
    value: {
      baseInr: check.value,
      gstMode,
      exactTotalInr,
    },
  };
}

export function roundUpTo100(amountInr: number): number {
  return Math.ceil(amountInr / 100) * 100;
}

export function getPriceConfidenceBadge(visibility: PriceVisibility): ConfidenceBadgeStyle {
  if (visibility === 'CONFIRMED') {
    return {
      visibility,
      label: '✓ Confirmed Price',
      labelHi: '✓ Pakka Rate',
      bgColor: '#ecfdf5',
      textColor: '#047857',
      borderColor: '#a7f3d0',
    };
  }
  if (visibility === 'INDICATIVE') {
    return {
      visibility,
      label: '~ Indicative Estimate',
      labelHi: '~ Anumaanit Rate',
      bgColor: '#fffbeb',
      textColor: '#b45309',
      borderColor: '#fde68a',
    };
  }
  return {
    visibility: 'ON_REQUEST',
    label: 'Confirm on Call',
    labelHi: 'दर पूछें',
    bgColor: '#f1f5f9',
    textColor: '#334155',
    borderColor: '#cbd5e1',
  };
}

export function formatClassPrice(params: {
  vehicleClass: VehiclePricingClass;
  priceVisibility: PriceVisibility;
  priceDisplayMode: PriceDisplayMode;
  baseInr: number | null;
  gstMode: GstMode;
  exactTotalInr: number | null;
  hindi?: boolean;
}): FormattedClassPrice {
  const { vehicleClass, priceVisibility, priceDisplayMode, hindi = false } = params;
  const gstMode = normalizeGstMode(params.gstMode);
  const baseInr =
    params.baseInr != null && params.baseInr >= MIN_CYLINDER_RATE_INR && params.baseInr <= MAX_CYLINDER_RATE_INR
      ? Math.round(params.baseInr)
      : null;

  let exactTotalInr =
    params.exactTotalInr != null && params.exactTotalInr >= MIN_CYLINDER_RATE_INR && params.exactTotalInr <= MAX_EXACT_TOTAL_INR
      ? Math.round(params.exactTotalInr)
      : null;

  if (exactTotalInr == null && baseInr != null) {
    exactTotalInr = gstMode === 'EXCL_GST' ? Math.round(baseInr * 1.18) : baseInr;
  }

  if (exactTotalInr != null && priceVisibility !== 'ON_REQUEST') {
    const useRounded = priceVisibility === 'INDICATIVE' && priceDisplayMode === 'ROUNDED_100';
    const shownInr = useRounded ? roundUpTo100(exactTotalInr) : exactTotalInr;
    const prefix = useRounded ? '~' : '';
    const primaryLabel = `${prefix}₹${formatInr(shownInr)}/cyl`;

    if (gstMode === 'EXCL_GST' && baseInr != null) {
      const detailLabel = `${prefix}₹${formatInr(shownInr)}/cyl (₹${formatInr(baseInr)} + 18% GST)`;
      const noteLabel = hindi
        ? `₹${formatInr(baseInr)} + 18% GST (कुल ₹${formatInr(exactTotalInr)})`
        : `₹${formatInr(baseInr)} + 18% GST (₹${formatInr(exactTotalInr)} exact)`;
      return {
        vehicleClass,
        hasConfirmedRate: priceVisibility === 'CONFIRMED',
        isIndicativeFallback: priceVisibility === 'INDICATIVE',
        priceVisibility,
        priceDisplayMode,
        baseInr,
        gstMode,
        exactTotalInr,
        shownInr,
        primaryLabel,
        detailLabel,
        noteLabel,
      };
    }

    const detailLabel = `${prefix}₹${formatInr(shownInr)}/cyl (incl. GST)`;
    const noteLabel =
      priceVisibility === 'INDICATIVE'
        ? hindi
          ? 'अनुमान · केंद्र से पुष्टि करें'
          : 'Estimate · confirm at station'
        : hindi
          ? 'जीएसटी सहित'
          : 'incl. GST';

    return {
      vehicleClass,
      hasConfirmedRate: priceVisibility === 'CONFIRMED',
      isIndicativeFallback: priceVisibility === 'INDICATIVE',
      priceVisibility,
      priceDisplayMode,
      baseInr,
      gstMode: gstMode === 'UNCONFIRMED' ? 'INCL_GST' : gstMode,
      exactTotalInr,
      shownInr,
      primaryLabel,
      detailLabel,
      noteLabel,
    };
  }

  if (priceVisibility === 'INDICATIVE') {
    const fallbackEstimate = INDICATIVE_NCR_RATE_INR[vehicleClass];
    const primaryLabel = `~₹${formatInr(fallbackEstimate)}/cyl`;
    const noteLabel = hindi ? 'अनुमान · केंद्र से पुष्टि करें' : 'Estimate · confirm at station';
    return {
      vehicleClass,
      hasConfirmedRate: false,
      isIndicativeFallback: true,
      priceVisibility,
      priceDisplayMode: 'ROUNDED_100',
      baseInr: null,
      gstMode: 'UNCONFIRMED',
      exactTotalInr: null,
      shownInr: fallbackEstimate,
      primaryLabel,
      detailLabel: `${primaryLabel} (${noteLabel})`,
      noteLabel,
    };
  }

  const callLabel = hindi ? 'दर पूछें' : 'Confirm on Call';
  const callNote = hindi ? 'शुल्क के लिए केंद्र को फ़ोन करें' : 'Call or WhatsApp station for exact tariff';
  return {
    vehicleClass,
    hasConfirmedRate: false,
    isIndicativeFallback: false,
    priceVisibility: 'ON_REQUEST',
    priceDisplayMode,
    baseInr: null,
    gstMode: 'UNCONFIRMED',
    exactTotalInr: null,
    shownInr: null,
    primaryLabel: callLabel,
    detailLabel: callLabel,
    noteLabel: callNote,
  };
}

export function resolveStationPricingSummary(
  input: StationStructuredPricingInput,
  hindi = false
): StationPricingSummary {
  const priceVisibility = normalizePriceVisibility(input.priceVisibility, input.legacyPricingDisplayMode);
  const priceDisplayMode = normalizePriceDisplayMode(input.priceDisplayMode);

  const carBase =
    input.carBaseInr ??
    (input.legacyCarTariffInr != null &&
    input.legacyCarTariffInr >= MIN_CYLINDER_RATE_INR &&
    input.legacyCarTariffInr <= MAX_CYLINDER_RATE_INR
      ? input.legacyCarTariffInr
      : null);
  const carGstMode =
    input.carGstMode != null && input.carGstMode !== 'UNCONFIRMED'
      ? normalizeGstMode(input.carGstMode)
      : carBase != null
        ? 'INCL_GST'
        : 'UNCONFIRMED';
  const carExact =
    input.carExactTotalInr ??
    (carBase != null ? (carGstMode === 'EXCL_GST' ? Math.round(carBase * 1.18) : carBase) : null);

  const truckBase =
    input.truckBaseInr ??
    (input.legacyTruckTariffInr != null &&
    input.legacyTruckTariffInr >= MIN_CYLINDER_RATE_INR &&
    input.legacyTruckTariffInr <= MAX_CYLINDER_RATE_INR
      ? input.legacyTruckTariffInr
      : null);
  const truckGstMode =
    input.truckGstMode != null && input.truckGstMode !== 'UNCONFIRMED'
      ? normalizeGstMode(input.truckGstMode)
      : truckBase != null
        ? 'INCL_GST'
        : 'UNCONFIRMED';
  const truckExact =
    input.truckExactTotalInr ??
    (truckBase != null ? (truckGstMode === 'EXCL_GST' ? Math.round(truckBase * 1.18) : truckBase) : null);

  const busBase = input.busBaseInr ?? null;
  const busGstMode = normalizeGstMode(input.busGstMode);
  const busExact =
    input.busExactTotalInr ??
    (busBase != null ? (busGstMode === 'EXCL_GST' ? Math.round(busBase * 1.18) : busBase) : null);

  const effectiveVisibility: PriceVisibility =
    priceVisibility === 'CONFIRMED' && carExact == null && truckExact == null && busExact == null
      ? 'ON_REQUEST'
      : priceVisibility;

  return {
    priceVisibility: effectiveVisibility,
    priceDisplayMode,
    badge: getPriceConfidenceBadge(effectiveVisibility),
    classes: {
      CAR: formatClassPrice({
        vehicleClass: 'CAR',
        priceVisibility: effectiveVisibility,
        priceDisplayMode,
        baseInr: carBase,
        gstMode: carGstMode,
        exactTotalInr: carExact,
        hindi,
      }),
      TRUCK: formatClassPrice({
        vehicleClass: 'TRUCK',
        priceVisibility: effectiveVisibility,
        priceDisplayMode,
        baseInr: truckBase,
        gstMode: truckGstMode,
        exactTotalInr: truckExact,
        hindi,
      }),
      BUS: formatClassPrice({
        vehicleClass: 'BUS',
        priceVisibility: effectiveVisibility,
        priceDisplayMode,
        baseInr: busBase,
        gstMode: busGstMode,
        exactTotalInr: busExact,
        hindi,
      }),
    },
  };
}

// Indexed by station. A published schedule is not a guarantee of remaining capacity.
export const SCHEDULE_SQL = `EXISTS (SELECT 1 FROM station_weekday_quotas q
  WHERE q.station_id = stations.id AND q.is_enabled=1 AND q.max_vehicles>0 AND q.max_cylinders>0
  AND (q.vehicle_class='ANY' OR (q.vehicle_class='CAR' AND stations.supports_cars=1)
    OR (q.vehicle_class='TRUCK_BUS' AND stations.supports_heavy_trucks_buses=1))) AS has_schedule`;

export const SAFE_PUBLIC_STATION_COLUMNS = `
  id, name, legal_entity_name, peso_license_no, peso_doc_no, peso_valid_until,
  peso_registry_vintage, gstin, msme_udyam_no, state, district, city_or_hub,
  address_line, display_address, maps_embed_url, pincode, latitude, longitude, plus_code, geocode_status,
  website_url,
  supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm,
  daily_peso_cap_cylinders, daily_peso_cap_confirmed,
  car_station_tariff_inr, truck_station_tariff_per_cyl_inr, pricing_display_mode,
  price_visibility, price_display_mode,
  car_base_inr, car_gst_mode, car_exact_total_inr,
  truck_base_inr, truck_gst_mode, truck_exact_total_inr,
  bus_base_inr, bus_gst_mode, bus_exact_total_inr,
  fee_refund_policy, fee_model, ${FEE_BASIS_SQL},
  default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
  is_sponsored, is_owned_by_hsr, onboarding_status, booking_consent,
  google_maps_url, operating_hours_notes, avg_rating, review_count,
  directory_ref_code, corridor_zone, trade_aliases, verification_badge,
  highway_landmark, registered_or_booking_office,
  office_plant_separated, car_price_inr_min, car_price_inr_max,
  car_price_basis, commercial_price_note, last_verified_date,
  partner_booking_mode, COALESCE((SELECT booking_enabled FROM platform_settings WHERE id=1),0) AS platform_enabled, ${SCHEDULE_SQL}
`.replace(/\s+/g, ' ').trim();

export interface PublicStationPricingProjection {
  priceVisibility: PriceVisibility;
  priceDisplayMode: PriceDisplayMode;
  legacyPricingDisplayMode: 'FIXED' | 'CALL_FOR_PRICE';
  carTariffInr: number | null;
  truckTariffPerCylInr: number | null;
  busTariffPerCylInr: number | null;
  carBaseInr: number | null;
  carGstMode: GstMode;
  carExactTotalInr: number | null;
  truckBaseInr: number | null;
  truckGstMode: GstMode;
  truckExactTotalInr: number | null;
  busBaseInr: number | null;
  busGstMode: GstMode;
  busExactTotalInr: number | null;
  carPriceInrMin: number | null;
  carPriceInrMax: number | null;
  carPriceBasis: string | null;
  commercialPriceNote: string | null;
  pricingSummary: StationPricingSummary;
  seoTariffPhrase: string;
  bookingChargeLabel: string;
}

export interface RawPublicStationPricingRow {
  operating_hours_notes?: string | null;
  peso_license_no?: string | null;
  peso_valid_until?: string | null;
  supports_cars?: number | null;
  supports_heavy_trucks_buses?: number | null;
  price_visibility?: string | null;
  price_display_mode?: string | null;
  pricing_display_mode?: string | null;
  car_station_tariff_inr?: number | null;
  truck_station_tariff_per_cyl_inr?: number | null;
  car_base_inr?: number | null;
  car_gst_mode?: string | null;
  car_exact_total_inr?: number | null;
  truck_base_inr?: number | null;
  truck_gst_mode?: string | null;
  truck_exact_total_inr?: number | null;
  bus_base_inr?: number | null;
  bus_gst_mode?: string | null;
  bus_exact_total_inr?: number | null;
  car_price_inr_min?: number | null;
  car_price_inr_max?: number | null;
  car_price_basis?: string | null;
  commercial_price_note?: string | null;
}

/**
 * Single authoritative public pricing projection.
 * Enforces zero leakage of private/unapproved tariffs whenever price_visibility is ON_REQUEST.
 */
export function projectPublicStationPricing(
  row: RawPublicStationPricingRow,
  hindi = false,
  day?: string
): PublicStationPricingProjection {
  // A partial projection is not evidence of a current licence.
  const renewal = !licenceCurrent(row, day ?? todayInIndia());
  const pricingSummary = resolveStationPricingSummary(
    {
      priceVisibility: closureReported(row) || (renewal && normalizePriceVisibility(row.price_visibility, row.pricing_display_mode) === 'CONFIRMED')
        ? 'ON_REQUEST' : row.price_visibility,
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
    },
    hindi
  );

  // Suppress unsupported classes before serialising estimates, contact data or sort keys.
  for (const vehicleClass of ['CAR', 'TRUCK', 'BUS'] as const) {
    const flag = vehicleClass === 'CAR' ? row.supports_cars : row.supports_heavy_trucks_buses;
    if (flag === undefined || Number(flag) === 1) continue;
    const label = hindi ? 'सेवा नहीं है' : 'Not offered';
    pricingSummary.classes[vehicleClass] = {
      ...formatClassPrice({ vehicleClass, priceVisibility: 'ON_REQUEST', priceDisplayMode: 'EXACT',
        baseInr: null, gstMode: 'UNCONFIRMED', exactTotalInr: null, hindi }),
      primaryLabel: label, detailLabel: label, noteLabel: '',
    };
  }

  if (pricingSummary.priceVisibility === 'CONFIRMED' &&
      !Object.values(pricingSummary.classes).some(rate => rate.hasConfirmedRate)) {
    pricingSummary.priceVisibility = 'ON_REQUEST';
    pricingSummary.badge = getPriceConfidenceBadge('ON_REQUEST');
  }

  if (pricingSummary.priceVisibility === 'ON_REQUEST') {
    return {
      priceVisibility: 'ON_REQUEST',
      priceDisplayMode: pricingSummary.priceDisplayMode,
      legacyPricingDisplayMode: 'CALL_FOR_PRICE',
      carTariffInr: null,
      truckTariffPerCylInr: null,
      busTariffPerCylInr: null,
      carBaseInr: null,
      carGstMode: 'UNCONFIRMED',
      carExactTotalInr: null,
      truckBaseInr: null,
      truckGstMode: 'UNCONFIRMED',
      truckExactTotalInr: null,
      busBaseInr: null,
      busGstMode: 'UNCONFIRMED',
      busExactTotalInr: null,
      carPriceInrMin: null,
      carPriceInrMax: null,
      carPriceBasis: null,
      commercialPriceNote: null,
      pricingSummary,
      seoTariffPhrase: hindi ? 'कॉल या WhatsApp पर शुल्क कन्फर्म करें' : 'Confirm gate tariff directly with station',
      bookingChargeLabel: hindi ? 'स्टेशन पर सीधे कन्फर्म करें' : 'Confirm directly with station',
    };
  }

  if (pricingSummary.priceVisibility === 'INDICATIVE') {
    const indicativeLabel = pricingSummary.classes.CAR.primaryLabel;
    return {
      priceVisibility: 'INDICATIVE',
      priceDisplayMode: pricingSummary.priceDisplayMode,
      legacyPricingDisplayMode: 'CALL_FOR_PRICE',
      carTariffInr: null,
      truckTariffPerCylInr: null,
      busTariffPerCylInr: null,
      carBaseInr: null,
      carGstMode: 'UNCONFIRMED',
      carExactTotalInr: null,
      truckBaseInr: null,
      truckGstMode: 'UNCONFIRMED',
      truckExactTotalInr: null,
      busBaseInr: null,
      busGstMode: 'UNCONFIRMED',
      busExactTotalInr: null,
      carPriceInrMin: row.car_price_inr_min != null ? Number(row.car_price_inr_min) : null,
      carPriceInrMax: row.car_price_inr_max != null ? Number(row.car_price_inr_max) : null,
      carPriceBasis: row.car_price_basis || null,
      commercialPriceNote: publicCopy(row.commercial_price_note),
      pricingSummary,
      seoTariffPhrase: hindi ? `${indicativeLabel} अनुमानित गेट शुल्क` : `indicative tariff ${indicativeLabel}`,
      bookingChargeLabel: pricingSummary.classes.CAR.detailLabel,
    };
  }

  return {
    priceVisibility: 'CONFIRMED',
    priceDisplayMode: pricingSummary.priceDisplayMode,
    legacyPricingDisplayMode: 'FIXED',
    carTariffInr: pricingSummary.classes.CAR.exactTotalInr,
    truckTariffPerCylInr: pricingSummary.classes.TRUCK.exactTotalInr,
    busTariffPerCylInr: pricingSummary.classes.BUS.exactTotalInr,
    carBaseInr: pricingSummary.classes.CAR.baseInr,
    carGstMode: pricingSummary.classes.CAR.gstMode,
    carExactTotalInr: pricingSummary.classes.CAR.exactTotalInr,
    truckBaseInr: pricingSummary.classes.TRUCK.baseInr,
    truckGstMode: pricingSummary.classes.TRUCK.gstMode,
    truckExactTotalInr: pricingSummary.classes.TRUCK.exactTotalInr,
    busBaseInr: pricingSummary.classes.BUS.baseInr,
    busGstMode: pricingSummary.classes.BUS.gstMode,
    busExactTotalInr: pricingSummary.classes.BUS.exactTotalInr,
    carPriceInrMin: row.car_price_inr_min != null ? Number(row.car_price_inr_min) : null,
    carPriceInrMax: row.car_price_inr_max != null ? Number(row.car_price_inr_max) : null,
    carPriceBasis: row.car_price_basis || null,
    commercialPriceNote: publicCopy(row.commercial_price_note),
    pricingSummary,
    seoTariffPhrase: hindi
      ? `${pricingSummary.classes.CAR.primaryLabel} गेट फीस`
      : `independent gate tariff ${pricingSummary.classes.CAR.primaryLabel}`,
    bookingChargeLabel: pricingSummary.classes.CAR.detailLabel,
  };
}
