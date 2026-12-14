import type { APIRoute } from 'astro';
import { assertStationAccess, getStaffContext } from '../../../lib/auth';
import { jsonResponse, errorResponse } from '../../../lib/utils';
import { normalizeVehicleRegistration } from '../../../lib/vehicle-registration';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { getRuntimeEnv } from '../../../lib/runtime-env';

export const GET: APIRoute = async ({ request, locals }) => {
  if (!checkRateLimit(limitKey(request, 'staff-search'), 60, 60_000)) {
    return errorResponse('Too many search requests. Please wait a moment.', 429, 'RATE_LIMITED');
  }

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await getStaffContext(request, env);
  if (!staff) return errorResponse('Staff authentication required', 401, 'UNAUTHORIZED');

  const url = new URL(request.url);
  const requestedStationId = (url.searchParams.get('stationId') || '').trim();

  if (requestedStationId && !assertStationAccess(staff, requestedStationId)) {
    return errorResponse('Forbidden: staff account does not have access to this station', 403, 'STATION_FORBIDDEN');
  }
  if (!staff.canAccessAllStations && staff.allowedStationIds.length === 0) {
    return errorResponse('Forbidden: no station access assigned to this staff account', 403, 'STATION_FORBIDDEN');
  }

  const q = (url.searchParams.get('q') || '').trim();
  if (!q) {
    return jsonResponse({ vehicles: [], customers: [], cylinders: [] }, 200);
  }

  const targetStations: string[] | null = requestedStationId
    ? [requestedStationId]
    : staff.canAccessAllStations
      ? null
      : staff.allowedStationIds;

  const cleanQuery = q.toLowerCase();
  const normalizedPlate = normalizeVehicleRegistration(q);

  try {
    let vehiclesRes: D1Result<any>;
    let customersRes: D1Result<any>;
    let cylindersRes: D1Result<any>;

    if (targetStations === null) {
      vehiclesRes = await env.DB.prepare(
        `SELECT v.id, v.display_reg_no, v.normalized_reg_no, v.vehicle_category, v.default_cylinder_count,
                v.next_test_due_date, p.full_name as ownerName
         FROM vehicles v
         LEFT JOIN parties p ON p.id = v.owner_party_id
         WHERE v.normalized_reg_no LIKE ? OR v.registration_normalized LIKE ?
         LIMIT 5`
      )
        .bind(`%${normalizedPlate}%`, `%${normalizedPlate}%`)
        .all<any>();

      customersRes = await env.DB.prepare(
        `SELECT DISTINCT p.id, p.full_name, p.party_type, cp.display_phone, cp.phone_e164
         FROM parties p
         LEFT JOIN party_phones pp ON pp.party_id = p.id
         LEFT JOIN contact_phones cp ON cp.id = pp.phone_id
         WHERE lower(p.full_name) LIKE ? OR cp.display_phone LIKE ? OR cp.phone_e164 LIKE ?
         LIMIT 5`
      )
        .bind(`%${cleanQuery}%`, `%${cleanQuery}%`, `%${cleanQuery}%`)
        .all<any>();

      cylindersRes = await env.DB.prepare(
        `SELECT c.id, c.serial_number, c.manufacturer, c.current_status, c.next_retest_due_date,
                v.display_reg_no
         FROM cylinders c
         LEFT JOIN vehicles v ON v.id = c.vehicle_id
         WHERE lower(c.serial_number) LIKE ?
         LIMIT 5`
      )
        .bind(`%${cleanQuery}%`)
        .all<any>();
    } else {
      const ph = targetStations.map(() => '?').join(', ');

      vehiclesRes = await env.DB.prepare(
        `SELECT v.id, v.display_reg_no, v.normalized_reg_no, v.vehicle_category, v.default_cylinder_count,
                v.next_test_due_date, p.full_name as ownerName
         FROM vehicles v
         LEFT JOIN parties p ON p.id = v.owner_party_id
         WHERE (v.normalized_reg_no LIKE ? OR v.registration_normalized LIKE ?)
           AND (
             EXISTS (
               SELECT 1 FROM bookings b
               WHERE b.vehicle_id = v.id AND COALESCE(b.station_id, 'hsr-primary') IN (${ph})
             )
             OR EXISTS (
               SELECT 1 FROM station_bookings sb
               WHERE sb.vehicle_registration IN (v.registration_normalized, v.normalized_reg_no)
                 AND sb.station_id IN (${ph})
             )
           )
         LIMIT 5`
      )
        .bind(`%${normalizedPlate}%`, `%${normalizedPlate}%`, ...targetStations, ...targetStations)
        .all<any>();

      customersRes = await env.DB.prepare(
        `SELECT DISTINCT p.id, p.full_name, p.party_type, cp.display_phone, cp.phone_e164
         FROM parties p
         LEFT JOIN party_phones pp ON pp.party_id = p.id
         LEFT JOIN contact_phones cp ON cp.id = pp.phone_id
         WHERE (lower(p.full_name) LIKE ? OR cp.display_phone LIKE ? OR cp.phone_e164 LIKE ?)
           AND (
             EXISTS (
               SELECT 1 FROM bookings b
               LEFT JOIN booking_groups bg ON bg.id = b.booking_group_id
               WHERE (b.rc_owner_party_id = p.id OR bg.booker_party_id = p.id)
                 AND COALESCE(b.station_id, 'hsr-primary') IN (${ph})
             )
             OR EXISTS (
               SELECT 1 FROM station_bookings sb
               WHERE (sb.fleet_party_id = p.id OR sb.customer_mobile = cp.display_phone OR sb.customer_mobile = cp.phone_e164)
                 AND sb.station_id IN (${ph})
             )
           )
         LIMIT 5`
      )
        .bind(`%${cleanQuery}%`, `%${cleanQuery}%`, `%${cleanQuery}%`, ...targetStations, ...targetStations)
        .all<any>();

      cylindersRes = await env.DB.prepare(
        `SELECT DISTINCT c.id, c.serial_number, c.manufacturer, c.current_status, c.next_retest_due_date,
                v.display_reg_no
         FROM cylinders c
         LEFT JOIN vehicles v ON v.id = c.vehicle_id
         WHERE lower(c.serial_number) LIKE ?
           AND (
             EXISTS (
               SELECT 1 FROM cylinder_test_records ctr
               JOIN bookings b ON (CAST(b.id AS TEXT) = ctr.booking_id OR b.booking_code = ctr.booking_id)
               WHERE ctr.cylinder_id = c.id AND COALESCE(b.station_id, 'hsr-primary') IN (${ph})
             )
             OR EXISTS (
               SELECT 1 FROM cylinder_test_records ctr
               JOIN station_bookings sb ON sb.id = ctr.booking_id
               WHERE ctr.cylinder_id = c.id AND sb.station_id IN (${ph})
             )
             OR EXISTS (
               SELECT 1 FROM bookings b
               WHERE b.vehicle_id = c.vehicle_id AND COALESCE(b.station_id, 'hsr-primary') IN (${ph})
             )
           )
         LIMIT 5`
      )
        .bind(`%${cleanQuery}%`, ...targetStations, ...targetStations, ...targetStations)
        .all<any>();
    }

    return jsonResponse(
      {
        vehicles: vehiclesRes.results || [],
        customers: customersRes.results || [],
        cylinders: cylindersRes.results || [],
      },
      200
    );
  } catch (err: any) {
    return errorResponse(err?.message || 'Search failed', 500, 'SERVER_ERROR');
  }
};
