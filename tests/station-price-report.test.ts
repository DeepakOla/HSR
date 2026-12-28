import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  env: {},
}));

import { POST } from '../src/pages/api/public/station-price-report';
import { fetchPublicStations } from '../src/lib/stations-public';
import { createMockD1 } from './helpers/d1-mock';

function context(db: D1Database, request: Request) {
  return {
    request,
    locals: { runtime: { env: { DB: db } } },
  } as any;
}

describe('station price report API', () => {
  it('creates a PENDING report for an existing station', async () => {
    const db = createMockD1();
    await db.prepare(
      `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status, booking_consent)
       VALUES (?, ?, 'Rewari', 'Rewari', 'NH-48 Rewari', 'LISTED_UNCLAIMED', 'LISTED_ONLY')`
    ).bind('price-report-station', 'Price Report Station').run();

    const request = new Request('http://localhost/api/public/station-price-report/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({
        stationId: 'price-report-station',
        vehicleClass: 'CAR',
        reportedPriceInr: 1800,
        includesPlateCert: true,
        reporterNote: 'Paid at the gate',
      }),
    });
    const response = await POST(context(db as unknown as D1Database, request));
    expect(response.status).toBe(201);

    const report = await db.prepare(
      `SELECT status, reported_price_inr, vehicle_class, includes_plate_cert
       FROM station_price_reports WHERE station_id = ?`
    ).bind('price-report-station').first<any>();
    expect(report.status).toBe('PENDING');
    expect(report.reported_price_inr).toBe(1800);
    expect(report.vehicle_class).toBe('CAR');
    expect(report.includes_plate_cert).toBe(1);
  });

  it('rejects reported prices outside 1000..5000 and accepts TRUCK / BUS classes', async () => {
    const db = createMockD1();
    await db.prepare(
      `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status, booking_consent)
       VALUES (?, ?, 'Rewari', 'Rewari', 'NH-48 Rewari', 'LISTED_UNCLAIMED', 'LISTED_ONLY')`
    ).bind('price-range-station', 'Price Range Station').run();

    for (const badPrice of [150, 999, 5001, 25000]) {
      const request = new Request('http://localhost/api/public/station-price-report/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost' },
        body: JSON.stringify({
          stationId: 'price-range-station',
          vehicleClass: 'CAR',
          reportedPriceInr: badPrice,
        }),
      });
      expect((await POST(context(db as unknown as D1Database, request))).status).toBe(400);
    }

    for (const cls of ['TRUCK', 'BUS'] as const) {
      const okReq = new Request('http://localhost/api/public/station-price-report/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost' },
        body: JSON.stringify({
          stationId: 'price-range-station',
          vehicleClass: cls,
          reportedPriceInr: 2500,
        }),
      });
      expect((await POST(context(db as unknown as D1Database, okReq))).status).toBe(201);
    }
  });

  it('rejects invalid station IDs', async () => {
    const db = createMockD1();
    const request = new Request('http://localhost/api/public/station-price-report/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({
        stationId: 'not-a-real-station',
        vehicleClass: 'TRUCK_BUS',
        reportedPriceInr: 1800,
      }),
    });
    expect((await POST(context(db as unknown as D1Database, request))).status).toBe(404);
  });
});

describe('public station 0023 metadata', () => {
  it.each([
    ['VERIFIED_ACTIVE_2027_2028', 'QUOTA_SLOTS'],
    ['RENEWAL_CHECK_REQUIRED', 'FULL_CRM'],
    ['AUDIT_ALERT_UNLISTED_SEP2026', 'NONE'],
  ])('loads verification badge %s and partner mode %s', async (badge, partnerMode) => {
    const db = createMockD1();
    await db.prepare(
      `INSERT INTO stations (
        id, name, district, city_or_hub, address_line,
        onboarding_status, booking_consent, verification_badge,
        partner_booking_mode, review_count
      ) VALUES (?, ?, 'Rewari', 'NH-48', 'Real address', 'LISTED_UNCLAIMED', 'LISTED_ONLY', ?, ?, 0)`
    ).bind(`badge-${badge}`, `Badge ${badge}`, badge, partnerMode).run();

    const stations = await fetchPublicStations(db as unknown as D1Database);
    const station = stations.find((item) => item.id === `badge-${badge}`);
    if (badge === 'VERIFIED_ACTIVE_2027_2028') {
      // A staff-set badge alone cannot validate an absent licence.
      expect(station?.verificationBadge).toBe('RENEWAL_CHECK_REQUIRED');
      await db.prepare("UPDATE stations SET peso_license_no='GCT/QA', peso_valid_until='2099-12-31' WHERE id=?")
        .bind(`badge-${badge}`).run();
    }
    const refreshed = (await fetchPublicStations(db as unknown as D1Database))
      .find((item) => item.id === `badge-${badge}`);
    expect(refreshed?.verificationBadge).toBe(badge);
    expect(station?.partnerBookingMode).toBe(partnerMode);
    expect(station?.avgRating).toBeNull();
    expect((station as unknown as Record<string, unknown>)?.publicRatingSummary).toBeUndefined();
  });
});
