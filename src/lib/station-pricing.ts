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
      error: `${label} must be a whole rupee amount between ₹1,000 and ₹5,000 (typical NCR hydrotesting rate: ₹1,500–₹3,500).`,
    };
  }
  if (rate < MIN_CYLINDER_RATE_INR || rate > MAX_CYLINDER_RATE_INR) {
    return {
      ok: false,
      error: `${label} (₹${formatInr(rate)}) is outside the valid ₹1,000–₹5,000 per-cylinder range (typical NCR rate: ₹1,500–₹3,500).`,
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
    labelHi: 'Call par confirm',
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
    const useRounded = priceDisplayMode === 'ROUNDED_100';
    const shownInr = useRounded ? roundUpTo100(exactTotalInr) : exactTotalInr;
    const prefix = useRounded ? '~' : '';
    const primaryLabel = `${prefix}₹${formatInr(shownInr)}/cyl`;

    if (gstMode === 'EXCL_GST' && baseInr != null) {
      const detailLabel = `${prefix}₹${formatInr(shownInr)}/cyl (₹${formatInr(baseInr)} + 18% GST)`;
      const noteLabel = hindi
        ? `₹${formatInr(baseInr)} + 18% GST (kul ₹${formatInr(exactTotalInr)})`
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
          ? 'Anumaan · station par confirm karein'
          : 'Estimate · confirm at station'
        : hindi
          ? '18% GST shamil'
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
    const noteLabel = hindi ? 'Estimate · station par confirm karein' : 'Estimate · confirm at station';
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

  const callLabel = hindi ? 'Call par confirm' : 'Confirm on Call';
  const callNote = hindi ? 'Rate ke liye station ko call karein' : 'Call or WhatsApp station for exact tariff';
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
