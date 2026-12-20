import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import {
  createStaffSessionToken,
  getSessionSecret,
  hashStaffPassword,
  SESSION_COOKIE_NAME,
  STAFF_LOCKOUT_MAX_ATTEMPTS,
} from '../src/lib/auth';
import { onRequest as middlewareHook } from '../src/middleware';
import { dispatchWhatsAppNotification, WHATSAPP_GRAPH_API_VERSION } from '../src/lib/zero-cost-messaging';
import { POST as staffLoginPost } from '../src/pages/api/auth/staff/login';
import { POST as adminSessionPost } from '../src/pages/api/admin/auth/session';
import { POST as changePinPost } from '../src/pages/api/admin/auth/change-pin';
import { lookupBookingStatusByToken } from '../src/lib/booking-status';
import { sha256 } from '../src/lib/utils';
import { POST as partnerPost } from '../src/pages/api/partner/schedule';
import { POST as adminStationsPost, PATCH as adminStationsPatch } from '../src/pages/api/admin/stations';
import { POST as adminControlsPost } from '../src/pages/api/admin/platform-controls';
import { GET as adminSettingsGet, POST as adminSettingsPost } from '../src/pages/api/admin/settings';
import { POST as staffPaymentsPost } from '../src/pages/api/staff/payments';
import { POST as certUploadPost } from '../src/pages/api/staff/certificates/upload';
import { GET as dueDateLookupGet } from '../src/pages/api/public/due-date-lookup';
import { GET as whatsappGet, POST as whatsappPost } from '../src/pages/api/webhooks/whatsapp';
import { GET as searchCngGet } from '../src/pages/api/public/search-cng';
import { GET as directoryGet } from '../src/pages/api/public/directory';
import { POST as feedbackPost } from '../src/pages/api/feedback';

function makeEnv(db: ReturnType<typeof createMockD1>, extra: Record<string, unknown> = {}) {
  return {
    DB: db,
    SESSION_SECRET: 'a4-test-session-secret-64-chars-minimum-ok-2026',
    ACCESS_AUDIENCE: 'a4-test-audience',
    ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
    APP_BASE_URL: 'https://hsrcng.app',
    PUBLIC_SITE_URL: 'https://hsrcng.app',
    ...extra,
  } as any;
}

function makeMockR2Bucket() {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async put(key: string, value: Uint8Array | ArrayBuffer | string) {
      const bytes =
        value instanceof Uint8Array
          ? value
          : typeof value === 'string'
            ? new TextEncoder().encode(value)
            : new Uint8Array(value);
      objects.set(key, bytes);
    },
    async delete(key: string) {
      objects.delete(key);
    },
    async get(key: string) {
      const data = objects.get(key);
      return data ? { arrayBuffer: async () => data.buffer } : null;
    },
  };
}

