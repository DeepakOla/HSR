export type FeeBasis = 'BOOKING' | 'CYLINDER';

// Only an explicit opt-in changes legacy fees. Never infer a mode from dormant truck rates.
export const FEE_BASIS_SQL = `CASE WHEN (SELECT setting_value_json FROM station_settings
  WHERE setting_key = 'booking_fee_basis:' || stations.id) = '"CYLINDER"'
  THEN 'CYLINDER' ELSE 'BOOKING' END AS fee_basis`;

export function bookingFee(rate: number, basis: FeeBasis | undefined, cylinders: number) {
  if (!Number.isSafeInteger(rate) || rate < 0 || !Number.isSafeInteger(cylinders) || cylinders < 1)
    throw new RangeError('Invalid booking fee inputs');
  return rate * (basis === 'CYLINDER' ? cylinders : 1);
}
