import { afterEach, describe, expect, it } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { seedStaffAndCreateAuth, setupMockJwksServer, type MockJwksServer } from './helpers/jwt-mock';
import { POST as stationsPost } from '../src/pages/api/admin/stations';
import { POST as reserveSlotPost, DELETE as reserveSlotDelete } from '../src/pages/api/booking/reserve-slot';
import { POST as submitEvidencePost } from '../src/pages/api/booking/submit-evidence';
import { handleMultiplexedCron } from '../src/lib/cron-multiplexer';

function makeLocals(db: D1Database, server?: MockJwksServer) {
  return {
    runtime: {
      env: {
        DB: db,
        ACCESS_TEAM_DOMAIN: server?.domain ?? 'hsr-test.cloudflareaccess.com',
        ACCESS_AUDIENCE: server?.audience ?? 'hsr-test-audience-tag',
      },
    },
  };
}

function getNextWeekdayDate(daysAhead = 2): string {
  const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
  istNow.setUTCDate(istNow.getUTCDate() + daysAhead);
  while (istNow.getUTCDay() === 0 || istNow.getUTCDay() === 6) {
    istNow.setUTCDate(istNow.getUTCDate() + 1);
  }
  return istNow.toISOString().slice(0, 10);
}

/**
 * Real Cloudflare D1 sums trigger mutations into `meta.changes` (e.g., an UPDATE
 * with AFTER UPDATE triggers reports `meta.changes = 3` instead of `1`, while
 * zero-match updates still report `0`).
 */
function wrapWithD1TriggerChangesBehavior(baseDb: D1Database): D1Database {
  const inflateMeta = (res: any) => {
    if (!res || !res.meta) return res;
    if (res.meta.changes === 1) {
      return {
        ...res,
        meta: {
          ...res.meta,
          changes: 3,
          rows_written: 3,
        },
      };
    }
    return res;
  };

  const wrapPrepared = (stmt: any): any => ({
    __raw: stmt,
    bind: (...args: any[]) => wrapPrepared(stmt.bind(...args)),
    run: async () => inflateMeta(await stmt.run()),
    first: (...args: any[]) => stmt.first(...args),
    all: (...args: any[]) => stmt.all(...args),
    raw: (...args: any[]) => stmt.raw(...args),
  });

  return {
    prepare: (sql: string) => wrapPrepared(baseDb.prepare(sql)),
    batch: async (stmts: any[]) => {
      const results = await baseDb.batch(stmts.map((s) => s.__raw ?? s));
      return results.map(inflateMeta);
    },
    dump: () => baseDb.dump(),
    exec: (sql: string) => baseDb.exec(sql),
  } as unknown as D1Database;
}

let activeServer: MockJwksServer | null = null;
afterEach(() => {
  activeServer?.uninstall();
  activeServer = null;
});

