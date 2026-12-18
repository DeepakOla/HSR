import { expect, it, vi } from 'vitest';
import { effectiveLimits, quotaProblem } from '../src/lib/station-quotas';
import {
  getAllowedReportingHoursForQuota,
  buildHourlyQuotaSeeds,
} from '../src/lib/reporting-slots';

const slot = {
  dayOfWeek: 1,
  slotCode: 'HR_1700',
  slotStartTime: '17:00',
  slotEndTime: '18:00',
  maxVehicles: 2,
  maxCylinders: 6,
  isEnabled: true,
  vehicleClass: 'CAR',
};

it('accepts the first and last IST hours and preserves explicit legacy seed hours', () => {
  expect(getAllowedReportingHoursForQuota('06:00', '07:00')).toEqual([
    '06:00 AM',
  ]);
  expect(getAllowedReportingHoursForQuota('17:00', '18:00')).toEqual([
    '05:00 PM',
  ]);
  expect(getAllowedReportingHoursForQuota('18:00', '19:00')).toEqual([]);
  expect(
    getAllowedReportingHoursForQuota('08:00', '11:00', 'AM_0800_TRUCK'),
  ).toEqual(['08:00 AM', '09:00 AM', '10:00 AM']);
  expect(weekdaysOnly()).toBe(true);
  function weekdaysOnly() {
    return buildHourlyQuotaSeeds(true).every(
      (q) =>
        q.dayOfWeek >= 1 &&
        q.dayOfWeek <= 5 &&
        q.slotStartTime >= '09:00' &&
        q.slotEndTime <= '16:00',
    );
  }
  expect(quotaProblem([], [slot])).toBeNull();
});

it('checks the merged schedule including slots omitted from partial updates', () => {
  for (const patch of [
    { slotStartTime: '05:00' },
    { slotEndTime: '18:01' },
    { slotStartTime: '16:60' },
    { slotEndTime: '17:00' },
    { maxVehicles: 0 },
    { maxCylinders: 0 },
    { slotCode: '__ALL__' },
  ]) {
    expect(quotaProblem([], [{ ...slot, ...patch }])).toBeTruthy();
  }
  const legacy = {
    ...slot,
    slotCode: 'DAY_WINDOW',
    slotStartTime: '09:00',
    vehicleClass: 'ANY',
  };
  expect(quotaProblem([legacy], [slot])).toMatch(/Overlapping/);
  expect(
    quotaProblem([legacy], [slot, { ...legacy, isEnabled: false }]),
  ).toBeNull();
  expect(quotaProblem([], [slot, slot])).toBeTruthy();
});

it('uses per-field slot overrides before day limits and never reopens a closure', () => {
  const q = { max_vehicles: 4, max_cylinders: 12 };
  const day = { override_max_vehicles: 1, override_max_cylinders: 5 };
  expect(effectiveLimits(q, { override_max_cylinders: 0 }, day)).toEqual({
    maxVehicles: 1,
    maxCylinders: 0,
    closed: false,
  });
  expect(
    effectiveLimits(q, { override_max_vehicles: 2 }, { ...day, is_closed: 1 })
      .closed,
  ).toBe(true);
  expect(effectiveLimits(q, { is_closed: 1 }, day).closed).toBe(true);
});

