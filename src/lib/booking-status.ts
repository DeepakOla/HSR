import { workshopAddress } from './stations-shared';
import { sha256 } from './utils';

export interface BookingStatusLookupResult {
  booking: any | null;
  stationBooking: any | null;
}

/**
 * Resolves legacy `bookings` or marketplace `station_bookings` strictly via
 * `status_token_hash = sha256(token)`. Never falls back to `booking_code`
 * or plaintext `booking_token`, preventing unauthenticated reference enumeration.
 */
export async function lookupBookingStatusByToken(
  db: D1Database | undefined | null,
  rawToken: string | undefined | null
): Promise<BookingStatusLookupResult> {
  const token = (rawToken || '').trim();
  if (!db || !token) return { booking: null, stationBooking: null };

  const tokenHash = sha256(token);

  const booking = await db
    .prepare(
      `SELECT b.id, b.booking_token as bookingToken, b.booking_code as bookingCode,
              COALESCE(v.display_reg_no, v.registration_display, 'HR-26-XX-0000') as displayRegNo,
              COALESCE(v.vehicle_category, v.vehicle_type, 'CAR') as vehicleCategory,
              COALESCE(b.booked_cylinder_count, b.cylinder_count_snapshot, 1) as cylinderCount,
              COALESCE(b.slot_date, b.service_date) as slotDate,
              COALESCE(b.slot_start_time, b.slot_start_snapshot, '09:00') as slotStartTime,
              b.booking_status as bookingStatus,
              b.testing_status as testingStatus,
              sr.resource_name as stationUnitName,
              ctr.peso_certificate_number as certNo
       FROM bookings b
       LEFT JOIN vehicles v ON CAST(v.id AS TEXT) = CAST(b.vehicle_id AS TEXT)
       LEFT JOIN station_resources sr ON sr.id = b.assigned_bay_id
       LEFT JOIN cylinder_test_records ctr ON ctr.booking_id = CAST(b.id AS TEXT)
       WHERE b.status_token_hash = ?`
    )
    .bind(tokenHash)
    .first<any>();

  if (booking) {
    return { booking, stationBooking: null };
  }

  const stationBooking = await db
    .prepare(
      `SELECT sb.id,
              sb.vehicle_registration as vehicleReg,
              COALESCE(sb.pricing_class, sb.vehicle_class) as vehicleClass,
              sb.booked_cylinder_count as cylinderCount,
              sb.slot_date as slotDate,
              sb.slot_code as slotCode,
              sb.status,
              sb.booking_state as bookingState,
              sb.payment_state as paymentState,
              sb.payment_submitted_at as paymentSubmittedAt,
              sb.payment_utr_normalized as utrRef,
              sb.station_payable_inr as stationPayableInr,
              sb.platform_fee_inr as platformFeeInr,
              sb.platform_fee_label_snapshot as feeLabel,
              s.name as stationName,
              s.district as stationDistrict,
              s.display_address,s.address_line,s.city_or_hub,s.highway_landmark,s.registered_or_booking_office,
              s.peso_license_no as pesoLicense,
              COALESCE(sb.reporting_slot_time, q.slot_start_time, sb.slot_code) as slotWindow,
              f.payment_status as feeStatus
       FROM station_bookings sb
       LEFT JOIN stations s ON s.id = sb.station_id
       LEFT JOIN station_weekday_quotas q
         ON q.station_id = sb.station_id
        AND q.day_of_week = CAST(strftime('%w', sb.slot_date) AS INTEGER)
        AND q.slot_code = sb.slot_code
       LEFT JOIN booking_platform_fees f ON f.booking_id = sb.id
       WHERE sb.status_token_hash = ?`
    )
    .bind(tokenHash)
    .first<any>();

  if (stationBooking) {
    stationBooking.stationAddress = workshopAddress({...stationBooking,district:stationBooking.stationDistrict});
    for (const key of ['display_address','address_line','city_or_hub','highway_landmark','registered_or_booking_office']) delete stationBooking[key];
    stationBooking.slotWindow = stationBooking.slotWindow?.replace(/^0/, '');
  }
  return { booking: null, stationBooking: stationBooking ?? null };
}
