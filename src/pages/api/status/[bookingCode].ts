import type { APIRoute } from 'astro';
import { getDb } from '../../../lib/db';
import { errorResponse, jsonResponse, sha256 } from '../../../lib/utils';

export const GET: APIRoute = async ({ params, url, locals }) => {
  const bookingCode = params.bookingCode;
  const token = url.searchParams.get('token');
  if (!bookingCode || !token) return errorResponse('Missing booking reference/token', 400);

  const db = getDb({ locals } as any);
  const tokenHash = sha256(token);
  const row = await db
    .prepare(
      `SELECT
        booking_code AS bookingCode,
        reservation_state AS reservationState,
        payment_state AS paymentState,
        service_date AS serviceDate,
        slot_label_en_snapshot AS slotLabelEn,
        slot_label_hi_snapshot AS slotLabelHi,
        cylinder_count_snapshot AS cylinderCount
      FROM bookings
      WHERE booking_code = ? AND status_token_hash = ?`
    )
    .bind(bookingCode, tokenHash)
    .first<{
      bookingCode: string;
      reservationState: string;
      paymentState: string;
      serviceDate: string;
      slotLabelEn: string;
      slotLabelHi: string;
      cylinderCount: number;
    }>();

  if (row) {
    const locale = url.searchParams.get('locale') === 'hi' ? 'hi' : 'en';
    return jsonResponse({
      bookingCode: row.bookingCode,
      reservationState: row.reservationState,
      paymentState: row.paymentState,
      serviceDate: row.serviceDate,
      slotLabel: locale === 'hi' ? row.slotLabelHi : row.slotLabelEn,
      cylinderCount: row.cylinderCount,
    });
  }

  const sb = await db
    .prepare(
      `SELECT
        sb.id AS bookingCode,
        sb.status AS status,
        sb.booking_state AS bookingState,
        sb.payment_state AS paymentState,
        sb.payment_submitted_at AS paymentSubmittedAt,
        sb.slot_date AS slotDate,
        sb.slot_code AS slotCode,
        sb.booked_cylinder_count AS bookedCylinderCount,
        sb.vehicle_class AS vehicleClass,
        sb.station_payable_inr AS stationPayableInr,
        sb.platform_fee_inr AS platformFeeInr,
        s.name AS stationName,
        s.price_visibility AS priceVisibility,
        s.pricing_display_mode AS pricingDisplayMode,
        q.slot_start_time AS slotStartTime,
        q.slot_end_time AS slotEndTime
      FROM station_bookings sb
      LEFT JOIN stations s ON s.id = sb.station_id
      LEFT JOIN station_weekday_quotas q
        ON q.station_id = sb.station_id
       AND q.day_of_week = CAST(strftime('%w', sb.slot_date) AS INTEGER)
       AND q.slot_code = sb.slot_code
      WHERE sb.id = ? AND sb.status_token_hash = ?`
    )
    .bind(bookingCode, tokenHash)
    .first<{
      bookingCode: string;
      status: string;
      bookingState: string | null;
      paymentState: string | null;
      paymentSubmittedAt: string | null;
      slotDate: string;
      slotCode: string;
      bookedCylinderCount: number;
      vehicleClass: string;
      stationPayableInr: number;
      platformFeeInr: number;
      stationName: string | null;
      priceVisibility: string | null;
      pricingDisplayMode: string | null;
      slotStartTime: string | null;
      slotEndTime: string | null;
    }>();

  if (!sb) return errorResponse('Booking not found', 404, 'NOT_FOUND');

  const computedPaymentState =
    sb.paymentSubmittedAt && (sb.paymentState === 'PENDING' || !sb.paymentState)
      ? 'EVIDENCE_SUBMITTED'
      : sb.paymentState || 'PENDING';
  const computedReservationState =
    sb.status === 'PENDING' && sb.paymentSubmittedAt ? 'PENDING_VERIFICATION' : sb.status;
  const slotLabel =
    sb.slotStartTime && sb.slotEndTime ? `${sb.slotStartTime} - ${sb.slotEndTime}` : sb.slotCode;
  const isPrivateRate =
    sb.priceVisibility === 'ON_REQUEST' ||
    sb.pricingDisplayMode === 'CALL_FOR_PRICE' ||
    (sb.stationPayableInr === 0 && sb.priceVisibility !== 'CONFIRMED');

  return jsonResponse({
    bookingCode: sb.bookingCode,
    bookingType: 'STATION_BOOKING',
    reservationState: computedReservationState,
    status: sb.status,
    bookingState: sb.bookingState || sb.status,
    paymentState: computedPaymentState,
    serviceDate: sb.slotDate,
    slotLabel,
    cylinderCount: sb.bookedCylinderCount,
    vehicleClass: sb.vehicleClass,
    stationName: sb.stationName || 'HSR Partner Station',
    stationPayableInr: isPrivateRate ? null : sb.stationPayableInr,
    stationPayableDisplay: isPrivateRate
      ? 'Confirm directly with station'
      : `₹${Number(sb.stationPayableInr || 0).toLocaleString('en-IN')}`,
    platformFeeInr: sb.platformFeeInr,
  });
};