describe('Cloudflare D1 trigger-inflated meta.changes handling', () => {
  it('succeeds on DELETE /api/booking/reserve-slot/, POST /api/booking/submit-evidence/, and cron expiry when D1 reports meta.changes > 1', async () => {
    const rawMockDb = createMockD1({ applyMigrations: true });
    await rawMockDb
      .prepare(`UPDATE business_settings SET vpa_id = 'hsr@upi', vpa_payee_name = 'HSR Green Energy' WHERE id = 1`)
      .run();
    activeServer = await setupMockJwksServer();
    const auth = await seedStaffAndCreateAuth(rawMockDb, 'OWNER', 'owner@hsrgreenenergy.com', activeServer);
    const ownerHeaders = new Headers(auth.headers);
    ownerHeaders.set('content-type', 'application/json');
    ownerHeaders.set('origin', 'https://hsr.example');

    const createStRes = await stationsPost({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          id: 'd1-trigger-station',
          name: 'D1 Trigger Test Station',
          legalEntityName: 'Trigger Test Systems Pvt Ltd',
          pesoLicenseNo: 'A/G/NC/HN/GCT/199',
          pesoValidUntil: '2029-12-31',
          state: 'Haryana',
          district: 'Gurugram',
          cityOrHub: 'Bilaspur',
          addressLine: 'NH-48 Rewari Road',
          supportsCars: true,
          supportsHeavyTrucksBuses: false,
          maxCylinderLengthMm: 1800,
          carStationTariffInr: 1750,
          truckStationTariffPerCylInr: 1400,
          defaultCarPlatformFeeInr: 199,
          defaultTruckFlatPlatformFeeInr: 0,
          bookingConsent: 'BOOKING_ENABLED',
          onboardingStatus: 'PARTNER_ACTIVE',
          quotas: [1, 2, 3, 4, 5].map((dow) => ({
            dayOfWeek: dow,
            slotCode: 'AM_0900_CAR',
            slotStartTime: '09:00',
            slotEndTime: '11:00',
            vehicleClass: 'CAR',
            maxVehicles: 2,
            maxCylinders: 4,
            isEnabled: true,
          })),
        }),
      }),
      locals: makeLocals(rawMockDb as unknown as D1Database, activeServer),
    } as any);
    expect(createStRes.status).toBe(201);

    const db = wrapWithD1TriggerChangesBehavior(rawMockDb as unknown as D1Database);
    const weekdayDate = getNextWeekdayDate(2);

    // 1. Reserve slot & cancel via DELETE (F3-T2-07 regression)
    const r1 = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.30.0.1' },
        body: JSON.stringify({
          stationId: 'd1-trigger-station',
          slotDate: weekdayDate,
          slotCode: 'AM_0900_CAR',
          vehicleRegistration: 'HR26DA0001',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect({ status: r1.status, err: r1.status !== 201 ? await r1.clone().json() : null }).toEqual({
      status: 201,
      err: null,
    });
    const j1 = (await r1.json()) as any;

    const del1 = await reserveSlotDelete({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example' },
        body: JSON.stringify({ bookingId: j1.data.bookingId, cancelToken: j1.data.cancelToken }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(del1.status).toBe(200);

    // Zero-row second DELETE must still return 409 ALREADY_FINALIZED
    const del2 = await reserveSlotDelete({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example' },
        body: JSON.stringify({ bookingId: j1.data.bookingId, cancelToken: j1.data.cancelToken }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(del2.status).toBe(409);

    // 2. Reserve slot & submit UTR evidence
    const r2 = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.30.0.2' },
        body: JSON.stringify({
          stationId: 'd1-trigger-station',
          slotDate: weekdayDate,
          slotCode: 'AM_0900_CAR',
          vehicleRegistration: 'HR26DA0002',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(r2.status).toBe(201);
    const j2 = (await r2.json()) as any;

    const evRes = await submitEvidencePost({
      request: new Request('https://hsr.example/api/booking/submit-evidence/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example' },
        body: JSON.stringify({
          bookingCode: j2.data.bookingId,
          statusToken: j2.data.statusToken,
          utr: '432198765432',
          source: 'WEB',
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(evRes.status).toBe(200);

    // 3. Reserve slot & expire via cron multiplexer
    const r3 = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.30.0.3' },
        body: JSON.stringify({
          stationId: 'd1-trigger-station',
          slotDate: weekdayDate,
          slotCode: 'AM_0900_CAR',
          vehicleRegistration: 'HR26DA0003',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(r3.status).toBe(201);
    const j3 = (await r3.json()) as any;
    await rawMockDb
      .prepare(`UPDATE station_bookings SET hold_expires_at = datetime('now', '-5 minutes') WHERE id = ?`)
      .bind(j3.data.bookingId)
      .run();

    const cronRes = await handleMultiplexedCron(db);
    expect(cronRes.expiredStationHolds).toBe(1);
    const feeRow = await rawMockDb
      .prepare(`SELECT payment_status FROM booking_platform_fees WHERE booking_id = ?`)
      .bind(j3.data.bookingId)
      .first<{ payment_status: string }>();
    expect(feeRow?.payment_status).toBe('FAILED');
  });
});
