import { isIsolatedTestMode } from './runtime-env';

// SQL fragments use fixed aliases. Scope comes from authenticated routes, never a raw URL value.
export const networkStation = "b.station_id <> 'hsr-primary' AND lower(b.station_id) NOT LIKE 'e2e-%'";
export const scheduledBooking = networkStation + " AND b.status NOT IN ('CANCELLED','EXPIRED','NO_SHOW')";
export const marketplaceFee = `f.station_id <> 'hsr-primary' AND lower(f.station_id) NOT LIKE 'e2e-%'
  AND EXISTS (SELECT 1 FROM station_bookings b WHERE b.id=f.booking_id AND b.station_id=f.station_id)`;

// Group payments count only when every member is explicitly attributable to this plant.
export const plantPayment = `(
  (p.booking_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM bookings x WHERE x.id=p.booking_id AND x.station_id='hsr-primary'
      AND (p.booking_group_id IS NULL OR x.booking_group_id=p.booking_group_id)
  )) OR (p.booking_id IS NULL AND EXISTS (
    SELECT 1 FROM bookings x WHERE x.booking_group_id=p.booking_group_id AND x.station_id='hsr-primary'
  ))
) AND NOT EXISTS (
  SELECT 1 FROM bookings x WHERE x.booking_group_id=p.booking_group_id AND x.station_id IS NOT 'hsr-primary'
)`;

export function enquiryScope(plant = false, isolated = false) {
  return [
    "e.customer_mobile <> 'ERASED'",
    plant ? "(e.source='PRELAUNCH_HUB' OR e.station_id='hsr-primary')"
      : "(e.source <> 'PRELAUNCH_HUB' AND e.station_id IS NOT 'hsr-primary')",
    isolated ? '1' : "lower(coalesce(e.station_id,'')) NOT LIKE 'e2e-%'",
  ].join(' AND ');
}

export function plantOperationBlocked(station: string | null, env: Env) {
  return (!station || station === 'hsr-primary') && !isIsolatedTestMode(env);
}