async function signMetaPayload(rawBody: string, secret: string): Promise<string> {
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

async function seedStation(
  db: ReturnType<typeof createMockD1>,
  id = 'stn-a4',
  status: 'PARTNER_ACTIVE' | 'PAUSED' | 'SUSPENDED' | 'DRAFT' | 'LISTED_UNCLAIMED' = 'PARTNER_ACTIVE',
  consent: 'BOOKING_ENABLED' | 'LISTED_ONLY' = 'BOOKING_ENABLED'
) {
  await db
    .prepare(
      `INSERT OR IGNORE INTO stations (
        id, name, peso_license_no, peso_valid_until, state, district, city_or_hub, address_line,
        car_station_tariff_inr, truck_station_tariff_per_cyl_inr, onboarding_status, booking_consent,
        supports_cars, supports_heavy_trucks_buses
      ) VALUES (?, ?, 'A/G/NC/HN/GCT/404', '2029-12-31', 'Haryana', 'Rewari', 'Rewari', 'NH-48 Rewari', 1600, 1200, ?, ?, 1, 1)`
    )
    .bind(id, `Station ${id}`, status, consent)
    .run();
}

describe('Milestone A4: Pre-Launch Security, Integrity, Governance & WhatsApp Hardening', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe('A4.1 Session Secret, Credential Policy & D1 Lockout', () => {
    it('removes ACCESS_AUDIENCE fallback from getSessionSecret and fails closed on login/session endpoints in production', async () => {
      const db = createMockD1();
      const pwHash = await hashStaffPassword('OwnerPass#2026');
      await db
        .prepare(
          `INSERT INTO staff_users (email, full_name, role, staff_role, account_scope, password_hash, can_access_all_stations, is_active)
           VALUES ('sec-owner@hsr.test', 'Sec Owner', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', ?, 1, 1)`
        )
        .bind(pwHash)
        .run();

      vi.stubEnv('NODE_ENV', 'production');
      expect(() =>
        getSessionSecret({ DB: db, ACCESS_AUDIENCE: 'valid-cloudflare-access-audience' } as unknown as Env)
      ).toThrow(/SESSION_SECRET must be configured/i);

      const envNoSecret = {
        DB: db,
        ACCESS_AUDIENCE: 'valid-cloudflare-access-audience',
      };

      const loginRes = await staffLoginPost({
        request: new Request('https://hsrcng.app/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json' },
          body: JSON.stringify({ usernameOrEmail: 'sec-owner@hsr.test', password: 'OwnerPass#2026' }),
        }),
        locals: { runtime: { env: envNoSecret } },
      } as any);
      expect(loginRes.status).toBe(500);
      const failure = (await loginRes.json() as any).error;
      expect(failure.code).toBe('AUTH_CONFIG_ERROR');
      expect(failure.message).toMatch(/reference [a-f0-9-]{36}$/);
      expect(failure.message).not.toMatch(/SESSION_SECRET|sec-owner|OwnerPass/);
      expect(loginRes.headers.get('set-cookie')).toBeNull();

      const sessionRes = await adminSessionPost({
        request: new Request('https://hsrcng.app/api/admin/auth/session/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'sec-owner@hsr.test', password: 'OwnerPass#2026' }),
        }),
        locals: { runtime: { env: envNoSecret } },
      } as any);
      expect(sessionRes.status).toBe(500);
      expect(((await sessionRes.json()) as any).error?.code).toBe('AUTH_CONFIG_ERROR');
    });

    it('enforces 6+ digit numeric PIN and 8+ character password across change-pin, partner schedule, and admin stations', async () => {
      const db = createMockD1();
      await seedStation(db, 'stn-cred');
      const env = makeEnv(db);
      const ownerHash = await hashStaffPassword('654321');

      await db
        .prepare(
          `INSERT INTO staff_users (email, full_name, role, staff_role, account_scope, password_hash, can_access_all_stations, is_active)
           VALUES ('owner-cred@hsr.test', 'Owner Cred', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', ?, 1, 1),
                  ('op-cred@hsr.test', 'Op Cred', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', ?, 0, 1)`
        )
        .bind(ownerHash, ownerHash)
        .run();
      await db
        .prepare("INSERT INTO station_staff_access (station_id, user_identifier, role, is_active) VALUES ('stn-cred', 'op-cred@hsr.test', 'STATION_OPERATOR', 1)")
        .run();

      const ownerTok = await createStaffSessionToken('owner-cred@hsr.test', 'OWNER', env);
      const headers = {
        cookie: `${SESSION_COOKIE_NAME}=${ownerTok}`,
        origin: 'https://hsrcng.app',
        'content-type': 'application/json',
      };

      // Reject 4-digit PIN and 7-char password on change-pin
      for (const badCred of ['1234', 'abc1234']) {
        const res = await changePinPost({
          request: new Request('https://hsrcng.app/api/admin/auth/change-pin/', {
            method: 'POST',
            headers,
            body: JSON.stringify({ currentPin: '654321', newPin: badCred }),
          }),
          locals: { runtime: { env } },
        } as any);
        expect(res.status).toBe(400);
      }

      // Accept 6-digit PIN on change-pin and rotate session cookie (revoking old cookie)
      const goodChangeRes = await changePinPost({
        request: new Request('https://hsrcng.app/api/admin/auth/change-pin/', {
          method: 'POST',
          headers,
          body: JSON.stringify({ currentPin: '654321', newPin: '789012' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(goodChangeRes.status).toBe(200);
      const rotatedCookie = (goodChangeRes.headers.get('set-cookie') || '').split(';')[0];
      expect(rotatedCookie).toContain(`${SESSION_COOKIE_NAME}=`);
      headers.cookie = rotatedCookie;

      // Reject 4-digit PIN & 7-char password on partner UPSERT_STAFF
      for (const badPin of ['1234', 'pass123']) {
        const res = await partnerPost({
          request: new Request('https://hsrcng.app/api/partner/schedule/', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              action: 'UPSERT_STAFF',
              stationId: 'stn-cred',
              email: 'new-op-a4@station.in',
              pin: badPin,
            }),
          }),
          locals: { runtime: { env } },
        } as any);
        expect(res.status).toBe(400);
      }

      // Reject short password on UPDATE_STAFF_PREFERENCES and ASSIGN_STAFF
      for (const action of ['UPDATE_STAFF_PREFERENCES', 'ASSIGN_STAFF']) {
        const res = await adminStationsPatch({
          request: new Request('https://hsrcng.app/api/admin/stations/', {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
              action,
              stationId: 'stn-cred',
              staffEmailOrPhone: 'op-cred@hsr.test',
              password: '1234',
            }),
          }),
          locals: { runtime: { env } },
        } as any);
        expect(res.status).toBe(400);
      }

      // Accept valid 8-char password on UPDATE_STAFF_PREFERENCES
      const okPrefRes = await adminStationsPatch({
        request: new Request('https://hsrcng.app/api/admin/stations/', {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            action: 'UPDATE_STAFF_PREFERENCES',
            staffEmailOrPhone: 'op-cred@hsr.test',
            password: 'ValidPass#8',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(okPrefRes.status).toBe(200);
    });

    it('enforces D1-backed 5-failure / 15-minute lockout keyed on staff_users.id with generic 401 responses', async () => {
      const db = createMockD1();
      const env = makeEnv(db);
      const pwHash = await hashStaffPassword('LockTest#2026');
      await db
        .prepare(
          `INSERT INTO staff_users (email, full_name, role, staff_role, account_scope, password_hash, is_active)
           VALUES ('locked-user@hsr.test', 'Locked User', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', ?, 1)`
        )
        .bind(pwHash)
        .run();

      // Probe unknown account for baseline generic 401 error
      const unknownRes = await staffLoginPost({
        request: new Request('https://hsrcng.app/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.1.1.99' },
          body: JSON.stringify({ usernameOrEmail: 'nobody@hsr.test', password: 'wrong' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(unknownRes.status).toBe(401);
      const unknownBody = (await unknownRes.json()) as any;
      expect(unknownBody.error).toEqual({ code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });

      // 5 consecutive wrong password attempts from different IPs -> locks staff_users.id
      for (let i = 0; i < STAFF_LOCKOUT_MAX_ATTEMPTS; i += 1) {
        const failRes = await staffLoginPost({
          request: new Request('https://hsrcng.app/api/auth/staff/login/', {
            method: 'POST',
            headers: {
              origin: 'https://hsrcng.app',
              'content-type': 'application/json',
              'x-forwarded-for': `10.2.0.${i + 1}`,
            },
            body: JSON.stringify({ usernameOrEmail: 'locked-user@hsr.test', password: 'WrongPassword!' }),
          }),
          locals: { runtime: { env } },
        } as any);
        expect(failRes.status).toBe(401);
        expect(((await failRes.json()) as any).error).toEqual(unknownBody.error);
      }

      const lockRow = await db
        .prepare("SELECT failed_login_attempts, locked_until FROM staff_users WHERE email = 'locked-user@hsr.test'")
        .first<{ failed_login_attempts: number; locked_until: string | null }>();
      expect(lockRow?.failed_login_attempts).toBe(5);
      expect(lockRow?.locked_until).toBeTruthy();

      // 6th attempt even with RIGHT password across both login endpoints fails with identical generic 401
      const lockedLogin = await staffLoginPost({
        request: new Request('https://hsrcng.app/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.1' },
          body: JSON.stringify({ usernameOrEmail: 'locked-user@hsr.test', password: 'LockTest#2026' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(lockedLogin.status).toBe(401);
      expect(((await lockedLogin.json()) as any).error).toEqual(unknownBody.error);

      const lockedSession = await adminSessionPost({
        request: new Request('https://hsrcng.app/api/admin/auth/session/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.2' },
          body: JSON.stringify({ email: 'locked-user@hsr.test', password: 'LockTest#2026' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(lockedSession.status).toBe(401);
      expect(((await lockedSession.json()) as any).error).toEqual(unknownBody.error);

      // Once lockout timestamp has passed, right password succeeds and resets counters
      await db
        .prepare("UPDATE staff_users SET locked_until = '2020-01-01T00:00:00Z' WHERE email = 'locked-user@hsr.test'")
        .run();

      const unlockedRes = await staffLoginPost({
        request: new Request('https://hsrcng.app/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.3' },
          body: JSON.stringify({ usernameOrEmail: 'locked-user@hsr.test', password: 'LockTest#2026' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(unlockedRes.status).toBe(200);

      const resetRow = await db
        .prepare("SELECT failed_login_attempts, locked_until FROM staff_users WHERE email = 'locked-user@hsr.test'")
        .first<{ failed_login_attempts: number; locked_until: string | null }>();
      expect(resetRow?.failed_login_attempts).toBe(0);
      expect(resetRow?.locked_until).toBeNull();
    });

    it('fails closed with HTTP 500 when D1 fails on lockout read, increment, or reset (no fallback SELECT or session issued)', async () => {
      const db = createMockD1();
      const pwHash = await hashStaffPassword('FailClosed#2026');
      await db
        .prepare(
          `INSERT INTO staff_users (email, full_name, role, staff_role, account_scope, password_hash, is_active)
           VALUES ('fail-closed@hsr.test', 'Fail Closed User', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', ?, 1)`
        )
        .bind(pwHash)
        .run();

      // 1) Simulate D1 failure when reading staff_users with locked_until
      const readFailDb = {
        prepare(sql: string) {
          if (/FROM staff_users/i.test(sql)) {
            return {
              bind() {
                return this;
              },
              async first() {
                throw new Error('D1_READ_LOCKOUT_FAILED');
              },
              async all() {
                throw new Error('D1_READ_LOCKOUT_FAILED');
              },
              async run() {
                throw new Error('D1_READ_LOCKOUT_FAILED');
              },
            };
          }
          return db.prepare(sql);
        },
        batch: db.batch.bind(db),
      } as any;

      const loginReadFail = await staffLoginPost({
        request: new Request('https://hsrcng.app/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.8.0.1' },
          body: JSON.stringify({ usernameOrEmail: 'fail-closed@hsr.test', password: 'FailClosed#2026' }),
        }),
        locals: { runtime: { env: makeEnv(readFailDb) } },
      } as any);
      expect(loginReadFail.status).toBe(500);
      expect(loginReadFail.headers.get('set-cookie')).toBeNull();

      const sessionReadFail = await adminSessionPost({
        request: new Request('https://hsrcng.app/api/admin/auth/session/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.8.0.2' },
          body: JSON.stringify({ email: 'fail-closed@hsr.test', password: 'FailClosed#2026' }),
        }),
        locals: { runtime: { env: makeEnv(readFailDb) } },
      } as any);
      expect(sessionReadFail.status).toBe(500);
      expect(sessionReadFail.headers.get('set-cookie')).toBeNull();

      // 2) Simulate D1 failure when incrementing failed_login_attempts (recordFailedStaffLogin)
      const incrementFailDb = {
        prepare: db.prepare.bind(db),
        async batch() {
          throw new Error('D1_LOCKOUT_INCREMENT_FAILED');
        },
      } as any;

      const loginIncFail = await staffLoginPost({
        request: new Request('https://hsrcng.app/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.8.0.3' },
          body: JSON.stringify({ usernameOrEmail: 'fail-closed@hsr.test', password: 'WrongPassword!' }),
        }),
        locals: { runtime: { env: makeEnv(incrementFailDb) } },
      } as any);
      expect(loginIncFail.status).toBe(500);

      const sessionIncFail = await adminSessionPost({
        request: new Request('https://hsrcng.app/api/admin/auth/session/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.8.0.4' },
          body: JSON.stringify({ email: 'fail-closed@hsr.test', password: 'WrongPassword!' }),
        }),
        locals: { runtime: { env: makeEnv(incrementFailDb) } },
      } as any);
      expect(sessionIncFail.status).toBe(500);

      // 3) Simulate D1 failure when resetting lockout counters (resetStaffLoginLockout)
      const resetFailDb = {
        prepare(sql: string) {
          if (/UPDATE staff_users/i.test(sql)) {
            return {
              bind() {
                return this;
              },
              async run() {
                throw new Error('D1_LOCKOUT_RESET_FAILED');
              },
            };
          }
          return db.prepare(sql);
        },
        batch: db.batch.bind(db),
      } as any;

      const loginResetFail = await staffLoginPost({
        request: new Request('https://hsrcng.app/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.8.0.5' },
          body: JSON.stringify({ usernameOrEmail: 'fail-closed@hsr.test', password: 'FailClosed#2026' }),
        }),
        locals: { runtime: { env: makeEnv(resetFailDb) } },
      } as any);
      expect(loginResetFail.status).toBe(500);
      expect(loginResetFail.headers.get('set-cookie')).toBeNull();

      const sessionResetFail = await adminSessionPost({
        request: new Request('https://hsrcng.app/api/admin/auth/session/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json', 'x-forwarded-for': '10.8.0.6' },
          body: JSON.stringify({ email: 'fail-closed@hsr.test', password: 'FailClosed#2026' }),
        }),
        locals: { runtime: { env: makeEnv(resetFailDb) } },
      } as any);
      expect(sessionResetFail.status).toBe(500);
      expect(sessionResetFail.headers.get('set-cookie')).toBeNull();
    });
  });

  describe('A4.2 Mobile Lookup PII Masking', () => {
    it('masks registration numbers and omits cylinderSerial & PII across all unauthenticated mobile lookup sources', async () => {
      const db = createMockD1();
      const env = makeEnv(db);

      // 1) Legacy customers/bookings/vehicles
      await db
        .prepare("INSERT INTO customers (id, name, mobile_e164) VALUES (701, 'Secret Legacy Name', '+919811110001')")
        .run();
      await db
        .prepare(
          `INSERT INTO vehicles (id, registration_normalized, registration_display, normalized_reg_no, display_reg_no)
           VALUES (701, 'HR26DK1234', 'HR 26 DK 1234', 'HR26DK1234', 'HR 26 DK 1234')`
        )
        .run();
      await db.exec(`
        INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
        VALUES (1, 1, '09:00', '17:00', 10, 60, 70);
        INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
        VALUES (701, 70, '09:00 AM', '09:00 AM', '09:00', '09:20', 4, 1, 20);
        INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
        VALUES (701, '2026-10-01', 1, 701, 70, '09:00 AM', '09:00 AM', '09:00', '09:20', 4, 10, 0, 20, 1);
      `);
      await db
        .prepare(
          `INSERT INTO bookings (
            id, booking_code, status_token_hash, source, reservation_state, payment_state, service_date, slot_snapshot_id,
            customer_id, vehicle_id, category_id, category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
            base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot, total_price_paise_snapshot,
            advance_paise_snapshot, balance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
            slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot, config_version_snapshot
          ) VALUES (
            701, 'HSR-MASK-701', 'tok_701', 'WEB', 'COMPLETED', 'PAID_AT_COUNTER', '2026-10-01', 701,
            701, 701, 4, 'Car', 'Car', 1, 180000, 0, 0, 180000, 0, 180000, '09:00 AM', '09:00 AM', '09:00', '09:20', 4, 10, 70
          )`
        )
        .run();

      // 2) Parties / contact_phones / pilot_fleet_leads
      await db.exec(`
        INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES ('cp_702', '+919822220002', '9822220002');
        INSERT INTO parties (id, full_name) VALUES ('pt_702', 'Fleet Secret Holder'), ('pt_703', 'Pilot Lead Name');
        INSERT INTO party_phones (id, party_id, phone_id) VALUES ('pp_702', 'pt_702', 'cp_702');
        INSERT INTO pilot_fleet_leads (lead_id, cluster, company_name, verified_phone, party_id) VALUES ('pfl_703', 'Rewari', 'Pilot Secret Co', '9833330003', 'pt_703');
        INSERT INTO vehicles (id, registration_normalized, registration_display, normalized_reg_no, display_reg_no, owner_party_id, next_test_due_date)
        VALUES (702, 'DL01ZZ5678', 'DL 01 ZZ 5678', 'DL01ZZ5678', 'DL 01 ZZ 5678', 'pt_702', '2028-05-01'),
               (703, 'HR55AB9012', 'HR 55 AB 9012', 'HR55AB9012', 'HR 55 AB 9012', 'pt_703', '2028-06-01');
        INSERT INTO cylinders (id, vehicle_id, serial_number, manufacturer, current_status, last_tested_at, next_retest_due_date)
        VALUES ('cyl_702', '702', 'SECRET-SER-702', 'EKC', 'ACTIVE', '2025-05-01', '2028-05-01'),
               ('cyl_703', '703', 'SECRET-SER-703', 'EKC', 'ACTIVE', '2025-06-01', '2028-06-01');
      `);

      const cases = [
        { mobile: '9811110001', expectedMasked: 'HR26••••1234', raw: 'HR26DK1234', secret: 'Secret Legacy Name' },
        { mobile: '9822220002', expectedMasked: 'DL01••••5678', raw: 'DL01ZZ5678', secret: 'SECRET-SER-702' },
        { mobile: '9833330003', expectedMasked: 'HR55••••9012', raw: 'HR55AB9012', secret: 'SECRET-SER-703' },
      ];

      for (const tc of cases) {
        const res = await dueDateLookupGet({
          request: new Request(`https://hsrcng.app/api/public/due-date-lookup/?mobile=${tc.mobile}`),
          url: new URL(`https://hsrcng.app/api/public/due-date-lookup/?mobile=${tc.mobile}`),
          locals: { runtime: { env } },
        } as any);
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const text = await res.text();
        expect(text).toContain(tc.expectedMasked);
        expect(text).not.toContain(tc.raw);
        expect(text).not.toContain(tc.secret);
        expect(text).not.toContain(tc.mobile);
        const parsed = JSON.parse(text);
        expect(parsed.data.records[0].cylinderSerial).toBeUndefined();
      }
    });
  });

  describe('A4.3 Certificate Integrity, Condemnation Guard, Vehicle Link & R2 Compensation', () => {
    it('enforces server test_outcome, condemnation isolation, tested_at IST +3y, sb_ vehicle link, and R2 cleanup', async () => {
      const db = createMockD1();
      await seedStation(db, 'stn-cert');
      const r2 = makeMockR2Bucket();
      const env = makeEnv(db, { EVIDENCE_BUCKET: r2 });
      const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
      const pdfB64 = pdfBytes.toString('base64');

      await db
        .prepare(
          `INSERT INTO staff_users (email, full_name, role, staff_role, account_scope, is_active, can_access_all_stations)
           VALUES ('cert-staff@hsr.test', 'Cert Staff', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', 1, 1)`
        )
        .run();
      const token = await createStaffSessionToken('cert-staff@hsr.test', 'OWNER', env);
      const headers = {
        cookie: `${SESSION_COOKIE_NAME}=${token}`,
        origin: 'https://hsrcng.app',
        'content-type': 'application/json',
      };

      await db.exec(`
        INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
        VALUES (1, 1, '09:00', '17:00', 10, 60, 81), (2, 1, '09:00', '17:00', 10, 60, 81), (3, 1, '09:00', '17:00', 10, 60, 81);
        INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
        VALUES (8101, 81, '09:00 AM', '09:00 AM', '09:00', '09:20', 4, 1, 20),
               (8104, 81, '09:20 AM', '09:20 AM', '09:20', '09:40', 4, 2, 20),
               (8102, 81, '10:00 AM', '10:00 AM', '10:00', '10:20', 4, 3, 20),
               (8103, 81, '11:00 AM', '11:00 AM', '11:00', '11:20', 4, 4, 20);
        INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
        VALUES (8101, '2026-12-07', 1, 8101, 81, '09:00 AM', '09:00 AM', '09:00', '09:20', 4, 10, 0, 20, 1),
               (8104, '2026-12-07', 1, 8104, 81, '09:20 AM', '09:20 AM', '09:20', '09:40', 4, 10, 0, 20, 1),
               (8102, '2026-12-08', 2, 8102, 81, '10:00 AM', '10:00 AM', '10:00', '10:20', 4, 10, 0, 20, 1),
               (8103, '2026-12-09', 3, 8103, 81, '11:00 AM', '11:00 AM', '11:00', '11:20', 4, 10, 0, 20, 1);
        INSERT INTO customers (id, name, mobile_e164) VALUES (8101, 'Cert User', '+919800008101');
        INSERT INTO vehicles (id, registration_normalized, registration_display, normalized_reg_no, display_reg_no, next_test_due_date)
        VALUES (8101, 'HR26C8101', 'HR-26-C-8101', 'HR26C8101', 'HR-26-C-8101', '2025-01-01'),
               (8102, 'HR26C8102', 'HR-26-C-8102', 'HR26C8102', 'HR-26-C-8102', '2025-01-01'),
               (8103, 'HR26C8103', 'HR-26-C-8103', 'HR26C8103', 'HR-26-C-8103', '2025-01-01');
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state, service_date, slot_snapshot_id,
          customer_id, vehicle_id, category_id, category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot, total_price_paise_snapshot,
          advance_paise_snapshot, balance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot, config_version_snapshot,
          station_id, booking_status, testing_status
        ) VALUES
        (8101, 'HSR-C-8101', 'tok_c8101', 'WEB', 'CONFIRMED', 'PAID_AT_COUNTER', '2026-12-07', 8101,
         8101, 8101, 4, 'Car', 'Car', 2, 250000, 0, 0, 250000, 0, 250000, '09:00 AM', '09:00 AM', '09:00', '09:40', 4, 10, 81, 'stn-cert', 'IN_PROGRESS', 'HYDRO_TESTING'),
        (8102, 'HSR-C-8102', 'tok_c8102', 'WEB', 'CONFIRMED', 'PAID_AT_COUNTER', '2026-12-08', 8102,
         8101, 8102, 4, 'Car', 'Car', 1, 180000, 0, 0, 180000, 0, 180000, '10:00 AM', '10:00 AM', '10:00', '10:20', 4, 10, 81, 'stn-cert', 'IN_PROGRESS', 'HYDRO_TESTING'),
        (8103, 'HSR-C-8103', 'tok_c8103', 'WEB', 'CONFIRMED', 'PAID_AT_COUNTER', '2026-12-09', 8103,
         8101, 8103, 4, 'Car', 'Car', 1, 180000, 0, 0, 180000, 0, 180000, '11:00 AM', '11:00 AM', '11:00', '11:20', 4, 10, 81, 'stn-cert', 'IN_PROGRESS', 'HYDRO_TESTING');
        INSERT INTO cylinders (id, vehicle_id, serial_number, manufacturer, current_status)
        VALUES ('cyl_m1', '8101', 'M1', 'EKC', 'ACTIVE'),
               ('cyl_m2', '8101', 'M2', 'EKC', 'CONDEMNED'),
               ('cyl_p3', '8103', 'P3', 'EKC', 'ACTIVE');
        INSERT INTO cylinder_test_records (
          id, booking_id, cylinder_id, tested_by_staff_id, visual_check, thread_check, internal_check, valve_check,
          observed_weight_kg, weight_loss_pct, min_wall_thickness_mm, max_wall_thickness_mm, base_thickness_mm,
          applied_test_pressure_bar, total_expansion_cc, permanent_expansion_cc, permanent_expansion_pct, test_outcome, tested_at
        ) VALUES
        ('ctr_m1', '8101', 'cyl_m1', 'cert-staff@hsr.test', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 50, 0.5, 3.5, 3.6, 3.5, 300, 100, 1, 1.0, 'PASS', '2026-12-07T08:00:00Z'),
        ('ctr_m2', '8101', 'cyl_m2', 'cert-staff@hsr.test', 'UNSATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 50, 7.0, 3.5, 3.6, 3.5, 300, 100, 15, 15.0, 'FAIL_CONDEMNED', '2026-12-07T08:10:00Z'),
        ('ctr_p3', '8103', 'cyl_p3', 'cert-staff@hsr.test', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 50, 0.2, 3.5, 3.6, 3.5, 300, 100, 1, 1.0, 'PASS', '2026-12-06T20:00:00Z');
      `);

      // 1) Missing certificate number on PESO_CERTIFICATE_PDF rejected (no fake PESO-HR fallback)
      const missingCertRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({ bookingId: '8103', fileBase64: pdfB64 }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(missingCertRes.status).toBe(400);
      expect(((await missingCertRes.json()) as any).error?.code).toBe('MISSING_PESO_CERTIFICATE_NUMBER');

      // 2) Untested booking (no test records) rejected even if client sends testOutcome: 'PASS'
      const fakePassRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: '8102',
            pesoCertificateNumber: 'PESO-FAKE-8102',
            testOutcome: 'PASS',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(fakePassRes.status).toBe(409);
      expect(((await fakePassRes.json()) as any).error?.code).toBe('TEST_PASS_REQUIRED');

      // 3) Mixed PASS + FAIL_CONDEMNED blocks release & preserves vehicle due date
      const mixedReleaseRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({ bookingId: '8101', pesoCertificateNumber: 'PESO-MIXED-8101', fileBase64: pdfB64 }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(mixedReleaseRes.status).toBe(409);
      expect(((await mixedReleaseRes.json()) as any).error?.code).toBe('CONDEMNED_CYLINDER_PRESENT');

      // 4) CONDEMNATION_CERT_PDF & TAX_INVOICE_PDF never complete booking or advance vehicle due date
      const condemnRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: '8101',
            docType: 'CONDEMNATION_CERT_PDF',
            pesoCertificateNumber: 'COND-8101-01',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(condemnRes.status).toBe(200);
      const condemnBody = await db
        .prepare('SELECT booking_status, testing_status FROM bookings WHERE id = 8101')
        .first<any>();
      expect(condemnBody.testing_status).toBe('FAIL_CONDEMNED');
      expect(condemnBody.booking_status).not.toBe('COMPLETED');
      expect(condemnBody.booking_status).not.toBe('CANCELLED');
      const v8101 = await db.prepare('SELECT next_test_due_date FROM vehicles WHERE id = 8101').first<any>();
      expect(v8101.next_test_due_date).toBe('2025-01-01');

      const invRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: '8103',
            docType: 'TAX_INVOICE_PDF',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(invRes.status).toBe(200);

      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]).toString('base64');
      const neckRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: '8103',
            docType: 'NECK_MARKING_PHOTO',
            fileBase64: pngBytes,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(neckRes.status).toBe(200);
      const b8103BeforeRelease = await db.prepare('SELECT booking_status FROM bookings WHERE id = 8103').first<any>();
      expect(b8103BeforeRelease.booking_status).toBe('IN_PROGRESS');
      const v8103BeforeRelease = await db.prepare('SELECT next_test_due_date FROM vehicles WHERE id = 8103').first<any>();
      expect(v8103BeforeRelease?.next_test_due_date).toBe('2025-01-01');

      // 5) Valid release on 8103 calculates +3 years from tested_at IST ('2026-12-06T20:00:00Z' -> '2026-12-07' -> '2029-12-07')
      const passRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: '8103',
            pesoCertificateNumber: 'PESO/HR/2026/8103',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(passRes.status).toBe(200);
      const passJson = ((await passRes.json()) as any).data;
      expect(passJson.cylinderTestRecordId).toBe('ctr_p3');
      expect(passJson.testedDateIst).toBe('2026-12-07');
      expect(passJson.nextDueDate).toBe('2029-12-07');
      const v8103 = await db.prepare('SELECT last_test_date, next_test_due_date FROM vehicles WHERE id = 8103').first<any>();
      expect(v8103).toEqual({ last_test_date: '2026-12-07', next_test_due_date: '2029-12-07' });

      // 6) Marketplace sb_... release requires genuine PASS cylinder_test_records:
      // 6a) 0 test records on sb_... MUST be blocked (never fabricate PESO_PARTNER or PASS records)
      await db.exec(`
        INSERT INTO vehicles (id, registration_normalized, registration_display, normalized_reg_no, display_reg_no, last_test_date, next_test_due_date)
        VALUES (8200, 'HR26SB8200', 'HR-26-SB-8200', 'HR26SB8200', 'HR-26-SB-8200', '2024-01-01', '2027-01-01'),
               (8201, 'HR26SB8201', 'HR-26-SB-8201', 'HR26SB8201', 'HR-26-SB-8201', '2024-01-01', '2027-01-01'),
               (8202, 'HR26SB8202', 'HR-26-SB-8202', 'HR26SB8202', 'HR-26-SB-8202', '2024-01-01', '2027-01-01'),
               (8203, 'HR26SB8203', 'HR-26-SB-8203', 'HR26SB8203', 'HR-26-SB-8203', '2024-01-01', '2027-01-01'),
               (8204, 'HR26SB8204', 'HR-26-SB-8204', 'HR26SB8204', 'HR-26-SB-8204', '2024-01-01', '2027-01-01');
        INSERT INTO station_bookings (
          id, station_id, slot_date, slot_code, booking_source, customer_mobile,
          vehicle_registration, vehicle_class, booked_cylinder_count, uses_hsr_allocation,
          station_payable_inr, platform_fee_inr, status, booking_state, partner_commitment_state, payment_state
        ) VALUES
        ('sb_a4_rel_8200', 'stn-cert', '2026-12-07', 'AM_1100_CAR', 'DIRECT_WEB', '+919800008200',
         'HR-26-SB-8200', 'CAR', 1, 0, 1600, 0, 'CONFIRMED', 'CONFIRMED', 'PREALLOCATED', 'NOT_REQUIRED'),
        ('sb_a4_rel_8201', 'stn-cert', '2026-12-07', 'AM_1100_CAR', 'DIRECT_WEB', '+919800008201',
         'HR-26-SB-8201', 'CAR', 2, 0, 1600, 0, 'CONFIRMED', 'CONFIRMED', 'PREALLOCATED', 'NOT_REQUIRED'),
        ('sb_a4_rel_8202', 'stn-cert', '2026-12-07', 'AM_1100_CAR', 'DIRECT_WEB', '+919800008202',
         'HR-26-SB-8202', 'CAR', 1, 0, 1600, 0, 'CONFIRMED', 'CONFIRMED', 'PREALLOCATED', 'NOT_REQUIRED'),
        ('sb_a4_rel_8203', 'stn-cert', '2026-12-07', 'AM_1100_CAR', 'DIRECT_WEB', '+919800008203',
         'HR-26-SB-8203', 'CAR', 1, 0, 1600, 0, 'CONFIRMED', 'CONFIRMED', 'PREALLOCATED', 'NOT_REQUIRED');
      `);

      const sbUntestedRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: 'sb_a4_rel_8200',
            pesoCertificateNumber: 'PESO/SB/FAKE/8200',
            testedAt: '2026-11-15',
            testOutcome: 'PASS',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(sbUntestedRes.status).toBe(409);
      expect(((await sbUntestedRes.json()) as any).error?.code).toBe('TEST_PASS_REQUIRED');
      const pesoPartnerRows = await db.prepare("SELECT COUNT(*) AS cnt FROM cylinders WHERE manufacturer = 'PESO_PARTNER'").first<{ cnt: number }>();
      expect(pesoPartnerRows?.cnt).toBe(0);

      // Seed 1 genuine PASS test record for 1-cyl sb_a4_rel_8200 (2026-11-15T18:45:00Z -> '2026-11-16' IST)
      await db.exec(`
        INSERT INTO cylinders (id, vehicle_id, serial_number, manufacturer, current_status)
        VALUES ('cyl_sb_8200_1', '8200', 'SER-SB-8200-1', 'EKC', 'ACTIVE'),
               ('cyl_sb_8201_1', '8201', 'SER-SB-8201-1', 'EKC', 'ACTIVE'),
               ('cyl_sb_8201_2', '8201', 'SER-SB-8201-2', 'EKC', 'ACTIVE'),
               ('cyl_sb_8202_1', '8202', 'SER-SB-8202-1', 'EKC', 'ACTIVE');
        INSERT INTO cylinder_test_records (
          id, booking_id, cylinder_id, tested_by_staff_id, visual_check, thread_check, internal_check, valve_check,
          observed_weight_kg, weight_loss_pct, min_wall_thickness_mm, max_wall_thickness_mm, base_thickness_mm,
          applied_test_pressure_bar, total_expansion_cc, permanent_expansion_cc, permanent_expansion_pct, test_outcome, tested_at
        ) VALUES
        ('ctr_sb_8200_1', 'sb_a4_rel_8200', 'cyl_sb_8200_1', 'cert-staff@hsr.test', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY',
         52.0, 0.4, 3.6, 3.8, 3.6, 300.0, 110.0, 1.0, 0.9, 'PASS', '2026-11-15T18:45:00Z'),
        ('ctr_sb_8201_1', 'sb_a4_rel_8201', 'cyl_sb_8201_1', 'cert-staff@hsr.test', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY',
         51.0, 0.3, 3.6, 3.8, 3.6, 300.0, 108.0, 1.0, 0.9, 'PASS', '2026-11-20T05:00:00Z'),
        ('ctr_sb_8202_1', 'sb_a4_rel_8202', 'cyl_sb_8202_1', 'cert-staff@hsr.test', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY',
         51.0, 0.3, 3.6, 3.8, 3.6, 300.0, 108.0, 1.0, 0.9, 'PASS', '');
      `);

      // 6b) 1-cyl marketplace booking with 1 genuine PASS -> 200 COMPLETED, vehicle_id linked, IST +3y due date from tested_at (overriding browser testedAt)
      const sbRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: 'sb_a4_rel_8200',
            pesoCertificateNumber: 'PESO/SB/2026/8200',
            testedAt: '2026-01-01',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(sbRes.status).toBe(200);
      const sbJson = ((await sbRes.json()) as any).data;
      expect(sbJson.testedDateIst).toBe('2026-11-16');
      expect(sbJson.nextDueDate).toBe('2029-11-16');
      const sbLinked = await db
        .prepare("SELECT status, vehicle_id FROM station_bookings WHERE id = 'sb_a4_rel_8200'")
        .first<any>();
      expect(sbLinked).toEqual({ status: 'COMPLETED', vehicle_id: 8200 });
      const sbVeh = await db.prepare('SELECT last_test_date, next_test_due_date FROM vehicles WHERE id = 8200').first<any>();
      expect(sbVeh).toEqual({ last_test_date: '2026-11-16', next_test_due_date: '2029-11-16' });

      // 6c) 2-cyl booking with only 1 PASS record -> blocked 409 INCOMPLETE_TEST_RECORDS
      const sbTwoCylBlocked = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: 'sb_a4_rel_8201',
            pesoCertificateNumber: 'PESO/SB/2026/8201',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(sbTwoCylBlocked.status).toBe(409);
      expect(((await sbTwoCylBlocked.json()) as any).error?.code).toBe('INCOMPLETE_TEST_RECORDS');

      // 6d) Adding 2nd genuine PASS record unlocks 2-cyl release -> 200 COMPLETED
      await db.exec(`
        INSERT INTO cylinder_test_records (
          id, booking_id, cylinder_id, tested_by_staff_id, visual_check, thread_check, internal_check, valve_check,
          observed_weight_kg, weight_loss_pct, min_wall_thickness_mm, max_wall_thickness_mm, base_thickness_mm,
          applied_test_pressure_bar, total_expansion_cc, permanent_expansion_cc, permanent_expansion_pct, test_outcome, tested_at
        ) VALUES (
          'ctr_sb_8201_2', 'sb_a4_rel_8201', 'cyl_sb_8201_2', 'cert-staff@hsr.test', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY',
          52.5, 0.3, 3.6, 3.8, 3.6, 300.0, 109.0, 1.0, 0.9, 'PASS', '2026-11-20T06:00:00Z'
        );
      `);
      const sbTwoCylOk = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: 'sb_a4_rel_8201',
            pesoCertificateNumber: 'PESO/SB/2026/8201',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(sbTwoCylOk.status).toBe(200);
      const sbVeh8201 = await db.prepare('SELECT next_test_due_date FROM vehicles WHERE id = 8201').first<any>();
      expect(sbVeh8201?.next_test_due_date).toBe('2029-11-20');

      // 6e) Server PASS record with missing tested_at MUST be blocked (never default to current date)
      const missingDateRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: 'sb_a4_rel_8202',
            pesoCertificateNumber: 'PESO/SB/2026/8202',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(missingDateRes.status).toBe(409);
      expect(((await missingDateRes.json()) as any).error?.code).toBe('MISSING_TEST_DATE');
      const v8202After = await db.prepare('SELECT next_test_due_date FROM vehicles WHERE id = 8202').first<any>();
      expect(v8202After?.next_test_due_date).toBe('2027-01-01');

      // 6f) Partner operational COMPLETED via schedule.ts MUST NOT advance vehicle due date
      const partnerCompleteRes = await partnerPost({
        request: new Request('https://hsrcng.app/api/partner/schedule/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'UPDATE_BOOKING_STATUS',
            stationId: 'stn-cert',
            bookingId: 'sb_a4_rel_8203',
            status: 'COMPLETED',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(partnerCompleteRes.status).toBe(200);
      const v8203After = await db.prepare('SELECT last_test_date, next_test_due_date FROM vehicles WHERE id = 8203').first<any>();
      expect(v8203After).toEqual({ last_test_date: '2024-01-01', next_test_due_date: '2027-01-01' });

      // 6g) Simulate batch failure -> R2 delete compensation cleans up newly put object
      const r2CountBefore = r2.objects.size;
      const failDb = {
        prepare: db.prepare.bind(db),
        batch: async () => {
          throw new Error('SIMULATED_BATCH_FAILURE');
        },
      } as any;
      const failEnv = { ...env, DB: failDb };
      const r2RollbackRes = await certUploadPost({
        request: new Request('https://hsrcng.app/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: '8103',
            pesoCertificateNumber: 'PESO/HR/2026/ROLLBACK',
            fileBase64: pdfB64,
          }),
        }),
        locals: { runtime: { env: failEnv } },
      } as any);
      expect(r2RollbackRes.status).toBe(500);
      expect(r2.objects.size).toBe(r2CountBefore);
    });
  });

  describe('A4.4 Station Governance & Append-Only Audit Logs', () => {
    it('blocks BOOKING_ENABLED on DRAFT/LISTED_UNCLAIMED at API & DB levels while keeping PAUSED consent intact', async () => {
      const db = createMockD1();
      const env = makeEnv(db);
      await db
        .prepare(
          `INSERT INTO staff_users (email, full_name, role, staff_role, account_scope, is_active, can_access_all_stations)
           VALUES ('gov-owner@hsr.test', 'Gov Owner', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', 1, 1)`
        )
        .run();
      const ownerTok = await createStaffSessionToken('gov-owner@hsr.test', 'OWNER', env);
      const headers = {
        cookie: `${SESSION_COOKIE_NAME}=${ownerTok}`,
        origin: 'https://hsrcng.app',
        'content-type': 'application/json',
      };

      for (const badStatus of ['DRAFT', 'LISTED_UNCLAIMED'] as const) {
        const res = await adminStationsPost({
          request: new Request('https://hsrcng.app/api/admin/stations/', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              id: `gov-${badStatus.toLowerCase().replace(/_/g, '-')}`,
              name: 'Gov Test Station',
              state: 'Haryana',
              district: 'Rewari',
              cityOrHub: 'Rewari',
              addressLine: 'NH-48 Rewari Sector 1',
              onboardingStatus: badStatus,
              bookingConsent: 'BOOKING_ENABLED',
            }),
          }),
          locals: { runtime: { env } },
        } as any);
        expect(res.status).toBe(400);
        expect(((await res.json()) as any).error?.code).toBe('INVALID_BOOKING_GOVERNANCE');

        await expect(
          db
            .prepare(
              `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status, booking_consent)
               VALUES (?, 'Direct Trigger Fail', 'Rewari', 'Rewari', 'NH-48', ?, 'BOOKING_ENABLED')`
            )
            .bind(`trg-${badStatus.toLowerCase()}`, badStatus)
            .run()
        ).rejects.toThrow(/BOOKING_CONSENT_REQUIRES_PARTNER_ELIGIBILITY/);
      }

      // PAUSED and SUSPENDED keep prior BOOKING_ENABLED consent cleanly
      await seedStation(db, 'stn-pause-test', 'PARTNER_ACTIVE', 'BOOKING_ENABLED');
      const pauseRes = await adminStationsPatch({
        request: new Request('https://hsrcng.app/api/admin/stations/', {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ action: 'UPDATE_STATUS', stationId: 'stn-pause-test', onboardingStatus: 'PAUSED' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(pauseRes.status).toBe(200);
      const pausedRow = await db
        .prepare("SELECT onboarding_status, booking_consent FROM stations WHERE id = 'stn-pause-test'")
        .first<any>();
      expect(pausedRow).toEqual({ onboarding_status: 'PAUSED', booking_consent: 'BOOKING_ENABLED' });
    });

    it('enforces append-only audit_logs triggers and writes redacted audit rows atomically across admin/partner/payment mutations', async () => {
      const db = createMockD1();
      await seedStation(db, 'stn-aud');
      const env = makeEnv(db);
      const pwHash = await hashStaffPassword('OwnerAudit#2026');
      await db
        .prepare(
          `INSERT INTO staff_users (email, full_name, role, staff_role, account_scope, password_hash, can_access_all_stations, can_verify_payments, is_active)
           VALUES ('aud-owner@hsr.test', 'Audit Owner', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', ?, 1, 1, 1)`
        )
        .bind(pwHash)
        .run();
      const ownerTok = await createStaffSessionToken('aud-owner@hsr.test', 'OWNER', env);
      const headers = {
        cookie: `${SESSION_COOKIE_NAME}=${ownerTok}`,
        origin: 'https://hsrcng.app',
        'content-type': 'application/json',
      };

      // Platform control mutation -> audit_logs
      const ctrlRes = await adminControlsPost({
        request: new Request('https://hsrcng.app/api/admin/platform-controls/', {
          method: 'POST',
          headers,
          body: JSON.stringify({ tile_show_landmark: 1 }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(ctrlRes.status).toBe(200);

      // Partner UPSERT_STAFF with PIN -> audit_logs must never store raw PIN or hash
      const upsertStaffRes = await partnerPost({
        request: new Request('https://hsrcng.app/api/partner/schedule/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'UPSERT_STAFF',
            stationId: 'stn-aud',
            email: 'audit-op@station.in',
            pin: '987654',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(upsertStaffRes.status).toBe(200);

      // Payment verification on station_bookings -> audit_logs
      await db.exec(`
        INSERT INTO station_bookings (
          id, station_id, slot_date, slot_code, booking_source, customer_mobile,
          vehicle_registration, vehicle_class, booked_cylinder_count, uses_hsr_allocation,
          station_payable_inr, platform_fee_inr, status, partner_commitment_state, payment_state
        ) VALUES (
          'sb_aud_pay_1', 'stn-aud', '2026-12-10', 'AM_1100_CAR', 'DIRECT_WEB', '+919877776666',
          'HR26AU1111', 'CAR', 1, 0, 1600, 99, 'PENDING', 'PREALLOCATED', 'PENDING'
        );
        INSERT INTO booking_platform_fees (booking_id, station_id, fee_type, gross_fee_inr, taxable_value_paise, cgst_paise, sgst_paise, gst_rate_bps, payment_status)
        VALUES ('sb_aud_pay_1', 'stn-aud', 'PLATFORM_CONVENIENCE_FEE', 99, 9900, 0, 0, 0, 'PENDING');
      `);

      const payRes = await staffPaymentsPost({
        request: new Request('https://hsrcng.app/api/staff/payments/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: 'sb_aud_pay_1',
            amountPaise: 9900,
            paymentMode: 'UPI_QR',
            utrOrReference: '123456789012',
            markAsVerified: true,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(payRes.status).toBe(200);

      const audits = (await db.prepare('SELECT id, action_name, after_json FROM audit_logs ORDER BY rowid ASC').all<any>()).results;
      expect(audits.some((a) => a.action_name === 'PLATFORM_CONTROLS_UPDATED')).toBe(true);
      expect(audits.some((a) => a.action_name === 'PARTNER_STAFF_UPSERTED')).toBe(true);
      expect(audits.some((a) => a.action_name === 'STATION_PAYMENT_VERIFIED')).toBe(true);
      const serializedAudits = JSON.stringify(audits);
      expect(serializedAudits).not.toContain('987654');
      expect(serializedAudits).not.toContain('pbkdf2_sha256');
      expect(serializedAudits).not.toContain('9877776666');

      // Append-only triggers block UPDATE & DELETE
      await expect(
        db.prepare("UPDATE audit_logs SET action_name = 'TAMPERED' WHERE id = ?").bind(audits[0].id).run()
      ).rejects.toThrow(/AUDIT_LOGS_APPEND_ONLY/);
      await expect(
        db.prepare('DELETE FROM audit_logs WHERE id = ?').bind(audits[0].id).run()
      ).rejects.toThrow(/AUDIT_LOGS_APPEND_ONLY/);
    });
  });

  describe('A4.5 WhatsApp Webhook Signatures, Secrets Only, Ownership & Dedup', () => {
    it('verifies X-Hub-Signature-256 on raw body, enforces secrets, dedups IDs, verifies sender ownership, and pins v27.0', async () => {
      const db = createMockD1();
      await seedStation(db, 'stn-wa');
      const appSecret = 'wa_app_secret_a4_test_2026';
      const verifyToken = 'wa_verify_token_a4_test_2026';
      const fetchCalls: Array<{ url: string; init: any }> = [];

      vi.stubGlobal('fetch', async (url: any, init: any) => {
        fetchCalls.push({ url: String(url), init });
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.reply.1' }] }), { status: 200 });
      });

      const envMissingSecrets = makeEnv(db);
      const getMissing = await whatsappGet({
        url: new URL('https://hsrcng.app/api/webhooks/whatsapp/?hub.mode=subscribe&hub.verify_token=hsr_meta_verify_token_2026&hub.challenge=123'),
        locals: { runtime: { env: envMissingSecrets } },
      } as any);
      expect(getMissing.status).toBe(503);

      const env = makeEnv(db, {
        WHATSAPP_VERIFY_TOKEN: verifyToken,
        WHATSAPP_APP_SECRET: appSecret,
        HSR_ENVIRONMENT: 'production',
        SESSION_SECRET: 'synthetic-signing-key-for-mocked-delivery',
        WHATSAPP_ACCESS_TOKEN: 'wa_secret_token_only',
        WHATSAPP_PHONE_NUMBER_ID: '10987654321',
      });

      const badGet = await whatsappGet({
        url: new URL('https://hsrcng.app/api/webhooks/whatsapp/?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc'),
        locals: { runtime: { env } },
      } as any);
      expect(badGet.status).toBe(403);

      const goodGet = await whatsappGet({
        url: new URL(`https://hsrcng.app/api/webhooks/whatsapp/?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=chal_ok`),
        locals: { runtime: { env } },
      } as any);
      expect(goodGet.status).toBe(200);
      expect(await goodGet.text()).toBe('chal_ok');

      // Malformed JSON without valid signature rejects 401 BEFORE JSON.parse
      const badSigRes = await whatsappPost({
        request: new Request('https://hsrcng.app/api/webhooks/whatsapp/', {
          method: 'POST',
          headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
          body: '{not-valid-json',
        }),
        locals: { runtime: { env } },
      } as any);
      expect(badSigRes.status).toBe(401);

      await db
        .prepare(
          `INSERT INTO station_bookings (
             id, station_id, slot_date, slot_code, booking_source, customer_mobile,
             vehicle_registration, vehicle_class, booked_cylinder_count, uses_hsr_allocation,
             station_payable_inr, platform_fee_inr, status, partner_commitment_state, payment_state
           ) VALUES (
             'sb_wa_a4_101', 'stn-wa', '2026-12-12', 'AM_1100_CAR', 'DIRECT_WEB', '+919844445555',
             'HR26WA5555', 'CAR', 1, 0, 1600, 0, 'CONFIRMED', 'PREALLOCATED', 'NOT_REQUIRED'
           )`
        )
        .run();

      // Non-owner sender receives 0 replies
      const wrongSenderBody = JSON.stringify({
        entry: [{ changes: [{ value: { messages: [{ id: 'wamid.wrong.1', type: 'text', from: '919999999999', text: { body: 'status sb_wa_a4_101' } }] } }] }],
      });
      const wrongSenderRes = await whatsappPost({
        request: new Request('https://hsrcng.app/api/webhooks/whatsapp/', {
          method: 'POST',
          headers: { 'x-hub-signature-256': await signMetaPayload(wrongSenderBody, appSecret) },
          body: wrongSenderBody,
        }),
        locals: { runtime: { env } },
      } as any);
      expect(wrongSenderRes.status).toBe(200);
      expect(fetchCalls.length).toBe(0);

      // Owner sender gets 1 masked non-PII reply pinned to v27.0; replay with same wamid dedups
      const ownerBody = JSON.stringify({
        entry: [{ changes: [{ value: { messages: [{ id: 'wamid.owner.1', type: 'text', from: '919844445555', text: { body: 'status sb_wa_a4_101' } }] } }] }],
      });
      const ownerSig = await signMetaPayload(ownerBody, appSecret);
      const ownerRes = await whatsappPost({
        request: new Request('https://hsrcng.app/api/webhooks/whatsapp/', {
          method: 'POST',
          headers: { 'x-hub-signature-256': ownerSig },
          body: ownerBody,
        }),
        locals: { runtime: { env } },
      } as any);
      expect(ownerRes.status).toBe(200);
      expect(fetchCalls.length).toBe(1);
      expect(fetchCalls[0].url).toBe(`https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/10987654321/messages`);
      const sentPayload = JSON.parse(fetchCalls[0].init.body);
      expect(sentPayload.text.body).toContain('HR26••••5555');
      expect(sentPayload.text.body).not.toContain('HR26WA5555');
      expect(sentPayload.text.body).not.toContain('workers.dev');
      expect(sentPayload.text.body).not.toContain('HSR Green Energy');
      expect(sentPayload.text.body).not.toContain('200');

      const replayRes = await whatsappPost({
        request: new Request('https://hsrcng.app/api/webhooks/whatsapp/', {
          method: 'POST',
          headers: { 'x-hub-signature-256': ownerSig },
          body: ownerBody,
        }),
        locals: { runtime: { env } },
      } as any);
      expect(replayRes.status).toBe(200);
      expect(fetchCalls.length).toBe(1);

      // Settings endpoint rejects storing whatsapp_api_key in D1 and dispatch ignores D1 api key without secret
      const noSecretDispatch = await dispatchWhatsAppNotification(
        {
          whatsapp_mode: 'CLOUD_API',
          whatsapp_api_key: 'stale_d1_key_should_not_be_used',
          whatsapp_phone_number_id: '10987654321',
        } as any,
        { toPhoneE164: '+919844445555', messageText: 'Test' },
        { DB: db }
      );
      expect(noSecretDispatch.mode).toBe('STANDARD');

      await db
        .prepare("INSERT INTO staff_users (email, full_name, role, staff_role, account_scope, is_active) VALUES ('wa-owner@hsr.test', 'WA Owner', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', 1)")
        .run();
      const waOwnerTok = await createStaffSessionToken('wa-owner@hsr.test', 'OWNER', env);
      const saveSecretRes = await adminSettingsPost({
        request: new Request('https://hsrcng.app/api/admin/settings/', {
          method: 'POST',
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${waOwnerTok}`,
            origin: 'https://hsrcng.app',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ whatsapp_api_key: 'forbidden_d1_secret' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(saveSecretRes.status).toBe(400);
      expect(((await saveSecretRes.json()) as any).error?.code).toBe('SECRET_STORAGE_FORBIDDEN');

      const getSettingsRes = await adminSettingsGet({
        request: new Request('https://hsrcng.app/api/admin/settings/', {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${waOwnerTok}` },
        }),
        locals: { runtime: { env } },
      } as any);
      expect(getSettingsRes.status).toBe(200);
      expect(((await getSettingsRes.json()) as any).data.settings.whatsapp_api_key).toBeUndefined();
    });

    it('fails closed without sending reply if whatsapp_webhook_dedup throws and removes META_WA_ACCESS_TOKEN alias', async () => {
      const db = createMockD1();
      await seedStation(db, 'stn-wa-fail');
      const appSecret = 'wa_app_secret_dedup_fail_2026';
      const fetchCalls: any[] = [];
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      vi.stubGlobal('fetch', async (url: any, init: any) => {
        fetchCalls.push({ url: String(url), init });
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.should.not.send' }] }), { status: 200 });
      });

      await db
        .prepare(
          `INSERT INTO station_bookings (
             id, station_id, slot_date, slot_code, booking_source, customer_mobile,
             vehicle_registration, vehicle_class, booked_cylinder_count, uses_hsr_allocation,
             station_payable_inr, platform_fee_inr, status, partner_commitment_state, payment_state
           ) VALUES (
             'sb_wa_dedup_fail', 'stn-wa-fail', '2026-12-12', 'AM_1100_CAR', 'DIRECT_WEB', '+919844445556',
             'HR26WA5556', 'CAR', 1, 0, 1600, 0, 'CONFIRMED', 'PREALLOCATED', 'NOT_REQUIRED'
           )`
        )
        .run();

      const dedupFailDb = {
        prepare(sql: string) {
          if (/whatsapp_webhook_dedup/i.test(sql)) {
            return {
              bind() {
                return this;
              },
              async run() {
                throw new Error('D1_DEDUP_TABLE_ERROR');
              },
            };
          }
          return db.prepare(sql);
        },
      } as any;

      const body = JSON.stringify({
        entry: [{ changes: [{ value: { messages: [{ id: 'wamid.dedup.err', type: 'text', from: '919844445556', text: { body: 'status sb_wa_dedup_fail' } }] } }] }],
      });
      const res = await whatsappPost({
        request: new Request('https://hsrcng.app/api/webhooks/whatsapp/', {
          method: 'POST',
          headers: { 'x-hub-signature-256': await signMetaPayload(body, appSecret) },
          body,
        }),
        locals: {
          runtime: {
            env: makeEnv(dedupFailDb, {
              WHATSAPP_APP_SECRET: appSecret,
              HSR_ENVIRONMENT: 'production',
              SESSION_SECRET: 'synthetic-signing-key-for-mocked-delivery',
              WHATSAPP_ACCESS_TOKEN: 'wa_canon_token',
              WHATSAPP_PHONE_NUMBER_ID: '10987654321',
            }),
          },
        },
      } as any);

      expect(res.status).toBe(503);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(fetchCalls.length).toBe(0);
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();

      // Legacy META_WA_ACCESS_TOKEN alone must NOT enable CLOUD_API dispatch
      const legacyOnlyDispatch = await dispatchWhatsAppNotification(
        { whatsapp_mode: 'CLOUD_API', whatsapp_phone_number_id: '10987654321' } as any,
        { toPhoneE164: '+919844445556', messageText: 'Test' },
        { DB: db, META_WA_ACCESS_TOKEN: 'legacy_alias_should_be_removed', WHATSAPP_PHONE_NUMBER_ID: '10987654321' } as any
      );
      expect(legacyOnlyDispatch.mode).toBe('STANDARD');
      expect(fetchCalls.length).toBe(0);

      const envDef = fs.readFileSync(path.resolve(process.cwd(), 'src/env.d.ts'), 'utf8');
      const messagingLib = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/zero-cost-messaging.ts'), 'utf8');
      expect(envDef).not.toContain('META_WA_ACCESS_TOKEN');
      expect(messagingLib).not.toContain('META_WA_ACCESS_TOKEN');
    });
  });

  describe('A4.6 Cache Headers, /booking-status Headers & Dead Code Cleanup', () => {
    it('enforces Cache-Control policy, /booking-status no-referrer/noindex, and removes booking-engine-atomic.ts', async () => {
      expect(fs.existsSync(path.resolve(process.cwd(), 'src/lib/booking-engine-atomic.ts'))).toBe(false);

      const db = createMockD1();
      const env = makeEnv(db);

      const searchOk = await searchCngGet({
        url: new URL('https://hsrcng.app/api/public/search-cng/'),
        request: new Request('https://hsrcng.app/api/public/search-cng/'),
        locals: { runtime: { env } },
      } as any);
      expect(searchOk.status).toBe(200);
      expect(searchOk.headers.get('cache-control')).toBe('public, s-maxage=120, stale-while-revalidate=300');

      const dirOk = await directoryGet({
        request: new Request('https://hsrcng.app/api/public/directory/'),
        locals: { runtime: { env } },
      } as any);
      expect(dirOk.status).toBe(200);
      expect(dirOk.headers.get('cache-control')).toBe('public, s-maxage=120, stale-while-revalidate=300');

      const brokenDb = {
        prepare() {
          return {
            bind() {
              return this;
            },
            async all() {
              throw new Error('D1_QUERY_FAILED');
            },
            async first() {
              throw new Error('D1_QUERY_FAILED');
            },
            async run() {
              throw new Error('D1_QUERY_FAILED');
            },
          };
        },
      } as any;

      const dirErr = await directoryGet({
        request: new Request('https://hsrcng.app/api/public/directory/'),
        locals: { runtime: { env: makeEnv(brokenDb) } },
      } as any);
      expect(dirErr.status).toBe(500);
      expect(dirErr.headers.get('cache-control')).toBe('no-store');

      const searchErr = await searchCngGet({
        url: new URL('https://hsrcng.app/api/public/search-cng/'),
        request: new Request('https://hsrcng.app/api/public/search-cng/'),
        locals: { runtime: { env: makeEnv(brokenDb) } },
      } as any);
      expect(searchErr.status).toBe(500);
      expect(searchErr.headers.get('cache-control')).toBe('no-store');

      const statusPageSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/booking-status/[token].astro'), 'utf8');
      const statusLibSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/booking-status.ts'), 'utf8');
      expect(statusPageSrc).not.toContain('OR b.booking_code =');
      expect(statusPageSrc).not.toContain('b.booking_token =');
      expect(statusLibSrc).not.toContain('OR b.booking_code =');
      expect(statusLibSrc).not.toContain('b.booking_token =');

      // Migration 0030 & UI/D1 email hygiene check: zero contact@hsrgreenenergy.com
      const bizRow = await db
        .prepare('SELECT contact_email, grievance_officer_email FROM business_settings WHERE id = 1')
        .first<{ contact_email: string; grievance_officer_email: string }>();
      const platRow = await db
        .prepare('SELECT grievance_officer_email FROM platform_settings WHERE id = 1')
        .first<{ grievance_officer_email: string }>();
      const legacyLocCnt = await db
        .prepare("SELECT COUNT(*) AS cnt FROM localized_content WHERE body LIKE '%contact@hsrgreenenergy.com%'")
        .first<{ cnt: number }>();
      expect(bizRow).toEqual({ contact_email: 'contact@hsrcng.app', grievance_officer_email: 'contact@hsrcng.app' });
      expect(platRow).toEqual({ grievance_officer_email: 'contact@hsrcng.app' });
      expect(legacyLocCnt?.cnt).toBe(0);

      // Lookup regression checks: opaque status tokens only, never booking_code alone
      const dbStatus = createMockD1();
      await seedStation(dbStatus, 'stn-tok');
      const legacyToken = 'opaque_legacy_tok_sec_2026';
      const legacyHash = sha256(legacyToken);
      const sbToken = 'opaque_sb_tok_sec_2026';
      const sbHash = sha256(sbToken);

      await dbStatus.exec(`
        INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
        VALUES (1, 1, '09:00', '17:00', 10, 60, 79);
        INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
        VALUES (7901, 79, '09:00 AM', '09:00 AM', '09:00', '09:20', 4, 1, 20);
        INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
        VALUES (7901, '2026-12-14', 1, 7901, 79, '09:00 AM', '09:00 AM', '09:00', '09:20', 4, 10, 0, 20, 1);
        INSERT INTO customers (id, name, mobile_e164) VALUES (7901, 'Token Owner', '+919877770001');
        INSERT INTO vehicles (id, registration_normalized, registration_display, normalized_reg_no, display_reg_no)
        VALUES (7901, 'HR26TK7901', 'HR-26-TK-7901', 'HR26TK7901', 'HR-26-TK-7901');
        INSERT INTO bookings (
          id, booking_code, booking_token, status_token_hash, source, reservation_state, payment_state, service_date, slot_snapshot_id,
          customer_id, vehicle_id, category_id, category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot, total_price_paise_snapshot,
          advance_paise_snapshot, balance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot, config_version_snapshot
        ) VALUES (
          7901, 'HSR-261214-SEC791', 'legacy_plain_decoy', '${legacyHash}', 'WEB', 'CONFIRMED', 'ADVANCE_VERIFIED', '2026-12-14', 7901,
          7901, 7901, 4, 'Car', 'Car', 1, 180000, 0, 0, 180000, 50000, 130000, '09:00 AM', '09:00 AM', '09:00', '09:20', 4, 10, 79
        );
        INSERT INTO station_bookings (
          id, station_id, slot_date, slot_code, booking_source, customer_mobile,
          vehicle_registration, vehicle_class, booked_cylinder_count, uses_hsr_allocation,
          station_payable_inr, platform_fee_inr, status, booking_state, partner_commitment_state, payment_state, status_token_hash
        ) VALUES (
          'sb_tok_sec_791', 'stn-tok', '2026-12-14', 'AM_0900_CAR', 'DIRECT_WEB', '+919877770002',
          'HR26SB7901', 'CAR', 1, 0, 1600, 199, 'CONFIRMED', 'CONFIRMED', 'PREALLOCATED', 'VERIFIED', '${sbHash}'
        );
      `);

      const validLegacy = await lookupBookingStatusByToken(dbStatus as unknown as D1Database, legacyToken);
      expect(validLegacy.booking?.bookingCode).toBe('HSR-261214-SEC791');
      expect(validLegacy.booking?.displayRegNo).toBe('HR-26-TK-7901');
      expect(validLegacy.stationBooking).toBeNull();

      const byBookingCodeAlone = await lookupBookingStatusByToken(dbStatus as unknown as D1Database, 'HSR-261214-SEC791');
      expect(byBookingCodeAlone).toEqual({ booking: null, stationBooking: null });

      const byPlaintextDecoy = await lookupBookingStatusByToken(dbStatus as unknown as D1Database, 'legacy_plain_decoy');
      expect(byPlaintextDecoy).toEqual({ booking: null, stationBooking: null });

      const byInvalidToken = await lookupBookingStatusByToken(dbStatus as unknown as D1Database, 'invalid-random-token');
      expect(byInvalidToken).toEqual({ booking: null, stationBooking: null });

      const validMarketplace = await lookupBookingStatusByToken(dbStatus as unknown as D1Database, sbToken);
      expect(validMarketplace.booking).toBeNull();
      expect(validMarketplace.stationBooking?.id).toBe('sb_tok_sec_791');
      expect(validMarketplace.stationBooking?.vehicleReg).toBe('HR26SB7901');

      const bySbIdAlone = await lookupBookingStatusByToken(dbStatus as unknown as D1Database, 'sb_tok_sec_791');
      expect(bySbIdAlone).toEqual({ booking: null, stationBooking: null });

      const fbErr = await feedbackPost({
        request: new Request('https://hsrcng.app/api/feedback/', {
          method: 'POST',
          headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json' },
          body: '{bad',
        }),
        locals: { runtime: { env } },
      } as any);
      expect(fbErr.status).toBe(400);
      expect(fbErr.headers.get('cache-control')).toBe('no-store');

      // Middleware preserves Referrer-Policy: no-referrer, Cache-Control: no-store, and X-Robots-Tag: noindex on /booking-status/*
      const mwRes = (await middlewareHook(
        {
          url: new URL('https://hsrcng.app/booking-status/secret_tok_123/'),
          request: new Request('https://hsrcng.app/booking-status/secret_tok_123/'),
          locals: { runtime: { env } },
          redirect: (u: string, s: number) => new Response(null, { status: s, headers: { Location: u } }),
        } as any,
        async () => new Response('<html>status</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
      )) as Response;
      expect(mwRes.headers.get('cache-control')).toBe('no-store');
      expect(mwRes.headers.get('referrer-policy')).toBe('no-referrer');
      expect(mwRes.headers.get('x-robots-tag')).toContain('noindex');
    });
  });
});
