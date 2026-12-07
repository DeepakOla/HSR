import type { APIRoute } from 'astro';
import { z } from 'zod';
import { assertStationAccess, getStaffContext, hashStaffPassword, requireStationScope, validateStaffCredentialPolicy } from '../../../lib/auth';
import { extractAuditIp, prepareAuditLogStatement } from '../../../lib/audit';
import { getDb, queryAll } from '../../../lib/db';
import { todayInIndia } from '../../../lib/expiry';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse } from '../../../lib/utils';

const partnerPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('UPSERT_OVERRIDE'),
    stationId: z.string().trim().min(2).max(64).optional(),
    slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slotCode: z.string().trim().min(2).max(64).default('__ALL__'),
    isClosed: z.boolean().default(true),
    overrideMaxVehicles: z.number().int().min(0).max(100).nullable().optional(),
    overrideMaxCylinders: z.number().int().min(0).max(500).nullable().optional(),
    reason: z.string().trim().max(240).optional().nullable(),
  }),
  z.object({
    action: z.literal('UPDATE_BOOKING_STATUS'),
    stationId: z.string().trim().min(2).max(64),
    bookingId: z.string().trim().min(3).max(80),
    status: z.enum(['CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW', 'CANCELLED']),
  }),
  z.object({
    action: z.literal('ACCEPT_BOOKING'),
    stationId: z.string().trim().min(2).max(64).optional(),
    bookingId: z.string().trim().min(3).max(80),
  }),
  z.object({
    action: z.literal('DECLINE_BOOKING'),
    stationId: z.string().trim().min(2).max(64).optional(),
    bookingId: z.string().trim().min(3).max(80),
    reason: z.string().trim().max(240).optional().nullable(),
  }),
  z.object({
    action: z.literal('UPSERT_STAFF'),
    stationId: z.string().trim().min(2).max(64),
    email: z.string().trim().email().max(160),
    pin: z.string().max(64).optional(),
    stationRole: z.enum(['STATION_OPERATOR', 'STATION_OWNER']).default('STATION_OPERATOR'),
  }),
  z.object({
    action: z.literal('TOGGLE_STAFF'),
    stationId: z.string().trim().min(2).max(64),
    email: z.string().trim().email().max(160),
    isActive: z.boolean(),
  }),
]);

