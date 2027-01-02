import type { StationPricingSummary } from '../../lib/station-pricing';
import { knownRefundPolicy, type FeeRefundPolicy } from '../../lib/station-pricing';

export interface AvailabilityData<T> {
  slots: T[];
  station?: {
    pricingSummary: StationPricingSummary;
    feeModel: string;
    feeBasis?: import('../../lib/booking-fee').FeeBasis;
    defaultCarPlatformFeeInr: number | null;
    defaultTruckFlatPlatformFeeInr: number | null;
  };
  platform: {
    bookingEnabled?: boolean;
    feeRefundPolicy: FeeRefundPolicy | null;
    gstEnabled?: boolean;
    gstRateBps?: number;
  };
}

export function checkoutTerms(
  fee: number,
  stationPolicy: FeeRefundPolicy | null,
  availability: AvailabilityData<unknown> | null,
  hi: boolean,
) {
  if (fee <= 0) return '';
  if (!availability?.platform) return null;
  const policy = knownRefundPolicy(stationPolicy, availability.platform.feeRefundPolicy);
  if (!policy) return null;
  if (policy === 'NON_REFUNDABLE_NO_SHOW') {
    return hi
      ? 'देर से रद्द करने या न आने पर स्लॉट पास का रिफंड नहीं मिलेगा। स्टेशन की ओर से रद्द होने या त्रुटि पर 100% पूरा रिफंड मिलेगा (5–7 कार्यदिवस)।'
      : 'Late cancellations and no-shows are non-refundable. If the station cancels or is at fault, the slot pass is 100% refundable (5–7 business days).';
  }
  return hi
    ? 'पूरा रिफंड पाने के लिए कम से कम 12 घंटे पहले रद्द करें। स्टेशन की ओर से रद्द होने या त्रुटि पर 100% पूरा रिफंड मिलेगा (5–7 कार्यदिवस)।'
    : 'Cancel at least 12 hours before your slot for a full refund. If the station cancels or is at fault, the slot pass is 100% refundable (5–7 business days).';
}

interface ReportingSlot {
  vehicleClass: string;
  isAvailable: boolean;
  remainingVehicles: number;
  remainingCylinders: number;
  reportingHours?: string[];
}

// The next-date scan and the time control must accept exactly the same response.
export function selectableSlots<T extends ReportingSlot>(
  data: AvailabilityData<T> | null | undefined, vehicle: string, cylinders: number,
) {
  if (data?.platform?.bookingEnabled !== true) return [];
  const station = data.station;
  const rate = vehicle === 'CAR' ? station?.defaultCarPlatformFeeInr : station?.defaultTruckFlatPlatformFeeInr;
  if (station?.feeModel === 'CUSTOMER_PLATFORM_FEE' && Number(rate) > 0 &&
      !knownRefundPolicy(null, data.platform.feeRefundPolicy)) return [];
  const group = vehicle === 'CAR' ? 'CAR' : 'TRUCK_BUS';
  return data.slots.filter(s => s.isAvailable && s.remainingVehicles > 0 &&
    s.remainingCylinders >= cylinders && (s.vehicleClass === 'ANY' || s.vehicleClass === group) &&
    s.reportingHours?.length);
}
