import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  env: {},
}));

import { createMockD1, type MockD1Database } from './helpers/d1-mock';
import { setupMockJwksServer, type MockJwksServer } from './helpers/jwt-mock';
import {
  assertStationAccess,
  createStaffSessionToken,
  getSessionSecret,
  getStaffContext,
  hashStaffPassword,
  requireRole,
  requireStationScope,
  SESSION_COOKIE_NAME,
  verifyStaffPassword,
  verifyStaffSessionToken,
} from '../src/lib/auth';
import { onRequest as middlewareOnRequest } from '../src/middleware';
import { POST as requestChallengePost } from '../src/pages/api/auth/customer/request-challenge';
import { POST as verifyChallengePost } from '../src/pages/api/auth/customer/verify-challenge';
import { POST as adminSessionPost, DELETE as adminSessionDelete } from '../src/pages/api/admin/auth/session';
import { POST as staffLoginPost } from '../src/pages/api/auth/staff/login';
import { POST as logoutPost, GET as logoutGet } from '../src/pages/api/auth/logout';
import { GET as staffSearchGet } from '../src/pages/api/staff/search';
import { POST as staffReadingsPost } from '../src/pages/api/staff/testing/readings';
import { POST as staffCertUploadPost } from '../src/pages/api/staff/certificates/upload';
import { GET as staffPaymentsGet, POST as staffPaymentsPost } from '../src/pages/api/staff/payments';
import { GET as adminStationsGet, PATCH as adminStationsPatch } from '../src/pages/api/admin/stations';
import { POST as platformControlsPost } from '../src/pages/api/admin/platform-controls';
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  createCustomerSessionToken,
  hashSha256,
  verifyCustomerSessionToken,
} from '../src/lib/customer-auth';

function makeMockR2Bucket() {
  const store = new Map<string, { body: Uint8Array; options?: any }>();
  return {
    store,
    async put(key: string, value: ArrayBuffer | Uint8Array | string, options?: any) {
      const bytes =
        value instanceof Uint8Array
          ? value
          : typeof value === 'string'
            ? new TextEncoder().encode(value)
            : new Uint8Array(value);
      store.set(key, { body: bytes, options });
      return { key, size: bytes.byteLength };
    },
    async get(key: string) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        key,
        body: entry.body,
        async arrayBuffer() {
          return entry.body.buffer.slice(entry.body.byteOffset, entry.body.byteOffset + entry.body.byteLength);
        },
      };
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

function makeEnv(db: MockD1Database, extra: Record<string, any> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    SESSION_SECRET: 'test_super_secret_hsr_2026',
    ACCESS_TEAM_DOMAIN: 'hsr-test.cloudflareaccess.com',
    ACCESS_AUDIENCE: 'test-aud-123',
    R2_MAX_EVIDENCE_BYTES: '1048576',
    ...extra,
  } as unknown as Env;
}

