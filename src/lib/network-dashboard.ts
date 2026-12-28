import { z } from 'zod';
import { enquiryScope, scheduledBooking } from './operations-scope';

export const scheduledStatuses = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED'] as const;
export const awaitingPartner = "b.partner_status = 'PENDING_PARTNER' AND b.status NOT IN ('COMPLETED','CHECKED_IN')";

type DayRow = { day: string; vehicles: number; cylinders: number; enquiries: number };
type QueueEntry = {
  id: string;
  name: string;
  vehicle_registration: string;
  slot: string;
  status: string;
  booked_cylinder_count: number;
  payment_state: string;
  station_id: string;
};

// Reporting dates are already IST. Enquiry creation timestamps are stored in UTC.
// Aggregate independently to avoid multiplying bookings by the number of leads.
export async function weeklyActivity(db: D1Database, today: string) {
  const { results } = await db.prepare(`
    WITH RECURSIVE days(day) AS (
      SELECT date(?1, '-6 days') UNION ALL SELECT date(day, '+1 day') FROM days WHERE day < ?1
    ), bookings_by_day AS (
      SELECT b.slot_date AS day, COUNT(*) AS vehicles, SUM(b.booked_cylinder_count) AS cylinders
      FROM station_bookings b WHERE b.slot_date BETWEEN date(?1, '-6 days') AND ?1 AND ${scheduledBooking}
      GROUP BY b.slot_date
    ), leads_by_day AS (
      SELECT date(e.created_at, '+330 minutes') AS day, COUNT(*) AS enquiries
      FROM enquiries e WHERE ${enquiryScope()}
        AND e.status IN ('NEW','CONTACTED','BOOKED','LOST')
        AND e.created_at >= date(?1, '-7 days') AND e.created_at < date(?1, '+1 day')
        AND date(e.created_at, '+330 minutes') BETWEEN date(?1, '-6 days') AND ?1
      GROUP BY day
    )
    SELECT d.day, coalesce(b.vehicles,0) AS vehicles, coalesce(b.cylinders,0) AS cylinders,
           coalesce(l.enquiries,0) AS enquiries
    FROM days d LEFT JOIN bookings_by_day b USING(day) LEFT JOIN leads_by_day l USING(day)
    ORDER BY d.day`).bind(today).all<DayRow>();
  if (results.length !== 7) throw new Error('Incomplete network trend');
  return results;
}

export function stationDayLoad(db: D1Database, day: string) {
  return db.prepare(`
    SELECT b.station_id AS stationId, COALESCE(s.name, b.station_id) AS name, COUNT(*) AS vehicles,
           SUM(b.booked_cylinder_count) AS cylinders,
           SUM(CASE WHEN ${awaitingPartner} THEN 1 ELSE 0 END) AS pending
    FROM station_bookings b LEFT JOIN stations s ON s.id = b.station_id
    WHERE b.slot_date = ? AND ${scheduledBooking}
    GROUP BY b.station_id ORDER BY pending DESC, cylinders DESC, name
  `).bind(day).all<{stationId:string;name:string;vehicles:number;cylinders:number;pending:number}>();
}

export function bookingStatusLoad(db: D1Database, day: string) {
  return db.prepare(`
    SELECT b.status, count(*) AS vehicles FROM station_bookings b
    WHERE b.slot_date = ? AND ${scheduledBooking} GROUP BY b.status ORDER BY vehicles DESC, b.status
  `).bind(day).all<{status:string; vehicles:number}>();
}

export function bookingFilters(params: URLSearchParams, today: string) {
  return z.object({
    day:z.iso.date(),
    station:z.string().max(128),
    status:z.union([z.literal(''),z.enum(scheduledStatuses)]),
    pending:z.boolean(),
    cursor:z.string().max(128),
  }).safeParse({
    day:params.get('date') || today,
    station:params.get('station') || '',
    status:params.get('status') || '',
    pending:params.get('pending') === '1',
    cursor:params.get('after') || '',
  });
}

export function bookingPage(db: D1Database, filters: NonNullable<ReturnType<typeof bookingFilters>['data']>) {
  const {day,station,status,pending,cursor}=filters;
  return db.prepare(`
    SELECT b.id, COALESCE(s.name,b.station_id) AS name, b.station_id, b.vehicle_registration,
      COALESCE(b.reporting_slot_time,b.slot_code) AS slot,b.status,b.payment_state,b.booked_cylinder_count
    FROM station_bookings b LEFT JOIN stations s ON s.id = b.station_id
    WHERE b.slot_date = ? AND ${scheduledBooking}
      AND (? = '' OR b.station_id = ?) AND (? = '' OR b.status = ?)
      AND (? = 0 OR (${awaitingPartner})) AND b.id > ?
    ORDER BY b.id LIMIT 21`)
    .bind(day,station,station,status,status,Number(pending),cursor).all<QueueEntry>();
}
