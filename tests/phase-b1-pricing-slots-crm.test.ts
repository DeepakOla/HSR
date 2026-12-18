import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { createStaffSessionToken, hashStaffPassword, SESSION_COOKIE_NAME } from '../src/lib/auth';
import { resolveStationPricingSummary, validateCylinderRateRange } from '../src/lib/station-pricing';
import { normalizeReportingSlotTime, formatArrivalNote } from '../src/lib/reporting-slots';
import { buildStationWhatsAppEnquiryMessage, generateEnquiryRefCode } from '../src/lib/crm-refs';
import { GET as evidenceGet } from '../src/pages/api/admin/evidence';
import { POST as uploadEvidencePost } from '../src/pages/api/booking/upload-evidence';
import { GET as reserveGet, POST as reservePost, DELETE as reserveDelete } from '../src/pages/api/booking/reserve-slot';
import { POST as partnerPost, GET as partnerGet } from '../src/pages/api/partner/schedule';
import { PATCH as adminStationsPatch } from '../src/pages/api/admin/stations';
import { POST as adminControlsPost } from '../src/pages/api/admin/platform-controls';
import { POST as conciergePost } from '../src/pages/api/admin/concierge';
import { POST as stationDemandPost } from '../src/pages/api/public/station-demand';
import { POST as trackOutboundPost } from '../src/pages/api/public/track-outbound';
import { GET as adminEnquiriesGet, POST as adminEnquiriesPost } from '../src/pages/api/admin/enquiries';
import { GET as searchCngGet } from '../src/pages/api/public/search-cng';

function nextWeekdayIso(minDaysAhead = 2): string {
  const ist = new Date(Date.now() + 330 * 60_000 + minDaysAhead * 86_400_000);
  for (let i = 0; i < 10; i++) {
    const dow = ist.getUTCDay();
    if (dow >= 1 && dow <= 5) return ist.toISOString().slice(0, 10);
    ist.setUTCDate(ist.getUTCDate() + 1);
  }
  return ist.toISOString().slice(0, 10);
}

function makeEnv(db: ReturnType<typeof createMockD1>, extra: Record<string, unknown> = {}) {
  return {
    DB: db,
    SESSION_SECRET: 'phase-b1-test-session-secret-64-chars-minimum-ok-2026',
    ACCESS_AUDIENCE: 'b1-test-audience',
    ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
    APP_BASE_URL: 'https://hsrcng.app',
    PUBLIC_SITE_URL: 'https://hsrcng.app',
    ...extra,
  } as any;
}

function makeMockR2Bucket() {
  const objects = new Map<string, { bytes: Uint8Array; mime: string }>();
  return {
    objects,
    async put(key: string, value: Uint8Array | ArrayBuffer | string, opts?: { httpMetadata?: { contentType?: string } }) {
      const bytes =
        value instanceof Uint8Array
          ? value
          : typeof value === 'string'
            ? new TextEncoder().encode(value)
            : new Uint8Array(value);
      objects.set(key, { bytes, mime: opts?.httpMetadata?.contentType || 'application/octet-stream' });
    },
    async delete(key: string) {
      objects.delete(key);
    },
    async get(key: string) {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        body: new Uint8Array(entry.bytes),
        arrayBuffer: async () => entry.bytes.buffer,
      };
    },
  };
}

