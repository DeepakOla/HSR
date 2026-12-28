import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import {
  createStaffSessionToken,
  hashStaffPassword,
  SESSION_COOKIE_NAME,
} from '../src/lib/auth';
import { splitInclusiveGst } from '../src/lib/pricing';
import { formatIndianDate, nextWeekdayInIndia } from '../src/lib/expiry';
import { checkOtpD1RateLimit } from '../src/lib/rate-limit';
import { NETWORK_NAV_ITEMS } from '../src/lib/admin-workspaces';
import { checkoutTerms } from '../src/components/booking/checkout-terms';
import { POST as submitEvidencePost } from '../src/pages/api/booking/submit-evidence';
import { POST as uploadEvidencePost } from '../src/pages/api/booking/upload-evidence';
import { POST as changePinPost } from '../src/pages/api/admin/auth/change-pin';
import { POST as verifyChallengePost } from '../src/pages/api/auth/customer/verify-challenge';
import { POST as staffPaymentsPost } from '../src/pages/api/staff/payments';
import { GET as adminEnquiriesGet } from '../src/pages/api/admin/enquiries';
import { hashSha256 } from '../src/lib/customer-auth';
import { sha256 } from '../src/lib/utils';

vi.mock('cloudflare:workers', () => ({ env: {} }));