it('applies the day and slot overrides to live local availability and respects a day closure', async () => {
  const { createMockD1 } = await import('./helpers/d1-mock');
  const { GET } = await import('../src/pages/api/booking/reserve-slot');
  const db = createMockD1();
  const day = new Date(Date.now() + 3 * 86400000);
  const date = day.toISOString().slice(0, 10);
  await db
    .prepare(
      `INSERT INTO stations
    (id,name,state,district,city_or_hub,address_line,onboarding_status,booking_consent,peso_license_no,peso_valid_until,supports_cars)
    VALUES ('quota-test','Quota Test','Haryana','Rewari','Rewari','Test Road','PARTNER_ACTIVE','BOOKING_ENABLED','TEST/01','2099-12-31',1)`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO station_weekday_quotas
    (station_id, day_of_week, slot_code, slot_start_time, slot_end_time, vehicle_class, max_vehicles,max_cylinders,is_enabled)
    VALUES ('quota-test',?,'HR_1700','17:00','18:00','CAR',2,6,1)`,
    )
    .bind(day.getUTCDay())
    .run();
  await db
    .prepare(
      `INSERT INTO station_date_overrides
    (station_id,slot_date,slot_code,is_closed,override_max_vehicles,override_max_cylinders)
    VALUES ('quota-test',?,'__ALL__',0,1,2), ('quota-test',?,'HR_1700',0,NULL,4)`,
    )
    .bind(date, date)
    .run();
  const read = async (vehicleClass: string, quantity = 1) => {
    const url = new URL(
      'https://hsrcng.app/api/booking/reserve-slot/?stationId=quota-test&date=' +
        date +
        '&vehicleClass=' +
        vehicleClass,
    );
    url.searchParams.set('cylinderCount', String(quantity));
    const response = await GET({
      url,
      locals: { runtime: { env: { DB: db } } },
    } as any);
    expect(response.status).toBe(200);
    return ((await response.json()) as any).data.slots;
  };
  expect(await read('CAR')).toMatchObject([
    { maxVehicles: 1, maxCylinders: 4, reportingHours: ['05:00 PM'] },
  ]);
  expect(await read('CAR', 8)).toMatchObject([{isAvailable:false, remainingCylinders:4}]);
  expect(await read('BUS')).toEqual([]);
  await db
    .prepare(
      "UPDATE station_date_overrides SET is_closed=1 WHERE station_id='quota-test' AND slot_code='__ALL__'",
    )
    .run();
  expect(await read('CAR')).toEqual([]);
});

it('rejects elapsed IST starts and excludes unsupported heavy slots from the public next slot', async () => {
  const { createMockD1 } = await import('./helpers/d1-mock');
  const { GET, POST } = await import('../src/pages/api/booking/reserve-slot');
  const { fetchPublicStations } = await import('../src/lib/stations-public');
  const db = createMockD1();
  const locals = { runtime: { env: { DB: db } } };
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2027-01-04T03:30:00Z'));
    await db
      .prepare(
        `INSERT INTO stations (id,name,state,district,city_or_hub,address_line,onboarding_status,booking_consent,peso_license_no,peso_valid_until,supports_cars,supports_heavy_trucks_buses)
      VALUES ('quota-test','Quota Test','Haryana','Rewari','Rewari','Test Road','PARTNER_ACTIVE','BOOKING_ENABLED','TEST/01','2099-12-31',1,0)`,
      )
      .run();
    for (const hour of ['08', '09', '10', '11']) {
      await db
        .prepare(
          `INSERT INTO station_weekday_quotas (station_id,day_of_week,slot_code,slot_start_time,slot_end_time,vehicle_class,max_vehicles,max_cylinders,is_enabled)
        VALUES ('quota-test',1,?,?,?,?,2,6,1)`,
        )
        .bind(
          'HR_' + hour + '00',
          hour + ':00',
          String(Number(hour) + 1).padStart(2, '0') + ':00',
          hour === '10' ? 'TRUCK_BUS' : 'CAR',
        )
        .run();
    }
    const url = new URL(
      'https://hsrcng.app/api/booking/reserve-slot/?stationId=quota-test&date=2027-01-04&vehicleClass=CAR',
    );
    const response = await GET({ url, locals } as any);
    expect(((await response.json()) as any).data.slots).toMatchObject([{ slotCode: 'HR_1100' }]);
    const request = new Request(url, {
      method: 'POST',
      headers: { origin: url.origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        stationId: 'quota-test',
        slotDate: '2027-01-04',
        slotCode: 'HR_0900',
        reportingSlotTime: '09:00 AM',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR26EA0002',
        customerMobile: '9811223355',
        acceptedDisclosures: true,
      }),
    });
    const reservation = await POST({ request, locals, url } as any);
    expect(await reservation.text()).toContain('SLOT_ELAPSED');
    expect(reservation.status).toBe(409);
    expect((await fetchPublicStations(db)).find((s) => s.id === 'quota-test')?.nextSlotLabel).toContain(
      '11:00',
    );
  } finally {
    vi.useRealTimers();
  }
});