export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('Database unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await getStaffContext(request, env);
  if (!staff) return errorResponse('Staff authentication required', 401, 'UNAUTHORIZED');

  const db = getDb({ locals } as any);
  const allStations = await queryAll<any>(
    db,
    'SELECT * FROM stations ORDER BY is_owned_by_hsr DESC, name ASC'
  );
  const accessibleStations = allStations.filter((s) => assertStationAccess(staff, s.id));

  const requestedStationId = (url.searchParams.get('stationId') || '').trim();
  const targetStationId =
    requestedStationId || staff.defaultStationId || accessibleStations[0]?.id || '';

  if (!targetStationId || !assertStationAccess(staff, targetStationId)) {
    return errorResponse(
      'Forbidden: staff account does not have access to this station',
      403,
      'STATION_FORBIDDEN'
    );
  }

  const fromDate = (url.searchParams.get('fromDate') || todayInIndia()).trim();
  const addDaysIso = (baseIso: string, offset: number): string => {
    const dt = new Date(`${baseIso}T00:00:00Z`);
    if (Number.isNaN(dt.getTime())) return baseIso;
    dt.setUTCDate(dt.getUTCDate() + offset);
    return dt.toISOString().slice(0, 10);
  };
  const windowDates = Array.from({ length: 7 }, (_, i) => addDaysIso(fromDate, i));
  const summaryEndDate = windowDates[windowDates.length - 1];

  const [station, quotas, overrides, allocations, bookings, summaryRows] = await Promise.all([
    db.prepare('SELECT * FROM stations WHERE id = ?').bind(targetStationId).first<any>(),
    queryAll(
      db,
      'SELECT * FROM station_weekday_quotas WHERE station_id = ? ORDER BY day_of_week ASC, slot_start_time ASC',
      [targetStationId]
    ),
    queryAll(
      db,
      `SELECT * FROM station_date_overrides
       WHERE station_id = ? AND slot_date >= ?
       ORDER BY slot_date ASC, slot_code ASC
       LIMIT 60`,
      [targetStationId, fromDate]
    ),
    queryAll(
      db,
      `SELECT * FROM station_slot_allocations
       WHERE station_id = ? AND slot_date >= ?
       ORDER BY slot_date ASC, slot_code ASC
       LIMIT 100`,
      [targetStationId, fromDate]
    ),
    queryAll(
      db,
      `SELECT * FROM station_bookings
       WHERE station_id = ? AND slot_date >= ?
       ORDER BY slot_date ASC, created_at DESC
       LIMIT 100`,
      [targetStationId, fromDate]
    ),
    queryAll<any>(
      db,
      `SELECT
         slot_date,
         SUM(CASE WHEN status NOT IN ('CANCELLED', 'NO_SHOW', 'EXPIRED') THEN 1 ELSE 0 END) AS total_bookings,
         SUM(CASE WHEN partner_status = 'PENDING_PARTNER' AND status NOT IN ('CANCELLED', 'NO_SHOW', 'EXPIRED') THEN 1 ELSE 0 END) AS pending_partner_count,
         SUM(CASE WHEN partner_status = 'ACCEPTED' AND status NOT IN ('CANCELLED', 'NO_SHOW', 'EXPIRED') THEN 1 ELSE 0 END) AS accepted_count,
         SUM(CASE WHEN status IN ('CHECKED_IN', 'COMPLETED') THEN 1 ELSE 0 END) AS checked_in_or_completed_count,
         SUM(CASE WHEN status NOT IN ('CANCELLED', 'NO_SHOW', 'EXPIRED') THEN booked_cylinder_count ELSE 0 END) AS total_cylinders
       FROM station_bookings
       WHERE station_id = ? AND slot_date >= ? AND slot_date <= ?
       GROUP BY slot_date
       ORDER BY slot_date ASC`,
      [targetStationId, fromDate, summaryEndDate]
    ).catch(() => []),
  ]);

  if (!station) {
    return errorResponse('Station not found', 404, 'STATION_NOT_FOUND');
  }

  const summaryByDate = new Map(summaryRows.map((r) => [String(r.slot_date), r]));
  const arrivalSummary = windowDates.map((date) => {
    const row = summaryByDate.get(date);
    return {
      date,
      totalBookings: Number(row?.total_bookings ?? 0),
      pendingPartnerCount: Number(row?.pending_partner_count ?? 0),
      acceptedCount: Number(row?.accepted_count ?? 0),
      checkedInOrCompletedCount: Number(row?.checked_in_or_completed_count ?? 0),
      totalCylinders: Number(row?.total_cylinders ?? 0),
    };
  });

  const canManageTeam =
    staff.canAccessAllStations ||
    staff.role === 'OWNER' ||
    staff.stationRoles[targetStationId] === 'STATION_OWNER';

  let teamMembers: any[] = [];
  if (canManageTeam) {
    teamMembers = await queryAll(
      db,
      `SELECT ssa.user_identifier AS email,
              ssa.role AS station_role,
              ssa.is_active AS access_active,
              COALESCE(su.staff_role, su.role) AS staff_role,
              COALESCE(su.is_active, 0) AS user_active,
              CASE WHEN length(trim(COALESCE(su.password_hash, ''))) > 0 THEN 1 ELSE 0 END AS has_pin
       FROM station_staff_access ssa
       LEFT JOIN staff_users su ON lower(su.email) = lower(ssa.user_identifier)
       WHERE ssa.station_id = ? AND ssa.role != 'SUPER_ADMIN'
       ORDER BY CASE WHEN ssa.role = 'STATION_OWNER' THEN 0 ELSE 1 END, ssa.created_at DESC`,
      [targetStationId]
    ).catch(() => []);
  }

  return jsonResponse({
    station,
    accessibleStations,
    quotas,
    overrides,
    allocations,
    bookings,
    arrivalSummary,
    canManageTeam,
    teamMembers,
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('Database unavailable', 500, 'DB_UNAVAILABLE');

  const rawBody = (await request.json().catch(() => null)) as Record<string, any> | null;
  if (!rawBody || typeof rawBody !== 'object') {
    return errorResponse('Invalid JSON payload', 400, 'INVALID_BODY');
  }

  const normalizedPayload = rawBody.action ? rawBody : { action: 'UPSERT_OVERRIDE', ...rawBody };
  const parsed = partnerPostSchema.safeParse(normalizedPayload);
  if (!parsed.success) {
    return errorResponse('Invalid partner schedule payload', 400, 'VALIDATION_ERROR');
  }

  const data = parsed.data;
  const staffPreCheck = await getStaffContext(request, env);
  if (!staffPreCheck) return errorResponse('Staff authentication required', 401, 'UNAUTHORIZED');

  const targetStationId = data.stationId || staffPreCheck.defaultStationId;
  if (!targetStationId) {
    return errorResponse('stationId is required', 400, 'MISSING_STATION_ID');
  }

  const scoped = await requireStationScope(request, env, targetStationId);
  if (scoped instanceof Response) return scoped;

  const db = getDb({ locals } as any);

  if (data.action === 'UPSERT_OVERRIDE') {
    await db.batch([
      db
        .prepare(
          `INSERT INTO station_date_overrides (
            station_id, slot_date, slot_code, is_closed, override_max_vehicles, override_max_cylinders, reason
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(station_id, slot_date, slot_code) DO UPDATE SET
            is_closed = excluded.is_closed,
            override_max_vehicles = excluded.override_max_vehicles,
            override_max_cylinders = excluded.override_max_cylinders,
            reason = excluded.reason`
        )
        .bind(
          targetStationId,
          data.slotDate,
          data.slotCode,
          data.isClosed ? 1 : 0,
          data.overrideMaxVehicles ?? null,
          data.overrideMaxCylinders ?? null,
          data.reason ?? null
        ),
      prepareAuditLogStatement(db, {
        actorType: scoped.staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
        actorId: String(scoped.staff.id),
        actionName: 'PARTNER_OVERRIDE_UPSERTED',
        entityTable: 'station_date_overrides',
        entityId: `${targetStationId}:${data.slotDate}:${data.slotCode}`,
        after: {
          stationId: targetStationId,
          slotDate: data.slotDate,
          slotCode: data.slotCode,
          isClosed: data.isClosed,
          overrideMaxVehicles: data.overrideMaxVehicles ?? null,
          overrideMaxCylinders: data.overrideMaxCylinders ?? null,
        },
        ipAddress: extractAuditIp(request),
      }),
    ]);

    return jsonResponse({
      updated: true,
      stationId: targetStationId,
      slotDate: data.slotDate,
      slotCode: data.slotCode,
      isClosed: data.isClosed,
    });
  }

  if (data.action === 'UPSERT_STAFF' || data.action === 'TOGGLE_STAFF') {
    const canManageTeam =
      scoped.staff.canAccessAllStations ||
      scoped.staff.role === 'OWNER' ||
      scoped.staff.stationRoles[targetStationId] === 'STATION_OWNER';
    if (!canManageTeam) {
      return errorResponse(
        'Forbidden: only the Station Owner or HSR Admin can manage station staff.',
        403,
        'TEAM_FORBIDDEN'
      );
    }

    const memberEmail = data.email.trim().toLowerCase();
    const existingStaff = await db
      .prepare('SELECT id, role, account_scope, default_station_id FROM staff_users WHERE lower(email) = ? LIMIT 1')
      .bind(memberEmail)
      .first<{
        id: number;
        role: string;
        account_scope: string | null;
        default_station_id: string | null;
      }>();

    if (existingStaff?.role === 'OWNER' && scoped.staff.role !== 'OWNER') {
      return errorResponse('Forbidden: cannot modify platform owner accounts.', 403, 'OWNER_PROTECTED');
    }

    if (scoped.staff.accountScope === 'PARTNER') {
      if (existingStaff && (existingStaff.account_scope !== 'PARTNER' || existingStaff.role === 'OWNER')) {
        return errorResponse(
          'Forbidden: cannot modify internal or owner accounts',
          403,
          'INTERNAL_ACCOUNT_PROTECTED'
        );
      }

      const activeAccessRows = await queryAll<{ station_id: string }>(
        db,
        'SELECT station_id FROM station_staff_access WHERE lower(user_identifier) = ? AND is_active = 1',
        [memberEmail]
      );
      if (
        activeAccessRows.some((row) => row.station_id !== targetStationId) ||
        (existingStaff?.default_station_id && existingStaff.default_station_id !== targetStationId)
      ) {
        return errorResponse(
          'Forbidden: cannot modify staff belonging to another station',
          403,
          'CROSS_STATION_FORBIDDEN'
        );
      }
    }

    if (data.action === 'TOGGLE_STAFF') {
      if (memberEmail === scoped.staff.email.toLowerCase() && !data.isActive) {
        return errorResponse('You cannot deactivate your own active station access.', 400, 'CANNOT_DEACTIVATE_SELF');
      }
      await db.batch([
        db
          .prepare(
            `UPDATE station_staff_access
             SET is_active = ?
             WHERE station_id = ? AND lower(user_identifier) = ? AND role != 'SUPER_ADMIN'`
          )
          .bind(data.isActive ? 1 : 0, targetStationId, memberEmail),
        prepareAuditLogStatement(db, {
          actorType: scoped.staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
          actorId: String(scoped.staff.id),
          actionName: 'PARTNER_STAFF_TOGGLED',
          entityTable: 'station_staff_access',
          entityId: `${targetStationId}:${memberEmail}`,
          after: { stationId: targetStationId, isActive: data.isActive },
          ipAddress: extractAuditIp(request),
        }),
      ]);
      return jsonResponse({
        updated: true,
        stationId: targetStationId,
        email: memberEmail,
        isActive: data.isActive,
      });
    }

    const allowedStationRole =
      scoped.staff.role === 'OWNER' ? data.stationRole : 'STATION_OPERATOR';
    const upsertStmts = [];
    let passwordUpdated = false;

    if (!existingStaff) {
      if (!data.pin || !data.pin.trim()) {
        return errorResponse('Please set an initial PIN (6+ digits) or password (8+ characters) for new staff.', 400, 'PIN_REQUIRED');
      }
      const policy = validateStaffCredentialPolicy(data.pin);
      if (!policy.ok) {
        return errorResponse(policy.message, 400, 'VALIDATION_ERROR');
      }
      const pwHash = await hashStaffPassword(policy.value);
      passwordUpdated = true;
      upsertStmts.push(
        db
          .prepare(
            `INSERT INTO staff_users (
              email, role, staff_role, account_scope, password_hash, default_station_id, can_access_all_stations, can_verify_payments, is_active
            ) VALUES (?, 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', ?, ?, 0, 1, 1)`
          )
          .bind(memberEmail, pwHash, targetStationId)
      );
    } else if (data.pin !== undefined && existingStaff.role !== 'OWNER') {
      const policy = validateStaffCredentialPolicy(data.pin);
      if (!policy.ok) {
        return errorResponse(policy.message, 400, 'VALIDATION_ERROR');
      }
      const pwHash = await hashStaffPassword(policy.value);
      passwordUpdated = true;
      upsertStmts.push(
        db
          .prepare('UPDATE staff_users SET password_hash = ?, is_active = 1 WHERE id = ?')
          .bind(pwHash, existingStaff.id)
      );
    }

    upsertStmts.push(
      db
        .prepare(
          `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
           VALUES (?, ?, ?, 1)
           ON CONFLICT(station_id, user_identifier) DO UPDATE SET
             role = CASE WHEN station_staff_access.role = 'SUPER_ADMIN' THEN 'SUPER_ADMIN' ELSE excluded.role END,
             is_active = 1`
        )
        .bind(targetStationId, memberEmail, allowedStationRole)
    );

    upsertStmts.push(
      prepareAuditLogStatement(db, {
        actorType: scoped.staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
        actorId: String(scoped.staff.id),
        actionName: 'PARTNER_STAFF_UPSERTED',
        entityTable: 'station_staff_access',
        entityId: `${targetStationId}:${memberEmail}`,
        after: {
          stationId: targetStationId,
          stationRole: allowedStationRole,
          isNewUser: !existingStaff,
          passwordUpdated,
        },
        ipAddress: extractAuditIp(request),
      })
    );

    await db.batch(upsertStmts);

    return jsonResponse({
      updated: true,
      stationId: targetStationId,
      email: memberEmail,
      stationRole: allowedStationRole,
    });
  }

  const existingBooking = await db
    .prepare(
      `SELECT id, station_id, slot_date, slot_code, booked_cylinder_count, status, partner_status,
              partner_commitment_state, payment_state, platform_fee_inr
       FROM station_bookings WHERE id = ? AND station_id = ?`
    )
    .bind(data.bookingId, targetStationId)
    .first<{
      id: string;
      station_id: string;
      slot_date: string;
      slot_code: string;
      booked_cylinder_count: number;
      status: string;
      partner_status: string;
      partner_commitment_state: string;
      payment_state: string;
      platform_fee_inr: number;
    }>();

  if (!existingBooking) {
    return errorResponse('Booking not found for this station', 404, 'NOT_FOUND');
  }

  const allowedStatusTransitions: Record<string, string[]> = {
    PENDING: ['CONFIRMED', 'CANCELLED', 'EXPIRED'],
    CONFIRMED: ['CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW'],
    CHECKED_IN: ['COMPLETED', 'CANCELLED', 'NO_SHOW'],
    EXPIRED: ['CONFIRMED'],
  };

  if (
    data.action === 'UPDATE_BOOKING_STATUS' &&
    ['CANCELLED', 'COMPLETED', 'NO_SHOW', 'EXPIRED'].includes(existingBooking.status) &&
    data.status !== existingBooking.status
  ) {
    return errorResponse(
      'Booking was already declined, expired, or finalized; slot capacity unchanged.',
      409,
      'ALREADY_FINALIZED'
    );
  }

  if (
    data.action === 'UPDATE_BOOKING_STATUS' &&
    existingBooking.status !== data.status &&
    !allowedStatusTransitions[existingBooking.status]?.includes(data.status)
  ) {
    return errorResponse(
      `Booking cannot move from ${existingBooking.status} to ${data.status}.`,
      409,
      'INVALID_BOOKING_TRANSITION'
    );
  }

  if (data.action === 'UPDATE_BOOKING_STATUS' && data.status === 'CONFIRMED') {
    if (
      existingBooking.partner_commitment_state === 'MANUAL_PENDING' ||
      existingBooking.partner_commitment_state === 'MANUAL_DECLINED'
    ) {
      return errorResponse(
        'Partner commitment must be accepted via ACCEPT_BOOKING before confirming.',
        409,
        'PARTNER_ACCEPTANCE_REQUIRED'
      );
    }
    if (Number(existingBooking.platform_fee_inr || 0) > 0 && existingBooking.payment_state !== 'VERIFIED') {
      return errorResponse(
        'Platform fee payment must be verified before confirming this booking.',
        409,
        'PAYMENT_VERIFICATION_REQUIRED'
      );
    }
  }

  const cancelFeeStatement = (bookingId: string) =>
    db
      .prepare(
        `UPDATE booking_platform_fees
         SET payment_status = CASE
               WHEN payment_status = 'PAID' THEN 'REFUND_PENDING'
               WHEN payment_status = 'PENDING' THEN 'FAILED'
               WHEN payment_status = 'WAIVED' AND gross_fee_inr > 0 THEN 'FAILED'
               ELSE payment_status
             END,
             updated_at = datetime('now')
         WHERE booking_id = ?
           AND payment_status IN ('PENDING', 'PAID', 'WAIVED')
           AND EXISTS (
             SELECT 1 FROM station_bookings
             WHERE station_bookings.id = booking_platform_fees.booking_id
               AND station_bookings.status = 'CANCELLED'
           )`
      )
      .bind(bookingId);

  const mapScheduleMutationError = (error: unknown): Response => {
    const msg = String((error as Error)?.message || '');
    if (msg.includes('PARTNER_ACCEPTANCE_REQUIRED')) {
      return errorResponse(
        'Partner commitment must be accepted before payment or confirmation.',
        409,
        'PARTNER_ACCEPTANCE_REQUIRED'
      );
    }
    if (msg.includes('BOOKING_CONFIRMATION_NOT_AUTHORIZED')) {
      return errorResponse(
        'Booking cannot be confirmed until partner acceptance and payment verification complete.',
        409,
        'BOOKING_CONFIRMATION_NOT_AUTHORIZED'
      );
    }
    if (msg.includes('INVALID_BOOKING_TRANSITION')) {
      return errorResponse('Booking status transition is not allowed.', 409, 'INVALID_BOOKING_TRANSITION');
    }
    if (msg.includes('SLOT_CAPACITY_EXCEEDED')) {
      return errorResponse('Slot capacity would be exceeded for this operation.', 409, 'SLOT_FULL');
    }
    if (msg.includes('DAILY_CAPACITY_EXCEEDED')) {
      return errorResponse('Daily station cylinder capacity would be exceeded.', 409, 'DAILY_CAPACITY_FULL');
    }
    if (
      msg.includes('UNIQUE constraint failed: station_bookings.idempotency_key_hash') ||
      msg.includes('idx_station_booking_idempotency_active')
    ) {
      return errorResponse('An active booking already exists for this vehicle and slot.', 409, 'IDEMPOTENCY_REPLAY');
    }
    return errorResponse(msg || 'Failed to update partner booking state.', 500, 'BOOKING_UPDATE_FAILED');
  };

  try {
    if (data.action === 'ACCEPT_BOOKING') {
      const acceptRes = await db.batch([
        db
          .prepare(
            `UPDATE station_bookings
             SET partner_status = 'ACCEPTED',
                 partner_commitment_state = 'MANUAL_ACCEPTED',
                 payment_state = CASE WHEN platform_fee_inr > 0 THEN 'PENDING' ELSE 'NOT_REQUIRED' END,
                 status = CASE WHEN platform_fee_inr > 0 THEN 'PENDING' ELSE 'CONFIRMED' END,
                 hold_expires_at = CASE
                   WHEN platform_fee_inr > 0 THEN datetime(
                     'now',
                     '+' || (SELECT pending_slot_expiry_minutes FROM platform_settings WHERE id = 1) || ' minutes'
                   )
                   ELSE NULL
                 END,
                 partner_decision_at = datetime('now'),
                 updated_at = datetime('now')
             WHERE id = ?
               AND station_id = ?
               AND partner_commitment_state = 'MANUAL_PENDING'
               AND status = 'PENDING'`
          )
          .bind(data.bookingId, targetStationId),
        db
          .prepare(
            `UPDATE booking_platform_fees
             SET payment_status = CASE WHEN gross_fee_inr > 0 THEN 'PENDING' ELSE 'WAIVED' END,
                 updated_at = datetime('now')
             WHERE booking_id = ?
               AND EXISTS (
                 SELECT 1 FROM station_bookings
                 WHERE station_bookings.id = booking_platform_fees.booking_id
                   AND station_bookings.partner_commitment_state = 'MANUAL_ACCEPTED'
               )`
          )
          .bind(data.bookingId),
        prepareAuditLogStatement(db, {
          actorType: scoped.staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
          actorId: String(scoped.staff.id),
          actionName: 'PARTNER_BOOKING_ACCEPTED',
          entityTable: 'station_bookings',
          entityId: data.bookingId,
          before: {
            status: existingBooking.status,
            partnerCommitmentState: existingBooking.partner_commitment_state,
            paymentState: existingBooking.payment_state,
          },
          after: {
            stationId: targetStationId,
            status: existingBooking.platform_fee_inr > 0 ? 'PENDING' : 'CONFIRMED',
            partnerCommitmentState: 'MANUAL_ACCEPTED',
            paymentState: existingBooking.platform_fee_inr > 0 ? 'PENDING' : 'NOT_REQUIRED',
          },
          ipAddress: extractAuditIp(request),
        }),
      ]);

      if ((acceptRes[0]?.meta?.changes ?? 0) < 1) {
        return errorResponse(
          'Booking is not awaiting partner acceptance or was already decided.',
          409,
          'INVALID_BOOKING_STATE'
        );
      }

      return jsonResponse({
        updated: true,
        bookingId: data.bookingId,
        stationId: targetStationId,
        partnerStatus: 'ACCEPTED',
        status: existingBooking.platform_fee_inr > 0 ? 'PENDING' : 'CONFIRMED',
        paymentState: existingBooking.platform_fee_inr > 0 ? 'PENDING' : 'NOT_REQUIRED',
      });
    }

    if (data.action === 'DECLINE_BOOKING') {
      const declineReason = data.reason?.trim() || 'Declined by partner station';
      const declineRes = await db.batch([
        db
          .prepare(
            `UPDATE station_bookings
             SET partner_status = 'DECLINED',
                 partner_commitment_state = 'MANUAL_DECLINED',
                 status = 'CANCELLED',
                 payment_state = CASE
                   WHEN payment_state = 'PENDING' THEN 'FAILED'
                   WHEN payment_state = 'VERIFIED' THEN 'REFUND_PENDING'
                   ELSE payment_state
                 END,
                 partner_decision_at = datetime('now'),
                 partner_decline_reason = ?,
                 cancellation_reason = COALESCE(cancellation_reason, ?),
                 updated_at = datetime('now')
             WHERE id = ?
               AND station_id = ?
               AND partner_commitment_state = 'MANUAL_PENDING'
               AND status = 'PENDING'`
          )
          .bind(declineReason, declineReason, data.bookingId, targetStationId),
        cancelFeeStatement(data.bookingId),
        prepareAuditLogStatement(db, {
          actorType: scoped.staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
          actorId: String(scoped.staff.id),
          actionName: 'PARTNER_BOOKING_DECLINED',
          entityTable: 'station_bookings',
          entityId: data.bookingId,
          before: {
            status: existingBooking.status,
            partnerCommitmentState: existingBooking.partner_commitment_state,
            paymentState: existingBooking.payment_state,
          },
          after: {
            stationId: targetStationId,
            status: 'CANCELLED',
            partnerCommitmentState: 'MANUAL_DECLINED',
            reason: declineReason,
          },
          ipAddress: extractAuditIp(request),
        }),
      ]);

      if ((declineRes[0]?.meta?.changes ?? 0) < 1) {
        return errorResponse(
          'Booking was already declined or finalized; slot capacity unchanged.',
          409,
          'ALREADY_FINALIZED'
        );
      }

      return jsonResponse({
        updated: true,
        bookingId: data.bookingId,
        stationId: targetStationId,
        partnerStatus: 'DECLINED',
        status: 'CANCELLED',
        capacityReleased: true,
      });
    }

    const updateBookingStmt = db
      .prepare(
        `UPDATE station_bookings
         SET status = ?,
             payment_state = CASE
               WHEN ? = 'CANCELLED' AND payment_state = 'PENDING' THEN 'FAILED'
               WHEN ? = 'CANCELLED' AND payment_state = 'VERIFIED' THEN 'REFUND_PENDING'
               ELSE payment_state
             END,
             updated_at = datetime('now')
         WHERE id = ? AND station_id = ? AND status NOT IN ('CANCELLED', 'COMPLETED', 'NO_SHOW', 'EXPIRED')`
      )
      .bind(data.status, data.status, data.status, data.bookingId, targetStationId);

    const statusStmts = [updateBookingStmt];
    if (data.status === 'CANCELLED') {
      statusStmts.push(cancelFeeStatement(data.bookingId));
    }
    statusStmts.push(
      prepareAuditLogStatement(db, {
        actorType: scoped.staff.role === 'OWNER' ? 'ADMIN' : 'STAFF',
        actorId: String(scoped.staff.id),
        actionName: `PARTNER_BOOKING_${data.status}`,
        entityTable: 'station_bookings',
        entityId: data.bookingId,
        before: { status: existingBooking.status, paymentState: existingBooking.payment_state },
        after: { stationId: targetStationId, status: data.status },
        ipAddress: extractAuditIp(request),
      })
    );

    const batchRes = await db.batch(statusStmts);
    const updateResult = batchRes[0];

    if ((updateResult?.meta?.changes ?? 0) < 1) {
      return errorResponse(
        'Booking was already declined, expired, or finalized; slot capacity unchanged.',
        409,
        'ALREADY_FINALIZED'
      );
    }

    return jsonResponse({
      updated: true,
      bookingId: data.bookingId,
      stationId: targetStationId,
      status: data.status,
    });
  } catch (error) {
    return mapScheduleMutationError(error);
  }
};
