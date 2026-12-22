import { describe, expect, it, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

vi.mock('cloudflare:workers', () => ({
  env: {},
}));

import { createMockD1 } from './helpers/d1-mock';
import { createCustomerSessionToken, CUSTOMER_SESSION_COOKIE_NAME, hashSha256 } from '../src/lib/customer-auth';
import {
  createStaffSessionToken,
  getStaffContext,
  SESSION_COOKIE_NAME,
} from '../src/lib/auth';
import { dispatchOtpChallenge } from '../src/lib/zero-cost-messaging';
import { createHold } from '../src/lib/booking-engine';
import { recordAndAutoReconcileUpiCredit } from '../src/lib/zero-cost-upi';
import { handleMultiplexedCron } from '../src/lib/cron-multiplexer';
import { formatZohoBooksCsv } from '../src/lib/zoho-books-free';
import { onRequest as middlewareOnRequest } from '../src/middleware';

import { POST as customerVehiclesPost } from '../src/pages/api/customer/vehicles';
import { POST as requestChallengePost } from '../src/pages/api/auth/customer/request-challenge';
import { POST as verifyChallengePost } from '../src/pages/api/auth/customer/verify-challenge';
import { POST as staffLoginPost } from '../src/pages/api/auth/staff/login';
import { GET as logoutGet, POST as logoutPost } from '../src/pages/api/auth/logout';
import { POST as changePinPost } from '../src/pages/api/admin/auth/change-pin';
import { PATCH as adminStationsPatch } from '../src/pages/api/admin/stations';
import { POST as adminCmsPost } from '../src/pages/api/admin/cms';
import { POST as adminResourcesPost } from '../src/pages/api/admin/resources';
import { GET as adminDocumentsGet } from '../src/pages/api/admin/documents';
import { GET as adminEvidenceGet } from '../src/pages/api/admin/evidence';
import { GET as userDocumentsGet } from '../src/pages/api/user/documents';
import { GET as bookingsCsvGet } from '../src/pages/api/admin/exports/bookings.csv';
import { GET as platformControlsGet } from '../src/pages/api/admin/platform-controls';
import { POST as expiryCalculatorPost } from '../src/pages/api/public/expiry-calculator';
import { POST as trackOutboundPost } from '../src/pages/api/public/track-outbound';
import { POST as whatsappWebhookPost, GET as whatsappWebhookGet } from '../src/pages/api/webhooks/whatsapp';
import { GET as partnerScheduleGet } from '../src/pages/api/partner/schedule';
import { GET as staffPaymentsGet } from '../src/pages/api/staff/payments';
import { GET as staffSearchGet } from '../src/pages/api/staff/search';
import { POST as staffCertUploadPost } from '../src/pages/api/staff/certificates/upload';
import { POST as staffReadingsPost } from '../src/pages/api/staff/testing/readings';

function makeEnv(db: D1Database, extra: Record<string, unknown> = {}) {
  return {
    DB: db,
    CUSTOMER_SESSION_SECRET: 'test-cust-secret-0123456789abcdef',
    STAFF_SESSION_SECRET: 'test-staff-secret-0123456789abcdef',
    ...extra,
  } as any;
}

async function signMetaBody(rawBody: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sha256=${hex}`;
}

function futureWeekdayDate(offsetDays = 2): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  while (d.getUTCDay() === 0) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d.toISOString().slice(0, 10);
}

describe('Phase 2A Security, Auth, Accounting & Data-Safety Fixes (C-01 to C-07)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // C-01: Block Vehicle Account Hijack / IDOR & Registration Validation
  // =========================================================================
  describe('C-01: Customer vehicles IDOR & strict validation', () => {
    it('enforces Origin header, validates vehicle format/enums/ranges, formats BH-series properly, and blocks hijacking owned vehicles', async () => {
      const db = createMockD1();
      const env = makeEnv(db);

      await db.exec(`
        INSERT INTO parties (id, full_name) VALUES ('pty_owner_a', 'Owner A'), ('pty_attacker_b', 'Attacker B');
      `);

      const tokenA = await createCustomerSessionToken(
        { partyId: 'pty_owner_a', fullName: 'Owner A', phoneE164: '+919800000001' },
        env
      );
      const tokenB = await createCustomerSessionToken(
        { partyId: 'pty_attacker_b', fullName: 'Attacker B', phoneE164: '+919800000002' },
        env
      );

      // 1. Missing/cross-origin rejected with 403
      const noOriginRes = await customerVehiclesPost({
        request: new Request('https://hsr.example/api/customer/vehicles/', {
          method: 'POST',
          headers: {
            cookie: `${CUSTOMER_SESSION_COOKIE_NAME}=${tokenA}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ registration: 'HR26DK1001', category: 'CAR', cylinderCount: 1 }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(noOriginRes.status).toBe(403);

      // 2. Empty/punctuation-only registration rejected with 400
      const punctRes = await customerVehiclesPost({
        request: new Request('https://hsr.example/api/customer/vehicles/', {
          method: 'POST',
          headers: {
            origin: 'https://hsr.example',
            cookie: `${CUSTOMER_SESSION_COOKIE_NAME}=${tokenA}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ registration: '---', category: 'CAR', cylinderCount: 1 }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(punctRes.status).toBe(400);

      // 3. Invalid enum/cylinderCount rejected cleanly with 400 (never D1 500)
      const badCatRes = await customerVehiclesPost({
        request: new Request('https://hsr.example/api/customer/vehicles/', {
          method: 'POST',
          headers: {
            origin: 'https://hsr.example',
            cookie: `${CUSTOMER_SESSION_COOKIE_NAME}=${tokenA}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ registration: 'HR26DK1001', category: 'SPACESHIP', cylinderCount: 99 }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(badCatRes.status).toBe(400);

      // 4. BH-series plate formats cleanly (22-BH-1234-AA)
      const bhRes = await customerVehiclesPost({
        request: new Request('https://hsr.example/api/customer/vehicles/', {
          method: 'POST',
          headers: {
            origin: 'https://hsr.example',
            cookie: `${CUSTOMER_SESSION_COOKIE_NAME}=${tokenA}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ registration: '22BH1234AA', category: 'CAR', cylinderCount: 1 }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(bhRes.status).toBe(201);
      const bhJson = (await bhRes.json()) as any;
      expect(bhJson.data.displayRegNo).toBe('22-BH-1234-AA');

      // 5. Register Owner A vehicle, then verify Party B CANNOT claim OWNER access
      const regARes = await customerVehiclesPost({
        request: new Request('https://hsr.example/api/customer/vehicles/', {
          method: 'POST',
          headers: {
            origin: 'https://hsr.example',
            cookie: `${CUSTOMER_SESSION_COOKIE_NAME}=${tokenA}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ registration: 'HR26DK9001', category: 'CAR', cylinderCount: 1 }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(regARes.status).toBe(201);

      await db.prepare(
        `INSERT INTO due_date_assistance_requests (id, vehicle_registration, display_reg_no, mobile, voucher_code, status)
         VALUES ('vch_secret_a', 'HR26DK9001', 'HR-26-DK-9001', '9800000001', 'HSR200-SECR', 'PENDING_ASSISTANCE')`
      ).run();

      const hijackRes = await customerVehiclesPost({
        request: new Request('https://hsr.example/api/customer/vehicles/', {
          method: 'POST',
          headers: {
            origin: 'https://hsr.example',
            cookie: `${CUSTOMER_SESSION_COOKIE_NAME}=${tokenB}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ registration: 'HR26DK9001', category: 'CAR', cylinderCount: 1 }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(hijackRes.status).toBe(409);

      const attackerOwnerRow = await db
        .prepare(
          `SELECT pva.access_role FROM party_vehicle_access pva
           JOIN vehicles v ON CAST(v.id AS TEXT) = pva.vehicle_id
           WHERE pva.party_id = 'pty_attacker_b' AND COALESCE(v.normalized_reg_no, v.registration_normalized) = 'HR26DK9001'`
        )
        .first<any>();
      expect(attackerOwnerRow).toBeNull();

      // Verify /user/index.astro respects access verification (can_view_history / OWNER) before revealing due dates or vouchers
      const userIndexSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/user/index.astro'), 'utf8');
      expect(userIndexSrc).toContain('can_view_history');
    });
  });

  // =========================================================================
  // C-02: OTP Consumption Race, Validation, Cooldown & Magic Link
  // =========================================================================
  describe('C-02: OTP race safety, validation, cooldown & email magic link', () => {
    it('rejects oversized 11+ digit phones and malformed emails, enforces D1 cooldown, and invalidates prior active OTPs', async () => {
      const db = createMockD1();
      const env = makeEnv(db);

      const badPhoneRes = await requestChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/request-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'cf-connecting-ip': '198.51.100.1', 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: '9876543210999' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(badPhoneRes.status).toBe(400);

      const badEmailRes = await requestChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/request-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'cf-connecting-ip': '198.51.100.2', 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: 'not-an@email' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(badEmailRes.status).toBe(400);

      // First OTP request succeeds
      const firstRes = await requestChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/request-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'cf-connecting-ip': '198.51.100.3', 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: '9811223344' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(firstRes.status).toBe(200);
      const firstId = ((await firstRes.json()) as any).data.challengeId;

      // Immediate second request for same identifier triggers D1 cooldown (429)
      const cooldownRes = await requestChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/request-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'cf-connecting-ip': '198.51.100.4', 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: '9811223344' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(cooldownRes.status).toBe(429);

      // Backdate first challenge past cooldown -> new request succeeds and invalidates prior active challenge
      await db
        .prepare(`UPDATE auth_challenges SET created_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-120 seconds') WHERE id = ?`)
        .bind(firstId)
        .run();

      const secondRes = await requestChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/request-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'cf-connecting-ip': '198.51.100.5', 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: '9811223344' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(secondRes.status).toBe(200);

      const oldRow = await db.prepare('SELECT consumed_at FROM auth_challenges WHERE id = ?').bind(firstId).first<any>();
      expect(oldRow.consumed_at).not.toBeNull();
    });

    it('keeps multi-profile disambiguation unconsumed, rejects unknown selectedPartyId, and enforces atomic single consumption', async () => {
      const db = createMockD1();
      const env = makeEnv(db);

      await db.exec(`
        INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES ('ph_shared', '+919822334455', '9822334455');
        INSERT INTO parties (id, full_name) VALUES ('pty_one', 'Driver One'), ('pty_two', 'Fleet Two');
        INSERT INTO party_phones (id, party_id, phone_id) VALUES ('pp_1', 'pty_one', 'ph_shared'), ('pp_2', 'pty_two', 'ph_shared');
      `);

      const reqRes = await requestChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/request-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'cf-connecting-ip': '198.51.100.6', 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: '9822334455' }),
        }),
        locals: { runtime: { env } },
      } as any);
      const challengeId = ((await reqRes.json()) as any).data.challengeId;

      // Disambiguation step must NOT consume the challenge yet
      const disambigRes = await verifyChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/verify-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ challengeId, codeOrToken: '123456' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(disambigRes.status).toBe(200);
      const disambigJson = (await disambigRes.json()) as any;
      expect(disambigJson.data.requiresProfileDisambiguation).toBe(true);

      const midRow = await db.prepare('SELECT consumed_at FROM auth_challenges WHERE id = ?').bind(challengeId).first<any>();
      expect(midRow.consumed_at).toBeNull();

      // Forged/unknown selectedPartyId must be rejected with 400 (not create a new party!)
      const badSelectRes = await verifyChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/verify-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ challengeId, codeOrToken: '123456', selectedPartyId: 'pty_forged_999' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(badSelectRes.status).toBe(400);

      // Valid selectedPartyId now succeeds
      const okSelectRes = await verifyChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/verify-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ challengeId, codeOrToken: '123456', selectedPartyId: 'pty_two' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(okSelectRes.status).toBe(200);
      expect(((await okSelectRes.json()) as any).data.session.partyId).toBe('pty_two');

      // Replaying the same challengeId fails immediately
      const replayRes = await verifyChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/verify-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ challengeId, codeOrToken: '123456', selectedPartyId: 'pty_one' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(replayRes.status).toBe(400);
    });

    it('includes challengeId in email magic links and verifies magic links cleanly with explicit POST UI on /login/', async () => {
      let sentBody: any = null;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        sentBody = JSON.parse(String(init?.body || '{}'));
        return new Response(JSON.stringify({ id: 'email_123' }), { status: 200 });
      });

      const db = createMockD1();
      const env = makeEnv(db, {
        HSR_ENVIRONMENT: 'production',
        SESSION_SECRET: 'synthetic-signing-key-for-mocked-delivery',
        RESEND_API_KEY: 're_test_key',
        RESEND_FROM_EMAIL: 'noreply@hsrcng.app',
      });

      await dispatchOtpChallenge(env, {
        identifier: 'driver@example.com',
        channel: 'EMAIL_MAGIC_LINK',
        code: '654321',
        magicToken: 'hsr_magic_tok_abc123',
        idempotencyKey: 'chal_magic_01',
      });

      expect(sentBody?.html || '').toContain('challengeId=chal_magic_01');
      expect(sentBody?.text || '').toContain('challengeId=chal_magic_01');

      // Seed DB challenge matching magic token & test verifyChallengePost with magicToken
      const codeHash = await hashSha256('654321');
      const magicHash = await hashSha256('hsr_magic_tok_abc123');
      await db
        .prepare(
          `INSERT INTO auth_challenges (id, target_channel, identifier, code_hash, magic_token_hash, expires_at)
           VALUES ('chal_magic_01', 'EMAIL_MAGIC_LINK', 'driver@example.com', ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+10 minutes'))`
        )
        .bind(codeHash, magicHash)
        .run();

      const magicVerify = await verifyChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/verify-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ codeOrToken: 'hsr_magic_tok_abc123' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(magicVerify.status).toBe(200);
      expect(((await magicVerify.json()) as any).data.authenticated).toBe(true);

      // /login/index.astro handles ?token= via explicit click confirmation (never GET auto-consume)
      const loginSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/login/index.astro'), 'utf8');
      expect(loginSrc).toContain('magic-link-confirm-btn');
      expect(loginSrc).toContain('challengeId: urlChallengeId');
    });
  });

  // =========================================================================
  // C-03: Voucher Reuse, Duplicate Parties & UPI Underpayment
  // =========================================================================
  describe('C-03: Voucher reuse, party reuse, and UPI underpayment protection', () => {
    it('rejects BOOKED/forged HSR200- vouchers and reuses existing party_id on repeat mobile bookings', async () => {
      const db = createMockD1();
      const slotDate = futureWeekdayDate(3);
      const slotDow = new Date(`${slotDate}T00:00:00Z`).getUTCDay();
      await db.exec(`
        INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
        VALUES (${slotDow}, 1, '09:00', '17:00', 10, 20, 88);
        INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
        VALUES (9801, 88, '10:00 AM', '10:00 AM', '10:00', '10:20', 1, 1, 20),
               (9802, 88, '10:20 AM', '10:20 AM', '10:20', '10:40', 1, 2, 20);
        INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
        VALUES (9801, '${slotDate}', ${slotDow}, 9801, 88, '10:00 AM', '10:00 AM', '10:00', '10:20', 1, 10, 0, 20, 1),
               (9802, '${slotDate}', ${slotDow}, 9802, 88, '10:20 AM', '10:20 AM', '10:20', '10:40', 1, 10, 0, 20, 1);
      `);
      const catRow = (await db
        .prepare('SELECT id FROM vehicle_categories WHERE cylinder_count = 1 AND is_active = 1 ORDER BY id ASC LIMIT 1')
        .first<{ id: number }>())!;
      await db.prepare("UPDATE business_settings SET vpa_id = 'hsr@okicici', vpa_payee_name = 'HSR Green Energy' WHERE id = 1").run();
      await db.prepare('UPDATE vehicle_categories SET advance_paise = 50000 WHERE id = ?').bind(catRow.id).run();
      const categoryId = catRow.id;

      await db
        .prepare(
          `INSERT INTO due_date_assistance_requests (id, vehicle_registration, display_reg_no, mobile, voucher_code, voucher_discount_paise, status)
           VALUES ('req_used', 'HR26AA0001', 'HR-26-AA-0001', '9810000011', 'HSR200-USED', 20000, 'BOOKED'),
                  ('req_live', 'HR26AA0002', 'HR-26-AA-0002', '9810000012', 'HSR200-LIVE', 20000, 'PENDING_ASSISTANCE')`
        )
        .run();

      // 1. Forged HSR200- code must be rejected cleanly
      await expect(
        createHold(db, {
          slotSnapshotId: 9801,
          categoryId,
          vehicleType: 'CAR',
          vehicleRegistration: 'HR26AB1111',
          customerName: 'Test User',
          mobile: '9810000099',
          locale: 'en',
          source: 'WEB',
          idempotencyKey: 'idem-forged-vch-1',
          voucherCode: 'HSR200-FORGED99',
        })
      ).rejects.toThrow(/invalid or expired/i);

      // 2. Already BOOKED voucher must be rejected cleanly
      await expect(
        createHold(db, {
          slotSnapshotId: 9801,
          categoryId,
          vehicleType: 'CAR',
          vehicleRegistration: 'HR26AB1112',
          customerName: 'Test User',
          mobile: '9810000011',
          locale: 'en',
          source: 'WEB',
          idempotencyKey: 'idem-booked-vch-1',
          voucherCode: 'HSR200-USED',
        })
      ).rejects.toThrow(/already been redeemed/i);

      // 3. Valid unused voucher applies once and marks BOOKED, then second attempt fails
      const holdLive = await createHold(db, {
        slotSnapshotId: 9801,
        categoryId,
        vehicleType: 'CAR',
        vehicleRegistration: 'HR26AB1113',
        customerName: 'Repeat Customer',
        mobile: '9810000012',
        locale: 'en',
        source: 'WEB',
        idempotencyKey: 'idem-live-vch-1',
        voucherCode: 'HSR200-LIVE',
      });
      expect(holdLive.pricing.discountPaise).toBe(20000);

      await expect(
        createHold(db, {
          slotSnapshotId: 9802,
          categoryId,
          vehicleType: 'CAR',
          vehicleRegistration: 'HR26AB1114',
          customerName: 'Repeat Customer',
          mobile: '9810000012',
          locale: 'en',
          source: 'WEB',
          idempotencyKey: 'idem-live-vch-2',
          voucherCode: 'HSR200-LIVE',
        })
      ).rejects.toThrow(/already been redeemed/i);

      // 4. Repeat bookings for same mobile reuse single party_id (not duplicate parties)
      await createHold(db, {
        slotSnapshotId: 9802,
        categoryId,
        vehicleType: 'CAR',
        vehicleRegistration: 'HR26AB1115',
        customerName: 'Repeat Customer',
        mobile: '9810000012',
        locale: 'en',
        source: 'WEB',
        idempotencyKey: 'idem-repeat-party-2',
      });

      const partiesForPhone = await db
        .prepare(
          `SELECT COUNT(DISTINCT pp.party_id) AS cnt
           FROM party_phones pp
           JOIN contact_phones cp ON cp.id = pp.phone_id
           WHERE cp.phone_e164 = '+919810000012'`
        )
        .first<{ cnt: number }>();
      expect(partiesForPhone?.cnt).toBe(1);
    });

    it('rejects UPI underpayments in zero-cost-upi and cron-multiplexer and updates bookings.amount_paid_paise on exact match', async () => {
      const db = createMockD1();
      const slot = (await db.prepare('SELECT * FROM daily_slot_snapshots WHERE is_closed = 0 LIMIT 1').first()) as any;

      await db.exec(`
        INSERT INTO parties (id, full_name) VALUES ('pty_upi', 'UPI User');
        INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES ('ph_upi', '+919833344455', '9833344455');
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, payment_status, total_payable_paise, total_cylinders)
        VALUES ('bg_underpay', 'HSR-UNDER-1', 'pty_upi', 'ph_upi', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 50000, 1),
               ('bg_cron_under', 'HSR-CRON-LOW', 'pty_upi', 'ph_upi', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 50000, 1),
               ('bg_cron_ok', 'HSR-CRON-OK', 'pty_upi', 'ph_upi', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 50000, 1);
        INSERT INTO customers (id, name, mobile_e164) VALUES (901, 'UPI User', '+919833344455');
        INSERT INTO vehicles (id, registration_normalized, registration_display) VALUES (901, 'HR26UP0001', 'HR-26-UP-0001');
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_group_id, amount_paid_paise
        ) VALUES
        (901, 'BK-UP-LOW', 'h1', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${slot.service_date}', ${slot.id}, 901, 901, 1, 'Car', 'Car', 1, 250000, 0, 0, 250000, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_underpay', 0),
        (902, 'BK-CRON-LOW', 'h2', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${slot.service_date}', ${slot.id}, 901, 901, 1, 'Car', 'Car', 1, 250000, 0, 0, 250000, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_cron_under', 0),
        (903, 'BK-CRON-OK', 'h3', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${slot.service_date}', ${slot.id}, 901, 901, 1, 'Car', 'Car', 1, 250000, 0, 0, 250000, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_cron_ok', 0);

        INSERT INTO bank_upi_credits_inbox (id, utr_number, amount_paise, reference_id, raw_snippet, status, received_at)
        VALUES ('cr_low', '111122223333', 100, 'HSR-CRON-LOW', 'Underpaid alert', 'UNMATCHED', '2026-12-01T10:00:00Z'),
               ('cr_ok', '444455556666', 50000, 'HSR-CRON-OK', 'Exact paid alert', 'UNMATCHED', '2026-12-01T10:00:00Z');
      `);

      // Direct UPI alert underpayment must NOT reconcile
      const underRes = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '999988887777',
        amountPaise: 100,
        referenceId: 'HSR-UNDER-1',
        rawSnippet: 'INR 1.00 credited ref HSR-UNDER-1',
      });
      expect(underRes.reconciled).toBe(false);
      const grpUnder = await db.prepare("SELECT payment_status FROM booking_groups WHERE id = 'bg_underpay'").first<any>();
      expect(grpUnder.payment_status).toBe('VERIFICATION_PENDING');

      // Direct UPI alert full payment reconciles and sets bookings.amount_paid_paise
      const okRes = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '999988887778',
        amountPaise: 50000,
        referenceId: 'HSR-UNDER-1',
        rawSnippet: 'INR 500.00 credited ref HSR-UNDER-1',
      });
      expect(okRes.reconciled).toBe(true);
      const bkPaid = await db.prepare('SELECT amount_paid_paise, booking_status FROM bookings WHERE id = 901').first<any>();
      expect(bkPaid.amount_paid_paise).toBe(50000);
      expect(bkPaid.booking_status).toBe('CONFIRMED');

      // Cron multiplexer skips underpaid cr_low and reconciles full-paid cr_ok with amount_paid_paise updated
      await handleMultiplexedCron(db);
      const cronLowGrp = await db.prepare("SELECT payment_status FROM booking_groups WHERE id = 'bg_cron_under'").first<any>();
      expect(cronLowGrp.payment_status).toBe('VERIFICATION_PENDING');

      const cronOkBk = await db.prepare('SELECT reservation_state, payment_state, amount_paid_paise FROM bookings WHERE id = 903').first<any>();
      expect(cronOkBk.reservation_state).toBe('CONFIRMED');
      expect(cronOkBk.payment_state).toBe('ADVANCE_VERIFIED');
      expect(cronOkBk.amount_paid_paise).toBe(50000);
    });

    it('reconciles partial advance snapshots even when booking_groups.total_payable_paise holds full testing total', async () => {
      const db = createMockD1();
      const slot = (await db.prepare('SELECT * FROM daily_slot_snapshots WHERE is_closed = 0 LIMIT 1').first()) as any;

      await db.exec(`
        INSERT INTO parties (id, full_name) VALUES ('pty_adv', 'Adv User');
        INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES ('ph_adv', '+919844455566', '9844455566');
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, payment_status, total_payable_paise, total_cylinders)
        VALUES ('bg_adv_direct', 'HSR-ADV-1', 'pty_adv', 'ph_adv', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 212400, 1),
               ('bg_adv_cron', 'HSR-ADV-2', 'pty_adv', 'ph_adv', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 212400, 1);
        INSERT INTO customers (id, name, mobile_e164) VALUES (911, 'Adv User', '+919844455566');
        INSERT INTO vehicles (id, registration_normalized, registration_display) VALUES (911, 'HR26AD0001', 'HR-26-AD-0001');
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, advance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_group_id, amount_paid_paise
        ) VALUES
        (911, 'BK-ADV-1', 'ha1', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${slot.service_date}', ${slot.id}, 911, 911, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, 50000, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_adv_direct', 0),
        (912, 'BK-ADV-2', 'ha2', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${slot.service_date}', ${slot.id}, 911, 911, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, 50000, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_adv_cron', 0);

        INSERT INTO bank_upi_credits_inbox (id, utr_number, amount_paise, reference_id, raw_snippet, status, received_at)
        VALUES ('cr_adv_cron', '777766665555', 50000, 'HSR-ADV-2', 'INR 500 credited HSR-ADV-2', 'UNMATCHED', '2026-12-01T10:00:00Z');
      `);

      // Underpaying or overpaying the ₹500 advance must go to MANUAL_REVIEW rather than auto-reconciling
      const shortAdv = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '777766665551',
        amountPaise: 49900,
        referenceId: 'HSR-ADV-1',
        rawSnippet: 'INR 499 credited HSR-ADV-1',
      });
      expect(shortAdv.reconciled).toBe(false);

      const overAdv = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '777766665553',
        amountPaise: 60000,
        referenceId: 'HSR-ADV-1',
        rawSnippet: 'INR 600 credited HSR-ADV-1',
      });
      expect(overAdv.reconciled).toBe(false);

      // Ambiguous amount-only alert without ref/UTR link across two ₹500 pending groups goes to MANUAL_REVIEW
      const ambigAdv = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '777766665554',
        amountPaise: 50000,
        rawSnippet: 'INR 500 credited without reference',
      });
      expect(ambigAdv.reconciled).toBe(false);
      const inboxAmbig = await db
        .prepare("SELECT status FROM bank_upi_credits_inbox WHERE utr_number = '777766665554'")
        .first<any>();
      expect(inboxAmbig.status).toBe('MANUAL_REVIEW');

      // Exact ₹500 advance with ref must reconcile cleanly even though total_payable_paise is ₹2,124
      const exactAdv = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '777766665552',
        amountPaise: 50000,
        referenceId: 'HSR-ADV-1',
        rawSnippet: 'INR 500 credited HSR-ADV-1',
      });
      expect(exactAdv.reconciled).toBe(true);

      // Cron pass also reconciles exact ₹500 advance -> now zero ₹500 groups remain EXCEPT wait: before cron runs,
      // an alert with an UNKNOWN explicit reference must NOT fall back to amount-only matching against HSR-ADV-2!
      const badRef = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '777766665559',
        amountPaise: 50000,
        referenceId: 'HSR-UNKNOWN-999',
        rawSnippet: 'INR 500 credited HSR-UNKNOWN-999',
      });
      expect(badRef.reconciled).toBe(false);
      const inboxBadRef = await db
        .prepare("SELECT status FROM bank_upi_credits_inbox WHERE utr_number = '777766665559'")
        .first<any>();
      expect(inboxBadRef.status).toBe('MANUAL_REVIEW');

      const bkAdv1 = await db.prepare('SELECT amount_paid_paise, booking_status FROM bookings WHERE id = 911').first<any>();
      expect(bkAdv1.amount_paid_paise).toBe(50000);
      expect(bkAdv1.booking_status).toBe('CONFIRMED');

      // Cron pass also reconciles exact ₹500 advance
      await handleMultiplexedCron(db);
      const bkAdv2 = await db.prepare('SELECT reservation_state, payment_state, amount_paid_paise FROM bookings WHERE id = 912').first<any>();
      expect(bkAdv2.reservation_state).toBe('CONFIRMED');
      expect(bkAdv2.payment_state).toBe('ADVANCE_VERIFIED');
      expect(bkAdv2.amount_paid_paise).toBe(50000);

      // Known UTR already belonging to PAID group bg_adv_direct must NOT fall through to amount-only match on another pending group
      await db.exec(`
        INSERT INTO payments (id, booking_group_id, booking_id, amount_paise, payment_mode, utr_or_reference, payment_state)
        VALUES ('pay_settled_1', 'bg_adv_direct', 911, 50000, 'UPI_QR', '888877776666', 'VERIFIED');
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, payment_status, total_payable_paise, total_cylinders)
        VALUES ('bg_adv_other', 'HSR-ADV-3', 'pty_adv', 'ph_adv', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 212400, 1);
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, advance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_group_id, amount_paid_paise
        ) VALUES
        (913, 'BK-ADV-3', 'ha3', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${slot.service_date}', ${slot.id}, 911, 911, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, 50000, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_adv_other', 0);
      `);
      const knownUtrLateAlert = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '888877776666',
        amountPaise: 50000,
        rawSnippet: 'INR 500 credited late alert without ref',
      });
      expect(knownUtrLateAlert.reconciled).toBe(false);

      // Use a fresh UTR owned by bg_adv_direct with conflicting explicit reference to HSR-ADV-3 -> MANUAL_REVIEW (no auto-reconcile!)
      await db.exec(`
        INSERT INTO payments (id, booking_group_id, booking_id, amount_paise, payment_mode, utr_or_reference, payment_state)
        VALUES ('pay_settled_2', 'bg_adv_direct', 911, 50000, 'UPI_QR', '888877776667', 'VERIFIED');
      `);
      const conflictUtrRef = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '888877776667',
        amountPaise: 50000,
        referenceId: 'HSR-ADV-3',
        rawSnippet: 'INR 500 credited HSR-ADV-3 with stale UTR',
      });
      expect(conflictUtrRef.reconciled).toBe(false);
      const conflictInbox = await db
        .prepare("SELECT status FROM bank_upi_credits_inbox WHERE utr_number = '888877776667'")
        .first<any>();
      expect(conflictInbox.status).toBe('MANUAL_REVIEW');

      // Explicit zero-advance booking group must NOT substitute full tariff even with reference
      await db.exec(`
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, payment_status, total_payable_paise, total_cylinders)
        VALUES ('bg_zero_adv', 'HSR-ZERO-ADV', 'pty_adv', 'ph_adv', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 212400, 1);
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, advance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_group_id, amount_paid_paise
        ) VALUES
        (914, 'BK-ZERO-ADV', 'ha4', 'WEB', 'CONFIRMED', 'PAID_AT_COUNTER', '${slot.service_date}', ${slot.id}, 911, 911, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, 0, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_zero_adv', 0);
      `);
      const zeroAdvCredit = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '333322221111',
        amountPaise: 212400,
        referenceId: 'HSR-ZERO-ADV',
        rawSnippet: 'INR 2124 credited HSR-ZERO-ADV',
      });
      expect(zeroAdvCredit.reconciled).toBe(false);

      // Mixed group: 50000 advance + 0 counter-payable (already collected at counter = 212400) settles cleanly & preserves counter collection
      await db.exec(`
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, payment_status, total_payable_paise, total_cylinders)
        VALUES ('bg_mixed_clean', 'HSR-MIX-OK', 'pty_adv', 'ph_adv', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 424800, 2);
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, advance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_group_id, amount_paid_paise
        ) VALUES
        (915, 'BK-MIX-1', 'ha5', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${slot.service_date}', ${slot.id}, 911, 911, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, 50000, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_mixed_clean', 0),
        (916, 'BK-MIX-2', 'ha6', 'WEB', 'CONFIRMED', 'PAID_AT_COUNTER', '${slot.service_date}', ${slot.id}, 911, 911, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, 0, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_mixed_clean', 212400);

        -- Mixed NULL + non-NULL snapshot group must route to MANUAL_REVIEW instead of crediting unreceived tariff
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, payment_status, total_payable_paise, total_cylinders)
        VALUES ('bg_mixed_null', 'HSR-MIX-NULL', 'pty_adv', 'ph_adv', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 424800, 2);
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, advance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_group_id, amount_paid_paise
        ) VALUES
        (917, 'BK-MN-1', 'ha7', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${slot.service_date}', ${slot.id}, 911, 911, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, 50000, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_mixed_null', 0),
        (918, 'BK-MN-2', 'ha8', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${slot.service_date}', ${slot.id}, 911, 911, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, NULL, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_mixed_null', 0);
      `);

      const mixCleanRes = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '666655554444',
        amountPaise: 50000,
        referenceId: 'HSR-MIX-OK',
        rawSnippet: 'INR 500 credited HSR-MIX-OK',
      });
      expect(mixCleanRes.reconciled).toBe(true);
      const bkMix1 = await db.prepare('SELECT payment_state, amount_paid_paise FROM bookings WHERE id = 915').first<any>();
      const bkMix2 = await db.prepare('SELECT payment_state, amount_paid_paise FROM bookings WHERE id = 916').first<any>();
      expect(bkMix1).toEqual({ payment_state: 'ADVANCE_VERIFIED', amount_paid_paise: 50000 });
      expect(bkMix2).toEqual({ payment_state: 'PAID_AT_COUNTER', amount_paid_paise: 212400 });

      const mixNullRes = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '666655554445',
        amountPaise: 50000,
        referenceId: 'HSR-MIX-NULL',
        rawSnippet: 'INR 500 credited HSR-MIX-NULL',
      });
      expect(mixNullRes.reconciled).toBe(false);

      // Expired booking group must NEVER be reactivated back to CONFIRMED by late bank credit
      await db.exec(`
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, payment_status, total_payable_paise, total_cylinders)
        VALUES ('bg_expired_grp', 'HSR-EXP-1', 'pty_adv', 'ph_adv', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 212400, 1);
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, advance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_group_id, amount_paid_paise
        ) VALUES
        (919, 'BK-EXP-1', 'ha9', 'WEB', 'EXPIRED', 'ADVANCE_PENDING', '${slot.service_date}', ${slot.id}, 911, 911, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, 50000, '${slot.slot_label_en}', '${slot.slot_label_hi}', '${slot.start_time}', '${slot.end_time}', 2, 10, ${slot.config_version}, 'bg_expired_grp', 0);
      `);
      const expRes = await recordAndAutoReconcileUpiCredit(db, {
        utrNumber: '555544443333',
        amountPaise: 50000,
        referenceId: 'HSR-EXP-1',
        rawSnippet: 'INR 500 credited HSR-EXP-1',
      });
      expect(expRes.reconciled).toBe(false);
      const bkExp = await db.prepare('SELECT reservation_state FROM bookings WHERE id = 919').first<any>();
      expect(bkExp.reservation_state).toBe('EXPIRED');

      // Concurrent settlement on the same pending group -> at most ONE winner RECONCILED, second downgraded to MANUAL_REVIEW
      const [conc1, conc2] = await Promise.all([
        recordAndAutoReconcileUpiCredit(db, {
          utrNumber: '121212121201',
          amountPaise: 50000,
          referenceId: 'HSR-ADV-3',
          rawSnippet: 'INR 500 credited HSR-ADV-3 concurrent 1',
        }),
        recordAndAutoReconcileUpiCredit(db, {
          utrNumber: '121212121202',
          amountPaise: 50000,
          referenceId: 'HSR-ADV-3',
          rawSnippet: 'INR 500 credited HSR-ADV-3 concurrent 2',
        }),
      ]);
      expect([conc1.reconciled, conc2.reconciled].filter(Boolean)).toHaveLength(1);
      const inboxStatuses = await db
        .prepare("SELECT status FROM bank_upi_credits_inbox WHERE utr_number IN ('121212121201', '121212121202') ORDER BY utr_number")
        .all<any>();
      expect((inboxStatuses.results || []).map((r: any) => r.status).sort()).toEqual(['MANUAL_REVIEW', 'RECONCILED']);

      // Isolated sole-pending-group fixture: unrelated ₹500 transfer with no ref & no UTR match -> MANUAL_REVIEW (never settles sole group)
      const soloDb = createMockD1();
      const soloSlot = (await soloDb.prepare('SELECT * FROM daily_slot_snapshots WHERE is_closed = 0 LIMIT 1').first()) as any;
      await soloDb.exec(`
        INSERT INTO parties (id, full_name) VALUES ('pty_solo', 'Solo User');
        INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES ('ph_solo', '+919855566677', '9855566677');
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, payment_status, total_payable_paise, total_cylinders)
        VALUES ('bg_solo', 'HSR-SOLO-1', 'pty_solo', 'ph_solo', 'WEB_PUBLIC', 'VERIFICATION_PENDING', 212400, 1);
        INSERT INTO customers (id, name, mobile_e164) VALUES (951, 'Solo User', '+919855566677');
        INSERT INTO vehicles (id, registration_normalized, registration_display) VALUES (951, 'HR26SL0001', 'HR-26-SL-0001');
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, advance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_group_id, amount_paid_paise
        ) VALUES
        (951, 'BK-SOLO-1', 'hs1', 'WEB', 'PENDING_VERIFICATION', 'EVIDENCE_SUBMITTED', '${soloSlot.service_date}', ${soloSlot.id}, 951, 951, 1, 'Car', 'Car', 1, 180000, 1800, 32400, 212400, 50000, '${soloSlot.slot_label_en}', '${soloSlot.slot_label_hi}', '${soloSlot.start_time}', '${soloSlot.end_time}', 2, 10, ${soloSlot.config_version}, 'bg_solo', 0);
      `);
      const unrelatedCredit = await recordAndAutoReconcileUpiCredit(soloDb, {
        utrNumber: '000011112222',
        amountPaise: 50000,
        rawSnippet: 'INR 500 unrelated credit',
      });
      expect(unrelatedCredit.reconciled).toBe(false);
      const soloInbox = await soloDb
        .prepare("SELECT status FROM bank_upi_credits_inbox WHERE utr_number = '000011112222'")
        .first<any>();
      expect(soloInbox.status).toBe('MANUAL_REVIEW');
      const soloGrpAfter = await soloDb.prepare("SELECT payment_status FROM booking_groups WHERE id = 'bg_solo'").first<any>();
      expect(soloGrpAfter.payment_status).toBe('VERIFICATION_PENDING');
    });
  });

  // =========================================================================
  // C-04: XSS Escaping, Safe Inline Downloads & Marketplace Evidence
  // =========================================================================
  describe('C-04: HTML escaping, safe inline downloads & station_payment_evidence retrieval', () => {
    it('enforces safe inline MIME allowlist, nosniff, sanitized filenames, and retrieves sb_ station_payment_evidence', async () => {
      const db = createMockD1();
      const mockBucket = {
        get: vi.fn(async (key: string) => ({
          body: new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(`binary-payload-for-${key}`));
              c.close();
            },
          }),
        })),
      };
      const env = makeEnv(db, { EVIDENCE_BUCKET: mockBucket });

      const sbDate = futureWeekdayDate(2);
      const sbDow = new Date(`${sbDate}T00:00:00Z`).getUTCDay();
      await db.exec(`
        INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
        VALUES (${sbDow}, 1, '09:00', '17:00', 10, 20, 89);
        INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
        VALUES (9701, 89, '10:00 AM', '10:00 AM', '10:00', '10:20', 5, 1, 20);
        INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
        VALUES (9701, '${sbDate}', ${sbDow}, 9701, 89, '10:00 AM', '10:00 AM', '10:00', '10:20', 5, 10, 0, 20, 1);
        INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status, booking_consent, peso_license_no, peso_valid_until, booking_capacity_mode)
        VALUES ('stn-c04-a', 'Station A', 'Rewari', 'Rewari', 'NH48', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'PESO-C04-A', '2029-12-31', 'PREALLOCATED_HSR_QUOTA'),
               ('stn-c04-b', 'Station B', 'Gurugram', 'Gurugram', 'NH48', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'PESO-C04-B', '2029-12-31', 'PREALLOCATED_HSR_QUOTA');
        INSERT INTO station_weekday_quotas (station_id, day_of_week, slot_code, slot_start_time, slot_end_time, vehicle_class, max_vehicles, max_cylinders, is_enabled)
        VALUES ('stn-c04-a', ${sbDow}, 'AM_1000_CAR', '10:00', '12:00', 'CAR', 5, 10, 1),
               ('stn-c04-b', ${sbDow}, 'AM_1000_CAR', '10:00', '12:00', 'CAR', 5, 10, 1);
        INSERT INTO staff_users (id, email, role, staff_role, account_scope, default_station_id, can_access_all_stations, is_active)
        VALUES (10, 'owner@hsr.test', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', 'hsr-primary', 1, 1),
               (11, 'staff-a@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', 'INTERNAL', 'stn-c04-a', 0, 1);
        INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
        VALUES ('stn-c04-a', 'staff-a@hsr.test', 'STATION_OPERATOR', 1);

        INSERT INTO customers (id, name, mobile_e164) VALUES (501, 'Doc Owner', '+919877665544');
        INSERT INTO parties (id, full_name) VALUES ('pty_doc', 'Doc Owner');
        INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES ('ph_doc', '+919877665544', '9877665544');
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel) VALUES ('bg_doc', 'HSR-DOC-1', 'pty_doc', 'ph_doc', 'WEB_PUBLIC');
        INSERT INTO vehicles (id, registration_normalized, registration_display) VALUES (501, 'HR26DC0001', 'HR-26-DC-0001');
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_group_id, station_id
        ) VALUES (
          501, 'HSR-DOC-501', 'tok_doc', 'WEB', 'CONFIRMED', 'ADVANCE_VERIFIED',
          '${sbDate}', 9701, 501, 501, 1, 'Car', 'Car', 1, 100000, 0, 0, 100000,
          '10:00', '10:00', '10:00', '10:20', 2, 10, 89, 'bg_doc', 'stn-c04-a'
        );

        INSERT INTO documents (id, booking_id, doc_type, r2_object_key, file_name, mime_type)
        VALUES ('doc_html', '501', 'NECK_MARKING_PHOTO', 'docs/evil.html', 'bad"\r\nX-Injected:1.html', 'text/html'),
               ('doc_pdf', '501', 'PESO_CERTIFICATE_PDF', 'docs/cert.pdf', 'cert"\n.pdf', 'application/pdf');

        INSERT INTO station_bookings (id, station_id, slot_date, slot_code, booked_cylinder_count, customer_name, customer_mobile, vehicle_registration, vehicle_class, station_payable_inr, platform_fee_inr)
        VALUES ('sb_c04_a', 'stn-c04-a', '${sbDate}', 'AM_1000_CAR', 1, 'Mp User', '9877665544', 'HR26SB0001', 'CAR', 1800, 0),
               ('sb_c04_b', 'stn-c04-b', '${sbDate}', 'AM_1000_CAR', 1, 'Other User', '9877665599', 'HR26SB0002', 'CAR', 1800, 0);

        INSERT INTO station_payment_evidence (booking_id, object_key, mime_type, byte_size)
        VALUES ('sb_c04_a', 'evidence/sb_a.svg', 'image/svg+xml', 120),
               ('sb_c04_b', 'evidence/sb_b.png', 'image/png', 200);
      `);

      const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
      const partnerAToken = await createStaffSessionToken('staff-a@hsr.test', 'RECEPTIONIST', env);
      const custToken = await createCustomerSessionToken({ partyId: 'pty_doc', fullName: 'Doc Owner', phoneE164: '+919877665544' }, env);

      // 1. admin/documents.ts forces attachment + octet-stream for text/html and strips control chars
      const htmlAdminRes = await adminDocumentsGet({
        request: new Request('https://hsr.example/api/admin/documents/?id=doc_html&mode=raw', {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${ownerToken}` },
        }),
        url: new URL('https://hsr.example/api/admin/documents/?id=doc_html&mode=raw'),
        locals: { runtime: { env } },
      } as any);
      expect(htmlAdminRes.status).toBe(200);
      expect(htmlAdminRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(htmlAdminRes.headers.get('content-type')).toBe('application/octet-stream');
      expect(htmlAdminRes.headers.get('content-disposition')).toMatch(/^attachment;/);
      expect(htmlAdminRes.headers.get('content-disposition')).not.toMatch(/[\r\n]/);

      // application/pdf stays inline + nosniff
      const pdfAdminRes = await adminDocumentsGet({
        request: new Request('https://hsr.example/api/admin/documents/?id=doc_pdf&mode=raw', {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${ownerToken}` },
        }),
        url: new URL('https://hsr.example/api/admin/documents/?id=doc_pdf&mode=raw'),
        locals: { runtime: { env } },
      } as any);
      expect(pdfAdminRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(pdfAdminRes.headers.get('content-type')).toBe('application/pdf');
      expect(pdfAdminRes.headers.get('content-disposition')).toMatch(/^inline;/);
      expect(pdfAdminRes.headers.get('content-disposition')).not.toMatch(/[\r\n]/);

      // 2. user/documents.ts forces attachment + octet-stream for text/html + nosniff
      const htmlUserRes = await userDocumentsGet({
        request: new Request('https://hsr.example/api/user/documents/?id=doc_html', {
          headers: { cookie: `${CUSTOMER_SESSION_COOKIE_NAME}=${custToken}` },
        }),
        url: new URL('https://hsr.example/api/user/documents/?id=doc_html'),
        locals: { runtime: { env } },
      } as any);
      expect(htmlUserRes.status).toBe(200);
      expect(htmlUserRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(htmlUserRes.headers.get('content-type')).toBe('application/octet-stream');
      expect(htmlUserRes.headers.get('content-disposition')).toMatch(/^attachment;/);

      // 3. admin/evidence.ts retrieves sb_ station_payment_evidence, sanitizes SVG, and enforces station scoping
      const evARes = await adminEvidenceGet({
        request: new Request('https://hsr.example/api/admin/evidence/?bookingCode=sb_c04_a', {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${partnerAToken}` },
        }),
        url: new URL('https://hsr.example/api/admin/evidence/?bookingCode=sb_c04_a'),
        locals: { runtime: { env } },
      } as any);
      expect(evARes.status).toBe(200);
      expect(evARes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(evARes.headers.get('content-type')).toBe('application/octet-stream');
      expect(evARes.headers.get('content-disposition')).toMatch(/^attachment;/);

      const evBForbidden = await adminEvidenceGet({
        request: new Request('https://hsr.example/api/admin/evidence/?bookingCode=sb_c04_b', {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${partnerAToken}` },
        }),
        url: new URL('https://hsr.example/api/admin/evidence/?bookingCode=sb_c04_b'),
        locals: { runtime: { env } },
      } as any);
      expect(evBForbidden.status).toBe(403);
    });

    it('escapes HTML sinks across staff/search.astro, admin/records.astro, public/embed.js & book/[station].astro', () => {
      const searchSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/staff/search.astro'), 'utf8');
      expect(searchSrc).toContain('replace');
      expect(searchSrc).not.toContain('<strong style="font-size: 1.15rem; font-family: \'JetBrains Mono\', monospace;">${v.display_reg_no');

      const recordsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/admin/records.astro'), 'utf8');
      expect(recordsSrc).not.toContain('${json?.error?.message ||');
      expect(recordsSrc).toContain(".replace(/\"/g, '&quot;')");

      const embedSrc = fs.readFileSync(path.resolve(process.cwd(), 'public/embed.js'), 'utf8');
      expect(embedSrc).not.toContain("'<img src=\"' + d.upiQrDataUrl");
      expect(embedSrc).not.toContain("'<div>' + text + '</div>'");

      const bookStationSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/book/[station].astro'), 'utf8');
      expect(bookStationSrc).not.toContain('innerHTML = slots.map');
    });
  });

  // =========================================================================
  // C-05: Shared CSV Formula Injection Protection Across All 5 Exports
  // =========================================================================
  describe('C-05: Shared csvCell formula injection protection', () => {
    it('escapes formula triggers across bookings.csv, platform-controls CSV, zoho-books CSV, OwnerSettings.tsx, and fleet-intake.astro', async () => {
      const db = createMockD1();
      const env = makeEnv(db);

      const csvDate = futureWeekdayDate(2);
      const csvDow = new Date(`${csvDate}T00:00:00Z`).getUTCDay();
      await db.exec(`
        INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
        VALUES (${csvDow}, 1, '09:00', '17:00', 10, 20, 90);
        INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
        VALUES (9702, 90, '10:00 AM', '10:00 AM', '10:00', '10:20', 5, 1, 20);
        INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
        VALUES (9702, '${csvDate}', ${csvDow}, 9702, 90, '10:00 AM', '10:00 AM', '10:00', '10:20', 5, 10, 0, 20, 1);
        INSERT INTO staff_users (id, email, role, staff_role, account_scope, default_station_id, can_access_all_stations, is_active)
        VALUES (51, 'owner@hsr.test', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', 'hsr-primary', 1, 1);
        INSERT INTO customers (id, name, mobile_e164) VALUES (601, '=CMD("calc")', '+919855443322');
        INSERT INTO vehicles (id, registration_normalized, registration_display) VALUES (601, 'HR26CS0001', 'HR-26-CS-0001');
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot,
          total_price_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot
        ) VALUES (
          601, 'HSR-CSV-601', 'tok_csv', 'WEB', 'CONFIRMED', 'PAID_AT_COUNTER',
          '${csvDate}', 9702, 601, 601, 1, '+Car', '+Car', 1, 100000, 0, 0, 100000,
          '10:00', '10:00', '10:00', '10:20', 2, 10, 90
        );
        UPDATE bookings SET station_id='hsr-primary' WHERE booking_code='HSR-CSV-601';
        INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
        VALUES ('stn-csv', '@SUM(1+1)', 'Rewari', 'Rewari', 'NH48', 'PARTNER_ACTIVE');
        INSERT INTO station_bookings (id,station_id,slot_date,slot_code,vehicle_registration,vehicle_class,booked_cylinder_count,station_payable_inr,platform_fee_inr,uses_hsr_allocation)
        VALUES ('-EVIL','stn-csv','2027-01-02','0900','HR26CS0001','CAR',1,3000,99,0);
        INSERT INTO booking_platform_fees (booking_id, station_id, fee_type, gross_fee_inr, taxable_value_paise, cgst_paise, sgst_paise, gst_rate_bps, payment_status)
        VALUES ('-EVIL', 'stn-csv', 'PLATFORM_CONVENIENCE_FEE', 99, 8390, 805, 805, 1800, 'PAID');
      `);

      const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
      const authHeader = { cookie: `${SESSION_COOKIE_NAME}=${ownerToken}` };

      const bkCsvRes = await bookingsCsvGet({
        request: new Request('https://hsr.example/api/admin/exports/bookings.csv/', { headers: authHeader }),
        url: new URL('https://hsr.example/api/admin/exports/bookings.csv/'),
        locals: { runtime: { env } },
      } as any);
      expect(bkCsvRes.status).toBe(200);
      const bkCsvText = await bkCsvRes.text();
      expect(bkCsvText).toContain(`"'=CMD(""calc"")"`);
      expect(bkCsvText).toContain(`"'+919855443322"`);

      const feeCsvRes = await platformControlsGet({
        request: new Request('https://hsr.example/api/admin/platform-controls/?export=ledger_csv', { headers: authHeader }),
        url: new URL('https://hsr.example/api/admin/platform-controls/?export=ledger_csv'),
        locals: { runtime: { env } },
      } as any);
      expect(feeCsvRes.status).toBe(200);
      const feeCsvText = await feeCsvRes.text();
      expect(feeCsvText).toContain(`"'-EVIL"`);
      expect(feeCsvText).toContain(`"'@SUM(1+1)"`);

      const zohoCsv = formatZohoBooksCsv([
        {
          invoiceDate: '2026-12-06',
          invoiceNumber: '=HYPERLINK("http://evil")',
          customerName: '+B2C',
          placeOfSupply: '06-Haryana',
          itemName: 'CNG Cylinder Testing',
          hsnSac: '998719',
          quantity: 1,
          ratePaise: 10000,
          taxableAmountPaise: 10000,
          cgstPaise: 900,
          sgstPaise: 900,
          totalPaise: 11800,
          paymentMode: 'UPI',
        },
      ]);
      expect(zohoCsv).toContain(`"'=HYPERLINK(""http://evil"")"`);
      expect(zohoCsv).toContain(`"'+B2C"`);

      const ownerSettingsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/admin/OwnerSettings.tsx'), 'utf8');
      const fleetIntakeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/admin/fleet-intake.astro'), 'utf8');
      expect(ownerSettingsSrc).toContain('csvCell');
      expect(fleetIntakeSrc).toContain('csvCell');
    });
  });

  // =========================================================================
  // C-06: Auth Scope, CSRF, Sample PII Removal & Immediate Revocation
  // =========================================================================
  describe('C-06: Fail-closed middleware, partner scope isolation, CSRF & staff revocation', () => {
    it('fails closed when env/DB is missing and blocks PARTNER scope from /staff/* and /staff/reception/', async () => {
      const db = createMockD1();
      const env = makeEnv(db);

      for (const route of ['/user/', '/staff/reception/', '/partner/', '/admin/owner/']) {
        const res = (await middlewareOnRequest(
          {
            url: new URL(`https://hsr.example${route}`),
            request: new Request(`https://hsr.example${route}`, { headers: { accept: 'text/html' } }),
            cookies: { get: () => undefined, set: () => {} },
            redirect: (loc: string, status = 302) => new Response(null, { status, headers: { Location: loc } }),
            locals: { runtime: { env: {} } },
          } as any,
          async () => new Response('SHOULD_NOT_LEAK', { status: 200 })
        )) as Response;
        expect(res.status).not.toBe(200);
      }

      await db.exec(`
        INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
        VALUES ('stn-partner-c06', 'Partner Desk', 'Rewari', 'Rewari', 'NH48', 'PARTNER_ACTIVE');
        INSERT INTO staff_users (id, email, role, staff_role, account_scope, default_station_id, can_access_all_stations, is_active)
        VALUES (21, 'partner-op@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', 'stn-partner-c06', 0, 1);
      `);
      const pToken = await createStaffSessionToken('partner-op@hsr.test', 'RECEPTIONIST', env);

      const staffRes = (await middlewareOnRequest(
        {
          url: new URL('https://hsr.example/staff/reception/'),
          request: new Request('https://hsr.example/staff/reception/', {
            headers: { accept: 'text/html', cookie: `${SESSION_COOKIE_NAME}=${pToken}` },
          }),
          cookies: { get: () => undefined, set: () => {} },
          redirect: (loc: string, status = 302) => new Response(null, { status, headers: { Location: loc } }),
          locals: { runtime: { env } },
        } as any,
        async () => new Response('SHOULD_NOT_LEAK', { status: 200 })
      )) as Response;
      expect(staffRes.status).toBe(403);
    });

    it('routes PARTNER RECEPTIONIST to /partner/, removes Deepak sample PII fallbacks, and enforces POST-only logout + Origin checks', async () => {
      const db = createMockD1();
      const env = makeEnv(db);

      const { hashStaffPassword } = await import('../src/lib/auth');
      const pwHash = await hashStaffPassword('654321');
      await db
        .prepare(
          `INSERT INTO staff_users (id, email, full_name, role, staff_role, account_scope, password_hash, is_active)
           VALUES (31, 'partner-desk@hsr.test', 'Partner Operator', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', ?, 1)`
        )
        .bind(pwHash)
        .run();

      const loginRes = await staffLoginPost({
        request: new Request('https://hsr.example/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ usernameOrEmail: 'partner-desk@hsr.test', password: '654321', expectedWorkspace: 'STAFF' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(loginRes.status).toBe(200);
      const loginJson = (await loginRes.json()) as any;
      expect(loginJson.data.redirectUrl).toBe('/partner/');

      // GET /api/auth/logout/ must NOT clear cookies (state-changing GET removed -> 405)
      const logoutGetRes = await logoutGet({
        request: new Request('https://hsr.example/api/auth/logout/'),
      } as any);
      expect(logoutGetRes.status).toBe(405);
      expect(logoutGetRes.headers.get('set-cookie')).toBeNull();

      // POST /api/auth/logout/ without Origin -> 403, with Origin -> 200
      const logoutPostNoOrigin = await logoutPost({
        request: new Request('https://hsr.example/api/auth/logout/', { method: 'POST' }),
      } as any);
      expect(logoutPostNoOrigin.status).toBe(403);

      // Origin checks on cms, resources, expiry-calculator
      const cmsNoOrigin = await adminCmsPost({
        request: new Request('https://hsr.example/api/admin/cms/', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(cmsNoOrigin.status).toBe(403);

      const resNoOrigin = await adminResourcesPost({
        request: new Request('https://hsr.example/api/admin/resources/', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(resNoOrigin.status).toBe(403);

      const calcNoOrigin = await expiryCalculatorPost({
        request: new Request('https://hsr.example/api/public/expiry-calculator/', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ vehicleReg: 'HR26AA1111', mobile: '9876543210', lastTestDate: '2024-01-01' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(calcNoOrigin.status).toBe(403);

      // No sample PII fallbacks in user workspace or layouts using GET logout
      const userIdxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/user/index.astro'), 'utf8');
      const userProfSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/user/profile.astro'), 'utf8');
      expect(userIdxSrc).not.toContain('Deepak');
      expect(userProfSrc).not.toContain('Deepak');
      expect(userProfSrc).not.toContain('+919876543210');

      const adminLayoutSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/layouts/AdminLayout.astro'), 'utf8');
      const custLayoutSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/layouts/CustomerLayout.astro'), 'utf8');
      expect(adminLayoutSrc).not.toContain('<a href="/api/auth/logout/"');
      expect(custLayoutSrc).not.toContain('<a href="/api/auth/logout/"');
    });

    it('rejects empty password_hash bypass in change-pin and immediately invalidates revoked staff sessions', async () => {
      const db = createMockD1();
      const env = makeEnv(db);

      await db.exec(`
        INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
        VALUES ('stn-rev-a', 'Station A', 'Rewari', 'Rewari', 'NH48', 'PARTNER_ACTIVE'),
               ('stn-rev-b', 'Station B', 'Gurugram', 'Gurugram', 'NH48', 'PARTNER_ACTIVE');
        INSERT INTO staff_users (id, email, role, staff_role, account_scope, default_station_id, can_access_all_stations, password_hash, is_active)
        VALUES (40, 'owner@hsr.test', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', 'hsr-primary', 1, '', 1),
               (41, 'blankpin@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', 'INTERNAL', 'hsr-primary', 0, '   ', 1),
               (42, 'multi-op@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', 'stn-rev-a', 0, '', 1);
        INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
        VALUES ('stn-rev-a', 'multi-op@hsr.test', 'STATION_OWNER', 1),
               ('stn-rev-b', 'multi-op@hsr.test', 'STATION_OPERATOR', 1);
      `);

      // Empty/whitespace password_hash must NOT bypass currentPin check
      const blankToken = await createStaffSessionToken('blankpin@hsr.test', 'RECEPTIONIST', env);
      const bypassAttempt = await changePinPost({
        request: new Request('https://hsr.example/api/admin/auth/change-pin/', {
          method: 'POST',
          headers: {
            origin: 'https://hsr.example',
            cookie: `${SESSION_COOKIE_NAME}=${blankToken}`,
            'cf-connecting-ip': '198.51.100.20',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ currentPin: 'anything', newPin: '654321' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(bypassAttempt.status).toBe(401);

      // Existing multi-station cookie is valid before revocation
      const opToken = await createStaffSessionToken('multi-op@hsr.test', 'RECEPTIONIST', env);
      const opReq = new Request('https://hsr.example/api/partner/schedule/', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${opToken}` },
      });
      expect(await getStaffContext(opReq, env)).not.toBeNull();

      // REVOKE_STAFF immediately invalidates old cookie via token_version rotation (+ deactivates if no active stations left)
      const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
      const revokeRes = await adminStationsPatch({
        request: new Request('https://hsr.example/api/admin/stations/', {
          method: 'PATCH',
          headers: {
            origin: 'https://hsr.example',
            cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            action: 'REVOKE_STAFF',
            stationId: 'stn-rev-a',
            staffEmailOrPhone: 'multi-op@hsr.test',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(revokeRes.status).toBe(200);

      // Stale session cookie issued before REVOKE_STAFF must fail immediately
      expect(await getStaffContext(opReq, env)).toBeNull();
    });
  });

  // =========================================================================
  // C-07: Turnstile Alignment, Rate Limiting & Multi-entry WhatsApp Webhook
  // =========================================================================
  describe('C-07: Track-outbound Turnstile-free, UI Turnstile alignment, rate limits & WhatsApp webhook', () => {
    it('allows sendBeacon track-outbound without Turnstile when TURNSTILE_SECRET_KEY is configured and aligns UI Turnstile + DPDP forms', async () => {
      const db = createMockD1();
      const env = makeEnv(db, { TURNSTILE_SECRET_KEY: 'prod-secret-key' });

      await db.prepare(
        `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
         VALUES ('stn-out-1', 'Outbound Stn', 'Rewari', 'Rewari', 'NH48', 'PARTNER_ACTIVE')`
      ).run();

      const res = await trackOutboundPost({
        request: new Request('https://hsr.example/api/public/track-outbound/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'cf-connecting-ip': '198.51.100.30', 'content-type': 'application/json' },
          body: JSON.stringify({
            refCode: 'REF-1001',
            stationId: 'stn-out-1',
            channel: 'WHATSAPP',
            pagePath: '/stations/',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(res.status).toBe(201);

      // UI forms that submit to station-demand / station-price-report include Turnstile support when configured
      const sfSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/stations/StationFinder.tsx'), 'utf8');
      const ibSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/booking/InlineBooking.tsx'), 'utf8');
      const cylSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/cng/cylinder-test.astro'), 'utf8');
      const stnPageSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/stations/index.astro'), 'utf8');
      const hsrPlantSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/hsr-plant/index.astro'), 'utf8');

      for (const uiSrc of [sfSrc, cylSrc, stnPageSrc, hsrPlantSrc]) {
        expect(uiSrc).toContain('turnstile');
      }
      // Cylinder-test, and stations directory must also pass consentGiven when calling station-demand
      expect(ibSrc).not.toContain('/api/public/station-demand/');
      expect(cylSrc).toContain('consentGiven');
      expect(stnPageSrc).toContain('consentGiven');
    });

    it('enforces rate limits on previously unthrottled auth, staff, partner, webhook & expiry endpoints', async () => {
      const db = createMockD1();
      const env = makeEnv(db, { WHATSAPP_VERIFY_TOKEN: 'wa_verify_123' });

      const blast = async (fn: (ip: string) => Response | Promise<Response>, maxAttempts: number, ip: string) => {
        let got429 = false;
        for (let i = 0; i < maxAttempts; i++) {
          const r = await fn(ip);
          if (r.status === 429) {
            got429 = true;
            break;
          }
        }
        return got429;
      };

      expect(
        await blast(
          (ip) =>
            changePinPost({
              request: new Request('https://hsr.example/api/admin/auth/change-pin/', {
                method: 'POST',
                headers: { origin: 'https://hsr.example', 'cf-connecting-ip': ip, 'content-type': 'application/json' },
                body: JSON.stringify({}),
              }),
              locals: { runtime: { env } },
            } as any),
          20,
          '198.51.100.41'
        )
      ).toBe(true);

      expect(
        await blast(
          (ip) =>
            expiryCalculatorPost({
              request: new Request('https://hsr.example/api/public/expiry-calculator/', {
                method: 'POST',
                headers: { origin: 'https://hsr.example', 'cf-connecting-ip': ip, 'content-type': 'application/json' },
                body: JSON.stringify({ vehicleReg: 'HR26AA1111', mobile: '9876543210', lastTestDate: '2024-01-01' }),
              }),
              locals: { runtime: { env } },
            } as any),
          35,
          '198.51.100.42'
        )
      ).toBe(true);

      expect(
        await blast(
          (ip) =>
            whatsappWebhookGet({
              request: new Request('https://hsr.example/api/webhooks/whatsapp/', {
                headers: { 'cf-connecting-ip': ip },
              }),
              url: new URL('https://hsr.example/api/webhooks/whatsapp/?hub.mode=subscribe&hub.verify_token=bad'),
              locals: { runtime: { env } },
            } as any),
          130,
          '198.51.100.43'
        )
      ).toBe(true);

      expect(
        await blast(
          (ip) =>
            partnerScheduleGet({
              request: new Request('https://hsr.example/api/partner/schedule/', { headers: { 'cf-connecting-ip': ip } }),
              url: new URL('https://hsr.example/api/partner/schedule/'),
              locals: { runtime: { env } },
            } as any),
          70,
          '198.51.100.44'
        )
      ).toBe(true);

      for (const [idx, handler] of [
        ['198.51.100.45', staffPaymentsGet],
        ['198.51.100.46', staffSearchGet],
        ['198.51.100.47', staffCertUploadPost],
        ['198.51.100.48', staffReadingsPost],
      ] as const) {
        expect(
          await blast(
            (ip) =>
              handler({
                request: new Request('https://hsr.example/api/staff/test/', {
                  method: handler === staffPaymentsGet || handler === staffSearchGet ? 'GET' : 'POST',
                  headers: { origin: 'https://hsr.example', 'cf-connecting-ip': ip },
                }),
                url: new URL('https://hsr.example/api/staff/test/'),
                locals: { runtime: { env } },
              } as any),
            70,
            idx
          )
        ).toBe(true);
      }
    });

    it('processes all entry[] and changes[] in WhatsApp webhook, runs dedup cleanup outside loop, and logs Meta reply failure', async () => {
      const db = createMockD1();
      const env = makeEnv(db, {
        WHATSAPP_APP_SECRET: 'wa_app_secret_001',
        HSR_ENVIRONMENT: 'production',
        SESSION_SECRET: 'synthetic-signing-key-for-mocked-delivery',
        WHATSAPP_ACCESS_TOKEN: 'wa_tok_001',
        WHATSAPP_PHONE_NUMBER_ID: '1234567890',
      });

      const waDate = futureWeekdayDate(2);
      const waDow = new Date(`${waDate}T00:00:00Z`).getUTCDay();
      await db.exec(`
        INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status, booking_consent, peso_license_no, peso_valid_until, booking_capacity_mode)
        VALUES ('stn-wa', 'WA Station', 'Rewari', 'Rewari', 'NH48', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'PESO-WA-01', '2029-12-31', 'PREALLOCATED_HSR_QUOTA');
        INSERT INTO station_weekday_quotas (station_id, day_of_week, slot_code, slot_start_time, slot_end_time, vehicle_class, max_vehicles, max_cylinders, is_enabled)
        VALUES ('stn-wa', ${waDow}, 'AM_1000_CAR', '10:00', '12:00', 'CAR', 5, 10, 1),
               ('stn-wa', ${waDow}, 'AM_1100_CAR', '11:00', '13:00', 'CAR', 5, 10, 1);
        INSERT INTO station_bookings (id, station_id, slot_date, slot_code, booked_cylinder_count, customer_name, customer_mobile, vehicle_registration, vehicle_class, station_payable_inr, platform_fee_inr)
        VALUES ('sb_wa_01', 'stn-wa', '${waDate}', 'AM_1000_CAR', 1, 'Cust 1', '9811111101', 'HR26WA1101', 'CAR', 1800, 0),
               ('sb_wa_02', 'stn-wa', '${waDate}', 'AM_1100_CAR', 1, 'Cust 2', '9811111102', 'HR26WA1102', 'CAR', 1800, 0);
      `);

      const sentRecipients: string[] = [];
      let callCount = 0;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        callCount += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        sentRecipients.push(body.to);
        if (callCount === 2) {
          return new Response(JSON.stringify({ error: 'rate limited' }), { status: 500 });
        }
        return new Response(JSON.stringify({ messages: [{ id: `wamid_out_${callCount}` }] }), { status: 200 });
      });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const payload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'entry-1',
            changes: [
              {
                field: 'messages',
                value: {
                  messages: [{ id: 'wamid_in_1', type: 'text', from: '919811111101', text: { body: 'status sb_wa_01' } }],
                },
              },
            ],
          },
          {
            id: 'entry-2',
            changes: [
              {
                field: 'messages',
                value: {
                  messages: [{ id: 'wamid_in_2', type: 'text', from: '919811111102', text: { body: 'status sb_wa_02' } }],
                },
              },
            ],
          },
        ],
      });

      const sig = await signMetaBody(payload, 'wa_app_secret_001');
      const res = await whatsappWebhookPost({
        request: new Request('https://hsr.example/api/webhooks/whatsapp/', {
          method: 'POST',
          headers: {
            'x-hub-signature-256': sig,
            'cf-connecting-ip': '198.51.100.99',
            'content-type': 'application/json',
          },
          body: payload,
        }),
        locals: { runtime: { env } },
      } as any);

      expect(res.status).toBe(200);
      expect(sentRecipients).toEqual(['919811111101', '919811111102']);
      expect(warnSpy.mock.calls.length + errSpy.mock.calls.length).toBeGreaterThan(0);

      // Also check static source placement of DELETE cleanup outside message processing loop
      const webhookSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/api/webhooks/whatsapp.ts'), 'utf8');
      const forIdx = webhookSrc.indexOf('for (const messageObj of incomingMessages)');
      const delIdx = webhookSrc.indexOf('DELETE FROM whatsapp_webhook_dedup');
      expect(forIdx).toBeGreaterThan(-1);
      expect(delIdx).toBeGreaterThan(-1);
      expect(delIdx).toBeLessThan(forIdx);
    });
  });
});
