import type { APIRoute } from 'astro';
import { z } from 'zod';
import { assertStationAccess, getStaffContext, requireStationScope } from '../../../lib/auth';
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

  const [station, quotas, overrides, allocations, bookings] = await Promise.all([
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
  ]);

  if (!station) {
    return errorResponse('Station not found', 404, 'STATION_NOT_FOUND');
  }

  return jsonResponse({
    station,
    accessibleStations,
    quotas,
    overrides,
    allocations,
    bookings,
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
    await db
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
      )
      .run();

    return jsonResponse({
      updated: true,
      stationId: targetStationId,
      slotDate: data.slotDate,
      slotCode: data.slotCode,
      isClosed: data.isClosed,
    });
  }

  const existingBooking = await db
    .prepare(
      `SELECT id, station_id, slot_date, slot_code, booked_cylinder_count, status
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
    }>();

  if (!existingBooking) {
    return errorResponse('Booking not found for this station', 404, 'NOT_FOUND');
  }

  const res = await db
    .prepare(
      `UPDATE station_bookings
       SET status = ?, updated_at = datetime('now')
       WHERE id = ? AND station_id = ?`
    )
    .bind(data.status, data.bookingId, targetStationId)
    .run();

  if (
    data.status === 'CANCELLED' &&
    existingBooking.status !== 'CANCELLED' &&
    (res.meta?.changes ?? 0) === 1
  ) {
    await db
      .prepare(
        `UPDATE station_slot_allocations
         SET booked_vehicles = MAX(0, booked_vehicles - 1),
             booked_cylinders = MAX(0, booked_cylinders - ?),
             updated_at = datetime('now')
         WHERE station_id = ? AND slot_date = ? AND slot_code = ?`
      )
      .bind(
        existingBooking.booked_cylinder_count,
        targetStationId,
        existingBooking.slot_date,
        existingBooking.slot_code
      )
      .run();
  }

  return jsonResponse({
    updated: true,
    bookingId: data.bookingId,
    stationId: targetStationId,
    status: data.status,
  });
};