function createMockR2() {
  const store = new Map<string, Uint8Array>();
  return {
    store,
    async put(key: string, value: Uint8Array) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

describe('v0.0.6 Pass 1 P1/P2 & Admin Regression Suite', () => {
  const dbs: ReturnType<typeof createMockD1>[] = [];
  const makeDb = () => {
    const db = createMockD1();
    dbs.push(db);
    return db;
  };

  afterEach(() => {
    while (dbs.length) {
      dbs.pop()?.close();
    }
  });

  it('P1 #1: blocks overwriting submitted UTR and blocks duplicate R2 screenshot uploads on station_bookings', async () => {
    const DB = makeDb();
    const statusToken = 'statustoken_0123456789abcdef0123456789';
    const tokenHash = sha256(statusToken);
    const futureExpiry = new Date(Date.now() + 30 * 60_000).toISOString();

    await DB.prepare(
      `INSERT INTO stations (id, name, district, state, city_or_hub, address_line, onboarding_status, booking_consent, peso_license_no, peso_valid_until, fee_model, default_car_platform_fee_inr, supports_cars)
       VALUES ('stn-ev-test', 'Test Station', 'Gurugram', 'Haryana', 'Gurugram', 'NH-48 Test', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'GCT-EV-001', '2029-12-31', 'CUSTOMER_PLATFORM_FEE', 100, 1)`
    ).run();
    await DB.prepare(
      `INSERT INTO station_weekday_quotas (station_id, day_of_week, slot_code, slot_start_time, slot_end_time, vehicle_class, max_vehicles, max_cylinders, is_enabled)
       VALUES
         ('stn-ev-test', 1, 'SLOT_10', '10:00', '11:00', 'CAR', 5, 20, 1),
         ('stn-ev-test', 1, 'SLOT_11', '11:00', '12:00', 'CAR', 5, 20, 1)`
    ).run();
    await DB.prepare(
      `INSERT INTO station_bookings (id, station_id, slot_date, slot_code, vehicle_registration, vehicle_class, booked_cylinder_count, customer_name, customer_mobile, status, payment_state, partner_commitment_state, platform_fee_inr, station_payable_inr, cancel_token_hash, status_token_hash, hold_expires_at)
       VALUES ('sb_ev_001', 'stn-ev-test', date('now', '+330 minutes', '+1 day', 'weekday 1'), 'SLOT_10', 'HR26AB1001', 'CAR', 1, 'Test Driver', '+919876543210', 'PENDING', 'PENDING', 'PREALLOCATED', 100, 1500, 'cth_1', ?, ?)`
    ).bind(tokenHash, futureExpiry).run();
    await DB.prepare(
      `INSERT INTO booking_platform_fees (booking_id, station_id, gross_fee_inr, taxable_value_paise, cgst_paise, sgst_paise, payment_status)
       VALUES ('sb_ev_001', 'stn-ev-test', 100, 8474, 763, 763, 'PENDING')`
    ).run();

    const r2 = createMockR2();
    const env = { DB, EVIDENCE_BUCKET: r2, R2_MAX_EVIDENCE_BYTES: '1048576' } as any;

    const first = await submitEvidencePost({
      request: new Request('https://hsrcng.app/api/booking/submit-evidence/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'cf-connecting-ip': '10.90.0.1' },
        body: JSON.stringify({ bookingCode: 'sb_ev_001', statusToken, utr: '111122223333', source: 'WEB' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(first.status).toBe(200);

    const overwrite = await submitEvidencePost({
      request: new Request('https://hsrcng.app/api/booking/submit-evidence/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'cf-connecting-ip': '10.90.0.1' },
        body: JSON.stringify({ bookingCode: 'sb_ev_001', statusToken, utr: '999988887777', source: 'WEB' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(overwrite.status).toBe(409);
    expect(((await overwrite.json()) as any).error?.code).toBe('EVIDENCE_ALREADY_SUBMITTED');

    const saved = await DB.prepare('SELECT payment_utr_normalized FROM station_bookings WHERE id = ?')
      .bind('sb_ev_001')
      .first<{ payment_utr_normalized: string }>();
    expect(saved?.payment_utr_normalized).toBe('111122223333');

    // Second booking tests R2 screenshot cap = 1
    await DB.prepare(
      `INSERT INTO station_bookings (id, station_id, slot_date, slot_code, vehicle_registration, vehicle_class, booked_cylinder_count, customer_name, customer_mobile, status, payment_state, partner_commitment_state, platform_fee_inr, station_payable_inr, cancel_token_hash, status_token_hash, hold_expires_at)
       VALUES ('sb_ev_002', 'stn-ev-test', date('now', '+330 minutes', '+1 day', 'weekday 1'), 'SLOT_11', 'HR26AB1002', 'CAR', 1, 'Test Driver', '+919876543210', 'PENDING', 'PENDING', 'PREALLOCATED', 100, 1500, 'cth_2', ?, ?)`
    ).bind(tokenHash, futureExpiry).run();

    const makeUploadReq = () => {
      const fd = new FormData();
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
      fd.append('bookingCode', 'sb_ev_002');
      fd.append('statusToken', statusToken);
      fd.append('file', new File([png], 'proof.png', { type: 'image/png' }));
      return new Request('https://hsrcng.app/api/booking/upload-evidence/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app', 'cf-connecting-ip': '10.90.0.2' },
        body: fd,
      });
    };

    const up1 = await uploadEvidencePost({ request: makeUploadReq(), locals: { runtime: { env } } } as any);
    expect(up1.status).toBe(200);
    expect(r2.store.size).toBe(1);

    const up2 = await uploadEvidencePost({ request: makeUploadReq(), locals: { runtime: { env } } } as any);
    expect(up2.status).toBe(409);
    expect(r2.store.size).toBe(1);
  });

  it('P1 #2: revokes prior staff sessions on PIN change and issues a fresh valid cookie', async () => {
    const DB = makeDb();
    const secret = 'test_secret_change_pin_revoke_2026';
    const env = { DB, SESSION_SECRET: secret, HSR_ENVIRONMENT: 'preview' } as any;
    const oldHash = await hashStaffPassword('654321');

    await DB.prepare(
      `INSERT INTO staff_users (email, role, staff_role, account_scope, is_active, password_hash, token_version)
       VALUES ('pin-owner@hsr.test', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', 1, ?, 1)`
    ).bind(oldHash).run();

    const oldToken = await createStaffSessionToken('pin-owner@hsr.test', 'OWNER', env, 1);
    const oldCookie = `${SESSION_COOKIE_NAME}=${oldToken}`;

    const changeRes = await changePinPost({
      request: new Request('https://hsrcng.app/api/admin/auth/change-pin/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', cookie: oldCookie, 'cf-connecting-ip': '10.90.0.3' },
        body: JSON.stringify({ currentPin: '654321', newPin: '789012' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(changeRes.status).toBe(200);
    const newCookie = (changeRes.headers.get('set-cookie') || '').split(';')[0];
    expect(newCookie).toContain(`${SESSION_COOKIE_NAME}=`);

    // Old cookie must now be rejected with 401
    const oldRetry = await changePinPost({
      request: new Request('https://hsrcng.app/api/admin/auth/change-pin/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', cookie: oldCookie, 'cf-connecting-ip': '10.90.0.3' },
        body: JSON.stringify({ currentPin: '789012', newPin: '112233' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(oldRetry.status).toBe(401);

    // Rotated cookie remains valid
    const rotatedRetry = await changePinPost({
      request: new Request('https://hsrcng.app/api/admin/auth/change-pin/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', cookie: newCookie, 'cf-connecting-ip': '10.90.0.3' },
        body: JSON.stringify({ currentPin: '789012', newPin: '112233' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(rotatedRetry.status).toBe(200);
  });

  it('P1 #3: enforces atomic OTP attempt increment, party name length cap, and D1-backed OTP rate limit', async () => {
    const DB = makeDb();
    const env = { DB, SESSION_SECRET: 'otp_secret_2026', HSR_ENVIRONMENT: 'preview' } as any;
    const codeHash = await hashSha256('123456');
    const exp = new Date(Date.now() + 10 * 60_000).toISOString();

    await DB.prepare(
      `INSERT INTO auth_challenges (id, target_channel, identifier, code_hash, attempts, max_attempts, expires_at)
       VALUES ('chal_atomic_1', 'SMS_OTP', '+919876543210', ?, 4, 5, ?)`
    ).bind(codeHash, exp).run();

    // 5th attempt fails wrong code -> increments to 5
    const r5 = await verifyChallengePost({
      request: new Request('https://hsrcng.app/api/auth/customer/verify-challenge/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'cf-connecting-ip': '10.90.0.4' },
        body: JSON.stringify({ challengeId: 'chal_atomic_1', codeOrToken: '000000' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(r5.status).toBe(400);

    // 6th attempt even with right code must return 429 MAX_ATTEMPTS_EXCEEDED
    const r6 = await verifyChallengePost({
      request: new Request('https://hsrcng.app/api/auth/customer/verify-challenge/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'cf-connecting-ip': '10.90.0.4' },
        body: JSON.stringify({ challengeId: 'chal_atomic_1', codeOrToken: '123456' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(r6.status).toBe(429);

    // createNewPartyName > 100 chars rejected
    await DB.prepare(
      `INSERT INTO auth_challenges (id, target_channel, identifier, code_hash, attempts, max_attempts, expires_at)
       VALUES ('chal_name_cap', 'SMS_OTP', '+919876543299', ?, 0, 5, ?)`
    ).bind(codeHash, exp).run();
    const longNameRes = await verifyChallengePost({
      request: new Request('https://hsrcng.app/api/auth/customer/verify-challenge/', {
        method: 'POST',
        headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'cf-connecting-ip': '10.90.0.5' },
        body: JSON.stringify({ challengeId: 'chal_name_cap', codeOrToken: '123456', createNewPartyName: 'A'.repeat(101) }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(longNameRes.status).toBe(400);

    // D1-backed OTP rate limit counts existing auth_challenges rows across isolates
    expect(await checkOtpD1RateLimit(DB, '+919876543210', 1, 15)).toBe(false);
    expect(await checkOtpD1RateLimit(DB, '+919876543210', 5, 15)).toBe(true);
  });

  it('P1 #4 & P2 #6: removes inline white backgrounds on booking-status and deletes orphaned upi-qr route', () => {
    const astroSrc = fs.readFileSync(path.resolve('src/pages/booking-status/[token].astro'), 'utf8');
    const tsxSrc = fs.readFileSync(path.resolve('src/components/status/CustomerStatusView.tsx'), 'utf8');
    expect(astroSrc).not.toContain('background: #ffffff');
    expect(tsxSrc).not.toContain('background: #ffffff');
    expect(tsxSrc).not.toContain("background: '#ffffff'");
    expect(fs.existsSync(path.resolve('src/pages/api/public/upi-qr/[groupRef].ts'))).toBe(false);
  });

  it('P2 #5: requires explicit amountPaise matching platform_fee_inr when verifying paid station bookings', async () => {
    const DB = makeDb();
    const env = { DB, SESSION_SECRET: 'pay_secret_2026', HSR_ENVIRONMENT: 'preview' } as any;
    await DB.prepare(
      `INSERT INTO staff_users (email, role, staff_role, account_scope, is_active, can_verify_payments)
       VALUES ('owner-pay@hsr.test', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', 1, 1)`
    ).run();
    await DB.prepare(
      `INSERT INTO stations (id, name, district, state, city_or_hub, address_line, onboarding_status, booking_consent, peso_license_no, peso_valid_until, fee_model, default_car_platform_fee_inr, supports_cars)
       VALUES ('stn-pay-req', 'Pay Test Station', 'Gurugram', 'Haryana', 'Gurugram', 'NH-48 Pay', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'GCT-PAY-1', '2029-12-31', 'CUSTOMER_PLATFORM_FEE', 100, 1)`
    ).run();
    await DB.prepare(
      `INSERT INTO station_weekday_quotas (station_id, day_of_week, slot_code, slot_start_time, slot_end_time, vehicle_class, max_vehicles, max_cylinders, is_enabled)
       VALUES ('stn-pay-req', 1, 'SLOT_10', '10:00', '11:00', 'CAR', 5, 20, 1)`
    ).run();
    await DB.prepare(
      `INSERT INTO station_bookings (id, station_id, slot_date, slot_code, vehicle_registration, vehicle_class, booked_cylinder_count, customer_name, customer_mobile, status, payment_state, partner_commitment_state, platform_fee_inr, station_payable_inr, cancel_token_hash, status_token_hash, hold_expires_at)
       VALUES ('sb_pay_001', 'stn-pay-req', date('now', '+330 minutes', '+1 day', 'weekday 1'), 'SLOT_10', 'HR26AB2001', 'CAR', 1, 'Pay Driver', '+919876543210', 'PENDING', 'PENDING', 'PREALLOCATED', 100, 1500, 'cth_p', 'sth_p', '2099-01-01T00:00:00Z')`
    ).run();
    await DB.prepare(
      `INSERT INTO booking_platform_fees (booking_id, station_id, gross_fee_inr, taxable_value_paise, cgst_paise, sgst_paise, payment_status)
       VALUES ('sb_pay_001', 'stn-pay-req', 100, 8474, 763, 763, 'PENDING')`
    ).run();

    const token = await createStaffSessionToken('owner-pay@hsr.test', 'OWNER', env, 1);
    const baseHeaders = {
      origin: 'https://hsrcng.app',
      'content-type': 'application/json',
      cookie: `${SESSION_COOKIE_NAME}=${token}`,
      'cf-connecting-ip': '10.90.0.6',
    };

    const omitted = await staffPaymentsPost({
      request: new Request('https://hsrcng.app/api/staff/payments/', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ bookingId: 'sb_pay_001', paymentMode: 'UPI_QR', utrOrReference: '123456789012', markAsVerified: true }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(omitted.status).toBe(400);
    expect(((await omitted.json()) as any).error?.code).toBe('AMOUNT_REQUIRED');

    const mismatch = await staffPaymentsPost({
      request: new Request('https://hsrcng.app/api/staff/payments/', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ bookingId: 'sb_pay_001', amountPaise: 9900, paymentMode: 'UPI_QR', utrOrReference: '123456789012', markAsVerified: true }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(mismatch.status).toBe(409);

    const verify = () => staffPaymentsPost({
      request: new Request('https://hsrcng.app/api/staff/payments/', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ bookingId: 'sb_pay_001', amountPaise: 10000, paymentMode: 'UPI_QR', utrOrReference: '123456789012', markAsVerified: true }),
      }),
      locals: { runtime: { env } },
    } as any);
    await DB.prepare("UPDATE booking_platform_fees SET payment_ref = '999999999999' WHERE booking_id = 'sb_pay_001'").run();
    expect((await verify()).status).toBe(409);
    expect(await DB.prepare("SELECT status FROM station_bookings WHERE id = 'sb_pay_001'").first()).toEqual({ status: 'PENDING' });
    await DB.prepare("UPDATE booking_platform_fees SET payment_ref = '123456789012' WHERE booking_id = 'sb_pay_001'").run();
    // Cloudflare reports state/audit trigger writes on the booking update too.
    // Keep zero matches unchanged to exercise the guarded loser of this race.
    const batch = DB.batch.bind(DB);
    vi.spyOn(DB, 'batch').mockImplementation(async statements => {
      const results = await batch(statements);
      if (results[0]?.meta.changes === 1) results[0].meta.changes = 3;
      return results;
    });
    const [first, second] = await Promise.all([verify(), verify()]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(await DB.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id='sb_pay_001' AND action_name='STATION_PAYMENT_VERIFIED'").first()).toEqual({ n: 1 });

  });

  it('P2 #8 & #9: keeps CGST === SGST symmetric for ₹0/₹1/₹100/₹499, skips weekends, and shows reciprocal refund term', () => {
    for (const inr of [0, 1, 100, 499]) {
      const split = splitInclusiveGst(inr * 100, 1800);
      expect(split.cgstPaise).toBe(split.sgstPaise);
      expect(split.taxableValuePaise + split.cgstPaise + split.sgstPaise).toBe(inr * 100);
    }
    expect(splitInclusiveGst(100, 1800)).toEqual({
      grossFeePaise: 100,
      taxableValuePaise: 84,
      gstTotalPaise: 16,
      cgstPaise: 8,
      sgstPaise: 8,
    });
    expect(splitInclusiveGst(10000, 1800)).toEqual({
      grossFeePaise: 10000,
      taxableValuePaise: 8474,
      gstTotalPaise: 1526,
      cgstPaise: 763,
      sgstPaise: 763,
    });

    expect(nextWeekdayInIndia('2026-12-19')).toBe('2026-12-21'); // Sat -> Mon
    expect(nextWeekdayInIndia('2026-12-20')).toBe('2026-12-21'); // Sun -> Mon
    expect(nextWeekdayInIndia('2026-12-21')).toBe('2026-12-21'); // Mon -> Mon
    expect(formatIndianDate('2026-12-20')).toBe('20 Dec 2026');

    const term = checkoutTerms(100, null, { slots: [], platform: { feeRefundPolicy: 'FREE_12H_CANCEL' } }, false);
    expect(term).toContain('100% refundable');
  });

  it('Admin fixes: excludes E2E stations from leaderboard even in E2E_TEST_MODE=1 and groups Network nav', async () => {
    const DB = makeDb();
    const env = { DB, SESSION_SECRET: 'adm_lb_2026', E2E_TEST_MODE: '1', HSR_ENVIRONMENT: 'preview' } as any;
    await DB.prepare(
      `INSERT INTO staff_users (email, role, staff_role, account_scope, is_active)
       VALUES ('owner-lb@hsr.test', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', 1)`
    ).run();
    await DB.prepare(
      `INSERT INTO stations (id, name, district, state, city_or_hub, address_line, onboarding_status, booking_consent, peso_license_no, peso_valid_until)
       VALUES
         ('e2e-ghost-stn', 'E2E Ghost Station', 'Gurugram', 'Haryana', 'Gurugram', 'NH-48 E2E', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'GCT-E2E', '2029-12-31'),
         ('real-gurgaon-1', 'Real Gurugram Station', 'Gurugram', 'Haryana', 'Gurugram', 'NH-48 Real', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'GCT-REAL', '2029-12-31')`
    ).run();

    const token = await createStaffSessionToken('owner-lb@hsr.test', 'OWNER', env, 1);
    const url = new URL('https://hsrcng.app/api/admin/enquiries/');
    const res = await adminEnquiriesGet({
      request: new Request(url, { headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` } }),
      url,
      locals: { runtime: { env } },
    } as any);
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    const ids = json.data.leaderboard.map((r: any) => r.station_id);
    expect(ids).toContain('real-gurgaon-1');
    expect(ids).not.toContain('e2e-ghost-stn');

    const groups = Array.from(new Set(NETWORK_NAV_ITEMS.map((i) => i.group)));
    expect(groups).toEqual(['Daily Ops', 'Network & Money', 'System']);

    const fleetSrc = fs.readFileSync(path.resolve('src/pages/admin/fleet-intake.astro'), 'utf8');
    expect(fleetSrc).toContain('#vehicle-visit-fields[hidden] { display: none !important; }');
    expect(fleetSrc).toContain('syncVisitMode(');

    const recSrc = fs.readFileSync(path.resolve('src/pages/admin/reception.astro'), 'utf8');
    expect(recSrc).not.toContain('<code>station_bookings</code>');
    expect(recSrc).toContain('Partner Phone &amp; Walk-In Intake');
    expect(fs.existsSync(path.resolve('DESIGN.md'))).toBe(true);
    expect(fs.existsSync(path.resolve('src/styles/ui-primitives.css'))).toBe(true);
  });
});
