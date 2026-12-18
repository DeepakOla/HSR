import type { StationPricingSummary } from '../../lib/station-pricing';
import { knownRefundPolicy, type FeeRefundPolicy } from '../../lib/station-pricing';

export interface AvailabilityData<T> {
  slots: T[];
  station?: {
    pricingSummary: StationPricingSummary;
    feeModel: string;
    defaultCarPlatformFeeInr: number | null;
    defaultTruckFlatPlatformFeeInr: number | null;
  };
  platform: { feeRefundPolicy: FeeRefundPolicy | null };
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
      ? 'देर से रद्द करने या न आने पर स्लॉट पास का रिफंड नहीं मिलेगा। स्टेशन की गलती पर पूरा रिफंड मिलेगा।'
      : 'Late cancellations and no-shows are non-refundable. If the station is at fault, the slot pass is fully refundable.';
  }
  return hi
    ? 'पूरा रिफंड पाने के लिए कम से कम 12 घंटे पहले रद्द करें।'
    : 'Cancel at least 12 hours before your slot for a full refund.';
}