async function seedUserWithSession(
  db: ReturnType<typeof createMockD1>,
  env: any,
  opts: { email: string; role: 'OWNER' | 'RECEPTIONIST'; accountScope: 'INTERNAL' | 'PARTNER'; stationId?: string }
): Promise<string> {
  const pwHash = await hashStaffPassword('SecurePass#99');
  await db
    .prepare(
      `INSERT INTO staff_users (
        email, username_or_email, full_name, role, staff_role, account_scope,
        default_station_id, can_access_all_stations, can_verify_payments, is_active, password_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`
    )
    .bind(
      opts.email,
      opts.email,
      opts.email.split('@')[0],
      opts.role,
      opts.role === 'OWNER' ? 'ADMIN_OWNER' : 'RECEPTIONIST',
      opts.accountScope,
      opts.stationId ?? null,
      opts.accountScope === 'INTERNAL' ? 1 : 0,
      pwHash
    )
    .run();

  if (opts.stationId) {
    await db
      .prepare(
        `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
         VALUES (?, ?, ?, 1)`
      )
      .bind(opts.stationId, opts.email, opts.accountScope === 'INTERNAL' ? 'SUPER_ADMIN' : 'STATION_OWNER')
      .run();
  }

  const token = await createStaffSessionToken(opts.email, opts.role, env);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Phase B1: Structured Pricing, 1-Hr Slots, Evidence, Refund Policy & CRM', () => {
  it('enforces GST math, rounded_100 vs exact formatting, indicative estimates & ₹1,000–₹5,000 bounds', () => {
    const summaryExcl = resolveStationPricingSummary({
      priceVisibility: 'CONFIRMED',
      priceDisplayMode: 'ROUNDED_100',
      carBaseInr: 1600,
      carGstMode: 'EXCL_GST',
      carExactTotalInr: 1888,
      truckBaseInr: 2200,
      truckGstMode: 'INCL_GST',
      truckExactTotalInr: 2200,
    });
    expect(summaryExcl.classes.CAR.exactTotalInr).toBe(1888);
    expect(summaryExcl.classes.CAR.shownInr).toBe(1888);
    expect(summaryExcl.classes.CAR.detailLabel).toBe('₹1,888/cyl (₹1,600 + 18% GST)');
    expect(summaryExcl.classes.TRUCK.detailLabel).toBe('₹2,200/cyl (incl. GST)');

    const summaryExact = resolveStationPricingSummary({
      priceVisibility: 'CONFIRMED',
      priceDisplayMode: 'EXACT',
      carBaseInr: 2200,
      carGstMode: 'INCL_GST',
      carExactTotalInr: 2200,
    });
    expect(summaryExact.classes.CAR.detailLabel).toBe('₹2,200/cyl (incl. GST)');

    const indicative = resolveStationPricingSummary({ priceVisibility: 'INDICATIVE' });
    expect(indicative.classes.CAR.primaryLabel).toBe('~₹2,000/cyl');
    expect(indicative.classes.TRUCK.primaryLabel).toBe('~₹2,500/cyl');
    expect(indicative.classes.BUS.primaryLabel).toBe('~₹3,000/cyl');

    expect(validateCylinderRateRange(150).ok).toBe(false);
    expect(validateCylinderRateRange(25000).ok).toBe(false);
    expect(validateCylinderRateRange(1600).ok).toBe(true);
  });

  it('handles partner Request Price Update & Admin 1-tap Approve/Reject with atomic audit trail', async () => {
    const db = createMockD1();
    const env = makeEnv(db);
    const ownerCookie = await seedUserWithSession(db, env, {
      email: 'owner-b1@hsrcng.app',
      role: 'OWNER',
      accountScope: 'INTERNAL',
    });

    await db
      .prepare(
        `INSERT INTO stations (
          id, name, district, city_or_hub, address_line, onboarding_status, booking_consent,
          peso_license_no, peso_valid_until, car_station_tariff_inr, pricing_display_mode
        ) VALUES ('stn-b1-price', 'B1 Price Plant', 'Rewari', 'Dharuhera', 'NH-48 Dharuhera', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'GCT/HR/B1', '2029-12-31', 1500, 'FIXED')`
      )
      .run();

    const partnerCookie = await seedUserWithSession(db, env, {
      email: 'partner-b1@station.in',
      role: 'RECEPTIONIST',
      accountScope: 'PARTNER',
      stationId: 'stn-b1-price',
    });

    // Reject out-of-range rate typo (₹150 / ₹25,000)
    const badPriceRes = await partnerPost({
      request: new Request('https://hsrcng.app/api/partner/schedule/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: partnerCookie,
        },
        body: JSON.stringify({
          action: 'REQUEST_PRICE_UPDATE',
          stationId: 'stn-b1-price',
          priceVisibility: 'CONFIRMED',
          priceDisplayMode: 'ROUNDED_100',
          carBaseInr: 150,
          carGstMode: 'EXCL_GST',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(badPriceRes.status).toBe(400);

    // Valid partner request with 18% GST computation
    const reqRes = await partnerPost({
      request: new Request('https://hsrcng.app/api/partner/schedule/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: partnerCookie,
        },
        body: JSON.stringify({
          action: 'REQUEST_PRICE_UPDATE',
          stationId: 'stn-b1-price',
          priceVisibility: 'CONFIRMED',
          priceDisplayMode: 'ROUNDED_100',
          carBaseInr: 1600,
          carGstMode: 'EXCL_GST',
          truckBaseInr: 2200,
          truckGstMode: 'INCL_GST',
          busBaseInr: 2500,
          busGstMode: 'EXCL_GST',
          note: 'Updated rate card with Form C & brass neck plate',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(reqRes.status).toBe(201);
    const reqPayload: any = await reqRes.json();
    const changeRequestId = reqPayload.data.requestId;

    // Partner GET sees the pending price request
    const partnerDashRes = await partnerGet({
      request: new Request('https://hsrcng.app/api/partner/schedule/?stationId=stn-b1-price', {
        headers: { cookie: partnerCookie },
      }),
      url: new URL('https://hsrcng.app/api/partner/schedule/?stationId=stn-b1-price'),
      locals: { runtime: { env } },
    } as any);
    expect(partnerDashRes.status).toBe(200);
    const partnerDashJson: any = await partnerDashRes.json();
    expect(partnerDashJson.data.priceChangeRequests).toHaveLength(1);
    expect(partnerDashJson.data.priceChangeRequests[0].car_exact_total_inr).toBe(1888);

    // Admin 1-tap approves request
    const approveRes = await adminStationsPatch({
      request: new Request('https://hsrcng.app/api/admin/stations/', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          action: 'MODERATE_PRICE_CHANGE_REQUEST',
          changeRequestId,
          decision: 'APPROVED',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(approveRes.status).toBe(200);

    // Station updated in D1 + public search-cng exposes structured pricing + audit_logs written
    const stationRow = await db
      .prepare('SELECT car_exact_total_inr, truck_exact_total_inr, bus_exact_total_inr, price_visibility, car_station_tariff_inr FROM stations WHERE id = ?')
      .bind('stn-b1-price')
      .first<any>();
    expect(stationRow.car_exact_total_inr).toBe(1888);
    expect(stationRow.truck_exact_total_inr).toBe(2200);
    expect(stationRow.bus_exact_total_inr).toBe(2950);
    expect(stationRow.price_visibility).toBe('CONFIRMED');
    expect(stationRow.car_station_tariff_inr).toBe(1888);

    const searchRes = await searchCngGet({
      request: new Request('https://hsrcng.app/api/public/search-cng/?q=B1%20Price'),
      url: new URL('https://hsrcng.app/api/public/search-cng/?q=B1%20Price'),
      locals: { runtime: { env } },
    } as any);
    expect(searchRes.status).toBe(200);
    const searchJson: any = await searchRes.json();
    expect(searchJson.data.stations[0].pricing_summary.classes.CAR.detailLabel).toBe('₹1,888/cyl (₹1,600 + 18% GST)');

    // Second moderation fails cleanly with 409
    const replayRes = await adminStationsPatch({
      request: new Request('https://hsrcng.app/api/admin/stations/', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          action: 'MODERATE_PRICE_CHANGE_REQUEST',
          changeRequestId,
          decision: 'REJECTED',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(replayRes.status).toBe(409);

    const audit = await db
      .prepare("SELECT action_name FROM audit_logs WHERE entity_id = ? AND action_name = 'PRICE_CHANGE_REQUEST_APPROVED'")
      .bind(changeRequestId)
      .first<any>();
    expect(audit).not.toBeNull();
  });

  it('enforces mandatory 1-hour slots, ₹0 Check-In ARRIVED/NO_SHOW, fee refund policy toggle & STATION_FAULT_REFUND override', async () => {
    const db = createMockD1();
    const env = makeEnv(db);
    const ownerCookie = await seedUserWithSession(db, env, {
      email: 'owner-slots@hsrcng.app',
      role: 'OWNER',
      accountScope: 'INTERNAL',
    });

    await db
      .prepare(
        `INSERT INTO stations (
          id, name, district, city_or_hub, address_line, onboarding_status, booking_consent,
          peso_license_no, peso_valid_until, car_station_tariff_inr, pricing_display_mode,
          supports_cars, supports_heavy_trucks_buses, fee_model, default_car_platform_fee_inr
        ) VALUES ('stn-b1-slots', 'B1 Hourly Plant', 'Gurugram', 'Manesar', 'Sec-8 IMT Manesar', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'GCT/HR/SLOTS', '2029-12-31', 1800, 'FIXED', 1, 1, 'CUSTOMER_PLATFORM_FEE', 0)`
      )
      .run();

    // Seed hourly slots (HR_0900..HR_1500)
    const seedRes = await adminStationsPatch({
      request: new Request('https://hsrcng.app/api/admin/stations/', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({ action: 'SEED_HOURLY_QUOTAS', stationId: 'stn-b1-slots' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(seedRes.status).toBe(200);
    const seedJson: any = await seedRes.json();
    expect(seedJson.data.quotasSaved).toBe(35);

    const weekday = nextWeekdayIso(2);
    const availRes = await reserveGet({
      url: new URL(`https://hsrcng.app/api/booking/reserve-slot/?stationId=stn-b1-slots&date=${weekday}`),
      locals: { runtime: { env } },
    } as any);
    const availJson: any = await availRes.json();
    expect(availJson.data.slots[0].slotCode).toBe('HR_0900');
    expect(availJson.data.slots[0].reportingHours).toEqual(['09:00 AM']);

    // Invalid reporting time rejected with 400
    expect(normalizeReportingSlotTime('04:00 PM')).toBe('04:00 PM');
    const badSlotRes = await reservePost({
      request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          stationId: 'stn-b1-slots',
          slotDate: weekday,
          slotCode: 'HR_1100',
          reportingSlotTime: '04:00 PM',
          vehicleRegistration: 'HR26EA0001',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Ramesh',
          customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(badSlotRes.status).toBe(400);

    // Valid ₹0 booking with 11:00 AM reporting slot
    const okRes = await reservePost({
      request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          stationId: 'stn-b1-slots',
          slotDate: weekday,
          slotCode: 'HR_1100',
          reportingSlotTime: '11:00 AM',
          vehicleRegistration: 'HR26EA0001',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Ramesh',
          customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(okRes.status).toBe(201);
    const okJson: any = await okRes.json();
    expect(okJson.data.status).toBe('CONFIRMED');
    expect(okJson.data.platformFeeInr).toBe(0);
    expect(okJson.data.reportingSlotTime).toBe('11:00 AM');
    expect(okJson.data.arrivalNote).toBe(formatArrivalNote('11:00 AM'));

    // Partner Check-In via ARRIVED on ₹0 booking
    const partnerCookie = await seedUserWithSession(db, env, {
      email: 'partner-slots@station.in',
      role: 'RECEPTIONIST',
      accountScope: 'PARTNER',
      stationId: 'stn-b1-slots',
    });
    const arrivedRes = await partnerPost({
      request: new Request('https://hsrcng.app/api/partner/schedule/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: partnerCookie,
        },
        body: JSON.stringify({
          action: 'UPDATE_BOOKING_STATUS',
          stationId: 'stn-b1-slots',
          bookingId: okJson.data.bookingId,
          status: 'ARRIVED',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(arrivedRes.status).toBe(200);
    const arrivedRow = await db
      .prepare('SELECT status, checked_in_at FROM station_bookings WHERE id = ?')
      .bind(okJson.data.bookingId)
      .first<any>();
    expect(arrivedRow.status).toBe('CHECKED_IN');
    expect(arrivedRow.checked_in_at).toBeTruthy();

    // Toggle global fee_refund_policy to NON_REFUNDABLE_NO_SHOW & enable ₹99 platform fee on station
    const ctrlRes = await adminControlsPost({
      request: new Request('https://hsrcng.app/api/admin/platform-controls/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({ fee_refund_policy: 'NON_REFUNDABLE_NO_SHOW' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(ctrlRes.status).toBe(200);

    await db
      .prepare("UPDATE business_settings SET vpa_id = 'hsr@icici', vpa_payee_name = 'HSR Network' WHERE id = 1")
      .run();
    await db
      .prepare('UPDATE stations SET default_car_platform_fee_inr = 99 WHERE id = ?')
      .bind('stn-b1-slots')
      .run();

    const staleTerms = await reservePost({
      request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
        method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          stationId: 'stn-b1-slots', slotDate: weekday, slotCode: 'HR_1200',
          vehicleRegistration: 'HR26EA0002', vehicleClass: 'CAR', bookedCylinderCount: 1,
          customerName: 'Suresh', customerMobile: '9811223355', acceptedDisclosures: true,
          reviewedTerms: { stationTotal: 1800, platformFee: 99, policy: 'FREE_12H_CANCEL' },
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(staleTerms.status).toBe(409);
    expect((await staleTerms.json() as any).error.code).toBe('TERMS_CHANGED');

    // Booking 2 (non-refundable customer cancel keeps PAID)
    const paidRes = await reservePost({
      request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          stationId: 'stn-b1-slots',
          slotDate: weekday,
          slotCode: 'HR_1200',
          vehicleRegistration: 'HR26EA0002',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Suresh',
          customerMobile: '9811223355',
          acceptedDisclosures: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(paidRes.status).toBe(201);
    const paidJson: any = await paidRes.json();
    expect(paidJson.data.feeRefundPolicy).toBe('NON_REFUNDABLE_NO_SHOW');

    await db
      .prepare("UPDATE station_bookings SET status = 'CONFIRMED', payment_state = 'VERIFIED' WHERE id = ?")
      .bind(paidJson.data.bookingId)
      .run();
    await db
      .prepare("UPDATE booking_platform_fees SET payment_status = 'PAID', paid_at = datetime('now') WHERE booking_id = ?")
      .bind(paidJson.data.bookingId)
      .run();

    const custCancelRes = await reserveDelete({
      request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          bookingId: paidJson.data.bookingId,
          cancelToken: paidJson.data.cancelToken,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(custCancelRes.status).toBe(200);
    const custCancelJson: any = await custCancelRes.json();
    expect(custCancelJson.data.refundEligible).toBe(false);

    const nonRefundFeeRow = await db
      .prepare('SELECT payment_status FROM booking_platform_fees WHERE booking_id = ?')
      .bind(paidJson.data.bookingId)
      .first<any>();
    expect(nonRefundFeeRow.payment_status).toBe('PAID');

    // Booking 3: Owner STATION_FAULT_REFUND override MUST move PAID -> REFUND_PENDING even when policy is NON_REFUNDABLE_NO_SHOW
    const paidFaultRes = await reservePost({
      request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          stationId: 'stn-b1-slots',
          slotDate: weekday,
          slotCode: 'HR_1300',
          vehicleRegistration: 'HR26EA0003',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Vikram',
          customerMobile: '9811223366',
          acceptedDisclosures: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    const paidFaultJson: any = await paidFaultRes.json();
    await db
      .prepare("UPDATE station_bookings SET status = 'CONFIRMED', payment_state = 'VERIFIED' WHERE id = ?")
      .bind(paidFaultJson.data.bookingId)
      .run();
    await db
      .prepare("UPDATE booking_platform_fees SET payment_status = 'PAID', paid_at = datetime('now') WHERE booking_id = ?")
      .bind(paidFaultJson.data.bookingId)
      .run();

    const faultOverrideRes = await conciergePost({
      request: new Request('https://hsrcng.app/api/admin/concierge/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          action: 'UPDATE_BOOKING_STATUS',
          bookingId: paidFaultJson.data.bookingId,
          status: 'STATION_FAULT_REFUND',
          reason: 'Compressor breakdown at station',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(faultOverrideRes.status).toBe(200);
    const faultBooking = await db
      .prepare('SELECT status, payment_state, cancellation_fault_type FROM station_bookings WHERE id = ?')
      .bind(paidFaultJson.data.bookingId)
      .first<any>();
    const faultFee = await db
      .prepare('SELECT payment_status FROM booking_platform_fees WHERE booking_id = ?')
      .bind(paidFaultJson.data.bookingId)
      .first<any>();
    expect(faultBooking.status).toBe('CANCELLED');
    expect(faultBooking.payment_state).toBe('REFUND_PENDING');
    expect(faultBooking.cancellation_fault_type).toBe('STATION_FAULT_REFUND');
    expect(faultFee.payment_status).toBe('REFUND_PENDING');
  });

  it('serves marketplace sb_... payment screenshots via /api/admin/evidence/ with station access control', async () => {
    const db = createMockD1();
    const bucket = makeMockR2Bucket();
    const env = makeEnv(db, { EVIDENCE_BUCKET: bucket });
    const ownerCookie = await seedUserWithSession(db, env, {
      email: 'owner-ev@hsrcng.app',
      role: 'OWNER',
      accountScope: 'INTERNAL',
    });

    await db
      .prepare(
        `INSERT INTO stations (
          id, name, district, city_or_hub, address_line, onboarding_status, booking_consent,
          peso_license_no, peso_valid_until, car_station_tariff_inr, pricing_display_mode,
          fee_model, default_car_platform_fee_inr
        ) VALUES
        ('stn-ev-1', 'Evidence Station 1', 'Rewari', 'Rewari', 'NH-48 Rewari', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'GCT/HR/EV1', '2029-12-31', 1500, 'FIXED', 'CUSTOMER_PLATFORM_FEE', 99),
        ('stn-ev-2', 'Other Station 2', 'Gurugram', 'Gurugram', 'Sohna Rd', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'GCT/HR/EV2', '2029-12-31', 1600, 'FIXED', 'CUSTOMER_PLATFORM_FEE', 99)`
      )
      .run();
    await db
      .prepare("UPDATE business_settings SET vpa_id = 'hsr@icici', vpa_payee_name = 'HSR Network' WHERE id = 1")
      .run();

    const otherPartnerCookie = await seedUserWithSession(db, env, {
      email: 'partner-other@station.in',
      role: 'RECEPTIONIST',
      accountScope: 'PARTNER',
      stationId: 'stn-ev-2',
    });

    await adminStationsPatch({
      request: new Request('https://hsrcng.app/api/admin/stations/', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({ action: 'SEED_HOURLY_QUOTAS', stationId: 'stn-ev-1' }),
      }),
      locals: { runtime: { env } },
    } as any);

    const weekday = nextWeekdayIso(2);
    const resBook = await reservePost({
      request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          stationId: 'stn-ev-1',
          slotDate: weekday,
          slotCode: 'HR_0900',
          vehicleRegistration: 'HR47EV0001',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Mohan',
          customerMobile: '9811990011',
          acceptedDisclosures: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    const bookJson: any = await resBook.json();
    expect(resBook.status).toBe(201);

    // Valid PNG magic header bytes
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const form = new FormData();
    form.append('bookingCode', bookJson.data.bookingId);
    form.append('statusToken', bookJson.data.statusToken);
    form.append('file', new File([pngBytes], 'upi-proof.png', { type: 'image/png' }));

    const uploadRes = await uploadEvidencePost({
      request: new Request('https://hsrcng.app/api/booking/upload-evidence/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app' },
        body: form,
      }),
      locals: { runtime: { env } },
    } as any);
    expect(uploadRes.status).toBe(200);

    // Owner fetches sb_... screenshot via /api/admin/evidence/
    const evRes = await evidenceGet({
      request: new Request(`https://hsrcng.app/api/admin/evidence/?bookingCode=${bookJson.data.bookingId}`, {
        headers: { cookie: ownerCookie },
      }),
      url: new URL(`https://hsrcng.app/api/admin/evidence/?bookingCode=${bookJson.data.bookingId}`),
      locals: { runtime: { env } },
    } as any);
    expect(evRes.status).toBe(200);
    expect(evRes.headers.get('content-type')).toBe('image/png');
    expect(evRes.headers.get('cache-control')).toBe('private, no-store');

    // Cross-station partner denied cleanly (403)
    const deniedRes = await evidenceGet({
      request: new Request(`https://hsrcng.app/api/admin/evidence/?bookingCode=${bookJson.data.bookingId}`, {
        headers: { cookie: otherPartnerCookie },
      }),
      url: new URL(`https://hsrcng.app/api/admin/evidence/?bookingCode=${bookJson.data.bookingId}`),
      locals: { runtime: { env } },
    } as any);
    expect(deniedRes.status).toBe(403);
  });

  it('stores enquiries + append-only consent_records, tracks outbound WA/Call, alerts Admin, suppresses DPDP erasure & enforces Turnstile', async () => {
    const db = createMockD1();
    const sentEmails: Array<{ to: string; subject: string; text: string }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.includes('api.resend.com/emails')) {
        const body = JSON.parse(init.body);
        sentEmails.push({ to: body.to[0], subject: body.subject, text: body.text });
        return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
      }
      if (url.includes('challenges.cloudflare.com/turnstile/v0/siteverify')) {
        const body = JSON.parse(init.body);
        return new Response(
          JSON.stringify({ success: body.response === 'valid-turnstile-token', action: 'station_demand' }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const envNoTurnstile = makeEnv(db, {
      HSR_ENVIRONMENT: 'production',
      SESSION_SECRET: 'synthetic-signing-key-for-mocked-delivery',
      RESEND_API_KEY: 're_test_key',
      ADMIN_ALERT_EMAIL: 'alerts@hsrcng.app',
    });
    const ownerCookie = await seedUserWithSession(db, envNoTurnstile, {
      email: 'owner-crm@hsrcng.app',
      role: 'OWNER',
      accountScope: 'INTERNAL',
    });

    await db
      .prepare(
        `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status, booking_consent)
         VALUES ('stn-crm-1', 'CRM Station One', 'Rewari', 'Bawal', 'Sec-3 Bawal', 'LISTED_UNCLAIMED', 'LISTED_ONLY')`
      )
      .run();

    // Validate ref-tagged non-partner WA message copy
    const refCode = generateEnquiryRefCode();
    const waMsg = buildStationWhatsAppEnquiryMessage({
      stationName: 'CRM Station One',
      townOrArea: 'Bawal, Rewari',
      pesoLicenseNo: 'GCT/HR/101',
      refCode,
    });
    expect(waMsg).toContain(`— Ref: ${refCode}\nHSR CNG Testing Network`);
    expect(waMsg.toLowerCase()).not.toContain('confirm my booking');

    // Outbound WhatsApp & Call beacon tracking
    const outWa = await trackOutboundPost({
      request: new Request('https://hsrcng.app/api/public/track-outbound/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          refCode,
          stationId: 'stn-crm-1',
          channel: 'WHATSAPP',
          vehicleFilter: 'CAR',
          pagePath: '/stations/',
        }),
      }),
      locals: { runtime: { env: envNoTurnstile } },
    } as any);
    expect(outWa.status).toBe(201);

    // Public callback enquiry requires consentGiven === true
    const noConsentRes = await stationDemandPost({
      request: new Request('https://hsrcng.app/api/public/station-demand/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          areaTown: 'Bawal, Rewari',
          stationId: 'stn-crm-1',
          vehicleType: 'CAR',
          whatsappMobile: '9811776655',
          consentGiven: false,
        }),
      }),
      locals: { runtime: { env: envNoTurnstile } },
    } as any);
    expect(noConsentRes.status).toBe(400);

    // Valid callback saves enquiries + consent_records + fires redacted email alert
    const sendContact = () => stationDemandPost({
      request: new Request('https://hsrcng.app/api/public/station-demand/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          areaTown: 'Bawal, Rewari',
          stationId: 'stn-crm-1',
          source: 'WEB_CALLBACK',
          sourcePath: '/stations/',
          requestKey:'d2c9c578-03ce-4eae-a995-4dcc2ff341c7', contactRequest:true, customerName:'Test Driver', preferredDate:'2099-06-10', cylinderCount:4,
          vehicleType: 'TRUCK',
          whatsappMobile: '9811776655',
          consentGiven: true,
        }),
      }),
      locals: { runtime: { env: envNoTurnstile } },
    } as any);
    const demandRes=await sendContact();
    expect(demandRes.status).toBe(201);
    const replay=await sendContact();
    expect(replay.status).toBe(201);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM enquiries WHERE customer_name='Test Driver'").first<{n:number}>())?.n).toBe(1);
    const lead = await db.prepare("SELECT * FROM enquiries WHERE station_id='stn-crm-1' AND customer_name='Test Driver'").first();
    expect(lead).toMatchObject({vehicle_class:'TRUCK',cylinder_count:4,notes:expect.stringContaining('2099-06-10')});
    const demandJson: any = await demandRes.json();
    expect(demandJson.data.refCode).toMatch(/^HSR-\d{2}[A-Z][a-z]{2}-[2-9A-HJ-NP-Z]{3}$/);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe('alerts@hsrcng.app');
    expect(sentEmails[0].text).not.toContain('9811776655'); // PII redacted in alert
    expect(sentEmails[0].text).toContain('/admin/enquiries/');

    // Turnstile enforced when TURNSTILE_SECRET_KEY is configured
    const envWithTurnstile = makeEnv(db, { TURNSTILE_SECRET_KEY: 'turnstile-prod-secret' });
    const blockedBot = await stationDemandPost({
      request: new Request('https://hsrcng.app/api/public/station-demand/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          areaTown: 'Bawal',
          vehicleType: 'CAR',
          whatsappMobile: '9811776600',
          consentGiven: true,
        }),
      }),
      locals: { runtime: { env: envWithTurnstile } },
    } as any);
    expect(blockedBot.status).toBe(403);

    const passedTurnstile = await stationDemandPost({
      request: new Request('https://hsrcng.app/api/public/station-demand/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
        body: JSON.stringify({
          areaTown: 'Bawal',
          vehicleType: 'CAR',
          whatsappMobile: '9811776600',
          consentGiven: true,
          turnstileToken: 'valid-turnstile-token',
        }),
      }),
      locals: { runtime: { env: envWithTurnstile } },
    } as any);
    expect(passedTurnstile.status).toBe(201);
    expect(fetchSpy).toHaveBeenCalled();

    // consent_records is strictly append-only (UPDATE/DELETE aborts)
    await expect(db.prepare("UPDATE consent_records SET purpose_code = 'TAMPERED'").run()).rejects.toThrow(/CONSENT_RECORDS_APPEND_ONLY/);
    await expect(db.prepare('DELETE FROM consent_records').run()).rejects.toThrow(/CONSENT_RECORDS_APPEND_ONLY/);

    // Admin CRM GET returns leaderboard + enquiries
    const crmGet = await adminEnquiriesGet({
      request: new Request('https://hsrcng.app/api/admin/enquiries/', { headers: { cookie: ownerCookie } }),
      url: new URL('https://hsrcng.app/api/admin/enquiries/'),
      locals: { runtime: { env: envNoTurnstile } },
    } as any);
    expect(crmGet.status).toBe(200);
    const crmJson: any = await crmGet.json();
    const stMetric = crmJson.data.leaderboard.find((r: any) => r.station_id === 'stn-crm-1');
    expect(stMetric.whatsapp_clicks).toBe(1);
    expect(stMetric.enquiries_count).toBe(1);

    // Owner executes DPDP ERASE_MOBILE -> redacts enquiries & prevents re-logging manually
    const eraseRes = await adminEnquiriesPost({
      request: new Request('https://hsrcng.app/api/admin/enquiries/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          action: 'ERASE_MOBILE',
          mobile: '9811776655',
          reason: 'Requested erasure via email',
        }),
      }),
      locals: { runtime: { env: envNoTurnstile } },
    } as any);
    expect(eraseRes.status).toBe(200);

    const erasedRow = await db
      .prepare('SELECT customer_mobile FROM enquiries WHERE id = ?')
      .bind(demandJson.data.enquiryId)
      .first<any>();
    expect(erasedRow.customer_mobile).toBe('ERASED');

    const suppressedManual = await adminEnquiriesPost({
      request: new Request('https://hsrcng.app/api/admin/enquiries/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          action: 'CREATE_MANUAL',
          source: 'PHONE_CALL',
          customerMobile: '9811776655',
          vehicleClass: 'CAR',
        }),
      }),
      locals: { runtime: { env: envNoTurnstile } },
    } as any);
    expect(suppressedManual.status).toBe(409);
  });
});
