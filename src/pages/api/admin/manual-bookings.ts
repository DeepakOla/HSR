import type { APIRoute } from 'astro';
import { z } from 'zod';
import { requireRole } from '../../../lib/auth';
import { createHold } from '../../../lib/booking-engine';
import { getDb, queryAll } from '../../../lib/db';
import { isValidIsoDate, todayInIndia } from '../../../lib/expiry';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, normalizePhoneIndian, nowIso, sha256 } from '../../../lib/utils';
import { validateVehicleRegistration } from '../../../lib/vehicle-registration';

const legacySchema = z.object({
  locale: z.enum(['en', 'hi']).default('en'),
  slotSnapshotId: z.number().int().positive(),
  categoryId: z.number().int().positive(),
  vehicleType: z.string().trim().min(2).max(100),
  customerName: z.string().trim().min(2).max(120),
  mobile: z.string().trim().min(10).max(20),
  vehicleRegistration: z.string().trim().min(4).max(20),
  source: z.enum(['PHONE', 'WHATSAPP', 'WALKIN']),
  paymentCollected: z.boolean().default(false),
  idempotencyKey: z.string().trim().min(8).max(120),
  ownerLegalName: z.string().trim().max(120).optional().nullable(),
  driverName: z.string().trim().max(120).optional().nullable(),
  driverMobile: z.string().trim().max(20).optional().nullable(),
  companyName: z.string().trim().max(160).optional().nullable(),
  gstin: z.string().trim().max(20).optional().nullable(),
  cylinderLengthMm: z.coerce.number().int().positive().max(10000).optional().nullable(),
});