describe('Milestone M1-A: Migration 0018, Auth Hardening & Station Scoping', () => {
  let db: MockD1Database;
  let jwks: MockJwksServer;

  beforeEach(async () => {
    db = createMockD1({ applyMigrations: true });
    jwks = await setupMockJwksServer({
      domain: 'hsr-test.cloudflareaccess.com',
      audience: 'test-aud-123',
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    jwks?.uninstall();
  });

  describe('1. Migration 0018 Schema & Backfills', () => {
    it('adds station_bookings, staff_users, and platform_settings columns without driver_phone duplication', async () => {
      const sbCols = (await db.prepare('PRAGMA table_info(station_bookings)').all<{ name: string }>()).results.map(
        (c) => c.name
      );
      expect(sbCols).toContain('fleet_party_id');
      expect(sbCols).toContain('empty_tank_confirmed_at');
      expect(sbCols).toContain('platform_fee_label_snapshot');
      expect(sbCols).toContain('customer_name');
      expect(sbCols).toContain('customer_mobile');
      expect(sbCols).not.toContain('driver_phone');

      const staffCols = (await db.prepare('PRAGMA table_info(staff_users)').all<{ name: string }>()).results.map(
        (c) => c.name
      );
      expect(staffCols).toContain('default_station_id');
      expect(staffCols).toContain('can_access_all_stations');

      const ps = await db.prepare('SELECT * FROM platform_settings WHERE id = 1').first<Record<string, any>>();
      expect(ps?.car_fee_label_en).toBe('Express Slot Pass');
      expect(ps?.car_fee_label_hi).toBe('एक्सप्रेस स्लॉट पास');
      expect(ps?.truck_fee_label_en).toBe('Same-Day Truck Bay Reservation & VAHAN Coordination Fee');
      expect(ps?.truck_fee_label_hi).toBe('सेम-डे ट्रक बे आरक्षण एवं वाहन समन्वय शुल्क');

      const accessRows = (
        await db.prepare('SELECT station_id, user_identifier, role, is_active FROM station_staff_access').all<any>()
      ).results;
      expect(accessRows.some((r) => r.user_identifier === 'kumardeepakola@gmail.com' && r.role === 'SUPER_ADMIN')).toBe(
        true
      );
    });
  });

  describe('2. Auth & Session Hardening (R2.1)', () => {
    it('fails closed in production when SESSION_SECRET / ACCESS_AUDIENCE is missing or SETUP_REQUIRED', () => {
      vi.stubEnv('NODE_ENV', 'production');
      expect(() => getSessionSecret({ DB: db } as unknown as Env)).toThrow(/must be configured/i);
      expect(() =>
        getSessionSecret({ DB: db, ACCESS_AUDIENCE: 'SETUP_REQUIRED' } as unknown as Env)
      ).toThrow(/must be configured/i);
      expect(
        getSessionSecret({ DB: db, SESSION_SECRET: 'prod_secret_xyz', ACCESS_AUDIENCE: 'SETUP_REQUIRED' } as unknown as Env)
      ).toBe('prod_secret_xyz');
    });

    it('hashes and verifies staff passwords using PBKDF2-HMAC-SHA256 and rejects empty hashes', async () => {
      const hash = await hashStaffPassword('StrongPass!2026');
      expect(hash.startsWith('pbkdf2_sha256$100000$')).toBe(true);
      expect(await verifyStaffPassword('StrongPass!2026', hash)).toBe(true);
      expect(await verifyStaffPassword('WrongPass', hash)).toBe(false);
      expect(await verifyStaffPassword('StrongPass!2026', '')).toBe(false);
      expect(await verifyStaffPassword('', hash)).toBe(false);
    });

    it('generates CSPRNG OTPs in production / DEV_OTP_ENABLED=false, dispatches via gateway, and blocks cross-origin', async () => {
      const fetchCalls: any[] = [];
      vi.stubGlobal('fetch', async (url: any, init: any) => {
        fetchCalls.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      });

      const env = makeEnv(db, {
        DEV_OTP_ENABLED: 'false',
        HSR_ENVIRONMENT: 'production',
        SESSION_SECRET: 'synthetic-signing-key-for-mocked-delivery',
        SMS_GATEWAY_URL: 'https://sms.hsr.test/send',
        SMS_API_KEY: 'sms_key_123',
      });

      const crossOriginRes = await requestChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/request-challenge/', {
          method: 'POST',
          headers: { origin: 'https://evil.attacker', 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: '9876543210' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(crossOriginRes.status).toBe(403);

      const okRes = await requestChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/request-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: '9876543210', preferredChannel: 'SMS_OTP' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as any;
      expect(JSON.stringify(okJson)).not.toContain('123456');

      const challenge = await db
        .prepare('SELECT code_hash FROM auth_challenges WHERE id = ?')
        .bind(okJson.data.challengeId)
        .first<{ code_hash: string }>();
      expect(challenge?.code_hash).not.toBe(await hashSha256('123456'));
      expect(fetchCalls.length).toBe(1);
      expect(fetchCalls[0].url).toBe('https://sms.hsr.test/send');
    });

    it('enforces Origin + PBKDF2 password or Cloudflare Access JWT on admin/auth/session and auth/staff/login with ; Secure on HTTPS', async () => {
      const pwHash = await hashStaffPassword('OwnerSecret#99');
      await db
        .prepare(
          `INSERT INTO staff_users (email, username_or_email, full_name, role, staff_role, password_hash, default_station_id, can_access_all_stations, is_active)
           VALUES ('sec-owner@hsr.test', 'sec-owner', 'Sec Owner', 'OWNER', 'ADMIN_OWNER', ?, 'hsr-primary', 1, 1)`
        )
        .bind(pwHash)
        .run();
      await db
        .prepare(
          `INSERT INTO staff_users (email, role, password_hash, is_active)
           VALUES ('nopass@hsr.test', 'OWNER', '', 1)`
        )
        .run();

      const env = makeEnv(db);

      // Missing Origin -> 403
      const noOriginRes = await adminSessionPost({
        request: new Request('https://hsr.example/api/admin/auth/session/', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'sec-owner@hsr.test', password: 'OwnerSecret#99' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(noOriginRes.status).toBe(403);

      // Missing/wrong password -> 401
      const wrongPassRes = await adminSessionPost({
        request: new Request('https://hsr.example/api/admin/auth/session/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'sec-owner@hsr.test', password: 'wrong' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(wrongPassRes.status).toBe(401);

      // Empty password_hash account without Access JWT -> 401
      const emptyHashRes = await adminSessionPost({
        request: new Request('https://hsr.example/api/admin/auth/session/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'nopass@hsr.test', password: '' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(emptyHashRes.status).toBe(401);

      // Valid PBKDF2 password on HTTPS -> 200 + ; Secure + redirect
      const validSessRes = await adminSessionPost({
        request: new Request('https://hsr.example/api/admin/auth/session/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'sec-owner@hsr.test', password: 'OwnerSecret#99' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(validSessRes.status).toBe(200);
      expect(validSessRes.headers.get('set-cookie')).toContain('; Secure');
      const sessJson = (await validSessRes.json()) as any;
      expect(sessJson.redirect).toBe('/admin/');

      // /api/auth/staff/login with wrong password -> 401, with valid Access JWT -> 200
      const staffWrong = await staffLoginPost({
        request: new Request('https://hsr.example/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ usernameOrEmail: 'sec-owner', password: 'bad' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(staffWrong.status).toBe(401);

      const accessHeaders = await jwks.createAuthHeaders({ email: 'sec-owner@hsr.test' });
      accessHeaders.set('origin', 'https://hsr.example');
      accessHeaders.set('content-type', 'application/json');
      const staffAccessOk = await staffLoginPost({
        request: new Request('https://hsr.example/api/auth/staff/login/', {
          method: 'POST',
          headers: accessHeaders,
          body: JSON.stringify({ usernameOrEmail: 'sec-owner@hsr.test', password: '' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(staffAccessOk.status).toBe(200);
      expect(staffAccessOk.headers.get('set-cookie')).toContain('; Secure');

      // Logout & DELETE session origin checks + ; Secure
      const logoutNoOrigin = await logoutPost({
        request: new Request('https://hsr.example/api/auth/logout/', { method: 'POST' }),
      } as any);
      expect(logoutNoOrigin.status).toBe(403);

      const logoutOk = await logoutPost({
        request: new Request('https://hsr.example/api/auth/logout/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example' },
        }),
      } as any);
      expect(logoutOk.status).toBe(200);
      expect(logoutOk.headers.get('set-cookie')).toContain('; Secure');

      const logoutGetRes = await logoutGet({
        request: new Request('https://hsr.example/api/auth/logout/'),
      } as any);
      expect(logoutGetRes.status).toBe(405);
      expect(logoutGetRes.headers.get('set-cookie')).toBeNull();

      const delNoOrigin = await adminSessionDelete({
        request: new Request('https://hsr.example/api/admin/auth/session/', { method: 'DELETE' }),
      } as any);
      expect(delNoOrigin.status).toBe(403);
    });

    it('aligns middleware and requireRole login redirects across /user/*, /staff/*, /partner/*, and /admin/*', async () => {
      const env = makeEnv(db);
      const makeCtx = (urlStr: string) => ({
        url: new URL(urlStr),
        request: new Request(urlStr, { headers: { accept: 'text/html' } }),
        locals: { runtime: { env } },
        cookies: { get: () => undefined, set: () => {} },
        redirect: (loc: string, status = 302) => new Response(null, { status, headers: { Location: loc } }),
      });

      const userRes = (await middlewareOnRequest(makeCtx('https://hsr.example/user/vehicles/') as any, async () => new Response('ok'))) as Response;
      expect(userRes.headers.get('Location')).toBe('/login/?role=customer&redirect=%2Fuser%2Fvehicles%2F');

      const staffRes = (await middlewareOnRequest(makeCtx('https://hsr.example/staff/testing/') as any, async () => new Response('ok'))) as Response;
      expect(staffRes.headers.get('Location')).toBe('/login/?role=staff&redirect=%2Fstaff%2Ftesting%2F');

      const partnerRes = (await middlewareOnRequest(makeCtx('https://hsr.example/partner/') as any, async () => new Response('ok'))) as Response;
      expect(partnerRes.headers.get('Location')).toBe('/login/?role=partner&redirect=%2Fpartner%2F');

      const adminRes = (await middlewareOnRequest(makeCtx('https://hsr.example/admin/reception/') as any, async () => new Response('ok'))) as Response;
      expect(adminRes.headers.get('Location')).toBe('/login/?role=admin&redirect=%2Fadmin%2Freception%2F');

      const roleRes = await requireRole(
        new Request('https://hsr.example/admin/owner/', { headers: { accept: 'text/html' } }),
        env,
        ['OWNER']
      );
      expect(roleRes.ok).toBe(false);
      if (!roleRes.ok) {
        expect(roleRes.response.headers.get('Location')).toBe('/login/?role=admin&redirect=%2Fadmin%2Fowner%2F');
      }
    });
  });

  describe('3. Unified getStaffContext() & Station Scoping across /api/staff/* & /api/admin/*', () => {
    it('resolves StaffContext station access accurately and supports unassigned + revoked and rejects incomplete auth schemas', async () => {
      await db
        .prepare(
          `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
           VALUES ('stn-a', 'Station A', 'Rewari', 'Dharuhera', 'NH-48', 'PARTNER_ACTIVE'),
                  ('stn-b', 'Station B', 'Gurugram', 'Bilaspur', 'NH-48', 'PARTNER_ACTIVE')`
        )
        .run();

      await db
        .prepare(
          `INSERT INTO staff_users (email, role, staff_role, default_station_id, can_access_all_stations, is_active)
           VALUES ('op-a@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', 'stn-a', 0, 1),
                  ('unassigned@hsr.test', 'RECEPTIONIST', 'TECHNICIAN', NULL, 0, 1)`
        )
        .run();

      await db
        .prepare(
          `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
           VALUES ('stn-a', 'op-a@hsr.test', 'STATION_OPERATOR', 1)`
        )
        .run();

      const env = makeEnv(db);
      const opToken = await createStaffSessionToken('op-a@hsr.test', 'RECEPTIONIST', env);
      const opReq = new Request('https://hsr.example/api/staff/search/', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${opToken}` },
      });
      const opCtx = await getStaffContext(opReq, env);
      expect(opCtx).not.toBeNull();
      expect(opCtx!.canAccessAllStations).toBe(false);
      expect(opCtx!.defaultStationId).toBe('stn-a');
      expect(opCtx!.allowedStationIds).toEqual(['stn-a']);
      expect(assertStationAccess(opCtx!, 'stn-a')).toBe(true);
      expect(assertStationAccess(opCtx!, 'stn-b')).toBe(false);
      expect(assertStationAccess(opCtx!, 'hsr-primary')).toBe(false);

      const scopeDenied = await requireStationScope(opReq, env, 'stn-b');
      expect(scopeDenied).toBeInstanceOf(Response);
      expect((scopeDenied as Response).status).toBe(403);

      const scopeOk = await requireStationScope(opReq, env, 'stn-a');
      expect('staff' in scopeOk).toBe(true);

      // Unassigned non-owner staff must NOT receive implicit 'hsr-primary'
      const unToken = await createStaffSessionToken('unassigned@hsr.test', 'RECEPTIONIST', env);
      const unCtx = await getStaffContext(
        new Request('https://hsr.example/api/staff/search/', {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${unToken}` },
        }),
        env
      );
      expect(unCtx!.allowedStationIds).toEqual([]);
      expect(unCtx!.defaultStationId).toBe('');
      expect(assertStationAccess(unCtx!, 'hsr-primary')).toBe(false);

      // Incomplete auth data must never grant owner access
      const bareDb = createMockD1({ applyMigrations: false });
      await bareDb.exec(`
        CREATE TABLE staff_users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1
        );
        INSERT INTO staff_users (email, role, is_active) VALUES ('legacy@hsr.test', 'OWNER', 1);
      `);
      const bareEnv = makeEnv(bareDb);
      const bareToken = await createStaffSessionToken('legacy@hsr.test', 'OWNER', bareEnv);
      const bareCtx = await getStaffContext(
        new Request('https://hsr.example/api/admin/settings/', {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${bareToken}` },
        }),
        bareEnv
      );
      expect(bareCtx).toBeNull();
      bareDb.close();
    });

    it('enforces station scoping across /api/staff/{search,testing/readings,certificates/upload,payments} with R2 + SQLite safety', async () => {
      await db
        .prepare(
          `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
           VALUES ('stn-a', 'Station A', 'Rewari', 'Dharuhera', 'NH-48', 'PARTNER_ACTIVE'),
                  ('stn-b', 'Station B', 'Gurugram', 'Bilaspur', 'NH-48', 'PARTNER_ACTIVE')`
        )
        .run();

      await db
        .prepare(
          `INSERT INTO staff_users (email, role, staff_role, default_station_id, can_access_all_stations, can_verify_payments, is_active)
           VALUES ('staff-a@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', 'stn-a', 0, 1, 1),
                  ('tech-noverify@hsr.test', 'RECEPTIONIST', 'TECHNICIAN', 'stn-a', 0, 0, 1)`
        )
        .run();
      await db
        .prepare(
          `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
           VALUES ('stn-a', 'staff-a@hsr.test', 'STATION_OPERATOR', 1),
                  ('stn-a', 'tech-noverify@hsr.test', 'STATION_OPERATOR', 1)`
        )
        .run();

      // Seed prerequisite schedule + customers + vehicles + booking_groups + bookings for stn-a and stn-b
      await db.exec(`
        INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
        VALUES (1, 1, '09:00', '17:00', 10, 60, 99);
        INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
        VALUES (9901, 99, '09:00 AM', '09:00 AM', '09:00', '09:20', 1, 1, 20),
               (9902, 99, '09:20 AM', '09:20 AM', '09:20', '09:40', 1, 2, 20);
        INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
        VALUES (9901, '2026-12-01', 1, 9901, 99, '09:00 AM', '09:00 AM', '09:00', '09:20', 1, 10, 0, 20, 1),
               (9902, '2026-12-01', 1, 9902, 99, '09:20 AM', '09:20 AM', '09:20', '09:40', 1, 10, 0, 20, 1);
        INSERT INTO customers (id, name, mobile_e164) VALUES (101, 'Cust A', '+919800000001'), (102, 'Cust B', '+919800000002');
        INSERT INTO vehicles (id, registration_normalized, registration_display, normalized_reg_no, display_reg_no)
        VALUES (101, 'HR26STNA01', 'HR-26-STNA-01', 'HR26STNA01', 'HR-26-STNA-01'),
               (102, 'HR26STNB02', 'HR-26-STNB-02', 'HR26STNB02', 'HR-26-STNB-02');
        INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES ('ph_a', '+919800000001', '9800000001');
        INSERT INTO parties (id, full_name) VALUES ('pty_a', 'Cust A');
        INSERT INTO party_phones (id, party_id, phone_id) VALUES ('pp_a', 'pty_a', 'ph_a');
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, subtotal_paise, total_payable_paise)
        VALUES ('bg_a', 'HSR-A-01', 'pty_a', 'ph_a', 'WEB_PUBLIC', 250000, 250000),
               ('bg_b', 'HSR-B-01', 'pty_a', 'ph_a', 'WEB_PUBLIC', 250000, 250000);
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state, service_date, slot_snapshot_id,
          customer_id, vehicle_id, category_id, category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot, total_price_paise_snapshot,
          advance_paise_snapshot, balance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot, config_version_snapshot,
          booking_group_id, station_id
        ) VALUES
        (101, 'HSR-A-101', 'tok_a', 'WEB', 'CONFIRMED', 'ADVANCE_VERIFIED', '2026-12-01', 9901,
         101, 101, 4, 'Car', 'Car', 1, 250000, 0, 0, 250000, 50000, 200000, '09:00 AM', '09:00 AM', '09:00', '09:20', 1, 10, 99, 'bg_a', 'stn-a'),
        (102, 'HSR-B-102', 'tok_b', 'WEB', 'CONFIRMED', 'ADVANCE_VERIFIED', '2026-12-01', 9902,
         102, 102, 4, 'Car', 'Car', 1, 250000, 0, 0, 250000, 50000, 200000, '09:20 AM', '09:20 AM', '09:20', '09:40', 1, 10, 99, 'bg_b', 'stn-b');
      `);

      const r2 = makeMockR2Bucket();
      const env = makeEnv(db, { EVIDENCE_BUCKET: r2 });
      const staffToken = await createStaffSessionToken('staff-a@hsr.test', 'RECEPTIONIST', env);
      const staffHeaders = {
        cookie: `${SESSION_COOKIE_NAME}=${staffToken}`,
        origin: 'https://hsr.example',
        'content-type': 'application/json',
      };

      // Search: empty query returns structured empty arrays
      const emptySearch = await staffSearchGet({
        request: new Request('https://hsr.example/api/staff/search/', { headers: staffHeaders }),
        locals: { runtime: { env } },
      } as any);
      expect(await emptySearch.json()).toMatchObject({ data: { vehicles: [], customers: [], cylinders: [] } });

      // Non-plate text must never produce a match-all registration lookup.
      for (const q of ['रेवाड़ी','%','__','---']) {
        const response = await staffSearchGet({
          request: new Request('https://hsr.example/api/staff/search/?q='+encodeURIComponent(q), { headers: staffHeaders }),
          locals: { runtime: { env } },
        } as any);
        expect(await response.json()).toMatchObject({data:{vehicles:[]}});
      }

      // Search: HR26STN returns only stn-a vehicle, NOT stn-b
      const scopedSearch = await staffSearchGet({
        request: new Request('https://hsr.example/api/staff/search/?q=HR26STN', { headers: staffHeaders }),
        locals: { runtime: { env } },
      } as any);
      const searchData = ((await scopedSearch.json()) as any).data;
      expect(searchData.vehicles.map((v: any) => v.normalized_reg_no)).toEqual(['HR26STNA01']);

      // Search: explicit cross-station ?stationId=stn-b -> 403
      const crossSearch = await staffSearchGet({
        request: new Request('https://hsr.example/api/staff/search/?q=HR26STN&stationId=stn-b', { headers: staffHeaders }),
        locals: { runtime: { env } },
      } as any);
      expect(crossSearch.status).toBe(403);

      // Readings: cross-station booking -> 403
      const crossReadings = await staffReadingsPost({
        request: new Request('https://hsr.example/api/staff/testing/readings/', {
          method: 'POST',
          headers: staffHeaders,
          body: JSON.stringify({
            bookingId: '102',
            serialNumber: 'SER-B-1',
            manufacturer: 'EKC',
            visualCheck: 'SATISFACTORY',
            threadCheck: 'SATISFACTORY',
            internalCheck: 'SATISFACTORY',
            valveCheck: 'SATISFACTORY',
            originalTareWeightKg: 62.5,
            observedWeightKg: 62.0,
            minWallThicknessMm: 3.4,
            maxWallThicknessMm: 3.7,
            totalExpansionCc: 380,
            permanentExpansionCc: 12,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(crossReadings.status).toBe(403);

      // Readings: nonexistent booking -> 404
      const missingReadings = await staffReadingsPost({
        request: new Request('https://hsr.example/api/staff/testing/readings/', {
          method: 'POST',
          headers: staffHeaders,
          body: JSON.stringify({
            bookingId: 'mock-booking-999',
            serialNumber: 'SER-X',
            manufacturer: 'EKC',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(missingReadings.status).toBe(404);

      // Readings: valid stn-a booking with PNG neck photo -> 200, R2 put, numeric staff.id, vehicle_id set
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      const submitReadings = (existingPhoto?: string) => staffReadingsPost({
        request: new Request('https://hsr.example/api/staff/testing/readings/', {
          method: 'POST',
          headers: staffHeaders,
          body: JSON.stringify({
            bookingId: 'HSR-A-101',
            serialNumber: existingPhoto ? 'SER-A-2' : 'SER-A-1',
            manufacturer: 'EKC',
            visualCheck: 'SATISFACTORY',
            threadCheck: 'SATISFACTORY',
            internalCheck: 'SATISFACTORY',
            valveCheck: 'SATISFACTORY',
            originalTareWeightKg: 62.5,
            observedWeightKg: 62.0,
            minWallThicknessMm: 3.4,
            maxWallThicknessMm: 3.7,
            totalExpansionCc: 380,
            permanentExpansionCc: 12,
            internalDryingDone: true,
            neckStampingDone: true,
            ...(existingPhoto ? { neckMarkingPhotoDocumentId: existingPhoto } :
              { neckMarkingPhotoBase64: Buffer.from(pngBytes).toString('base64') }),
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      const failedBatch = vi.spyOn(db, 'batch').mockRejectedValueOnce(new Error('rollback'));
      expect((await submitReadings()).status).toBe(500);
      failedBatch.mockRestore();
      expect(r2.store.size).toBe(0);
      const okReadings = await submitReadings();
      expect(okReadings.status).toBe(200);
      const readingsData = ((await okReadings.json()) as any).data;
      expect(readingsData.outcome).toBe('PASS');
      expect(readingsData.neckMarkingPhotoDocumentId).toBeTruthy();

      expect(await db.prepare('SELECT cylinder_test_record_id FROM documents WHERE id = ?')
        .bind(readingsData.neckMarkingPhotoDocumentId).first()).toEqual({ cylinder_test_record_id: readingsData.testRecordId });
      expect((await submitReadings()).status).toBe(409);
      expect(r2.store.size).toBe(1);
      expect((await submitReadings(readingsData.neckMarkingPhotoDocumentId)).status).toBe(409);
      expect(await db.prepare("SELECT id FROM cylinders WHERE serial_number = 'SER-A-2'").first()).toBeNull();
      const ctrRow = await db
        .prepare('SELECT tested_by_staff_id, booking_id FROM cylinder_test_records WHERE id = ?')
        .bind(readingsData.testRecordId)
        .first<any>();
      expect(ctrRow.booking_id).toBe('101');
      expect(/^\d+$/.test(ctrRow.tested_by_staff_id)).toBe(true);

      const cylRow = await db.prepare("SELECT vehicle_id FROM cylinders WHERE serial_number = 'SER-A-1'").first<any>();
      expect(cylRow.vehicle_id).toBe('101');

      // Certificate Upload: cross-station -> 403, invalid PDF magic -> 400, valid PDF -> 200 + R2 + vehicle updated even with null rc_owner_party_id
      const crossCert = await staffCertUploadPost({
        request: new Request('https://hsr.example/api/staff/certificates/upload/', {
          method: 'POST',
          headers: staffHeaders,
          body: JSON.stringify({ bookingId: '102', pesoCertificateNumber: 'PESO-B' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(crossCert.status).toBe(403);

      const badPdf = await staffCertUploadPost({
        request: new Request('https://hsr.example/api/staff/certificates/upload/', {
          method: 'POST',
          headers: staffHeaders,
          body: JSON.stringify({
            bookingId: '101',
            pesoCertificateNumber: 'PESO-A-1',
            fileBase64: Buffer.from('NOT_A_PDF').toString('base64'),
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(badPdf.status).toBe(400);

      const validPdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
      const submitCert = (mimeType?: string) => staffCertUploadPost({
        request: new Request('https://hsr.example/api/staff/certificates/upload/', {
          method: 'POST',
          headers: staffHeaders,
          body: JSON.stringify({
            bookingId: '101',
            pesoCertificateNumber: 'PESO-A-101',
            mimeType,
            fileBase64: validPdfBytes.toString('base64'),
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect((await submitCert('image/png')).status).toBe(400);
      const okCert = await submitCert();
      expect(okCert.status).toBe(200);
      const certData = ((await okCert.json()) as any).data;
      expect(certData.r2Uploaded).toBe(true);
      expect(r2.store.has(certData.r2ObjectKey)).toBe(true);

      const vehRow = await db.prepare('SELECT last_test_date, next_test_due_date FROM vehicles WHERE id = 101').first<any>();
      expect(vehRow.last_test_date).toBeTruthy();
      expect(vehRow.next_test_due_date).toBeTruthy();

      // Staff Payments: cross-station -> 403; technician without can_verify_payments -> 403; valid payment -> 200; duplicate UTR -> 409
      const crossPay = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: staffHeaders,
          body: JSON.stringify({
            bookingGroupId: 'bg_b',
            amountPaise: 200000,
            paymentMode: 'CASH',
            markAsVerified: true,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(crossPay.status).toBe(403);

      const techToken = await createStaffSessionToken('tech-noverify@hsr.test', 'RECEPTIONIST', env);
      const techVerify = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${techToken}`,
            origin: 'https://hsr.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            bookingGroupId: 'bg_a',
            amountPaise: 200000,
            paymentMode: 'UPI_QR',
            utrOrReference: '123456789012',
            markAsVerified: true,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(techVerify.status).toBe(403);

      const okPay = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: staffHeaders,
          body: JSON.stringify({
            bookingGroupId: 'bg_a',
            amountPaise: 250000,
            paymentMode: 'UPI_QR',
            utrOrReference: '998877665544',
            markAsVerified: true,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(okPay.status).toBe(200);
      const payJson = ((await okPay.json()) as any).data;
      expect(payJson.groupPaymentStatus).toBe('PAID');

      const dupPay = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: staffHeaders,
          body: JSON.stringify({
            bookingGroupId: 'bg_a',
            amountPaise: 10000,
            paymentMode: 'UPI_QR',
            utrOrReference: '998877665544',
            markAsVerified: false,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(dupPay.status).toBe(409);

      const listPay = await staffPaymentsGet({
        request: new Request('https://hsr.example/api/staff/payments/', { headers: staffHeaders }),
        locals: { runtime: { env } },
      } as any);
      expect(listPay.status).toBe(200);
      const listData = ((await listPay.json()) as any).data;
      expect(listData.payments.some((p: any) => p.utr_or_reference === '998877665544')).toBe(true);
    });

    it('manages staff station preferences via /api/admin/stations and fee labels via /api/admin/platform-controls', async () => {
      await db
        .prepare(
          `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
           VALUES ('stn-partner', 'Partner Station', 'Rewari', 'Bawal', 'NH-48', 'PARTNER_ACTIVE')`
        )
        .run();
      await db
        .prepare(
          `INSERT INTO staff_users (email, role, staff_role, default_station_id, can_access_all_stations, is_active)
           VALUES ('admin@hsr.test', 'OWNER', 'ADMIN_OWNER', 'hsr-primary', 1, 1),
                  ('partner-op@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', NULL, 0, 1)`
        )
        .run();

      const env = makeEnv(db);
      const ownerToken = await createStaffSessionToken('admin@hsr.test', 'OWNER', env);
      const ownerHeaders = {
        cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
        origin: 'https://hsr.example',
        'content-type': 'application/json',
      };

      const stGetRes = await adminStationsGet({
        request: new Request('https://hsr.example/api/admin/stations/', { headers: ownerHeaders }),
        locals: { runtime: { env } },
      } as any);
      expect(stGetRes.status).toBe(200);
      const stGetJson = ((await stGetRes.json()) as any).data;
      expect(Array.isArray(stGetJson.staffUsers)).toBe(true);
      expect(stGetJson.staffUsers.some((u: any) => u.email === 'partner-op@hsr.test')).toBe(true);

      const prefPatch = await adminStationsPatch({
        request: new Request('https://hsr.example/api/admin/stations/', {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({
            action: 'UPDATE_STAFF_PREFERENCES',
            staffEmailOrPhone: 'partner-op@hsr.test',
            defaultStationId: 'stn-partner',
            password: 'PartnerPass#123',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(prefPatch.status).toBe(200);

      const opRow = await db
        .prepare("SELECT default_station_id, password_hash FROM staff_users WHERE email = 'partner-op@hsr.test'")
        .first<any>();
      expect(opRow.default_station_id).toBe('stn-partner');
      expect(await verifyStaffPassword('PartnerPass#123', opRow.password_hash)).toBe(true);

      const revokePatch = await adminStationsPatch({
        request: new Request('https://hsr.example/api/admin/stations/', {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({
            action: 'REVOKE_STAFF',
            stationId: 'stn-partner',
            staffEmailOrPhone: 'partner-op@hsr.test',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(revokePatch.status).toBe(200);

      const revokedRow = await db
        .prepare("SELECT is_active FROM station_staff_access WHERE station_id = 'stn-partner' AND user_identifier = 'partner-op@hsr.test'")
        .first<any>();
      expect(revokedRow.is_active).toBe(0);

      // Platform controls: reject "Advance Booking Fee" and persist custom fee labels
      const badLabelRes = await platformControlsPost({
        request: new Request('https://hsr.example/api/admin/platform-controls/', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ car_fee_label_en: 'Advance Booking Fee' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(badLabelRes.status).toBe(400);

      const okLabelRes = await platformControlsPost({
        request: new Request('https://hsr.example/api/admin/platform-controls/', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({
            car_fee_label_en: 'Express Slot Pass (Priority)',
            truck_fee_label_en: 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(okLabelRes.status).toBe(200);

      const ps = await db.prepare('SELECT car_fee_label_en FROM platform_settings WHERE id = 1').first<any>();
      expect(ps.car_fee_label_en).toBe('Express Slot Pass (Priority)');
    });
  });

  describe('4. Iteration 2 Security & Runtime Regression Tests', () => {
    it('blocks cross-tenant paymentId IDOR (booking_id=NULL & bookingCode OR-bypass), validates own-station mismatches, enforces RECEPTIONIST can_verify_payments, and handles multi-vehicle booking_group + GET deduplication', async () => {
      await db
        .prepare(
          `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
           VALUES ('stn-a', 'Station A', 'Rewari', 'Dharuhera', 'NH-48', 'PARTNER_ACTIVE'),
                  ('stn-b', 'Station B', 'Gurugram', 'Bilaspur', 'NH-48', 'PARTNER_ACTIVE')`
        )
        .run();

      await db
        .prepare(
          `INSERT INTO staff_users (email, role, staff_role, default_station_id, can_access_all_stations, can_verify_payments, is_active)
           VALUES ('op-a-verify@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', 'stn-a', 0, 1, 1),
                  ('op-a-noverify@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', 'stn-a', 0, 0, 1),
                  ('owner-noverify@hsr.test', 'OWNER', 'ADMIN_OWNER', 'hsr-primary', 1, 0, 1)`
        )
        .run();

      await db
        .prepare(
          `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
           VALUES ('stn-a', 'op-a-verify@hsr.test', 'STATION_OPERATOR', 1),
                  ('stn-a', 'op-a-noverify@hsr.test', 'STATION_OPERATOR', 1)`
        )
        .run();

      await db.exec(`
        INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
        VALUES (1, 1, '09:00', '17:00', 10, 60, 99);
        INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
        VALUES (9911, 99, '10:00 AM', '10:00 AM', '10:00', '10:20', 2, 1, 20),
               (9912, 99, '10:20 AM', '10:20 AM', '10:20', '10:40', 2, 2, 20),
               (9913, 99, '10:40 AM', '10:40 AM', '10:40', '11:00', 2, 3, 20);
        INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
        VALUES (9911, '2026-12-02', 1, 9911, 99, '10:00 AM', '10:00 AM', '10:00', '10:20', 2, 10, 0, 20, 1),
               (9912, '2026-12-02', 1, 9912, 99, '10:20 AM', '10:20 AM', '10:20', '10:40', 2, 10, 0, 20, 1),
               (9913, '2026-12-02', 1, 9913, 99, '10:40 AM', '10:40 AM', '10:40', '11:00', 2, 10, 0, 20, 1);
        INSERT INTO customers (id, name, mobile_e164) VALUES (201, 'Cust A', '+919800000101'), (202, 'Cust B', '+919800000102');
        INSERT INTO vehicles (id, registration_normalized, registration_display, normalized_reg_no, display_reg_no)
        VALUES (201, 'HR26M101', 'HR-26-M-101', 'HR26M101', 'HR-26-M-101'),
               (202, 'HR26M102', 'HR-26-M-102', 'HR26M102', 'HR-26-M-102'),
               (203, 'HR26M103', 'HR-26-M-103', 'HR26M103', 'HR-26-M-103');
        INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES ('ph_r2', '+919800000101', '9800000101');
        INSERT INTO parties (id, full_name) VALUES ('pty_r2', 'Cust A');
        INSERT INTO party_phones (id, party_id, phone_id) VALUES ('pp_r2', 'pty_r2', 'ph_r2');
        INSERT INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, subtotal_paise, total_payable_paise)
        VALUES ('bg_multi_a', 'HSR-MULTI-A', 'pty_r2', 'ph_r2', 'WEB_PUBLIC', 500000, 500000),
               ('bg_other_a', 'HSR-OTHER-A', 'pty_r2', 'ph_r2', 'WEB_PUBLIC', 250000, 250000),
               ('bg_b_idor', 'HSR-B-IDOR', 'pty_r2', 'ph_r2', 'WEB_PUBLIC', 250000, 250000);
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state, service_date, slot_snapshot_id,
          customer_id, vehicle_id, category_id, category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot, total_price_paise_snapshot,
          advance_paise_snapshot, balance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot, config_version_snapshot,
          booking_group_id, station_id
        ) VALUES
        (201, 'HSR-A-201', 'tok_201', 'WEB', 'HELD', 'ADVANCE_PENDING', '2026-12-02', 9911,
         201, 201, 4, 'Car', 'Car', 1, 250000, 0, 0, 250000, 50000, 200000, '10:00 AM', '10:00 AM', '10:00', '10:20', 2, 10, 99, 'bg_multi_a', 'stn-a'),
        (202, 'HSR-A-202', 'tok_202', 'WEB', 'HELD', 'ADVANCE_PENDING', '2026-12-02', 9912,
         201, 202, 4, 'Car', 'Car', 1, 250000, 0, 0, 250000, 50000, 200000, '10:20 AM', '10:20 AM', '10:20', '10:40', 2, 10, 99, 'bg_multi_a', 'stn-a'),
        (203, 'HSR-A-203', 'tok_203', 'WEB', 'HELD', 'ADVANCE_PENDING', '2026-12-02', 9913,
         201, 203, 4, 'Car', 'Car', 1, 250000, 0, 0, 250000, 50000, 200000, '10:40 AM', '10:40 AM', '10:40', '11:00', 2, 10, 99, 'bg_other_a', 'stn-a'),
        (204, 'HSR-B-204', 'tok_204', 'WEB', 'HELD', 'ADVANCE_PENDING', '2026-12-02', 9911,
         202, 203, 4, 'Car', 'Car', 1, 250000, 0, 0, 250000, 50000, 200000, '10:00 AM', '10:00 AM', '10:00', '10:20', 2, 10, 99, 'bg_b_idor', 'stn-b');
        INSERT INTO payments (id, booking_group_id, booking_id, amount_paise, payment_mode, payment_state)
        VALUES ('pay_b_null', 'bg_b_idor', NULL, 250000, 'CASH', 'PENDING_VERIFICATION'),
               ('pay_b_linked', 'bg_b_idor', '204', 250000, 'CASH', 'PENDING_VERIFICATION'),
               ('pay_a_linked', 'bg_other_a', '203', 50000, 'CASH', 'PENDING_VERIFICATION');
      `);

      const env = makeEnv(db);
      const opVerifyToken = await createStaffSessionToken('op-a-verify@hsr.test', 'RECEPTIONIST', env);
      const opNoVerifyToken = await createStaffSessionToken('op-a-noverify@hsr.test', 'RECEPTIONIST', env);
      const ownerNoVerifyToken = await createStaffSessionToken('owner-noverify@hsr.test', 'OWNER', env);

      const makeHeaders = (tok: string) => ({
        cookie: `${SESSION_COOKIE_NAME}=${tok}`,
        origin: 'https://hsr.example',
        'content-type': 'application/json',
      });

      // 1a. Cross-tenant paymentId IDOR (booking_id = NULL) with Station A bookingId -> 403 & DB untouched
      const idorNullRes = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: makeHeaders(opVerifyToken),
          body: JSON.stringify({ paymentId: 'pay_b_null', bookingId: '201', markAsVerified: true }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(idorNullRes.status).toBe(403);
      expect(((await idorNullRes.json()) as any).error?.code).toBe('STATION_FORBIDDEN');

      // 1b. Cross-tenant paymentId IDOR (booking_id != NULL) with Station A bookingCode -> 403 & DB untouched
      const idorCodeRes = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: makeHeaders(opVerifyToken),
          body: JSON.stringify({ paymentId: 'pay_b_linked', bookingCode: 'HSR-A-201', markAsVerified: true }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(idorCodeRes.status).toBe(403);
      expect(((await idorCodeRes.json()) as any).error?.code).toBe('STATION_FORBIDDEN');

      const untouchedB = await db
        .prepare("SELECT payment_state FROM payments WHERE id IN ('pay_b_null', 'pay_b_linked')")
        .all<{ payment_state: string }>();
      expect(untouchedB.results.every((r) => r.payment_state === 'PENDING_VERIFICATION')).toBe(true);

      // 2. Own-station paymentId reference mismatch -> 400 PAYMENT_REFERENCE_MISMATCH
      const mismatchGroupRes = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: makeHeaders(opVerifyToken),
          body: JSON.stringify({ paymentId: 'pay_a_linked', bookingGroupId: 'bg_multi_a', markAsVerified: false }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(mismatchGroupRes.status).toBe(400);
      expect(((await mismatchGroupRes.json()) as any).error?.code).toBe('PAYMENT_REFERENCE_MISMATCH');

      const mismatchCodeRes = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: makeHeaders(opVerifyToken),
          body: JSON.stringify({ paymentId: 'pay_a_linked', bookingCode: 'HSR-A-201', markAsVerified: false }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(mismatchCodeRes.status).toBe(400);
      expect(((await mismatchCodeRes.json()) as any).error?.code).toBe('PAYMENT_REFERENCE_MISMATCH');

      // 3. RECEPTIONIST with can_verify_payments=0 -> 403 on markAsVerified=true, 200 on false; OWNER with 0 -> 200
      const recepBlocked = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: makeHeaders(opNoVerifyToken),
          body: JSON.stringify({ bookingGroupId: 'bg_other_a', amountPaise: 50000, paymentMode: 'CASH', markAsVerified: true }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(recepBlocked.status).toBe(403);

      const recepUnverifiedOk = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: makeHeaders(opNoVerifyToken),
          body: JSON.stringify({ bookingGroupId: 'bg_other_a', amountPaise: 50000, paymentMode: 'CASH', markAsVerified: false }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(recepUnverifiedOk.status).toBe(200);

      const ownerBypassOk = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: makeHeaders(ownerNoVerifyToken),
          body: JSON.stringify({ paymentId: 'pay_a_linked', markAsVerified: true }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(ownerBypassOk.status).toBe(200);

      // 4. Multi-vehicle booking_group full payment -> PAID across all bookings, GET returns 1 row per payment
      const multiPayRes = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: makeHeaders(opVerifyToken),
          body: JSON.stringify({
            bookingGroupId: 'bg_multi_a',
            amountPaise: 500000,
            paymentMode: 'UPI_QR',
            utrOrReference: '554433221100',
            markAsVerified: true,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(multiPayRes.status).toBe(200);
      const multiPayJson = ((await multiPayRes.json()) as any).data;
      expect(multiPayJson.groupPaymentStatus).toBe('PAID');

      const multiBookings = (
        await db
          .prepare("SELECT id, amount_paid_paise, payment_state, reservation_state FROM bookings WHERE booking_group_id = 'bg_multi_a' ORDER BY id ASC")
          .all<any>()
      ).results;
      expect(multiBookings).toHaveLength(2);
      expect(multiBookings.every((b) => b.amount_paid_paise === 250000 && b.payment_state === 'PAID_AT_COUNTER' && b.reservation_state === 'CONFIRMED')).toBe(true);

      const listRes = await staffPaymentsGet({
        request: new Request('https://hsr.example/api/staff/payments/', { headers: makeHeaders(opVerifyToken) }),
        locals: { runtime: { env } },
      } as any);
      expect(listRes.status).toBe(200);
      const listJson = ((await listRes.json()) as any).data;
      const matchingMultiRows = listJson.payments.filter((p: any) => p.id === multiPayJson.paymentId);
      expect(matchingMultiRows).toHaveLength(1);
    });

    it('round-trips Hindi / non-ASCII Unicode customer and staff session tokens cleanly', async () => {
      const env = makeEnv(db);
      const challengeId = 'chl_hindi_test_01';
      const otpCode = '654321';
      const codeHash = await hashSha256(otpCode);
      await db
        .prepare(
          `INSERT INTO auth_challenges (id, target_channel, identifier, code_hash, expires_at)
           VALUES (?, 'SMS_OTP', '+919876543211', ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+10 minutes'))`
        )
        .bind(challengeId, codeHash)
        .run();

      const verifyRes = await verifyChallengePost({
        request: new Request('https://hsr.example/api/auth/customer/verify-challenge/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({
            challengeId,
            codeOrToken: otpCode,
            createNewPartyName: 'राम कुमार',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(verifyRes.status).toBe(200);
      const verifyJson = ((await verifyRes.json()) as any).data;
      expect(verifyJson.session.fullName).toBe('राम कुमार');

      const setCookie = verifyRes.headers.get('set-cookie') || '';
      const cookieMatch = setCookie.match(new RegExp(`${CUSTOMER_SESSION_COOKIE_NAME}=([^;]+)`));
      expect(cookieMatch).not.toBeNull();
      const verifiedPayload = await verifyCustomerSessionToken(cookieMatch![1], env);
      expect(verifiedPayload?.fullName).toBe('राम कुमार');

      // Direct helper + ASCII compatibility + non-ASCII staff token round-trip
      const asciiTok = await createCustomerSessionToken(
        { partyId: verifyJson.session.partyId, fullName: 'Deepak Ola', phoneE164: '+919876543211' },
        env
      );
      expect((await verifyCustomerSessionToken(asciiTok, env))?.fullName).toBe('Deepak Ola');

      const staffUnicodeTok = await createStaffSessionToken('राम@hsr.test', 'OWNER', env);
      const staffVerified = await verifyStaffSessionToken(staffUnicodeTok, env);
      expect(staffVerified?.email).toBe('राम@hsr.test');
      expect(staffVerified?.role).toBe('OWNER');
    });

    it('accepts role-skewed staff_users rows on login and keeps role & staff_role synchronized in UPDATE_STAFF_PREFERENCES', async () => {
      const pwHash = await hashStaffPassword('SkewPass#2026');
      await db
        .prepare(
          `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
           VALUES ('stn-sync', 'Sync Station', 'Rewari', 'Rewari', 'NH-48', 'PARTNER_ACTIVE')`
        )
        .run();
      await db
        .prepare(
          `INSERT INTO staff_users (email, username_or_email, full_name, role, staff_role, password_hash, default_station_id, can_access_all_stations, is_active)
           VALUES ('role-skew@hsr.test', 'role-skew', 'Skew Staff', 'OWNER', 'TECHNICIAN', ?, 'hsr-primary', 1, 1),
                  ('sync-admin@hsr.test', 'sync-admin', 'Sync Admin', 'OWNER', 'ADMIN_OWNER', ?, 'hsr-primary', 1, 1),
                  ('sync-user@hsr.test', 'sync-user', 'Sync User', 'RECEPTIONIST', 'RECEPTIONIST', ?, NULL, 0, 1)`
        )
        .bind(pwHash, pwHash, pwHash)
        .run();

      const env = makeEnv(db);
      const loginRes = await staffLoginPost({
        request: new Request('https://hsr.example/api/auth/staff/login/', {
          method: 'POST',
          headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
          body: JSON.stringify({ usernameOrEmail: 'role-skew@hsr.test', password: 'SkewPass#2026' }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(loginRes.status).toBe(200);
      const cookieHeader = loginRes.headers.get('set-cookie') || '';
      const cookieMatch = cookieHeader.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
      expect(cookieMatch).not.toBeNull();

      const ctx = await getStaffContext(
        new Request('https://hsr.example/api/staff/search/', {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieMatch![1]}` },
        }),
        env
      );
      expect(ctx).not.toBeNull();
      expect(ctx!.role).toBe('OWNER');
      expect(ctx!.staffRole).toBe('TECHNICIAN');

      // UPDATE_STAFF_PREFERENCES promotes RECEPTIONIST -> ADMIN_OWNER and syncs role='OWNER'
      const adminToken = await createStaffSessionToken('sync-admin@hsr.test', 'OWNER', env);
      const promoteRes = await adminStationsPatch({
        request: new Request('https://hsr.example/api/admin/stations/', {
          method: 'PATCH',
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
            origin: 'https://hsr.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            action: 'UPDATE_STAFF_PREFERENCES',
            staffEmailOrPhone: 'sync-user@hsr.test',
            unifiedStaffRole: 'ADMIN_OWNER',
            defaultStationId: 'stn-sync',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(promoteRes.status).toBe(200);

      const promotedUser = await db
        .prepare("SELECT role, staff_role FROM staff_users WHERE email = 'sync-user@hsr.test'")
        .first<{ role: string; staff_role: string }>();
      expect(promotedUser).toEqual({ role: 'OWNER', staff_role: 'ADMIN_OWNER' });

      const promotedAccess = await db
        .prepare("SELECT role FROM station_staff_access WHERE station_id = 'stn-sync' AND user_identifier = 'sync-user@hsr.test'")
        .first<{ role: string }>();
      expect(promotedAccess?.role).toBe('SUPER_ADMIN');

      // Demoting via unifiedStaffRole='TECHNICIAN' syncs role='RECEPTIONIST' and updates station_staff_access.role
      const demoteRes = await adminStationsPatch({
        request: new Request('https://hsr.example/api/admin/stations/', {
          method: 'PATCH',
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
            origin: 'https://hsr.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            action: 'UPDATE_STAFF_PREFERENCES',
            staffEmailOrPhone: 'sync-user@hsr.test',
            unifiedStaffRole: 'TECHNICIAN',
            defaultStationId: 'stn-sync',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(demoteRes.status).toBe(200);

      const demotedUser = await db
        .prepare("SELECT role, staff_role FROM staff_users WHERE email = 'sync-user@hsr.test'")
        .first<{ role: string; staff_role: string }>();
      expect(demotedUser).toEqual({ role: 'RECEPTIONIST', staff_role: 'TECHNICIAN' });

      const demotedAccess = await db
        .prepare("SELECT role FROM station_staff_access WHERE station_id = 'stn-sync' AND user_identifier = 'sync-user@hsr.test'")
        .first<{ role: string }>();
      expect(demotedAccess?.role).toBe('STATION_OPERATOR');
    });

    it('returns 400 INVALID_BASE64 on malformed base64, sets .png/.jpg/.webp r2Key for NECK_MARKING_PHOTO, and guards unbound EVIDENCE_BUCKET on fileBase64', async () => {
      await db
        .prepare(
          `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
           VALUES ('stn-r2', 'R2 Station', 'Rewari', 'Rewari', 'NH-48', 'PARTNER_ACTIVE')`
        )
        .run();
      await db
        .prepare(
          `INSERT INTO staff_users (email, role, staff_role, default_station_id, can_access_all_stations, is_active)
           VALUES ('r2-staff@hsr.test', 'RECEPTIONIST', 'RECEPTIONIST', 'stn-r2', 0, 1)`
        )
        .run();
      await db
        .prepare(
          `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
           VALUES ('stn-r2', 'r2-staff@hsr.test', 'STATION_OPERATOR', 1)`
        )
        .run();
      await db.exec(`
        INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
        VALUES (1, 1, '09:00', '17:00', 10, 60, 99);
        INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
        VALUES (9921, 99, '11:00 AM', '11:00 AM', '11:00', '11:20', 2, 1, 20);
        INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
        VALUES (9921, '2026-12-03', 1, 9921, 99, '11:00 AM', '11:00 AM', '11:00', '11:20', 2, 10, 0, 20, 1);
        INSERT INTO customers (id, name, mobile_e164) VALUES (301, 'Cust R2', '+919800000301');
        INSERT INTO vehicles (id, registration_normalized, registration_display, normalized_reg_no, display_reg_no)
        VALUES (301, 'HR26R201', 'HR-26-R2-01', 'HR26R201', 'HR-26-R2-01');
        INSERT INTO bookings (
          id, booking_code, status_token_hash, source, reservation_state, payment_state, service_date, slot_snapshot_id,
          customer_id, vehicle_id, category_id, category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot, total_price_paise_snapshot,
          advance_paise_snapshot, balance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot, config_version_snapshot,
          station_id
        ) VALUES (
          301, 'HSR-R2-301', 'tok_301', 'WEB', 'CONFIRMED', 'ADVANCE_VERIFIED', '2026-12-03', 9921,
          301, 301, 4, 'Car', 'Car', 1, 250000, 0, 0, 250000, 50000, 200000, '11:00 AM', '11:00 AM', '11:00', '11:20', 2, 10, 99, 'stn-r2'
        );
      `);

      const r2 = makeMockR2Bucket();
      const envWithR2 = makeEnv(db, { EVIDENCE_BUCKET: r2 });
      const envNoR2 = makeEnv(db);
      const token = await createStaffSessionToken('r2-staff@hsr.test', 'RECEPTIONIST', envWithR2);
      const headers = {
        cookie: `${SESSION_COOKIE_NAME}=${token}`,
        origin: 'https://hsr.example',
        'content-type': 'application/json',
      };

      // Malformed base64 on certificates/upload -> 400 INVALID_BASE64
      for (const badB64 of ['not-base64!!!', 'data:application/pdf;base64,']) {
        const res = await staffCertUploadPost({
          request: new Request('https://hsr.example/api/staff/certificates/upload/', {
            method: 'POST',
            headers,
            body: JSON.stringify({ bookingId: '301', pesoCertificateNumber: 'PESO-BAD', fileBase64: badB64 }),
          }),
          locals: { runtime: { env: envWithR2 } },
        } as any);
        expect(res.status).toBe(400);
        expect(((await res.json()) as any).error?.code).toBe('INVALID_BASE64');
      }

      // Malformed base64 on testing/readings -> 400 INVALID_BASE64
      for (const badB64 of ['not-base64!!!', 'data:image/png;base64,']) {
        const res = await staffReadingsPost({
          request: new Request('https://hsr.example/api/staff/testing/readings/', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              bookingId: '301',
              serialNumber: 'SER-R2-1',
              manufacturer: 'EKC',
              visualCheck: 'SATISFACTORY',
              threadCheck: 'SATISFACTORY',
              internalCheck: 'SATISFACTORY',
              valveCheck: 'SATISFACTORY',
              originalTareWeightKg: 62.5,
              observedWeightKg: 62.0,
              minWallThicknessMm: 3.4,
              maxWallThicknessMm: 3.7,
              totalExpansionCc: 380,
              permanentExpansionCc: 12,
              neckMarkingPhotoBase64: badB64,
            }),
          }),
          locals: { runtime: { env: envWithR2 } },
        } as any);
        expect(res.status).toBe(400);
        expect(((await res.json()) as any).error?.code).toBe('INVALID_BASE64');
      }

      // NECK_MARKING_PHOTO PNG upload -> r2ObjectKey & file_name end in .png
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
      const pngUpload = await staffCertUploadPost({
        request: new Request('https://hsr.example/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: '301',
            pesoCertificateNumber: 'PESO-IMG-01',
            docType: 'NECK_MARKING_PHOTO',
            fileBase64: Buffer.from(pngBytes).toString('base64'),
          }),
        }),
        locals: { runtime: { env: envWithR2 } },
      } as any);
      expect(pngUpload.status).toBe(200);
      const pngJson = ((await pngUpload.json()) as any).data;
      expect(pngJson.r2ObjectKey.endsWith('.png')).toBe(true);
      const pngDoc = await db
        .prepare('SELECT file_name, mime_type, r2_object_key FROM documents WHERE id = ?')
        .bind(pngJson.documentId)
        .first<any>();
      expect(pngDoc.file_name.endsWith('.png')).toBe(true);
      expect(pngDoc.mime_type).toBe('image/png');
      expect(pngDoc.r2_object_key.endsWith('.png')).toBe(true);

      // Record a valid PASS reading for booking 301 so PESO_CERTIFICATE_PDF reaches the R2 guard
      await db.exec(`
        INSERT INTO cylinders (id, vehicle_id, serial_number, manufacturer, current_status)
        VALUES ('cyl_r2_301', '301', 'SER-R2-PASS', 'EKC', 'ACTIVE');
        INSERT INTO cylinder_test_records (
          id, booking_id, cylinder_id, tested_by_staff_id, visual_check, thread_check, internal_check, valve_check,
          observed_weight_kg, weight_loss_pct, min_wall_thickness_mm, max_wall_thickness_mm, base_thickness_mm,
          applied_test_pressure_bar, total_expansion_cc, permanent_expansion_cc, permanent_expansion_pct, test_outcome
        ) VALUES (
          'ctr_r2_301', '301', 'cyl_r2_301', 'r2-staff@hsr.test', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY', 'SATISFACTORY',
          50.0, 0.5, 3.5, 3.6, 3.5, 300.0, 100.0, 1.0, 1.0, 'PASS'
        );
      `);

      // Unbound EVIDENCE_BUCKET with fileBase64 -> 503 R2_UNAVAILABLE & 0 documents inserted
      const beforeDocs = await db
        .prepare("SELECT COUNT(*) AS cnt FROM documents WHERE booking_id = '301'")
        .first<{ cnt: number }>();
      const validPdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
      const noR2BinaryRes = await staffCertUploadPost({
        request: new Request('https://hsr.example/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: '301',
            pesoCertificateNumber: 'PESO-NOR2-BIN',
            fileBase64: validPdfBytes.toString('base64'),
          }),
        }),
        locals: { runtime: { env: envNoR2 } },
      } as any);
      expect(noR2BinaryRes.status).toBe(503);
      expect(((await noR2BinaryRes.json()) as any).error?.code).toBe('R2_UNAVAILABLE');

      const afterFailedDocs = await db
        .prepare("SELECT COUNT(*) AS cnt FROM documents WHERE booking_id = '301'")
        .first<{ cnt: number }>();
      expect(afterFailedDocs?.cnt).toBe(beforeDocs?.cnt);

      // Unbound EVIDENCE_BUCKET with metadata-only JSON -> 200
      const noR2MetaRes = await staffCertUploadPost({
        request: new Request('https://hsr.example/api/staff/certificates/upload/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            bookingId: '301',
            pesoCertificateNumber: 'PESO-NOR2-META',
          }),
        }),
        locals: { runtime: { env: envNoR2 } },
      } as any);
      expect(noR2MetaRes.status).toBe(200);
    });
  });
});
