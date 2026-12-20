import type { APIRoute } from 'astro';
import { z } from 'zod';
import { assertStationAccess, requireInternalStaff } from '../../../lib/auth';
import { extractAuditIp, prepareAuditLogStatement } from '../../../lib/audit';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, normalizeUtr, nowIso } from '../../../lib/utils';

const paymentMutationSchema = z
  .object({
    bookingGroupId: z.string().trim().min(1).optional(),
    bookingId: z.union([z.string().trim().min(1), z.number().int().positive()]).optional(),
    bookingCode: z.string().trim().min(1).optional(),
    paymentId: z.string().trim().min(1).optional(),
    amountPaise: z.number().int().positive().optional(),
    paymentMode: z.enum(['UPI_QR', 'CASH', 'BANK_TRANSFER', 'ONLINE_GATEWAY']).default('CASH'),
    utrOrReference: z.string().trim().max(64).optional(),
    markAsVerified: z.boolean().default(false),
    notes: z.string().trim().max(240).optional(),
  })
  .strict();

export const GET: APIRoute = async ({ request, locals }) => {
  if (!checkRateLimit(limitKey(request, 'staff-payments-get'), 60, 60_000)) {
    return errorResponse('Too many requests. Please wait a moment.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await requireInternalStaff(request, env);
  if (staff instanceof Response) return staff;

  const url = new URL(request.url);
  const requestedStationId = (url.searchParams.get('stationId') || '').trim();

  if (requestedStationId && !assertStationAccess(staff, requestedStationId)) {
    return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
  }
  if (!staff.canAccessAllStations && staff.allowedStationIds.length === 0) {
    return errorResponse('Forbidden: no station access assigned to this staff account', 403, 'STATION_FORBIDDEN');
  }

  const targetStations: string[] | null = requestedStationId
    ? [requestedStationId]
    : staff.canAccessAllStations
      ? null
      : staff.allowedStationIds;

  try {
    let hsrPayments: any[] = [];
    let stationFees: any[] = [];

    if (targetStations === null) {
      const pRes = await env.DB.prepare(
        `SELECT p.id, p.booking_group_id, p.booking_id, p.amount_paise, p.payment_mode,
                p.utr_or_reference, p.payment_state, p.recorded_by_staff_id, p.verified_by_staff_id,
                p.notes, p.paid_at, p.verified_at,
                bg.group_reference, bg.payment_status AS group_payment_status,
                COALESCE(
                  (SELECT COALESCE(b1.station_id, 'hsr-primary') FROM bookings b1 WHERE CAST(b1.id AS TEXT) = p.booking_id LIMIT 1),
                  (SELECT COALESCE(b2.station_id, 'hsr-primary') FROM bookings b2 WHERE b2.booking_group_id = bg.id ORDER BY b2.id ASC LIMIT 1),
                  'hsr-primary'
                ) AS station_id,
                COALESCE(
                  (SELECT b1.booking_code FROM bookings b1 WHERE CAST(b1.id AS TEXT) = p.booking_id LIMIT 1),
                  (SELECT b2.booking_code FROM bookings b2 WHERE b2.booking_group_id = bg.id ORDER BY b2.id ASC LIMIT 1)
                ) AS booking_code
         FROM payments p
         JOIN booking_groups bg ON bg.id = p.booking_group_id
         ORDER BY p.paid_at DESC
         LIMIT 50`
      ).all<any>();
      hsrPayments = pRes.results || [];

      const sRes = await env.DB.prepare(
        `SELECT f.id, f.booking_id, f.station_id, f.fee_type, f.gross_fee_inr, f.payment_status,
                f.payment_channel, f.payment_ref, f.paid_at, sb.vehicle_registration, sb.status AS booking_status
         FROM booking_platform_fees f
         JOIN station_bookings sb ON sb.id = f.booking_id
         ORDER BY f.created_at DESC
         LIMIT 50`
      ).all<any>();
      stationFees = sRes.results || [];
    } else {
      const ph = targetStations.map(() => '?').join(', ');
      const pRes = await env.DB.prepare(
        `SELECT p.id, p.booking_group_id, p.booking_id, p.amount_paise, p.payment_mode,
                p.utr_or_reference, p.payment_state, p.recorded_by_staff_id, p.verified_by_staff_id,
                p.notes, p.paid_at, p.verified_at,
                bg.group_reference, bg.payment_status AS group_payment_status,
                COALESCE(
                  (SELECT COALESCE(b1.station_id, 'hsr-primary') FROM bookings b1 WHERE CAST(b1.id AS TEXT) = p.booking_id LIMIT 1),
                  (SELECT COALESCE(b2.station_id, 'hsr-primary') FROM bookings b2 WHERE b2.booking_group_id = bg.id ORDER BY b2.id ASC LIMIT 1),
                  'hsr-primary'
                ) AS station_id,
                COALESCE(
                  (SELECT b1.booking_code FROM bookings b1 WHERE CAST(b1.id AS TEXT) = p.booking_id LIMIT 1),
                  (SELECT b2.booking_code FROM bookings b2 WHERE b2.booking_group_id = bg.id ORDER BY b2.id ASC LIMIT 1)
                ) AS booking_code
         FROM payments p
         JOIN booking_groups bg ON bg.id = p.booking_group_id
         WHERE EXISTS (
           SELECT 1 FROM bookings b
           WHERE b.booking_group_id = bg.id
             AND COALESCE(b.station_id, 'hsr-primary') IN (${ph})
         )
         AND NOT EXISTS (
           SELECT 1 FROM bookings b
           WHERE b.booking_group_id = bg.id
             AND COALESCE(b.station_id, 'hsr-primary') NOT IN (${ph})
         )
         ORDER BY p.paid_at DESC
         LIMIT 50`
      )
        .bind(...targetStations, ...targetStations)
        .all<any>();
      hsrPayments = pRes.results || [];

      const sRes = await env.DB.prepare(
        `SELECT f.id, f.booking_id, f.station_id, f.fee_type, f.gross_fee_inr, f.payment_status,
                f.payment_channel, f.payment_ref, f.paid_at, sb.vehicle_registration, sb.status AS booking_status
         FROM booking_platform_fees f
         JOIN station_bookings sb ON sb.id = f.booking_id
         WHERE f.station_id IN (${ph})
         ORDER BY f.created_at DESC
         LIMIT 50`
      )
        .bind(...targetStations)
        .all<any>();
      stationFees = sRes.results || [];
    }

    return jsonResponse({ payments: hsrPayments, stationFees }, 200);
  } catch {
    return errorResponse('Failed to load station payments', 500, 'SERVER_ERROR');
  }
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  if (!checkRateLimit(limitKey(request, 'staff-payments-post'), 30, 60_000)) {
    return errorResponse('Too many payment actions. Please wait a moment.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await requireInternalStaff(request, env);
  if (staff instanceof Response) return staff;

  const rawBody = await request.json().catch(() => null);
  const parsed = paymentMutationSchema.safeParse(rawBody);
  if (!parsed.success) {
    return errorResponse('Invalid payment payload', 400, 'VALIDATION_ERROR');
  }

  const input = parsed.data;
  if (!input.bookingGroupId && !input.bookingId && !input.bookingCode && !input.paymentId) {
    return errorResponse('bookingGroupId, bookingId, bookingCode, or paymentId is required', 400, 'MISSING_REFERENCE');
  }

  const normalizedUtr = input.utrOrReference ? normalizeUtr(input.utrOrReference) : null;
  if ((input.paymentMode === 'UPI_QR' || input.paymentMode === 'BANK_TRANSFER') && !normalizedUtr && !input.paymentId) {
    return errorResponse('UTR or bank reference is required for UPI/Bank transfers', 400, 'MISSING_UTR');
  }

  if (input.markAsVerified) {
    let canVerify = staff.role === 'OWNER' || staff.staffRole === 'ADMIN_OWNER';

    if (!canVerify) {
      const row = await env.DB.prepare('SELECT can_verify_payments FROM staff_users WHERE id = ?')
        .bind(staff.id)
        .first<{ can_verify_payments: number }>();
      canVerify = row?.can_verify_payments === 1;
    }

    if (!canVerify) {
      return errorResponse('Forbidden: staff account is not authorized to verify payments', 403, 'FORBIDDEN');
    }
  }

  const db = env.DB;
  const staffActorId = String(staff.id);
  const ts = nowIso();

  type BookingPaymentRow = {
    id: number;
    booking_code: string;
    booking_group_id: string | null;
    station_id: string;
    reservation_state: string;
    payment_state: string;
    total_price_paise_snapshot: number;
    amount_paid_paise: number;
    advance_paise_snapshot: number | null;
  };

  try {
    // 1. Resolve payment / booking / group and authorize station access BEFORE mismatch checks
    let existingPayment: {
      id: string;
      booking_group_id: string;
      booking_id: string | null;
      amount_paise: number;
      payment_state: string;
    } | null = null;

    let targetGroupId: string | null = null;
    let groupBookings: BookingPaymentRow[] = [];
    let matchedBooking: BookingPaymentRow | null = null;

    const loadGroupBookings = async (groupId: string): Promise<BookingPaymentRow[]> => {
      const res = await db
        .prepare(
          `SELECT id, booking_code, booking_group_id, COALESCE(station_id, 'hsr-primary') AS station_id,
                  reservation_state, payment_state, total_price_paise_snapshot, amount_paid_paise, advance_paise_snapshot
           FROM bookings
           WHERE booking_group_id = ?
           ORDER BY id ASC`
        )
        .bind(groupId)
        .all<BookingPaymentRow>();
      return res.results || [];
    };

    if (input.paymentId) {
      // Branch A: existing payment is authoritative for station access
      existingPayment = await db
        .prepare('SELECT id, booking_group_id, booking_id, amount_paise, payment_state FROM payments WHERE id = ?')
        .bind(input.paymentId)
        .first();
      if (!existingPayment) {
        return errorResponse('Payment record not found', 404, 'PAYMENT_NOT_FOUND');
      }

      targetGroupId = existingPayment.booking_group_id;
      groupBookings = await loadGroupBookings(targetGroupId);

      if (groupBookings.length === 0) {
        if (!staff.canAccessAllStations) {
          return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
        }
        return errorResponse('Target booking or booking group not found', 404, 'BOOKING_NOT_FOUND');
      }

      if (!groupBookings.every((b) => assertStationAccess(staff, b.station_id))) {
        return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
      }

      if (input.bookingGroupId && input.bookingGroupId !== existingPayment.booking_group_id) {
        return errorResponse('Payment reference does not match the specified bookingGroupId', 400, 'PAYMENT_REFERENCE_MISMATCH');
      }

      if (existingPayment.booking_id != null) {
        const linkedBooking = groupBookings.find((b) => String(b.id) === String(existingPayment!.booking_id));
        if (!linkedBooking) {
          return errorResponse('Linked booking not found in payment booking group', 400, 'PAYMENT_REFERENCE_MISMATCH');
        }
        if (
          input.bookingId != null &&
          String(input.bookingId) !== String(linkedBooking.id) &&
          String(input.bookingId) !== linkedBooking.booking_code
        ) {
          return errorResponse('Payment reference does not match the specified bookingId', 400, 'PAYMENT_REFERENCE_MISMATCH');
        }
        if (input.bookingCode && input.bookingCode !== linkedBooking.booking_code) {
          return errorResponse('Payment reference does not match the specified bookingCode', 400, 'PAYMENT_REFERENCE_MISMATCH');
        }
        matchedBooking = linkedBooking;
      } else {
        let matchById: BookingPaymentRow | null = null;
        let matchByCode: BookingPaymentRow | null = null;
        if (input.bookingId != null) {
          matchById =
            groupBookings.find(
              (b) => String(b.id) === String(input.bookingId) || b.booking_code === String(input.bookingId)
            ) ?? null;
          if (!matchById) {
            return errorResponse('Payment reference does not match the specified bookingId', 400, 'PAYMENT_REFERENCE_MISMATCH');
          }
        }
        if (input.bookingCode) {
          matchByCode = groupBookings.find((b) => b.booking_code === input.bookingCode) ?? null;
          if (!matchByCode) {
            return errorResponse('Payment reference does not match the specified bookingCode', 400, 'PAYMENT_REFERENCE_MISMATCH');
          }
        }
        if (matchById && matchByCode && matchById.id !== matchByCode.id) {
          return errorResponse('bookingId and bookingCode refer to different bookings', 400, 'PAYMENT_REFERENCE_MISMATCH');
        }
        matchedBooking = matchById ?? matchByCode ?? null;
      }
    } else if (input.bookingId != null || input.bookingCode) {
      // Branch B (booking-targeted)
      const byId =
        input.bookingId != null
          ? await db
              .prepare(
                `SELECT id, booking_code, booking_group_id, COALESCE(station_id, 'hsr-primary') AS station_id,
                        reservation_state, payment_state, total_price_paise_snapshot, amount_paid_paise, advance_paise_snapshot
                 FROM bookings
                 WHERE CAST(id AS TEXT) = ? OR booking_code = ?
                 LIMIT 1`
              )
              .bind(String(input.bookingId), String(input.bookingId))
              .first<BookingPaymentRow>()
          : null;

      const byCode = input.bookingCode
        ? await db
            .prepare(
              `SELECT id, booking_code, booking_group_id, COALESCE(station_id, 'hsr-primary') AS station_id,
                      reservation_state, payment_state, total_price_paise_snapshot, amount_paid_paise, advance_paise_snapshot
               FROM bookings
               WHERE booking_code = ?
               LIMIT 1`
            )
            .bind(input.bookingCode)
            .first<BookingPaymentRow>()
        : null;

      if (byId && !assertStationAccess(staff, byId.station_id)) {
        return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
      }
      if (byCode && !assertStationAccess(staff, byCode.station_id)) {
        return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
      }

      if (input.bookingId != null && input.bookingCode && (!byId || !byCode || byId.id !== byCode.id)) {
        return errorResponse('bookingId and bookingCode refer to different bookings', 400, 'PAYMENT_REFERENCE_MISMATCH');
      }

      const resolvedBooking = byId ?? byCode ?? null;
      if (resolvedBooking) {
        if (!resolvedBooking.booking_group_id) {
          return errorResponse('Booking does not have a linked booking_group_id', 400, 'MISSING_BOOKING_GROUP');
        }
        targetGroupId = resolvedBooking.booking_group_id;
        groupBookings = await loadGroupBookings(targetGroupId);
        if (groupBookings.length === 0) {
          if (!staff.canAccessAllStations) {
            return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
          }
          return errorResponse('Target booking or booking group not found', 404, 'BOOKING_NOT_FOUND');
        }
        if (!groupBookings.every((b) => assertStationAccess(staff, b.station_id))) {
          return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
        }
        if (input.bookingGroupId && input.bookingGroupId !== resolvedBooking.booking_group_id) {
          return errorResponse('Payment reference does not match the specified bookingGroupId', 400, 'PAYMENT_REFERENCE_MISMATCH');
        }
        matchedBooking = groupBookings.find((b) => b.id === resolvedBooking.id) ?? resolvedBooking;
      }
    } else if (input.bookingGroupId) {
      // Branch B (group-targeted)
      targetGroupId = input.bookingGroupId;
      groupBookings = await loadGroupBookings(targetGroupId);
      if (groupBookings.length > 0 && !groupBookings.every((b) => assertStationAccess(staff, b.station_id))) {
        return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
      }
    }

    if (groupBookings.length > 0 && targetGroupId) {
      const groupRow = await db
        .prepare('SELECT id, total_payable_paise FROM booking_groups WHERE id = ?')
        .bind(targetGroupId)
        .first<{ id: string; total_payable_paise: number }>();
      if (!groupRow) {
        return errorResponse('Booking group not found', 404, 'BOOKING_GROUP_NOT_FOUND');
      }

      if (normalizedUtr) {
        const dup = await db
          .prepare('SELECT id, booking_group_id FROM payments WHERE utr_or_reference = ?')
          .bind(normalizedUtr)
          .first<{ id: string; booking_group_id: string }>();
        if (dup && (!existingPayment || dup.id !== existingPayment.id)) {
          return errorResponse('This UTR / reference number has already been recorded', 409, 'DUPLICATE_UTR');
        }
      }

      const targetBookings = matchedBooking ? [matchedBooking] : groupBookings;
      const groupTotalSnapshot = groupBookings.reduce((sum, b) => sum + b.total_price_paise_snapshot, 0);
      const targetDue = targetBookings.reduce(
        (sum, b) => sum + Math.max(b.total_price_paise_snapshot - b.amount_paid_paise, 0),
        0
      );
      const amountPaise = input.amountPaise ?? existingPayment?.amount_paise ?? targetDue;
      if (!amountPaise || amountPaise <= 0) {
        return errorResponse('A positive amountPaise is required', 400, 'INVALID_AMOUNT');
      }

      const paymentId = existingPayment?.id || `pay_${crypto.randomUUID()}`;
      const nextPaymentRecordState = input.markAsVerified ? 'VERIFIED' : 'PENDING_VERIFICATION';
      const creditDelta = input.markAsVerified
        ? existingPayment?.payment_state === 'VERIFIED'
          ? 0
          : amountPaise
        : 0;

      let remaining = creditDelta;
      const updatedPaidMap = new Map<number, number>();
      const bookingUpdates: Array<{
        booking: BookingPaymentRow;
        newAmountPaid: number;
        bookingPaymentState: string;
        nextReservationState: string;
      }> = [];

      for (const b of targetBookings) {
        const due = Math.max(b.total_price_paise_snapshot - b.amount_paid_paise, 0);
        const applied = input.markAsVerified ? Math.min(due, remaining) : 0;
        remaining -= applied;
        const newAmountPaid = input.markAsVerified ? b.amount_paid_paise + applied : b.amount_paid_paise;
        updatedPaidMap.set(b.id, newAmountPaid);

        let bookingPaymentState = b.payment_state;
        let nextReservationState = b.reservation_state;

        if (input.markAsVerified) {
          if (targetBookings.length === 1 || applied > 0 || newAmountPaid > 0) {
            bookingPaymentState = newAmountPaid >= b.total_price_paise_snapshot ? 'PAID_AT_COUNTER' : 'ADVANCE_VERIFIED';
            nextReservationState = ['HELD', 'PENDING_VERIFICATION'].includes(b.reservation_state)
              ? 'CONFIRMED'
              : b.reservation_state;
          }
        } else {
          bookingPaymentState = 'EVIDENCE_SUBMITTED';
          nextReservationState = b.reservation_state === 'HELD' ? 'PENDING_VERIFICATION' : b.reservation_state;
        }

        bookingUpdates.push({
          booking: b,
          newAmountPaid,
          bookingPaymentState,
          nextReservationState,
        });
      }

      const groupTotalAfter = groupBookings.reduce(
        (sum, b) => sum + (updatedPaidMap.get(b.id) ?? b.amount_paid_paise),
        0
      );

      const groupPaymentStatus = input.markAsVerified
        ? groupTotalAfter >= Math.max(groupRow.total_payable_paise, groupTotalSnapshot)
          ? 'PAID'
          : 'PARTIALLY_PAID'
        : 'VERIFICATION_PENDING';

      const primaryBooking = targetBookings[0];

      const paymentWriteStmt = existingPayment
        ? db
            .prepare(
              `UPDATE payments
               SET payment_state = ?,
                   verified_by_staff_id = CASE WHEN ? = 1 THEN ? ELSE verified_by_staff_id END,
                   verified_at = CASE WHEN ? = 1 THEN ? ELSE verified_at END,
                   utr_or_reference = COALESCE(?, utr_or_reference),
                   notes = COALESCE(?, notes)
               WHERE id = ?`
            )
            .bind(
              nextPaymentRecordState,
              input.markAsVerified ? 1 : 0,
              staffActorId,
              input.markAsVerified ? 1 : 0,
              ts,
              normalizedUtr,
              input.notes ?? null,
              paymentId
            )
        : db
            .prepare(
              `INSERT INTO payments (
                id, booking_group_id, booking_id, amount_paise, payment_mode, utr_or_reference,
                payment_state, recorded_by_staff_id, verified_by_staff_id, notes, paid_at, verified_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              paymentId,
              targetGroupId,
              targetBookings.length === 1 ? String(primaryBooking.id) : null,
              amountPaise,
              input.paymentMode,
              normalizedUtr,
              nextPaymentRecordState,
              staffActorId,
              input.markAsVerified ? staffActorId : null,
              input.notes ?? null,
              ts,
              input.markAsVerified ? ts : null
            );

      await db.batch([
        paymentWriteStmt,
        db
          .prepare("UPDATE booking_groups SET payment_status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
          .bind(groupPaymentStatus, targetGroupId),
        ...bookingUpdates.map((u) =>
          db
            .prepare(
              `UPDATE bookings
               SET amount_paid_paise = ?,
                   payment_state = ?,
                   reservation_state = ?,
                   payment_utr_normalized = COALESCE(?, payment_utr_normalized),
                   updated_at = ?
               WHERE id = ?`
            )
            .bind(
              u.newAmountPaid,
              u.bookingPaymentState,
              u.nextReservationState,
              u.booking.id === primaryBooking.id ? normalizedUtr : null,
              ts,
              u.booking.id
            )
        ),
        db
          .prepare(
            `INSERT INTO booking_audit_events (
              booking_id, event_type, actor_type, actor_id, event_payload_json
            ) VALUES (?, ?, 'STAFF', ?, ?)`
          )
          .bind(
            primaryBooking.id,
            input.markAsVerified ? 'STAFF_PAYMENT_VERIFIED' : 'STAFF_PAYMENT_RECORDED',
            staffActorId,
            JSON.stringify({
              paymentId,
              amountPaise,
              paymentMode: input.paymentMode,
              utrOrReference: normalizedUtr,
              stationId: primaryBooking.station_id,
              targetBookingIds: targetBookings.map((b) => String(b.id)),
            })
          ),
        prepareAuditLogStatement(db, {
          actorType: staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
          actorId: staffActorId,
          actionName: input.markAsVerified ? 'STAFF_PAYMENT_VERIFIED' : 'STAFF_PAYMENT_RECORDED',
          entityTable: 'payments',
          entityId: paymentId,
          after: {
            paymentId,
            bookingGroupId: targetGroupId,
            stationId: primaryBooking.station_id,
            amountPaise,
            paymentMode: input.paymentMode,
            markAsVerified: input.markAsVerified,
            groupPaymentStatus,
          },
          ipAddress: extractAuditIp(request),
        }),
      ]);

      return jsonResponse(
        {
          paymentId,
          bookingGroupId: targetGroupId,
          bookingId: targetBookings.length === 1 ? String(primaryBooking.id) : null,
          bookingCode: targetBookings.length === 1 ? primaryBooking.booking_code : null,
          stationId: primaryBooking.station_id,
          paymentState: nextPaymentRecordState,
          groupPaymentStatus,
          bookingPaymentState: bookingUpdates[0].bookingPaymentState,
          reservationState: bookingUpdates[0].nextReservationState,
          amountPaidPaise: targetBookings.length === 1 ? bookingUpdates[0].newAmountPaid : groupTotalAfter,
        },
        200
      );
    }

    // 3. Fallback: resolve multi-station booking (`station_bookings`)
    const stationBookingLookupId = input.bookingId != null ? String(input.bookingId) : null;
    const stationBookingLookupCode = input.bookingCode ? input.bookingCode.trim() : null;
    if (stationBookingLookupId && stationBookingLookupCode && stationBookingLookupId !== stationBookingLookupCode) {
      return errorResponse('Payment reference does not match booking identifier', 400, 'PAYMENT_REFERENCE_MISMATCH');
    }
    const stationBookingRef = stationBookingLookupId || stationBookingLookupCode;
    if (stationBookingRef) {
      const sb = await db
        .prepare('SELECT id, station_id, status, platform_fee_inr FROM station_bookings WHERE id = ?')
        .bind(stationBookingRef)
        .first<{ id: string; station_id: string; status: string; platform_fee_inr: number }>();

      if (sb) {
        if (!assertStationAccess(staff, sb.station_id)) {
          return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
        }
        if (input.bookingGroupId) {
          return errorResponse('Payment reference does not match station booking', 400, 'PAYMENT_REFERENCE_MISMATCH');
        }

        const workflow = await db
          .prepare(
            `SELECT status, partner_commitment_state, payment_state
             FROM station_bookings WHERE id = ?`
          )
          .bind(sb.id)
          .first<{ status: string; partner_commitment_state: string; payment_state: string }>();
        if (!workflow) return errorResponse('Station booking not found', 404, 'BOOKING_NOT_FOUND');
        if (workflow.partner_commitment_state === 'MANUAL_PENDING' || workflow.partner_commitment_state === 'MANUAL_DECLINED') {
          return errorResponse(
            'Partner commitment must be recorded before payment is requested or verified.',
            409,
            'PARTNER_ACCEPTANCE_REQUIRED'
          );
        }

        const existingFee = await db
          .prepare('SELECT payment_status FROM booking_platform_fees WHERE booking_id = ?')
          .bind(sb.id)
          .first<{ payment_status: string }>();

        if (
          input.markAsVerified &&
          (workflow.status === 'NO_SHOW' ||
            workflow.payment_state === 'REFUND_PENDING' ||
            workflow.payment_state === 'REFUNDED' ||
            existingFee?.payment_status === 'REFUND_PENDING' ||
            existingFee?.payment_status === 'REFUNDED')
        ) {
          return errorResponse(
            `Cannot verify payment for a booking in ${workflow.status} / ${workflow.payment_state} state.`,
            409,
            'PAYMENT_STATE_IMMUTABLE'
          );
        }

        if (
          !input.markAsVerified &&
          (workflow.payment_state === 'VERIFIED' ||
            workflow.payment_state === 'LATE_VERIFIED' ||
            workflow.payment_state === 'REFUND_PENDING' ||
            workflow.payment_state === 'REFUNDED' ||
            ['CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'EXPIRED', 'CANCELLED', 'NO_SHOW'].includes(workflow.status))
        ) {
          return errorResponse(
            'Cannot downgrade payment state on a verified or finalized booking.',
            409,
            'PAYMENT_DOWNGRADE_NOT_ALLOWED'
          );
        }

        if (input.markAsVerified && sb.platform_fee_inr > 0 && input.amountPaise === undefined) {
          return errorResponse('Explicit amountPaise matching the exact HSR fee is required to verify payment.', 400, 'AMOUNT_REQUIRED');
        }
        if (input.amountPaise !== undefined && input.amountPaise !== sb.platform_fee_inr * 100) {
          return errorResponse('Enter the exact HSR fee for this booking, excluding the station tariff.', 409, 'FEE_AMOUNT_MISMATCH');
        }
        const feeStatus = input.markAsVerified ? 'PAID' : 'PENDING';
        const nextPaymentState = input.markAsVerified ? 'VERIFIED' : 'PENDING';
        const mayConfirm = input.markAsVerified &&
          (workflow.status === 'PENDING' || workflow.status === 'EXPIRED');
        const nextBookingStatus = mayConfirm ? 'CONFIRMED' : workflow.status;
        const feeStatement = db.prepare(
          `UPDATE booking_platform_fees
           SET payment_status = ?,
               payment_channel = ?,
               payment_ref = COALESCE(?, payment_ref),
               paid_at = CASE WHEN ? = 'PAID' THEN datetime('now') ELSE paid_at END,
               updated_at = datetime('now')
           WHERE booking_id = ?`
        );
        const bookingStatement = db.prepare(
          `UPDATE station_bookings
           SET status = ?, payment_state = ?, updated_at = datetime('now')
           WHERE id = ?`
        );

        let lateVerified = input.markAsVerified && workflow.status === 'CANCELLED';
        const sbAuditIp = extractAuditIp(request);
        const sbActorType = staff.role === 'OWNER' ? 'ADMIN' : 'STAFF';
        if (input.markAsVerified && workflow.status === 'EXPIRED') {
          try {
            await db.batch([
              feeStatement.bind(feeStatus, input.paymentMode, normalizedUtr, feeStatus, sb.id),
              bookingStatement.bind('CONFIRMED', 'VERIFIED', sb.id),
              prepareAuditLogStatement(db, {
                actorType: sbActorType,
                actorId: staffActorId,
                actionName: 'STATION_PAYMENT_VERIFIED',
                entityTable: 'station_bookings',
                entityId: sb.id,
                before: {
                  status: workflow.status,
                  paymentState: workflow.payment_state,
                  feePaymentStatus: existingFee?.payment_status ?? null,
                },
                after: {
                  stationId: sb.station_id,
                  status: 'CONFIRMED',
                  paymentState: 'VERIFIED',
                  feePaymentStatus: feeStatus,
                  paymentMode: input.paymentMode,
                },
                ipAddress: sbAuditIp,
              }),
            ]);
          } catch (error) {
            const message = String((error as Error)?.message || '');
            const isReactivationConflict =
              message.includes('SLOT_CAPACITY_EXCEEDED') ||
              message.includes('DAILY_CAPACITY_EXCEEDED') ||
              message.includes('UNIQUE constraint failed: station_bookings.idempotency_key_hash') ||
              message.includes('idx_station_booking_idempotency_active');
            if (!isReactivationConflict) {
              throw error;
            }
            lateVerified = true;
          }
        }

        if (lateVerified) {
          await db.batch([
            feeStatement.bind(feeStatus, input.paymentMode, normalizedUtr, feeStatus, sb.id),
            bookingStatement.bind(workflow.status, 'LATE_VERIFIED', sb.id),
            prepareAuditLogStatement(db, {
              actorType: sbActorType,
              actorId: staffActorId,
              actionName: 'STATION_PAYMENT_LATE_VERIFIED',
              entityTable: 'station_bookings',
              entityId: sb.id,
              before: {
                status: workflow.status,
                paymentState: workflow.payment_state,
                feePaymentStatus: existingFee?.payment_status ?? null,
              },
              after: {
                stationId: sb.station_id,
                status: workflow.status,
                paymentState: 'LATE_VERIFIED',
                feePaymentStatus: feeStatus,
                paymentMode: input.paymentMode,
              },
              ipAddress: sbAuditIp,
            }),
          ]);
        } else if (!(input.markAsVerified && workflow.status === 'EXPIRED')) {
          await db.batch([
            feeStatement.bind(feeStatus, input.paymentMode, normalizedUtr, feeStatus, sb.id),
            bookingStatement.bind(nextBookingStatus, nextPaymentState, sb.id),
            prepareAuditLogStatement(db, {
              actorType: sbActorType,
              actorId: staffActorId,
              actionName: input.markAsVerified ? 'STATION_PAYMENT_VERIFIED' : 'STATION_PAYMENT_RECORDED',
              entityTable: 'station_bookings',
              entityId: sb.id,
              before: {
                status: workflow.status,
                paymentState: workflow.payment_state,
                feePaymentStatus: existingFee?.payment_status ?? null,
              },
              after: {
                stationId: sb.station_id,
                status: nextBookingStatus,
                paymentState: nextPaymentState,
                feePaymentStatus: feeStatus,
                paymentMode: input.paymentMode,
              },
              ipAddress: sbAuditIp,
            }),
          ]);
        }

        const persistedBooking = await db
          .prepare('SELECT status, payment_state FROM station_bookings WHERE id = ?')
          .bind(sb.id)
          .first<{ status: string; payment_state: string }>();
        const persistedFee = await db
          .prepare('SELECT payment_status FROM booking_platform_fees WHERE booking_id = ?')
          .bind(sb.id)
          .first<{ payment_status: string }>();

        const finalBookingStatus = persistedBooking?.status ?? (lateVerified ? workflow.status : nextBookingStatus);
        const finalPaymentState = persistedBooking?.payment_state ?? (lateVerified ? 'LATE_VERIFIED' : nextPaymentState);
        const finalFeeStatus = persistedFee?.payment_status ?? feeStatus;

        return jsonResponse(
          {
            bookingId: sb.id,
            stationId: sb.station_id,
            feePaymentStatus: finalFeeStatus,
            paymentState: finalPaymentState,
            bookingStatus: finalBookingStatus,
            requiresRefundReview: finalPaymentState === 'LATE_VERIFIED',
          },
          200
        );
      }
    }

    return errorResponse('Target booking or booking group not found', 404, 'BOOKING_NOT_FOUND');
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.includes('UNIQUE constraint failed') && msg.includes('utr_or_reference')) {
      return errorResponse('Duplicate UTR / reference number', 409, 'DUPLICATE_UTR');
    }
    return errorResponse('Failed to record staff payment', 500, 'SERVER_ERROR');
  }
};
