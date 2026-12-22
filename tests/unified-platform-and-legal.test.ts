import { afterEach, describe, expect, it } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { seedStaffAndCreateAuth, setupMockJwksServer, type MockJwksServer } from './helpers/jwt-mock';
import { GET as dueDateLookupGet } from '../src/pages/api/public/due-date-lookup';
import { GET as publicConfigGet } from '../src/pages/api/public/config';
import { GET as searchCngGet } from '../src/pages/api/public/search-cng';
import { POST as stationDemandPost } from '../src/pages/api/public/station-demand';
import { POST as createHoldPost } from '../src/pages/api/booking/create-hold';
import { POST as fleetIntakePost } from '../src/pages/api/admin/import-fleet-intake';
import { GET as stationsGet, POST as stationsPost, PATCH as stationsPatch } from '../src/pages/api/admin/stations';
import { POST as platformControlsPost } from '../src/pages/api/admin/platform-controls';
import {
  GET as reserveSlotGet,
  POST as reserveSlotPost,
  DELETE as reserveSlotDelete,
} from '../src/pages/api/booking/reserve-slot';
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

function getNextWeekendDate(): string {
  const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
  istNow.setUTCDate(istNow.getUTCDate() + 1);
  while (istNow.getUTCDay() !== 0 && istNow.getUTCDay() !== 6) {
    istNow.setUTCDate(istNow.getUTCDate() + 1);
  }
  return istNow.toISOString().slice(0, 10);
}

let activeServer: MockJwksServer | null = null;
afterEach(() => {
  activeServer?.uninstall();
  activeServer = null;
});

