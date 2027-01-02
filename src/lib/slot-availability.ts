import { closureReported } from './stations-shared';
import { licenceCurrent } from './stations-shared';
import { queryAll } from './db';
import { todayInIndia, currentTimeInIndiaHHMM } from './expiry';
import { effectiveLimits } from './station-quotas';
import { deriveDefaultReportingSlotTime, getAllowedReportingHoursForQuota } from './reporting-slots';
import type { StationRow } from './stations-public';

export async function stationAvailability(
  db: D1Database, station: StationRow, bookingEnabled: boolean, dateParam: string,
  requestedClass: string | undefined, requestedCylinders: number,
) {
  const stationId = station.id;
  const dayOfWeek = new Date(`${dateParam}T00:00:00Z`).getUTCDay();
  const quotas = await queryAll<any>(
    db,
    `SELECT slot_code, slot_start_time, slot_end_time, vehicle_class, max_vehicles, max_cylinders, is_enabled
     FROM station_weekday_quotas
     WHERE station_id = ? AND day_of_week = ? AND is_enabled = 1
     ORDER BY slot_start_time ASC`,
    [stationId, dayOfWeek]
  );

  const overrides = await queryAll<any>(
    db,
    `SELECT slot_code, is_closed, override_max_vehicles, override_max_cylinders, reason
     FROM station_date_overrides
     WHERE station_id = ? AND slot_date = ?`,
    [stationId, dateParam]
  );

  const allocs = await queryAll<any>(
    db,
    `SELECT slot_code, booked_vehicles, booked_cylinders
     FROM station_slot_allocations
     WHERE station_id = ? AND slot_date = ?`,
    [stationId, dateParam]
  );
  const bookedStationCylinders = await db
    .prepare(
      `SELECT COALESCE(SUM(booked_cylinder_count), 0) AS booked_cylinders
       FROM station_bookings
       WHERE station_id = ? AND slot_date = ?
         AND status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED')`
    )
    .bind(stationId, dateParam)
    .first<{ booked_cylinders: number }>();



  const capacityClass = requestedClass === 'CAR' ? 'CAR' : requestedClass ? 'TRUCK_BUS' : null;
  const unsupported = capacityClass === 'CAR' ? !station.supports_cars :
    capacityClass === 'TRUCK_BUS' && !station.supports_heavy_trucks_buses;
  const dayClosedOverride = overrides.find((o) => o.slot_code === '__ALL__' && o.is_closed === 1);
  const allDayOverride = overrides.find((o) => o.slot_code === '__ALL__');
  const remainingDailyCylinders = station.daily_peso_cap_confirmed
    ? Math.max(0, Number(station.daily_peso_cap_cylinders) - Number(bookedStationCylinders?.booked_cylinders ?? 0))
    : Number.POSITIVE_INFINITY;
  const allocByCode = new Map(allocs.map((a) => [a.slot_code, a]));
  const overrideByCode = new Map(overrides.map((o) => [o.slot_code, o]));

  const nowIst = currentTimeInIndiaHHMM();
  const today = todayInIndia();
  const slots =
    unsupported || closureReported(station) || !bookingEnabled || dayClosedOverride || station.booking_consent !== 'BOOKING_ENABLED' || station.id === 'hsr-primary' ||
    station.onboarding_status !== 'PARTNER_ACTIVE' || !licenceCurrent(station, dateParam)
      ? []
      : quotas
        .filter(q => dateParam > today || (dateParam === today && q.slot_start_time > nowIst))
        .filter(q => !capacityClass || q.vehicle_class === 'ANY' || q.vehicle_class === capacityClass)
        .map((q) => {
          const ov = overrideByCode.get(q.slot_code);
          if (ov?.is_closed === 1) return null;
          const { maxVehicles, maxCylinders } = effectiveLimits(q, ov, allDayOverride);
          const alloc = allocByCode.get(q.slot_code);
          const bookedVehicles = Number(alloc?.booked_vehicles ?? 0);
          const bookedCylinders = Number(alloc?.booked_cylinders ?? 0);
          const remainingCylinders = Math.min(
            Math.max(0, maxCylinders - bookedCylinders),
            remainingDailyCylinders
          );
          return {
            slotCode: q.slot_code,
            slotStartTime: q.slot_start_time,
            slotEndTime: q.slot_end_time,
            vehicleClass: q.vehicle_class,
            maxVehicles,
            maxCylinders,
            remainingVehicles: Math.max(0, maxVehicles - bookedVehicles),
            remainingCylinders,
            isAvailable: maxVehicles - bookedVehicles > 0 && remainingCylinders >= requestedCylinders,
            reportingHours: getAllowedReportingHoursForQuota(q.slot_start_time, q.slot_end_time, q.slot_code),
            defaultReportingSlotTime: deriveDefaultReportingSlotTime(q.slot_code, q.slot_start_time),
          };
        })
        .filter((slot) => slot !== null);

  return { dayOfWeek, dayClosedOverride, slots };
}