const stationIntakeSchema = z.object({
  mode: z.literal('STATION_INTAKE').optional(),
  locale: z.enum(['en', 'hi']).default('en'),
  stationId: z.string().trim().min(2).max(64),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotCode: z.string().trim().min(2).max(64),
  vehicleRegistration: z.string().trim().min(4).max(20),
  vehicleClass: z.enum(['CAR', 'TRUCK_BUS']),
  bookedCylinderCount: z.coerce.number().int().min(1).max(12),
  cylinderLengthMm: z.coerce.number().int().positive().max(10000).optional().nullable(),
  customerName: z.string().trim().min(2).max(120),
  customerMobile: z.string().trim().min(10).max(20),
  intakeChannel: z.enum(['HSR_PHONE', 'DIRECT_STATION_PHONE', 'WALK_IN']).default('HSR_PHONE'),
  partnerStatus: z.enum(['PENDING_PARTNER', 'ACCEPTED']).optional(),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const auth = await requireRole(request, getRuntimeEnv(locals), ['OWNER', 'RECEPTIONIST']);
  if (!auth.ok) return auth.response;

  const originError = validateOrigin(request);
  if (originError) return originError;

  const body = (await request.json().catch(() => null)) as Record<string, any> | null;
  if (!body || typeof body !== 'object') {
    return errorResponse('Invalid manual booking details', 400);
  }

  const isStationIntake =
    body.mode === 'STATION_INTAKE' ||
    (typeof body.stationId === 'string' && body.slotSnapshotId === undefined);

  if (isStationIntake) {
    const parsed = stationIntakeSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('Invalid multi-station intake booking details', 400, 'VALIDATION_ERROR');
    }

    const input = parsed.data;
    const todayIst = todayInIndia();
    if (!isValidIsoDate(input.slotDate) || input.slotDate < todayIst) {
      return errorResponse('Cannot book slots in the past.', 400, 'PAST_DATE');
    }

    const regResult = validateVehicleRegistration(input.vehicleRegistration, input.locale);
    if (!regResult.valid) {
      return errorResponse(
        regResult.error || (input.locale === 'hi' ? 'अमान्य वाहन पंजीकरण संख्या' : 'Invalid vehicle registration number'),
        400,
        'INVALID_VEHICLE_REGISTRATION'
      );
    }

    let mobileNormalized: string;
    try {
      mobileNormalized = normalizePhoneIndian(input.customerMobile);
    } catch {
      return errorResponse('Please enter a valid 10-digit Indian mobile number.', 400, 'INVALID_PHONE');
    }

    const db = getDb({ locals } as any);
    const station = await db
      .prepare('SELECT * FROM stations WHERE id = ?')
      .bind(input.stationId)
      .first<any>();

    if (!station) {
      return errorResponse('Selected testing station not found.', 404, 'STATION_NOT_FOUND');
    }
    if (station.onboarding_status !== 'PARTNER_ACTIVE') {
      return errorResponse('This station is not currently active for bookings.', 403, 'STATION_NOT_ACTIVE');
    }
    if (!station.peso_license_no || !station.peso_valid_until || String(station.peso_valid_until) < todayIst) {
      return errorResponse(
        'Station PESO Form GCT license is expired or missing. Booking is blocked for safety compliance.',
        403,
        'PESO_LICENSE_EXPIRED'
      );
    }
    if (input.vehicleClass === 'CAR' && !station.supports_cars) {
      return errorResponse('This station does not accept passenger cars.', 400, 'VEHICLE_CLASS_UNSUPPORTED');
    }
    if (input.vehicleClass === 'TRUCK_BUS' && !station.supports_heavy_trucks_buses) {
      return errorResponse('This station does not support heavy commercial trucks/buses.', 400, 'VEHICLE_CLASS_UNSUPPORTED');
    }
    if (
      input.cylinderLengthMm &&
      station.max_cylinder_length_mm &&
      input.cylinderLengthMm > Number(station.max_cylinder_length_mm)
    ) {
      return errorResponse(
        `Cylinder length (${input.cylinderLengthMm} mm) exceeds this station's rig limit (${station.max_cylinder_length_mm} mm).`,
        400,
        'CYLINDER_LENGTH_EXCEEDED'
      );
    }

    const dayOfWeek = new Date(`${input.slotDate}T00:00:00Z`).getUTCDay();
    const quota = await db
      .prepare(
        `SELECT * FROM station_weekday_quotas
         WHERE station_id = ? AND day_of_week = ? AND slot_code = ? AND is_enabled = 1`
      )
      .bind(input.stationId, dayOfWeek, input.slotCode)
      .first<any>();

    if (!quota) {
      return errorResponse('No testing slot quota is open for this day or slot.', 409, 'SLOT_UNAVAILABLE');
    }
    if (quota.vehicle_class !== 'ANY' && quota.vehicle_class !== input.vehicleClass) {
      return errorResponse(`Slot ${input.slotCode} is reserved for ${quota.vehicle_class} vehicles only.`, 409, 'SLOT_CLASS_MISMATCH');
    }

    const overrides = await queryAll<any>(
      db,
      `SELECT * FROM station_date_overrides
       WHERE station_id = ? AND slot_date = ? AND slot_code IN ('__ALL__', ?)`,
      [input.stationId, input.slotDate, input.slotCode]
    );
    if (overrides.some((o) => o.is_closed === 1)) {
      return errorResponse('Selected date/slot is closed by station override.', 409, 'DATE_CLOSED');
    }

    const specificOverride = overrides.find((o) => o.slot_code === input.slotCode);
    const effectiveMaxVehicles = Number(specificOverride?.override_max_vehicles ?? quota.max_vehicles);
    const effectiveMaxCylinders = Number(specificOverride?.override_max_cylinders ?? quota.max_cylinders);

    if (input.bookedCylinderCount > effectiveMaxCylinders) {
      return errorResponse(
        `Requested ${input.bookedCylinderCount} cylinders exceed slot limit (${effectiveMaxCylinders}).`,
        409,
        'SLOT_CYLINDER_LIMIT_EXCEEDED'
      );
    }

    const platform = await db.prepare('SELECT * FROM platform_settings WHERE id = 1').first<any>().catch(() => null);
    const stationPayableInr =
      input.vehicleClass === 'CAR'
        ? Number(station.car_station_tariff_inr)
        : Number(station.truck_station_tariff_per_cyl_inr ?? station.car_station_tariff_inr) *
          input.bookedCylinderCount;

    const platformFeeInr =
      station.fee_model === 'CUSTOMER_PLATFORM_FEE'
        ? input.vehicleClass === 'CAR'
          ? Number(station.default_car_platform_fee_inr ?? 0)
          : Number(station.default_truck_flat_platform_fee_inr ?? platform?.truck_flat_fee_inr ?? 499)
        : 0;

    const gstActive = Boolean(platform?.gst_enabled);
    const gstRateBps = gstActive ? Number(platform?.gst_rate_bps ?? 1800) : 0;
    const grossFeePaise = platformFeeInr * 100;
    const taxableValuePaise =
      gstRateBps > 0 ? Math.round((grossFeePaise * 10_000) / (10_000 + gstRateBps)) : grossFeePaise;
    const gstTotalPaise = Math.max(0, grossFeePaise - taxableValuePaise);
    const cgstPaise = Math.floor(gstTotalPaise / 2);
    const sgstPaise = gstTotalPaise - cgstPaise;

    // Atomic capacity guard inside db.batch()
    const allocBatch = await db.batch([
      db
        .prepare(
          `INSERT OR IGNORE INTO station_slot_allocations (station_id, slot_date, slot_code, booked_vehicles, booked_cylinders)
           VALUES (?, ?, ?, 0, 0)`
        )
        .bind(input.stationId, input.slotDate, input.slotCode),
      db
        .prepare(
          `UPDATE station_slot_allocations
           SET booked_vehicles = booked_vehicles + 1,
               booked_cylinders = booked_cylinders + ?,
               updated_at = datetime('now')
           WHERE station_id = ?
             AND slot_date = ?
             AND slot_code = ?
             AND booked_vehicles + 1 <= ?
             AND booked_cylinders + ? <= ?`
        )
        .bind(
          input.bookedCylinderCount,
          input.stationId,
          input.slotDate,
          input.slotCode,
          effectiveMaxVehicles,
          input.bookedCylinderCount,
          effectiveMaxCylinders
        ),
    ]);

    if ((allocBatch[1]?.meta?.changes ?? 0) !== 1) {
      return errorResponse('Selected appointment slot quota is already full.', 409, 'SLOT_FULL');
    }

    const bookingId = `sb_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const cancelToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    const cancelTokenHash = sha256(cancelToken);
    const partnerStatus =
      input.partnerStatus ?? (input.intakeChannel === 'HSR_PHONE' ? 'PENDING_PARTNER' : 'ACCEPTED');
    const platformFeeLabelSnapshot =
      input.vehicleClass === 'TRUCK_BUS'
        ? (platform?.truck_fee_label_en || 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee')
        : (platform?.car_fee_label_en || 'Express Slot Pass');

    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO station_bookings (
              id, station_id, slot_date, slot_code, vehicle_registration, vehicle_class,
              booked_cylinder_count, customer_name, customer_mobile,
              station_payable_inr, platform_fee_inr, booking_source, intake_channel,
              partner_status, status, cancel_token_hash, empty_tank_confirmed_at, platform_fee_label_snapshot
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FLEET_DESK', ?, ?, 'CONFIRMED', ?, ?, ?)`
          )
          .bind(
            bookingId,
            input.stationId,
            input.slotDate,
            input.slotCode,
            regResult.normalized,
            input.vehicleClass,
            input.bookedCylinderCount,
            input.customerName.trim(),
            mobileNormalized,
            stationPayableInr,
            platformFeeInr,
            input.intakeChannel,
            partnerStatus,
            cancelTokenHash,
            nowIso(),
            platformFeeLabelSnapshot
          ),
        db
          .prepare(
            `INSERT INTO booking_platform_fees (
              booking_id, station_id, fee_type, gross_fee_inr,
              taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
              gst_rate_bps, payment_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
          )
          .bind(
            bookingId,
            input.stationId,
            input.vehicleClass === 'TRUCK_BUS' ? 'FLEET_COORDINATION_FEE' : 'PLATFORM_CONVENIENCE_FEE',
            platformFeeInr,
            taxableValuePaise,
            cgstPaise,
            sgstPaise,
            gstRateBps,
            platformFeeInr === 0 ? 'WAIVED' : 'PENDING'
          ),
      ]);
    } catch (err: any) {
      await db
        .prepare(
          `UPDATE station_slot_allocations
           SET booked_vehicles = MAX(0, booked_vehicles - 1),
               booked_cylinders = MAX(0, booked_cylinders - ?),
               updated_at = datetime('now')
           WHERE station_id = ? AND slot_date = ? AND slot_code = ?`
        )
        .bind(input.bookedCylinderCount, input.stationId, input.slotDate, input.slotCode)
        .run()
        .catch(() => null);
      return errorResponse(err?.message || 'Could not create multi-station intake booking', 500, 'BOOKING_FAILED');
    }

    return jsonResponse(
      {
        bookingId,
        stationId: station.id,
        stationName: station.name,
        slotDate: input.slotDate,
        slotCode: input.slotCode,
        vehicleRegistration: regResult.normalized,
        vehicleClass: input.vehicleClass,
        bookedCylinderCount: input.bookedCylinderCount,
        customerName: input.customerName.trim(),
        customerMobile: mobileNormalized,
        bookingSource: 'FLEET_DESK',
        intakeChannel: input.intakeChannel,
        partnerStatus,
        status: 'CONFIRMED',
        stationPayableInr,
        platformFeeInr,
      },
      201
    );
  }

  const parsed = legacySchema.safeParse(body);
  if (!parsed.success) return errorResponse('Invalid manual booking details', 400);

  const regResult = validateVehicleRegistration(parsed.data.vehicleRegistration, parsed.data.locale);
  if (!regResult.valid) {
    return errorResponse(
      regResult.error || (parsed.data.locale === 'hi' ? 'अमान्य वाहन पंजीकरण संख्या' : 'Invalid vehicle registration number'),
      400,
      'INVALID_VEHICLE_REGISTRATION'
    );
  }

  try {
    const result = await createHold(getDb({ locals } as any), {
      ...parsed.data,
      vehicleRegistration: regResult.normalized,
      source: parsed.data.source,
      reservationState: 'CONFIRMED',
      paymentState: parsed.data.paymentCollected ? 'PAID_AT_COUNTER' : 'ADVANCE_PENDING',
      paymentCollected: parsed.data.paymentCollected,
    });

    return jsonResponse({
      bookingCode: result.bookingCode,
      serviceDate: result.slot.serviceDate,
      slotLabel: parsed.data.locale === 'hi' ? result.slot.slotLabelHi : result.slot.slotLabelEn,
      vehicleName: result.category.name,
      cylinderCount: result.category.cylinderCount,
      totalPricePaise: result.pricing.totalPricePaise,
      amountPaidPaise: result.pricing.amountPaidPaise,
      balancePaise: result.pricing.balancePaise,
      paymentState: result.paymentState,
      reservationState: result.reservationState,
    }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create manual booking';
    const isConflict = /capacity_exceeded|no longer has enough consecutive|already passed|not available|closed/i.test(message);
    return errorResponse(message, isConflict ? 409 : 400, isConflict ? 'BOOKING_CONFLICT' : 'BOOKING_FAILED');
  }
};