describe('HSR Unified Platform: Fleet Intake, 3-State Advance, Multi-Station & Legal Guardrails', () => {
  it('Stage A: Fleet intake FIELD_VISIT & CSV link leads -> parties -> vehicles -> jumbo cylinders & Priority 3 lookup (Zero PII)', async () => {
    const db = createMockD1({ applyMigrations: true });
    activeServer = await setupMockJwksServer();
    const auth = await seedStaffAndCreateAuth(db, 'OWNER', 'owner@hsrgreenenergy.com', activeServer);

    await db
      .prepare(
        `INSERT INTO pilot_fleet_leads (lead_id, cluster, company_name, verified_phone, total_trucks_buses)
         VALUES ('L001', 'Rewari-Bawal', 'Sharma Fleet Logistics', '9811223344', 10)`
      )
      .run();

    const headers = new Headers(auth.headers);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'https://hsr.example');

    const visitReq = new Request('https://hsr.example/api/admin/import-fleet-intake/', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'FIELD_VISIT',
        leadId: 'L001',
        companyName: 'Sharma Fleet Logistics',
        phone: '9811223344',
        totalFleetVehicles: 10,
        cngVehiclesCount: 5,
        vehicles: [
          {
            registration: 'HR47X1234',
            vehicleCategory: 'TRUCK_BUS',
            defaultCylinderCount: 6,
            rcRegDate: '2022-04-15',
            cylinders: [
              {
                serialNumber: 'EKC-JUMBO-01',
                manufacturer: 'EKC',
                manufacturingDate: '2023-05',
                cylinderLengthMm: 1850,
              },
              {
                serialNumber: 'EKC-JUMBO-02',
                manufacturer: 'EKC',
                manufacturingDate: '2024-08-10',
                cylinderLengthMm: 1850,
              },
            ],
          },
        ],
      }),
    });

    const intakeRes = await fleetIntakePost({ request: visitReq, locals: makeLocals(db, activeServer) } as any);
    expect(intakeRes.status).toBe(200);
    const intakeJson = (await intakeRes.json()) as any;
    expect(intakeJson.data.vehiclesUpserted).toBe(1);
    expect(intakeJson.data.cylindersUpserted).toBe(2);
    expect(intakeJson.data.jumboCylindersFlagged).toBe(2);
    expect(intakeJson.data.remindersEnqueued).toBeGreaterThanOrEqual(1);

    // Priority 3 homepage due-date lookup queries vehicles + cylinders directly with YYYY-MM normalization and ZERO PII
    const lookupUrl = new URL('https://hsr.example/api/public/due-date-lookup/?regNumber=HR47X1234&locale=en');
    const lookupRes = await dueDateLookupGet({
      request: new Request(lookupUrl, { headers: { 'cf-connecting-ip': '10.10.0.1' } }),
      url: lookupUrl,
      locals: makeLocals(db, activeServer),
    } as any);
    expect(lookupRes.status).toBe(200);
    const lookupJson = (await lookupRes.json()) as any;
    expect(lookupJson.data.found).toBe(true);
    expect(lookupJson.data.totalCylindersLogged).toBe(2);
    expect(lookupJson.data.records[0].nextDueDate).toBe('2026-05-01');
    const serialized = JSON.stringify(lookupJson);
    expect(serialized).not.toContain('9811223344');
    expect(serialized).not.toContain('Sharma Fleet');
  });

  it('Stage B: 3-state per-category advance authority (NULL -> 422, 0 -> CONFIRMED bypasses SETUP_REQUIRED VPA, config fail-closed)', async () => {
    const db = createMockD1({ applyMigrations: true });

    // Config reports fail-closed paymentConfigured: false when SETUP_REQUIRED
    const cfgRes = await publicConfigGet({
      request: new Request('https://hsr.example/api/public/config/'),
      locals: makeLocals(db),
    } as any);
    const cfgJson = (await cfgRes.json()) as any;
    expect(cfgJson.data.paymentConfigured).toBe(false);
    expect(cfgJson.data.vpaId).toBeNull();

    // Ensure future snapshot exists
    const slotDate = getNextWeekdayDate(3);
    const dow = new Date(`${slotDate}T00:00:00Z`).getUTCDay();
    await db
      .prepare(
        `INSERT OR IGNORE INTO daily_slot_snapshots (
          service_date, weekday, slot_template_id, slot_label_en, slot_label_hi, start_time, end_time,
          slot_capacity, daily_capacity, config_version, is_closed, is_public, interval_minutes
        ) VALUES (?, ?, 1, '10:00 AM', '10:00 AM', '10:00', '10:20', 4, 25, 1, 0, 1, 20)`
      )
      .bind(slotDate, dow)
      .run();
    const snap = await db
      .prepare(
        `SELECT id FROM daily_slot_snapshots
         WHERE is_closed = 0 AND is_public = 1 AND service_date >= ?
         ORDER BY service_date ASC, start_time ASC LIMIT 1`
      )
      .bind(slotDate)
      .first<{ id: number }>();

    // State 3: advance_paise = NULL -> WEB create-hold rejected with 422 ONLINE_BOOKING_UNCONFIGURED
    await db.prepare('UPDATE vehicle_categories SET advance_paise = NULL WHERE id = 4').run();
    const nullRes = await createHoldPost({
      request: new Request('https://hsr.example/api/booking/create-hold/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.10.0.2' },
        body: JSON.stringify({
          locale: 'en',
          slotSnapshotId: snap!.id,
          categoryId: 4,
          vehicleType: 'Car',
          customerName: 'Blocked Online Customer',
          mobile: '9876500001',
          vehicleRegistration: 'HR36AB1111',
          source: 'WEB',
          idempotencyKey: 'key-null-advance',
        }),
      }),
      locals: makeLocals(db),
    } as any);
    expect(nullRes.status).toBe(422);
    const nullJson = (await nullRes.json()) as any;
    expect(nullJson.error.code).toBe('ONLINE_BOOKING_UNCONFIGURED');

    // State 2: advance_paise = 0 -> CONFIRMED + PAID_AT_COUNTER even when VPA is SETUP_REQUIRED
    await db.prepare('UPDATE vehicle_categories SET advance_paise = 0 WHERE id = 4').run();
    const freeRequest = new Request('https://hsr.example/api/booking/create-hold/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.10.0.3' },
        body: JSON.stringify({
          locale: 'en',
          slotSnapshotId: snap!.id,
          categoryId: 4,
          vehicleType: 'Car',
          customerName: 'Free Slot Customer',
          mobile: '9876500002',
          vehicleRegistration: 'HR36AB2222',
          source: 'WEB',
          idempotencyKey: 'key-zero-advance',
        }),
      });
    const live = await createHoldPost({ request: freeRequest.clone(), locals: makeLocals(db) } as any);
    expect(live.status).toBe(403);
    expect((await live.json() as any).error.code).toBe('PLANT_NOT_ACTIVE');
    const freeRes = await createHoldPost({
      request: freeRequest, locals: { runtime: { env: { DB: db, TEST_MODE: '1' } } },
    } as any);
    expect(freeRes.status).toBe(201);
    const freeJson = (await freeRes.json()) as any;
    expect(freeJson.data.reservationState).toBe('CONFIRMED');
    expect(freeJson.data.paymentState).toBe('PAID_AT_COUNTER');
    expect(freeJson.data.pricing.advancePaise).toBe(0);
    expect(freeJson.data.pricing.balancePaise).toBe(295000);
    expect(freeJson.data.upiUri).toBeNull();
  });

  it('Stage C: Multi-station onboarding guardrails, weekday quotas, race-safe limits, expired PESO block, double-cancel lock & cron expiry', async () => {
    const db = createMockD1({ applyMigrations: true });
    await db
      .prepare("UPDATE business_settings SET vpa_id = 'hsr@upi', vpa_payee_name = 'HSR Green Energy' WHERE id = 1")
      .run();
    activeServer = await setupMockJwksServer();
    const auth = await seedStaffAndCreateAuth(db, 'OWNER', 'owner@hsrgreenenergy.com', activeServer);

    const ownerHeaders = new Headers(auth.headers);
    ownerHeaders.set('content-type', 'application/json');
    ownerHeaders.set('origin', 'https://hsr.example');

    // 1. Legal Guardrail: Global price floor rejected in both platform-controls and stations
    const floorCtrlRes = await platformControlsPost({
      request: new Request('https://hsr.example/api/admin/platform-controls/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ enforce_price_floor: 2500 }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(floorCtrlRes.status).toBe(400);

    const floorStRes = await stationsPost({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          id: 'test-floor',
          name: 'Test Station',
          state: 'Haryana',
          district: 'Rewari',
          cityOrHub: 'Dharuhera',
          addressLine: 'NH-48',
          carStationTariffInr: 1800,
          minPriceFloor: 1800,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(floorStRes.status).toBe(400);

    // 2. Legal Guardrail: PARTNER_ACTIVE blocked without valid PESO license & future expiry
    const noPesoRes = await stationsPost({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          id: 'no-peso-station',
          name: 'Unverified Station',
          state: 'Haryana',
          district: 'Rewari',
          cityOrHub: 'Bawal',
          addressLine: 'IMT Bawal',
          carStationTariffInr: 1800,
          bookingConsent: 'BOOKING_ENABLED',
          onboardingStatus: 'PARTNER_ACTIVE',
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(noPesoRes.status).toBe(400);

    // 3. Onboard valid PARTNER_ACTIVE station with Mon-Fri maxVehicles=1 on AM_1100_CAR
    const createStRes = await stationsPost({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          id: 'vsm-bilaspur',
          name: 'VSM Bilaspur Hydrotesting',
          legalEntityName: 'VSM Energy Systems Pvt Ltd',
          pesoLicenseNo: 'A/G/NC/HN/GCT/99',
          pesoValidUntil: '2029-12-31',
          state: 'Haryana',
          district: 'Gurugram',
          cityOrHub: 'Bilaspur Chowk',
          addressLine: 'NH-48 Bilaspur',
          supportsCars: true,
          supportsHeavyTrucksBuses: true,
          maxCylinderLengthMm: 1800,
          carStationTariffInr: 1750,
          truckStationTariffPerCylInr: 1400,
          defaultCarPlatformFeeInr: 199,
          defaultTruckFlatPlatformFeeInr: 499,
          bookingConsent: 'BOOKING_ENABLED',
          onboardingStatus: 'PARTNER_ACTIVE',
          quotas: [1, 2, 3, 4, 5].map((dow) => ({
            dayOfWeek: dow,
            slotCode: 'AM_1100_CAR',
            slotStartTime: '11:00',
            slotEndTime: '13:00',
            vehicleClass: 'CAR',
            maxVehicles: 1,
            maxCylinders: 2,
            isEnabled: true,
          })),
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(createStRes.status).toBe(201);

    const manualModeBeforeTimeout = await stationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({
          action: 'UPDATE_CAPACITY_MODE',
          stationId: 'vsm-bilaspur',
          bookingCapacityMode: 'MANUAL_APPROVAL',
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(manualModeBeforeTimeout.status).toBe(409);

    const timeoutRes = await platformControlsPost({
      request: new Request('https://hsr.example/api/admin/platform-controls/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ partner_approval_timeout_minutes: 45 }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(timeoutRes.status).toBe(200);
    const manualModeWithTimeout = await stationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({
          action: 'UPDATE_CAPACITY_MODE',
          stationId: 'vsm-bilaspur',
          bookingCapacityMode: 'MANUAL_APPROVAL',
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(manualModeWithTimeout.status).toBe(200);
    await stationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({
          action: 'UPDATE_CAPACITY_MODE',
          stationId: 'vsm-bilaspur',
          bookingCapacityMode: 'PREALLOCATED_HSR_QUOTA',
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);

    const listRes = await stationsGet({
      request: new Request('https://hsr.example/api/admin/stations/', { headers: ownerHeaders }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(listRes.status).toBe(200);

    // Weekend lock check (Sat/Sun blocked 409)
    const weekendDate = getNextWeekendDate();
    const wkRes = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.20.0.1' },
        body: JSON.stringify({
          stationId: 'vsm-bilaspur',
          slotDate: weekendDate,
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26AA1001',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(wkRes.status).toBe(409);

    // Jumbo length exceeded (>1800mm) rejected
    const weekdayDate = getNextWeekdayDate(2);
    const jumboRes = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.20.0.2' },
        body: JSON.stringify({
          stationId: 'vsm-bilaspur',
          slotDate: weekdayDate,
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26AA1002',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          cylinderLengthMm: 1920,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(jumboRes.status).toBe(400);

    // First valid weekday slot reservation -> 201 PENDING
    const firstRes = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.20.0.3' },
        body: JSON.stringify({
          stationId: 'vsm-bilaspur',
          slotDate: weekdayDate,
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26AA1003',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(firstRes.status).toBe(201);
    const firstJson = (await firstRes.json()) as any;
    expect(firstJson.data.status).toBe('PENDING');
    expect(firstJson.data.stationPayableInr).toBe(1750);
    expect(firstJson.data.platformFeeInr).toBe(199);

    // Second booking for same maxVehicles=1 weekday slot -> 409 SLOT_FULL
    const secondRes = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.20.0.4' },
        body: JSON.stringify({
          stationId: 'vsm-bilaspur',
          slotDate: weekdayDate,
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26AA1004',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(secondRes.status).toBe(409);

    // Verify GET slots reflects 0 remaining
    const getUrl = new URL(`https://hsr.example/api/booking/reserve-slot/?stationId=vsm-bilaspur&date=${weekdayDate}`);
    const availRes = await reserveSlotGet({ url: getUrl, locals: makeLocals(db, activeServer) } as any);
    const availJson = (await availRes.json()) as any;
    expect(availJson.data.slots[0].remainingVehicles).toBe(0);

    // Customer cancels with opaque token; second DELETE returns 409 ALREADY_FINALIZED without double-decrement
    const del1 = await reserveSlotDelete({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example' },
        body: JSON.stringify({ bookingId: firstJson.data.bookingId, cancelToken: firstJson.data.cancelToken }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(del1.status).toBe(200);

    const del2 = await reserveSlotDelete({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example' },
        body: JSON.stringify({ bookingId: firstJson.data.bookingId, cancelToken: firstJson.data.cancelToken }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(del2.status).toBe(409);

    // Re-book freed slot, then move its snapshotted deadline into the past.
    const thirdRes = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.20.0.5' },
        body: JSON.stringify({
          stationId: 'vsm-bilaspur',
          slotDate: weekdayDate,
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26AA1005',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(thirdRes.status).toBe(201);
    const thirdJson = (await thirdRes.json()) as any;
    await db
      .prepare(`UPDATE station_bookings SET hold_expires_at = datetime('now', '-1 minute') WHERE id = ?`)
      .bind(thirdJson.data.bookingId)
      .run();

    const cronRes = await handleMultiplexedCron(db);
    expect(cronRes.expiredStationHolds).toBe(1);

    const feeRow = await db
      .prepare('SELECT payment_status FROM booking_platform_fees WHERE booking_id = ?')
      .bind(thirdJson.data.bookingId)
      .first<{ payment_status: string }>();
    expect(feeRow?.payment_status).toBe('FAILED');

    // Expired PESO license blocks new bookings (403 PESO_LICENSE_EXPIRED)
    await db.prepare(`UPDATE stations SET peso_valid_until = '2020-01-01' WHERE id = 'vsm-bilaspur'`).run();
    const expiredPesoRes = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.20.0.6' },
        body: JSON.stringify({
          stationId: 'vsm-bilaspur',
          slotDate: weekdayDate,
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26AA1006',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(expiredPesoRes.status).toBe(403);
    const expiredPesoJson = (await expiredPesoRes.json()) as any;
    expect(expiredPesoJson.error.code).toBe('PESO_LICENSE_EXPIRED');

    // Also test PATCH station override closes day cleanly
    await stationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({
          action: 'UPSERT_OVERRIDE',
          stationId: 'vsm-bilaspur',
          override: { slotDate: weekdayDate, slotCode: '__ALL__', isClosed: true, reason: 'Maintenance' },
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    const closedGet = await reserveSlotGet({ url: getUrl, locals: makeLocals(db, activeServer) } as any);
    const closedJson = (await closedGet.json()) as any;
    expect(closedJson.data.slots).toHaveLength(0);
    expect(closedJson.data.dayClosedReason).toBe('Maintenance');
  });

  it('Stage D: Phase 1 field-visit readiness — unconfirmed station defaults omitted & AGGREGATE_SURVEY fleet intake', async () => {
    const db = createMockD1({ applyMigrations: true });
    activeServer = await setupMockJwksServer();
    const auth = await seedStaffAndCreateAuth(db, 'OWNER', 'owner@hsrgreenenergy.com', activeServer);

    const ownerHeaders = new Headers(auth.headers);
    ownerHeaders.set('content-type', 'application/json');
    ownerHeaders.set('origin', 'https://hsr.example');

    // Station saved during field visit with unknown capacity/tariff -> defaults to CALL_FOR_PRICE & unconfirmed cap
    const stRes = await stationsPost({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          id: 'field-visit-listed',
          name: 'Field Visit Station',
          state: 'Haryana',
          district: 'Rewari',
          cityOrHub: 'Bawal',
          addressLine: 'NH-48 Bawal Service Lane',
          contactName: 'Ramesh',
          contactPhoneE164: '+919811001122',
          whatsappPhoneE164: '+919811001122',
          googleMapsUrl: 'https://maps.google.com/?q=28.08,76.58',
          operatingHoursNotes: 'Mon-Sat 9:00 AM - 6:00 PM',
          verificationNotes: 'Saw PESO license photo; owner agreed to directory listing only',
          pesoVerified: true,
          onboardingStatus: 'LISTED_UNCLAIMED',
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(stRes.status).toBe(201);

    const savedStation = await db
      .prepare('SELECT * FROM stations WHERE id = ?')
      .bind('field-visit-listed')
      .first<Record<string, any>>();
    expect(savedStation?.pricing_display_mode).toBe('CALL_FOR_PRICE');
    expect(savedStation?.booking_consent).toBe('LISTED_ONLY');
    expect(savedStation?.daily_peso_cap_confirmed).toBe(0);
    expect(savedStation?.car_station_tariff_inr).toBe(0);
    expect(savedStation?.peso_verified).toBe(1);
    expect(savedStation?.google_maps_url).toBe('https://maps.google.com/?q=28.08,76.58');

    // Union / Fleet Aggregate Survey without individual vehicle registration or cylinder serial
    const surveyRes = await fleetIntakePost({
      request: new Request('https://hsr.example/api/admin/import-fleet-intake/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          mode: 'AGGREGATE_SURVEY',
          unionOrCompanyName: 'Dharuhera Truck Union',
          areaTown: 'Dharuhera',
          contactPerson: 'Suresh Yadav',
          phone: '9811334455',
          whatsappPhone: '9811334455',
          totalFleetVehicles: 60,
          cngVehiclesCount: 28,
          dueIn30Days: 8,
          dueIn60Days: 10,
          dueIn90Days: 10,
          currentTestingCentre: 'Gurgaon Plant',
          typicalPricePaidInr: 1550,
          avgWaitDowntime: '3 days',
          onlineBookingInterest: 'YES',
          notes: 'Drivers lose 1 trip waiting at current plant',
        }),
      }),
      locals: makeLocals(db, activeServer),
    } as any);
    expect(surveyRes.status).toBe(200);
    const surveyJson = (await surveyRes.json()) as any;
    expect(surveyJson.data.surveyMode).toBe('AGGREGATE_SURVEY');
    expect(surveyJson.data.visitId).toBeGreaterThan(0);

    const visitRow = await db
      .prepare('SELECT * FROM field_fleet_visits WHERE id = ?')
      .bind(surveyJson.data.visitId)
      .first<Record<string, any>>();
    expect(visitRow?.survey_mode).toBe('AGGREGATE_SURVEY');
    expect(visitRow?.union_or_company_name).toBe('Dharuhera Truck Union');
    expect(visitRow?.due_in_30_days).toBe(8);
    expect(visitRow?.typical_price_paid_inr).toBe(1550);
    expect(visitRow?.online_booking_interest).toBe('YES');
  });

  it('Stage E: Phase 2 truthful marketplace — search-cng returns empty when no verified stations exist & station-demand records requests', async () => {
    const db = createMockD1({ applyMigrations: true });
    await db.exec(`DELETE FROM stations WHERE directory_ref_code IS NOT NULL`);

    // 1. With only seeded DRAFT hsr-primary in DB, search-cng MUST return empty array (no fake fallback!)
    const emptySearchRes = await searchCngGet({
      url: new URL('https://hsr.example/api/public/search-cng/?hub=rewari&vehicle=ALL'),
      locals: makeLocals(db),
    } as any);
    expect(emptySearchRes.status).toBe(200);
    const emptySearchJson = (await emptySearchRes.json()) as any;
    expect(emptySearchJson.data.stations).toHaveLength(0);
    expect(emptySearchJson.data.distanceDisclaimer).toContain('approximate');

    // 2. Public demand capture endpoint records area + vehicleType + WhatsApp cleanly
    const demandRes = await stationDemandPost({
      request: new Request('https://hsr.example/api/public/station-demand/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.30.0.1' },
        body: JSON.stringify({
          areaTown: 'Farrukhnagar',
          vehicleType: 'TRUCK_BUS',
          whatsappMobile: '9811776655',
          consentGiven: true,
          locale: 'en',
        }),
      }),
      locals: makeLocals(db),
    } as any);
    expect(demandRes.status).toBe(201);
    const demandJson = (await demandRes.json()) as any;
    expect(demandJson.data.saved).toBe(true);
    expect(demandJson.data.areaTown).toBe('Farrukhnagar');

    // 3. station-demand rejects explicit DPDP consentGiven: false and oversized bogus phone
    const noConsentDemand = await stationDemandPost({
      request: new Request('https://hsr.example/api/public/station-demand/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.30.0.2' },
        body: JSON.stringify({
          areaTown: 'Rewari Flagship Hub (Pre-Launch)',
          vehicleType: 'CAR',
          whatsappMobile: '9811776655',
          consentGiven: false,
          locale: 'en',
        }),
      }),
      locals: makeLocals(db),
    } as any);
    expect(noConsentDemand.status).toBe(400);
    expect(((await noConsentDemand.json()) as any).error?.code).toBe('CONSENT_REQUIRED');

    const badLenDemand = await stationDemandPost({
      request: new Request('https://hsr.example/api/public/station-demand/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.30.0.3' },
        body: JSON.stringify({
          areaTown: 'Rewari Flagship Hub (Pre-Launch)',
          vehicleType: 'CAR',
          whatsappMobile: '123459811776655',
          consentGiven: true,
          locale: 'en',
        }),
      }),
      locals: makeLocals(db),
    } as any);
    expect(badLenDemand.status).toBe(400);
    expect(((await badLenDemand.json()) as any).error?.code).toBe('INVALID_PHONE');

    // 4. reserve-slot enforces valid 10-digit Indian mobile number (HTTP 400 INVALID_PHONE)
    const missingMobileRes = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.30.0.4' },
        body: JSON.stringify({
          stationId: 'vsm-bilaspur',
          slotDate: getNextWeekdayDate(2),
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26AA1099',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db),
    } as any);
    expect(missingMobileRes.status).toBe(400);
    const missingMobileJson = (await missingMobileRes.json()) as any;
    expect(missingMobileJson.error?.code).toBe('INVALID_PHONE');
    expect(missingMobileJson.error?.message).toMatch(/10-digit Indian mobile/i);

    const invalidPrefixRes = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsr.example', 'cf-connecting-ip': '10.30.0.5' },
        body: JSON.stringify({
          stationId: 'vsm-bilaspur',
          slotDate: getNextWeekdayDate(2),
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26AA1098',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerMobile: '1234567890',
          acceptedDisclosures: true,
        }),
      }),
      locals: makeLocals(db),
    } as any);
    expect(invalidPrefixRes.status).toBe(400);
    expect(((await invalidPrefixRes.json()) as any).error?.code).toBe('INVALID_PHONE');
  });
});
