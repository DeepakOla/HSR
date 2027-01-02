import fs from 'node:fs/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  env: {},
}));

import {
  createStaffSessionToken,
  getStaffContext,
  hashStaffPassword,
  requireOwnerOnly,
  SESSION_COOKIE_NAME,
  verifyStaffPassword,
} from '../src/lib/auth';
import { todayInIndia } from '../src/lib/expiry';
import { sha256 } from '../src/lib/utils';
import { onRequest as middlewareOnRequest } from '../src/middleware';
import { POST as manualBookingsPost } from '../src/pages/api/admin/manual-bookings';
import { POST as staffCertUploadPost } from '../src/pages/api/staff/certificates/upload';
import { POST as staffReadingsPost } from '../src/pages/api/staff/testing/readings';
import { POST as staffPaymentsPost } from '../src/pages/api/staff/payments';
import { GET as adminConciergeGet, POST as adminConciergePost } from '../src/pages/api/admin/concierge';
import { GET as adminDocumentsGet } from '../src/pages/api/admin/documents';
import {
  GET as adminStationsGet,
  PATCH as adminStationsPatch,
  POST as adminStationsPost,
} from '../src/pages/api/admin/stations';
import { POST as claimInvitePost } from '../src/pages/api/partner/claim-invite';
import { GET as partnerScheduleGet, POST as partnerSchedulePost } from '../src/pages/api/partner/schedule';
import { DELETE as reserveSlotDelete, GET as reserveSlotGet, POST as reserveSlotPost } from '../src/pages/api/booking/reserve-slot';
import { POST as submitEvidencePost } from '../src/pages/api/booking/submit-evidence';
import { POST as uploadEvidencePost } from '../src/pages/api/booking/upload-evidence';
import { GET as statusGet } from '../src/pages/api/status/[bookingCode]';
import { expirePendingStationSlots } from '../src/lib/cron-multiplexer';
import { createMockD1, type MockD1Database } from './helpers/d1-mock';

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
    SESSION_SECRET: 'phase4_test_secret_hsr_2026',
    ACCESS_TEAM_DOMAIN: 'hsr-test.cloudflareaccess.com',
    ACCESS_AUDIENCE: 'test-aud-phase4',
    ...extra,
  } as unknown as Env;
}

function futureWeekdayIso(daysAhead = 2): string {
  const dt = new Date();
  dt.setUTCDate(dt.getUTCDate() + daysAhead);
  while (dt.getUTCDay() === 0 || dt.getUTCDay() === 6) {
    dt.setUTCDate(dt.getUTCDate() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

function pastWeekdayIso(daysAgo = 3): string {
  const dt = new Date(`${todayInIndia()}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - daysAgo);
  while (dt.getUTCDay() === 0 || dt.getUTCDay() === 6) {
    dt.setUTCDate(dt.getUTCDate() - 1);
  }
  return dt.toISOString().slice(0, 10);
}

function postPublicReservation(env: Env, body: Record<string, unknown>, ip: string) {
  return reserveSlotPost({
    request: new Request('https://hsr.example/api/booking/reserve-slot/', {
      method: 'POST',
      headers: {
        origin: 'https://hsr.example',
        'content-type': 'application/json',
        'cf-connecting-ip': ip,
      },
      body: JSON.stringify({ customerName: 'Test Owner', customerMobile: '9811223344', ...body }),
    }),
    locals: { runtime: { env } },
  } as any);
}

describe('Phase 4: Partner Login, Invite Claim, HSR_PHONE Intake & Security Scoping', () => {
  let db: MockD1Database;
  let env: Env;

  beforeEach(async () => {
    db = createMockD1({ applyMigrations: true });
    env = makeEnv(db);

    await db
      .prepare("UPDATE business_settings SET vpa_id = 'hsr@upi', vpa_payee_name = 'HSR Green Energy' WHERE id = 1")
      .run();

    await db
      .prepare(
        `INSERT INTO stations (
          id, name, legal_entity_name, peso_license_no, peso_valid_until,
          state, district, city_or_hub, address_line,
          supports_cars, supports_heavy_trucks_buses,
          car_station_tariff_inr, truck_station_tariff_per_cyl_inr,
          default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
          price_visibility,
          onboarding_status, booking_consent, peso_verified
        ) VALUES
          ('stn-alpha', 'Alpha Hydrotest', 'Alpha Energy Pvt Ltd', 'A/G/NC/HN/GCT/901', '2028-12-31',
           'Haryana', 'Rewari', 'Dharuhera', 'NH-48 Sector 4', 1, 1, 1800, 900, 199, 499, 'CONFIRMED', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 1),
          ('stn-beta', 'Beta Hydrotest', 'Beta Fuels Pvt Ltd', 'A/G/NC/HN/GCT/902', '2028-12-31',
           'Haryana', 'Gurugram', 'Manesar', 'IMT Chowk', 1, 0, 1700, NULL, 199, 499, 'CONFIRMED', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 1)`
      )
      .run();

    for (const dow of [1, 2, 3, 4, 5]) {
      await db
        .prepare(
          `INSERT INTO station_weekday_quotas (
            station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
            vehicle_class, max_vehicles, max_cylinders, is_enabled
          ) VALUES (?, ?, 'AM_1100_CAR', '11:00', '13:30', 'CAR', 2, 4, 1)`
        )
        .bind('stn-alpha', dow)
        .run();
    }

    const ownerHash = await hashStaffPassword('OwnerPass#2026');
    const recepHash = await hashStaffPassword('RecepPass#2026');
    await db
      .prepare(
        `INSERT INTO staff_users (
          email, username_or_email, full_name, role, staff_role, account_scope,
          password_hash, default_station_id, can_access_all_stations, is_active
        ) VALUES
          ('owner@hsr.test', 'owner@hsr.test', 'HSR Owner', 'OWNER', 'ADMIN_OWNER', 'INTERNAL', ?, 'hsr-primary', 1, 1),
          ('desk@hsr.test', 'desk@hsr.test', 'HSR Desk', 'RECEPTIONIST', 'RECEPTIONIST', 'INTERNAL', ?, 'hsr-primary', 1, 1)`
      )
      .bind(ownerHash, recepHash)
      .run();
  });

  it('applies migration 0022 columns, indexes, and intake_channel CHECK cleanly', async () => {
    const dirCols = (await db.prepare('PRAGMA table_info(directory_stations)').all<{ name: string }>()).results.map(
      (c) => c.name
    );
    expect(dirCols).toContain('state');
    expect(dirCols).toContain('district');

    const sbCols = (await db.prepare('PRAGMA table_info(station_bookings)').all<{ name: string }>()).results.map(
      (c) => c.name
    );
    expect(sbCols).toContain('intake_channel');

    const indexes = (
      await db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all<{ name: string }>()
    ).results.map((r) => r.name);
    expect(indexes).toContain('idx_directory_stations_state_district');
    expect(indexes).toContain('idx_stations_state_district_city');
  });

  it('redirects /directory to /stations/, keeps checker/guide anchors, exempts /partner/invite/, and sets /login/?role=partner', async () => {
    const makeCtx = (urlStr: string, cookie?: string) => ({
      url: new URL(urlStr),
      request: new Request(urlStr, {
        headers: { accept: 'text/html', ...(cookie ? { cookie } : {}) },
      }),
      locals: { runtime: { env } },
      cookies: { get: () => undefined, set: () => {} },
      redirect: (loc: string, status = 302) => new Response(null, { status, headers: { Location: loc } }),
    });

    const dirRes = (await middlewareOnRequest(
      makeCtx('https://hsr.example/directory/') as any,
      async () => new Response('ok')
    )) as Response;
    expect(dirRes.status).toBe(301);
    expect(dirRes.headers.get('Location')).toBe('/stations/');

    const checkerRes = (await middlewareOnRequest(
      makeCtx('https://hsr.example/tools/cng-expiry-checker/') as any,
      async () => new Response('ok')
    )) as Response;
    expect(checkerRes.headers.get('Location')).toBe('/cng/cylinder-test/?action=check-due-date#retest-checker');

    const guideRes = (await middlewareOnRequest(
      makeCtx('https://hsr.example/website-guide/') as any,
      async () => new Response('ok')
    )) as Response;
    expect(guideRes.headers.get('Location')).toBe('/cng/cylinder-test/#guide-steps');

    // Unauthenticated /partner/ redirects to role=partner
    const partnerRes = (await middlewareOnRequest(
      makeCtx('https://hsr.example/partner/') as any,
      async () => new Response('ok')
    )) as Response;
    expect(partnerRes.status).toBe(302);
    expect(partnerRes.headers.get('Location')).toBe('/login/?role=partner&redirect=%2Fpartner%2F');

    // Unauthenticated /partner/invite/ is exempted so invited owners can claim accounts
    const inviteRes = (await middlewareOnRequest(
      makeCtx('https://hsr.example/partner/invite/?token=abc123') as any,
      async () => new Response('invite-page-ok', { status: 200 })
    )) as Response;
    expect(inviteRes.status).toBe(200);
    expect(await inviteRes.text()).toBe('invite-page-ok');

    // Login page supports partner role on SSR & preserves role=partner in JS
    const loginSource = await fs.readFile('src/pages/login/index.astro', 'utf8');
    expect(loginSource).toContain("['customer', 'partner', 'staff', 'admin']");
    expect(loginSource).toContain("initialRole === 'partner' ? 'Partner Station Sign-In'");
    expect(loginSource).toContain("url.searchParams.set('role', normalizedRole)");
  });

  it('blocks account_scope = PARTNER with HTTP 403 on /admin/* and /api/admin/*', async () => {
    await db
      .prepare(
        `INSERT INTO staff_users (
          email, role, staff_role, account_scope, default_station_id, can_access_all_stations, is_active
        ) VALUES ('partner-a@alpha.in', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', 'stn-alpha', 0, 1)`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
         VALUES ('stn-alpha', 'partner-a@alpha.in', 'STATION_OWNER', 1)`
      )
      .run();

    const partnerTok = await createStaffSessionToken('partner-a@alpha.in', 'RECEPTIONIST', env);
    const partnerCookie = `${SESSION_COOKIE_NAME}=${partnerTok}`;

    // 1. Middleware blocks /admin/* pages for PARTNER scope with 403
    for (const adminPath of ['/admin/', '/admin/stations/', '/admin/reception/']) {
      const res = (await middlewareOnRequest(
        {
          url: new URL(`https://hsr.example${adminPath}`),
          request: new Request(`https://hsr.example${adminPath}`, {
            headers: { accept: 'text/html', cookie: partnerCookie },
          }),
          locals: { runtime: { env } },
          cookies: { get: () => undefined, set: () => {} },
          redirect: (loc: string, status = 302) => new Response(null, { status, headers: { Location: loc } }),
        } as any,
        async () => new Response('ok')
      )) as Response;
      expect(res.status).toBe(403);
    }

    // 2. /api/admin/* endpoints return 403 for PARTNER scope
    const headers = {
      cookie: partnerCookie,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    const stGet = await adminStationsGet({
      request: new Request('https://hsr.example/api/admin/stations/', { headers }),
      locals: { runtime: { env } },
    } as any);
    expect(stGet.status).toBe(403);

    const stPost = await adminStationsPost({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(stPost.status).toBe(403);

    const stPatch = await adminStationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ action: 'GENERATE_INVITE', stationId: 'stn-alpha' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(stPatch.status).toBe(403);

    const mbPost = await manualBookingsPost({
      request: new Request('https://hsr.example/api/admin/manual-bookings/', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'STATION_INTAKE',
          stationId: 'stn-alpha',
          slotDate: futureWeekdayIso(2),
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26DQ1234',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Blocked Partner',
          customerMobile: '9876543210',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(mbPost.status).toBe(403);

    const ownerOnlyRes = await requireOwnerOnly(
      new Request('https://hsr.example/api/admin/controls/', { headers }),
      env
    );
    expect(ownerOnlyRes.ok).toBe(false);
    if (!ownerOnlyRes.ok) expect(ownerOnlyRes.response.status).toBe(403);

    const concGet = await adminConciergeGet({
      request: new Request('https://hsr.example/api/admin/concierge/', { headers }),
      url: new URL('https://hsr.example/api/admin/concierge/'),
      locals: { runtime: { env } },
    } as any);
    expect(concGet.status).toBe(403);

    const concPost = await adminConciergePost({
      request: new Request('https://hsr.example/api/admin/concierge/', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(concPost.status).toBe(403);

    const docsGet = await adminDocumentsGet({
      request: new Request('https://hsr.example/api/admin/documents/?bookingId=1', { headers }),
      url: new URL('https://hsr.example/api/admin/documents/?bookingId=1'),
      locals: { runtime: { env } },
    } as any);
    expect(docsGet.status).toBe(403);
  });

  it('generates SHA-256 hashed invites, enforces atomic one-time claim, and scopes partner to own station only', async () => {
    const ownerTok = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const ownerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${ownerTok}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    // 1. Generate first invite
    const gen1Res = await adminStationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({ action: 'GENERATE_INVITE', stationId: 'stn-alpha' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(gen1Res.status).toBe(200);
    const gen1Json = ((await gen1Res.json()) as any).data;
    const token1 = new URL(gen1Json.inviteUrl).searchParams.get('token')!;
    expect(token1).toBeTruthy();

    const row1 = await db
      .prepare('SELECT invite_token_hash, invite_token_expires_at, invite_claimed_at FROM stations WHERE id = ?')
      .bind('stn-alpha')
      .first<any>();
    expect(row1.invite_token_hash).toBe(sha256(token1));
    expect(row1.invite_claimed_at).toBeNull();

    // 2. Regenerate invite -> overwrites previous hash so token1 is invalidated
    const gen2Res = await adminStationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({ action: 'GENERATE_INVITE', stationId: 'stn-alpha' }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(gen2Res.status).toBe(200);
    const gen2Json = ((await gen2Res.json()) as any).data;
    const token2 = new URL(gen2Json.inviteUrl).searchParams.get('token')!;
    expect(token2).not.toBe(token1);

    const oldTokenClaim = await claimInvitePost({
      request: new Request('https://hsr.example/api/partner/claim-invite/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
        body: JSON.stringify({
          token: token1,
          email: 'new-owner@alpha.in',
          password: 'PartnerPass#2026',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(oldTokenClaim.status).toBe(400);

    // 3. Rejects password < 8 characters
    const weakPwRes = await claimInvitePost({
      request: new Request('https://hsr.example/api/partner/claim-invite/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
        body: JSON.stringify({
          token: token2,
          email: 'new-owner@alpha.in',
          password: 'short7',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(weakPwRes.status).toBe(400);

    // 4. Rejects expired invite token
    await db
      .prepare("UPDATE stations SET invite_token_expires_at = datetime('now', '-1 day') WHERE id = 'stn-alpha'")
      .run();
    const expiredClaim = await claimInvitePost({
      request: new Request('https://hsr.example/api/partner/claim-invite/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
        body: JSON.stringify({
          token: token2,
          email: 'new-owner@alpha.in',
          password: 'PartnerPass#2026',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(expiredClaim.status).toBe(400);
    expect(((await expiredClaim.json()) as any).error?.code).toBe('INVITE_EXPIRED');

    // Restore valid expiry and block internal OWNER email hijacking
    await db
      .prepare("UPDATE stations SET invite_token_expires_at = datetime('now', '+7 days') WHERE id = 'stn-alpha'")
      .run();
    const internalEmailClaim = await claimInvitePost({
      request: new Request('https://hsr.example/api/partner/claim-invite/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
        body: JSON.stringify({
          token: token2,
          email: 'owner@hsr.test',
          password: 'PartnerPass#2026',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(internalEmailClaim.status).toBe(409);

    // 5. Valid one-time claim succeeds, creates PARTNER staff_user + STATION_OWNER access, returns session cookie
    const okClaim = await claimInvitePost({
      request: new Request('https://hsr.example/api/partner/claim-invite/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
        body: JSON.stringify({
          token: token2,
          email: 'alpha-owner@alpha.in',
          fullName: 'Alpha Station Owner',
          phone: '9811223344',
          password: 'PartnerPass#2026',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(okClaim.status).toBe(200);
    const claimJson = ((await okClaim.json()) as any).data;
    expect(claimJson.stationId).toBe('stn-alpha');
    expect(claimJson.accountScope).toBe('PARTNER');

    const setCookie = okClaim.headers.get('set-cookie') || '';
    const cookieMatch = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    expect(cookieMatch).not.toBeNull();

    const claimedStaff = await db
      .prepare(
        "SELECT role, staff_role, account_scope, password_hash, default_station_id, can_access_all_stations FROM staff_users WHERE email = 'alpha-owner@alpha.in'"
      )
      .first<any>();
    expect(claimedStaff.role).toBe('RECEPTIONIST');
    expect(claimedStaff.account_scope).toBe('PARTNER');
    expect(claimedStaff.default_station_id).toBe('stn-alpha');
    expect(claimedStaff.can_access_all_stations).toBe(0);
    expect(claimedStaff.password_hash.startsWith('pbkdf2_sha256$')).toBe(true);
    expect(await verifyStaffPassword('PartnerPass#2026', claimedStaff.password_hash)).toBe(true);

    const accessRows = (
      await db
        .prepare("SELECT station_id, role, is_active FROM station_staff_access WHERE user_identifier = 'alpha-owner@alpha.in'")
        .all<any>()
    ).results;
    expect(accessRows).toEqual([{ station_id: 'stn-alpha', role: 'STATION_OWNER', is_active: 1 }]);

    // 6. Replay of the same invite token fails atomically (409)
    const replayClaim = await claimInvitePost({
      request: new Request('https://hsr.example/api/partner/claim-invite/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
        body: JSON.stringify({
          token: token2,
          email: 'attacker@evil.in',
          password: 'AttackerPass#999',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(replayClaim.status).toBe(409);
    expect(((await replayClaim.json()) as any).error?.code).toBe('INVITE_ALREADY_CLAIMED');

    // 7. Claimed partner can access stn-alpha schedule (200) but gets 403 on stn-beta
    const partnerCookie = `${SESSION_COOKIE_NAME}=${cookieMatch![1]}`;
    const staffCtx = await getStaffContext(
      new Request('https://hsr.example/api/partner/schedule/', { headers: { cookie: partnerCookie } }),
      env
    );
    expect(staffCtx?.accountScope).toBe('PARTNER');
    expect(staffCtx?.allowedStationIds).toEqual(['stn-alpha']);

    const ownSchedule = await partnerScheduleGet({
      request: new Request('https://hsr.example/api/partner/schedule/?stationId=stn-alpha', {
        headers: { cookie: partnerCookie },
      }),
      url: new URL('https://hsr.example/api/partner/schedule/?stationId=stn-alpha'),
      locals: { runtime: { env } },
    } as any);
    expect(ownSchedule.status).toBe(200);

    const otherSchedule = await partnerScheduleGet({
      request: new Request('https://hsr.example/api/partner/schedule/?stationId=stn-beta', {
        headers: { cookie: partnerCookie },
      }),
      url: new URL('https://hsr.example/api/partner/schedule/?stationId=stn-beta'),
      locals: { runtime: { env } },
    } as any);
    expect(otherSchedule.status).toBe(403);
  });

  it('handles HSR_PHONE intake, 7-day arrival summary, Partner Accept, and atomic Partner Decline without double-decrement', async () => {
    await db
      .prepare(
        `UPDATE stations
         SET booking_capacity_mode = 'MANUAL_APPROVAL'
         WHERE id = 'stn-alpha'`
      )
      .run();
    await db
      .prepare('UPDATE platform_settings SET partner_approval_timeout_minutes = 30 WHERE id = 1')
      .run();
    await db
      .prepare(
        `INSERT INTO staff_users (
          email, role, staff_role, account_scope, default_station_id, can_access_all_stations, is_active
        ) VALUES ('partner-ops@alpha.in', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', 'stn-alpha', 0, 1)`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
         VALUES ('stn-alpha', 'partner-ops@alpha.in', 'STATION_OWNER', 1)`
      )
      .run();

    const deskTok = await createStaffSessionToken('desk@hsr.test', 'RECEPTIONIST', env);
    const partnerTok = await createStaffSessionToken('partner-ops@alpha.in', 'RECEPTIONIST', env);
    const deskHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${deskTok}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };
    const partnerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${partnerTok}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    const slotDate = futureWeekdayIso(2);

    // 1. Create two HSR_PHONE intake bookings (fills max_vehicles = 2)
    const intake1Res = await manualBookingsPost({
      request: new Request('https://hsr.example/api/admin/manual-bookings/', {
        method: 'POST',
        headers: deskHeaders,
        body: JSON.stringify({
          mode: 'STATION_INTAKE',
          stationId: 'stn-alpha',
          slotDate,
          slotCode: 'AM_1100_CAR',
          intakeChannel: 'HSR_PHONE',
          vehicleClass: 'CAR',
          bookedCylinderCount: 2,
          vehicleRegistration: 'HR26AA1001',
          customerName: 'Ramesh Kumar',
          customerMobile: '9876500001',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(intake1Res.status).toBe(201);
    const b1 = ((await intake1Res.json()) as any).data;
    expect(b1.bookingSource).toBe('FLEET_DESK');
    expect(b1.intakeChannel).toBe('HSR_PHONE');
    expect(b1.partnerStatus).toBe('PENDING_PARTNER');
    expect(b1.status).toBe('PENDING');
    expect(b1.partnerCommitmentState).toBe('MANUAL_PENDING');
    expect(b1.paymentState).toBe('NOT_REQUESTED');
    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const preAcceptancePayment = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
          origin: 'https://hsr.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          bookingId: b1.bookingId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(preAcceptancePayment.status).toBe(409);
    expect(((await preAcceptancePayment.json()) as any).error?.code).toBe('PARTNER_ACCEPTANCE_REQUIRED');

    const intake2Res = await manualBookingsPost({
      request: new Request('https://hsr.example/api/admin/manual-bookings/', {
        method: 'POST',
        headers: deskHeaders,
        body: JSON.stringify({
          mode: 'STATION_INTAKE',
          stationId: 'stn-alpha',
          slotDate,
          slotCode: 'AM_1100_CAR',
          intakeChannel: 'HSR_PHONE',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          vehicleRegistration: 'HR26AA1002',
          customerName: 'Suresh Yadav',
          customerMobile: '9876500002',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(intake2Res.status).toBe(201);
    const b2 = ((await intake2Res.json()) as any).data;

    // Third booking on full slot fails atomically with 409 SLOT_FULL
    const intake3Res = await manualBookingsPost({
      request: new Request('https://hsr.example/api/admin/manual-bookings/', {
        method: 'POST',
        headers: deskHeaders,
        body: JSON.stringify({
          mode: 'STATION_INTAKE',
          stationId: 'stn-alpha',
          slotDate,
          slotCode: 'AM_1100_CAR',
          intakeChannel: 'HSR_PHONE',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          vehicleRegistration: 'HR26AA1003',
          customerName: 'Overflow Test',
          customerMobile: '9876500003',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(intake3Res.status).toBe(409);
    expect(((await intake3Res.json()) as any).error?.code).toBe('SLOT_FULL');

    const allocBefore = await db
      .prepare("SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = 'stn-alpha' AND slot_date = ? AND slot_code = 'AM_1100_CAR'")
      .bind(slotDate)
      .first<any>();
    expect(allocBefore).toEqual({ booked_vehicles: 2, booked_cylinders: 3 });

    // 2. Partner GET includes 7-day arrival summary
    const schedGetRes = await partnerScheduleGet({
      request: new Request(`https://hsr.example/api/partner/schedule/?stationId=stn-alpha&fromDate=${slotDate}`, {
        headers: partnerHeaders,
      }),
      url: new URL(`https://hsr.example/api/partner/schedule/?stationId=stn-alpha&fromDate=${slotDate}`),
      locals: { runtime: { env } },
    } as any);
    expect(schedGetRes.status).toBe(200);
    const schedData = ((await schedGetRes.json()) as any).data;
    expect(schedData.arrivalSummary).toHaveLength(7);
    expect(schedData.arrivalSummary[0]).toMatchObject({
      date: slotDate,
      totalBookings: 2,
      pendingPartnerCount: 2,
      acceptedCount: 0,
      totalCylinders: 3,
    });

    // 3. Partner ACCEPT_BOOKING updates b1 to ACCEPTED
    const acceptRes = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'ACCEPT_BOOKING',
          stationId: 'stn-alpha',
          bookingId: b1.bookingId,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(acceptRes.status).toBe(200);
    const b1Row = await db
      .prepare('SELECT partner_status, partner_decision_at, status FROM station_bookings WHERE id = ?')
      .bind(b1.bookingId)
      .first<any>();
    expect(b1Row.partner_status).toBe('ACCEPTED');
    expect(b1Row.partner_decision_at).toBeTruthy();
    expect(b1Row.status).toBe('PENDING');
    const acceptedWorkflow = await db
      .prepare('SELECT partner_commitment_state, payment_state FROM station_bookings WHERE id = ?')
      .bind(b1.bookingId)
      .first<any>();
    expect(acceptedWorkflow).toEqual({
      partner_commitment_state: 'MANUAL_ACCEPTED',
      payment_state: 'PENDING',
    });

    // 4. Partner DECLINE_BOOKING updates b2 to DECLINED/CANCELLED and releases 1 vehicle & 1 cylinder
    const declineRes = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'DECLINE_BOOKING',
          stationId: 'stn-alpha',
          bookingId: b2.bookingId,
          reason: 'Rig maintenance window',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(declineRes.status).toBe(200);

    const b2Row = await db
      .prepare('SELECT partner_status, status, partner_decline_reason FROM station_bookings WHERE id = ?')
      .bind(b2.bookingId)
      .first<any>();
    expect(b2Row).toEqual({
      partner_status: 'DECLINED',
      status: 'CANCELLED',
      partner_decline_reason: 'Rig maintenance window',
    });

    const allocAfterDecline = await db
      .prepare("SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = 'stn-alpha' AND slot_date = ? AND slot_code = 'AM_1100_CAR'")
      .bind(slotDate)
      .first<any>();
    expect(allocAfterDecline).toEqual({ booked_vehicles: 1, booked_cylinders: 2 });

    // 5. Replaying DECLINE_BOOKING fails with 409 and does NOT double-decrement b1's capacity!
    const replayDeclineRes = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'DECLINE_BOOKING',
          stationId: 'stn-alpha',
          bookingId: b2.bookingId,
          reason: 'Duplicate click',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(replayDeclineRes.status).toBe(409);

    const allocAfterReplay = await db
      .prepare("SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = 'stn-alpha' AND slot_date = ? AND slot_code = 'AM_1100_CAR'")
      .bind(slotDate)
      .first<any>();
    expect(allocAfterReplay).toEqual({ booked_vehicles: 1, booked_cylinders: 2 });
  });

  it('blocks PARTNER UPSERT_STAFF from modifying INTERNAL or cross-station accounts and preserves password_hash', async () => {
    const betaOwnerHash = await hashStaffPassword('BetaOwner#2026');
    await db
      .prepare(
        `INSERT INTO staff_users (
          email, role, staff_role, account_scope, password_hash, default_station_id, can_access_all_stations, is_active
        ) VALUES
          ('partner-alpha@alpha.in', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', 'alpha-hash', 'stn-alpha', 0, 1),
          ('partner-beta@beta.in', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', ?, 'stn-beta', 0, 1)`
      )
      .bind(betaOwnerHash)
      .run();
    await db
      .prepare(
        `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
         VALUES
           ('stn-alpha', 'partner-alpha@alpha.in', 'STATION_OWNER', 1),
           ('stn-beta', 'partner-beta@beta.in', 'STATION_OWNER', 1)`
      )
      .run();

    const deskBefore = await db
      .prepare("SELECT password_hash FROM staff_users WHERE email = 'desk@hsr.test'")
      .first<{ password_hash: string }>();
    expect(deskBefore?.password_hash).toBeTruthy();

    const alphaTok = await createStaffSessionToken('partner-alpha@alpha.in', 'RECEPTIONIST', env);
    const alphaHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${alphaTok}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    // 1. PARTNER STATION_OWNER targeting INTERNAL RECEPTIONIST email -> 403, password_hash unchanged
    const internalTargetRes = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: alphaHeaders,
        body: JSON.stringify({
          action: 'UPSERT_STAFF',
          stationId: 'stn-alpha',
          email: 'desk@hsr.test',
          pin: '999999',
          stationRole: 'STATION_OPERATOR',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(internalTargetRes.status).toBe(403);

    const deskAfter = await db
      .prepare("SELECT password_hash FROM staff_users WHERE email = 'desk@hsr.test'")
      .first<{ password_hash: string }>();
    expect(deskAfter?.password_hash).toBe(deskBefore?.password_hash);

    // 2. PARTNER STATION_OWNER targeting another station's PARTNER STATION_OWNER email -> 403, password_hash unchanged
    const crossStationRes = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: alphaHeaders,
        body: JSON.stringify({
          action: 'UPSERT_STAFF',
          stationId: 'stn-alpha',
          email: 'partner-beta@beta.in',
          pin: '888888',
          stationRole: 'STATION_OPERATOR',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(crossStationRes.status).toBe(403);

    const betaAfter = await db
      .prepare("SELECT password_hash FROM staff_users WHERE email = 'partner-beta@beta.in'")
      .first<{ password_hash: string }>();
    expect(betaAfter?.password_hash).toBe(betaOwnerHash);

    // 3. PARTNER STATION_OWNER adding a brand-new operator at own station succeeds with PARTNER scope & default_station_id
    const newOpRes = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: alphaHeaders,
        body: JSON.stringify({
          action: 'UPSERT_STAFF',
          stationId: 'stn-alpha',
          email: 'op-alpha@alpha.in',
          pin: '777777',
          stationRole: 'STATION_OWNER',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(newOpRes.status).toBe(200);
    const newOpRow = await db
      .prepare("SELECT account_scope, default_station_id, can_access_all_stations FROM staff_users WHERE email = 'op-alpha@alpha.in'")
      .first<any>();
    expect(newOpRow).toEqual({
      account_scope: 'PARTNER',
      default_station_id: 'stn-alpha',
      can_access_all_stations: 0,
    });
  });

  it('rejects DECLINE_BOOKING and UPDATE_BOOKING_STATUS(CANCELLED) on EXPIRED bookings with 409 without decrementing capacity', async () => {
    await db
      .prepare(
        `INSERT INTO staff_users (
          email, role, staff_role, account_scope, default_station_id, can_access_all_stations, is_active
        ) VALUES ('partner-exp@alpha.in', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', 'stn-alpha', 0, 1)`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
         VALUES ('stn-alpha', 'partner-exp@alpha.in', 'STATION_OWNER', 1)`
      )
      .run();

    const slotDate = futureWeekdayIso(3);
    await db
      .prepare(
        `INSERT INTO station_slot_allocations (station_id, slot_date, slot_code, booked_vehicles, booked_cylinders)
         VALUES ('stn-alpha', ?, 'AM_1100_CAR', 1, 2)`
      )
      .bind(slotDate)
      .run();

    await db
      .prepare(
        `INSERT INTO station_bookings (
          id, station_id, slot_date, slot_code, vehicle_registration, vehicle_class,
          booked_cylinder_count, station_payable_inr, platform_fee_inr, booking_source,
          status, partner_status
        ) VALUES (
          'sb_expired_1', 'stn-alpha', ?, 'AM_1100_CAR', 'HR26EX0001', 'CAR',
          1, 1800, 199, 'DIRECT_WEB', 'EXPIRED', 'PENDING_PARTNER'
        )`
      )
      .bind(slotDate)
      .run();

    const partnerTok = await createStaffSessionToken('partner-exp@alpha.in', 'RECEPTIONIST', env);
    const partnerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${partnerTok}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    const declineExpiredRes = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'DECLINE_BOOKING',
          stationId: 'stn-alpha',
          bookingId: 'sb_expired_1',
          reason: 'Late decline attempt',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(declineExpiredRes.status).toBe(409);
    expect(((await declineExpiredRes.json()) as any).error?.code).toBe('ALREADY_FINALIZED');

    const cancelExpiredRes = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'UPDATE_BOOKING_STATUS',
          stationId: 'stn-alpha',
          bookingId: 'sb_expired_1',
          status: 'CANCELLED',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(cancelExpiredRes.status).toBe(409);
    expect(((await cancelExpiredRes.json()) as any).error?.code).toBe('ALREADY_FINALIZED');

    const allocAfter = await db
      .prepare("SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = 'stn-alpha' AND slot_date = ? AND slot_code = 'AM_1100_CAR'")
      .bind(slotDate)
      .first<any>();
    expect(allocAfter).toEqual({ booked_vehicles: 1, booked_cylinders: 2 });
  });

  it.each(['pause', 'missing', 'race'])('rejects a platform %s before committing inventory', async mode => {
    const pause = () => db.prepare(mode === 'missing' ? 'DELETE FROM platform_settings' :
      'UPDATE platform_settings SET booking_enabled=0').run();
    const batch = db.batch.bind(db);
    if (mode === 'race') {
      db.batch = async statements => {
        await pause();
        return batch(statements);
      };
    } else await pause();
    try {
      const response = await postPublicReservation(env, {
        stationId:'stn-alpha', slotDate:futureWeekdayIso(2), slotCode:'AM_1100_CAR',
        vehicleRegistration:'HR26PA1001', bookedCylinderCount:1, vehicleClass:'CAR', acceptedDisclosures:true
      }, '10.91.0.7');
      expect(response.status).toBe(503);
      expect(await db.prepare("SELECT id FROM station_bookings WHERE vehicle_registration='HR26PA1001'").first()).toBeNull();
    } finally { db.batch = batch; }
  });

  it.each(['CAR', 'TRUCK', 'BUS'])('snapshots %s exact rates per cylinder and optional driver details', async vehicleClass => {
    const slotDate = futureWeekdayIso(2);
    await db.exec(`UPDATE stations SET supports_heavy_trucks_buses=1, price_visibility='CONFIRMED',
      car_base_inr=2500, car_gst_mode='EXCL_GST', car_exact_total_inr=2950,
      truck_base_inr=2200, truck_gst_mode='INCL_GST', truck_exact_total_inr=2200,
      bus_base_inr=3000, bus_gst_mode='INCL_GST', bus_exact_total_inr=3000 WHERE id='stn-alpha';
      UPDATE station_weekday_quotas SET vehicle_class='ANY' WHERE station_id='stn-alpha';`);
    const body = { stationId:'stn-alpha', slotDate, slotCode:'AM_1100_CAR', vehicleRegistration:'HR26PA1001',
      bookedCylinderCount:2, vehicleClass, driverName:'Test Driver', driverMobile:'9876500111', acceptedDisclosures:true };
    const invalid = await postPublicReservation(env, {...body,driverMobile:'bad'}, '10.91.0.3');
    expect(invalid.status).toBe(400);
    const absent = await postPublicReservation(env, {...body,customerName:''}, '10.91.0.4');
    expect(absent.status).toBe(400);
    const response = await postPublicReservation(env,body,'10.91.0.5');
    const data = (await response.json() as any).data;
    expect(response.status).toBe(201);
    const total = vehicleClass === 'CAR' ? 5900 : vehicleClass === 'TRUCK' ? 4400 : 6000;
    expect(data.stationPayableInr).toBe(total);
    const row = await db.prepare('SELECT pricing_class, station_payable_inr, driver_name, driver_mobile FROM station_bookings WHERE id=?').bind(data.bookingId).first();
    expect(row).toMatchObject({pricing_class:vehicleClass, station_payable_inr:total, driver_name:'Test Driver', driver_mobile:'+919876500111'});
  });

  it('archives without losing station bookings and refuses to delete a booked draft', async () => {
    const res = await postPublicReservation(env, {
      stationId: 'stn-alpha', slotDate: futureWeekdayIso(2), slotCode: 'AM_1100_CAR',
      vehicleRegistration:'HR26PA1001', bookedCylinderCount:1, vehicleClass:'CAR', acceptedDisclosures:true,
    },'10.91.0.6');
    expect(res.status).toBe(201);
    const token = await createStaffSessionToken('owner@hsr.test','OWNER',env);
    const patch = (body: Record<string, string>) => adminStationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method:'PATCH', headers:{ cookie: SESSION_COOKIE_NAME + '=' + token, origin:'https://hsr.example', 'content-type':'application/json' },
        body: JSON.stringify({stationId:'stn-alpha', ...body}),
      }), locals:{runtime:{env}},
    } as any);
    expect((await patch({action:'UPDATE_STATUS', onboardingStatus:'DRAFT',bookingConsent:'LISTED_ONLY'})).status).toBe(200);
    expect((await patch({action:'DELETE_STATION'})).status).toBe(409);
    expect(await db.prepare("SELECT id FROM station_bookings WHERE station_id='stn-alpha'").first()).toBeTruthy();
    expect((await patch({action:'UPDATE_STATUS', stationId:'hsr-primary', onboardingStatus:'PARTNER_ACTIVE'})).status).toBe(409);
  });

  it('confirms a free preallocated booking without per-booking partner acceptance', async () => {
    await db
      .prepare("UPDATE stations SET default_car_platform_fee_inr = 0 WHERE id = 'stn-alpha'")
      .run();
    const slotDate = futureWeekdayIso(2);
    const response = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26PA1001',
        vehicleClass: 'CAR',
        bookedCylinderCount: 2,
        acceptedDisclosures: true,
      },
      '10.91.0.1'
    );

    expect(response.status).toBe(201);
    const result = ((await response.json()) as any).data;
    expect(result).toMatchObject({
      status: 'CONFIRMED',
      bookingState: 'CONFIRMED',
      partnerCommitmentState: 'PREALLOCATED',
      paymentState: 'NOT_REQUIRED',
    });
    const row = await db
      .prepare('SELECT partner_status, partner_commitment_state, payment_state FROM station_bookings WHERE id = ?')
      .bind(result.bookingId)
      .first<any>();
    expect(row).toEqual({
      partner_status: 'ACCEPTED',
      partner_commitment_state: 'PREALLOCATED',
      payment_state: 'NOT_REQUIRED',
    });
    const allocation = await db
      .prepare('SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = ? AND slot_date = ? AND slot_code = ?')
      .bind('stn-alpha', slotDate, 'AM_1100_CAR')
      .first<any>();
    expect(allocation).toEqual({ booked_vehicles: 1, booked_cylinders: 2 });
  });

  it('keeps duplicate public reservation requests from consuming capacity twice', async () => {
    await db
      .prepare("UPDATE stations SET default_car_platform_fee_inr = 0 WHERE id = 'stn-alpha'")
      .run();
    const slotDate = futureWeekdayIso(2);
    const body = {
      stationId: 'stn-alpha',
      slotDate,
      slotCode: 'AM_1100_CAR',
      vehicleRegistration: 'HR26PA1002',
      vehicleClass: 'CAR',
      bookedCylinderCount: 1,
      acceptedDisclosures: true,
      idempotencyKey: 'reserve-request-key-1002',
    };

    const first = await postPublicReservation(env, body, '10.91.0.2');
    expect(first.status).toBe(201);
    const replay = await postPublicReservation(env, body, '10.91.0.3');
    expect(replay.status).toBe(409);
    expect(((await replay.json()) as any).error?.code).toBe('IDEMPOTENCY_REPLAY');

    const counts = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM station_bookings WHERE station_id = 'stn-alpha') AS bookings,
                booked_vehicles, booked_cylinders
         FROM station_slot_allocations WHERE station_id = 'stn-alpha' AND slot_date = ? AND slot_code = 'AM_1100_CAR'`
      )
      .bind(slotDate)
      .first<any>();
    expect(counts).toEqual({ bookings: 1, booked_vehicles: 1, booked_cylinders: 1 });
  });

  it('verifies payment before confirming a paid preallocated booking', async () => {
    const slotDate = futureWeekdayIso(2);
    const reservation = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26PA1003',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.91.0.4'
    );
    expect(reservation.status).toBe(201);
    const result = ((await reservation.json()) as any).data;
    expect(result).toMatchObject({
      status: 'PENDING',
      partnerCommitmentState: 'PREALLOCATED',
      paymentState: 'PENDING',
    });

    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const paymentResponse = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
          origin: 'https://hsr.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          bookingId: result.bookingId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(paymentResponse.status).toBe(200);
    expect(((await paymentResponse.json()) as any).data).toMatchObject({
      bookingStatus: 'CONFIRMED',
      paymentState: 'VERIFIED',
      requiresRefundReview: false,
    });
    const row = await db
      .prepare('SELECT status, partner_commitment_state, payment_state FROM station_bookings WHERE id = ?')
      .bind(result.bookingId)
      .first<any>();
    expect(row).toEqual({
      status: 'CONFIRMED',
      partner_commitment_state: 'PREALLOCATED',
      payment_state: 'VERIFIED',
    });
  });

  it('preserves confirmed bookings when future HSR quota is reduced', async () => {
    await db
      .prepare("UPDATE stations SET default_car_platform_fee_inr = 0 WHERE id = 'stn-alpha'")
      .run();
    const slotDate = futureWeekdayIso(2);
    const dow = new Date(`${slotDate}T00:00:00Z`).getUTCDay();
    for (const [index, registration] of ['HR26PA1004', 'HR26PA1005'].entries()) {
      const response = await postPublicReservation(
        env,
        {
          stationId: 'stn-alpha',
          slotDate,
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: registration,
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          acceptedDisclosures: true,
        },
        `10.91.0.${5 + index}`
      );
      expect(response.status).toBe(201);
    }

    await db
      .prepare(
        `UPDATE station_weekday_quotas
         SET max_vehicles = 1
         WHERE station_id = 'stn-alpha' AND day_of_week = ? AND slot_code = 'AM_1100_CAR'`
      )
      .bind(dow)
      .run();
    const existing = await db
      .prepare("SELECT status FROM station_bookings WHERE station_id = 'stn-alpha' AND slot_date = ? ORDER BY id")
      .bind(slotDate)
      .all<any>();
    expect(existing.results).toHaveLength(2);
    expect(existing.results.every((booking) => booking.status === 'CONFIRMED')).toBe(true);

    const overflow = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26PA1006',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.91.0.7'
    );
    expect(overflow.status).toBe(409);
    expect(((await overflow.json()) as any).error?.code).toBe('SLOT_FULL');
    const allocation = await db
      .prepare('SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = ? AND slot_date = ? AND slot_code = ?')
      .bind('stn-alpha', slotDate, 'AM_1100_CAR')
      .first<any>();
    expect(allocation).toEqual({ booked_vehicles: 2, booked_cylinders: 2 });
  });

  it('keeps station walk-ins and direct calls outside the HSR quota', async () => {
    await db
      .prepare(
        `UPDATE stations
         SET daily_peso_cap_cylinders = 4, daily_peso_cap_confirmed = 1
         WHERE id = 'stn-alpha'`
      )
      .run();
    const deskToken = await createStaffSessionToken('desk@hsr.test', 'RECEPTIONIST', env);
    const headers = {
      cookie: `${SESSION_COOKIE_NAME}=${deskToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };
    const slotDate = futureWeekdayIso(2);
    const createIntake = (channel: 'HSR_PHONE' | 'DIRECT_STATION_PHONE' | 'WALK_IN', registration: string) =>
      manualBookingsPost({
        request: new Request('https://hsr.example/api/admin/manual-bookings/', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            mode: 'STATION_INTAKE',
            stationId: 'stn-alpha',
            slotDate,
            slotCode: 'AM_1100_CAR',
            intakeChannel: channel,
            vehicleClass: 'CAR',
            bookedCylinderCount: 1,
            vehicleRegistration: registration,
            customerName: 'Station Customer',
            customerMobile: '9876500008',
          }),
        }),
        locals: { runtime: { env } },
      } as any);

    const firstHsrIntake = await createIntake('HSR_PHONE', 'HR26PA1007');
    expect(firstHsrIntake.status).toBe(201);
    expect((await createIntake('HSR_PHONE', 'HR26PA1008')).status).toBe(201);
    expect((await createIntake('HSR_PHONE', 'HR26PA1009')).status).toBe(409);
    expect((await createIntake('WALK_IN', 'HR26PA1010')).status).toBe(201);
    expect((await createIntake('DIRECT_STATION_PHONE', 'HR26PA1011')).status).toBe(201);
    const overDailyCapacity = await createIntake('DIRECT_STATION_PHONE', 'HR26PA1015');
    expect(overDailyCapacity.status).toBe(409);
    expect(((await overDailyCapacity.json()) as any).error?.code).toBe('DAILY_CAPACITY_FULL');

    const allocation = await db
      .prepare('SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = ? AND slot_date = ? AND slot_code = ?')
      .bind('stn-alpha', slotDate, 'AM_1100_CAR')
      .first<any>();
    expect(allocation).toEqual({ booked_vehicles: 2, booked_cylinders: 2 });
    const offline = await db
      .prepare(
        `SELECT COUNT(*) AS count FROM station_bookings
         WHERE slot_date = ? AND intake_channel IN ('WALK_IN', 'DIRECT_STATION_PHONE')
           AND uses_hsr_allocation = 0 AND capacity_mode_snapshot = 'OFFLINE'`
      )
      .bind(slotDate)
      .first<any>();
    expect(offline.count).toBe(2);
  });

  it('keeps late verified payment unconfirmed when the expired slot has been reallocated', async () => {
    const slotDate = futureWeekdayIso(2);
    const first = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26PA1012',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.91.0.12'
    );
    expect(first.status).toBe(201);
    const firstBooking = ((await first.json()) as any).data;
    await db
      .prepare("UPDATE station_bookings SET hold_expires_at = datetime('now', '-1 minute') WHERE id = ?")
      .bind(firstBooking.bookingId)
      .run();
    expect(await expirePendingStationSlots(db)).toBe(1);

    for (const [index, registration] of ['HR26PA1013', 'HR26PA1014'].entries()) {
      const replacement = await postPublicReservation(
        env,
        {
          stationId: 'stn-alpha',
          slotDate,
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: registration,
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          acceptedDisclosures: true,
        },
        `10.91.0.${13 + index}`
      );
      expect(replacement.status).toBe(201);
    }

    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const paymentResponse = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
          origin: 'https://hsr.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          bookingId: firstBooking.bookingId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(paymentResponse.status).toBe(200);
    expect(((await paymentResponse.json()) as any).data).toMatchObject({
      bookingStatus: 'EXPIRED',
      paymentState: 'LATE_VERIFIED',
      requiresRefundReview: true,
    });
    const row = await db
      .prepare('SELECT status, payment_state FROM station_bookings WHERE id = ?')
      .bind(firstBooking.bookingId)
      .first<any>();
    expect(row).toEqual({ status: 'EXPIRED', payment_state: 'LATE_VERIFIED' });
    const allocation = await db
      .prepare('SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = ? AND slot_date = ? AND slot_code = ?')
      .bind('stn-alpha', slotDate, 'AM_1100_CAR')
      .first<any>();
    expect(allocation).toEqual({ booked_vehicles: 2, booked_cylinders: 2 });
  });

  it('blocks direct POST /api/booking/reserve-slot/ on LISTED_ONLY PARTNER_ACTIVE station with 403 and creates 0 bookings', async () => {
    await db
      .prepare(
        `INSERT INTO stations (
          id, name, legal_entity_name, peso_license_no, peso_valid_until,
          state, district, city_or_hub, address_line,
          supports_cars, supports_heavy_trucks_buses,
          car_station_tariff_inr, default_car_platform_fee_inr,
          onboarding_status, booking_consent, peso_verified
        ) VALUES (
          'stn-listed-only', 'Listed Only Station', 'Listed Energy Co', 'A/G/NC/HN/GCT/999', '2028-12-31',
          'Haryana', 'Rewari', 'Bawal', 'NH-48 Bawal', 1, 0, 1800, 199,
          'PARTNER_ACTIVE', 'LISTED_ONLY', 1
        )`
      )
      .run();

    const slotDate = futureWeekdayIso(3);
    const dow = new Date(`${slotDate}T00:00:00Z`).getUTCDay();
    await db
      .prepare(
        `INSERT INTO station_weekday_quotas (
          station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
          vehicle_class, max_vehicles, max_cylinders, is_enabled
        ) VALUES ('stn-listed-only', ?, 'AM_1100_CAR', '11:00', '13:30', 'CAR', 2, 4, 1)`
      )
      .bind(dow)
      .run();

    const getRes = await reserveSlotGet({
      url: new URL(`https://hsr.example/api/booking/reserve-slot/?stationId=stn-listed-only&date=${slotDate}`),
      locals: { runtime: { env } },
    } as any);
    expect(getRes.status).toBe(200);
    expect(((await getRes.json()) as any).data.slots).toEqual([]);

    const postRes = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: {
          origin: 'https://hsr.example',
          'content-type': 'application/json',
          'cf-connecting-ip': '10.99.0.1',
        },
        body: JSON.stringify({
          stationId: 'stn-listed-only',
          slotDate,
          slotCode: 'AM_1100_CAR',
          vehicleRegistration: 'HR26LS0001',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          customerName: 'Test Owner', customerMobile: '9811223344',
          acceptedDisclosures: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(postRes.status).toBe(403);
    expect(((await postRes.json()) as any).error?.code).toBe('BOOKING_CONSENT_REQUIRED');

    const countRow = await db
      .prepare("SELECT COUNT(*) AS cnt FROM station_bookings WHERE station_id = 'stn-listed-only'")
      .first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(0);
  });

  it('returns CONFIRMED and VERIFIED when EXPIRED -> CONFIRMED reactivation succeeds', async () => {
    const slotDate = futureWeekdayIso(2);
    const createRes = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26RX1001',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.95.0.1'
    );
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as any).data;

    await db
      .prepare("UPDATE station_bookings SET hold_expires_at = datetime('now', '-2 minutes') WHERE id = ?")
      .bind(created.bookingId)
      .run();
    expect(await expirePendingStationSlots(db)).toBe(1);

    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const paymentRes = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
          origin: 'https://hsr.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          bookingId: created.bookingId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(paymentRes.status).toBe(200);
    expect(((await paymentRes.json()) as any).data).toMatchObject({
      bookingId: created.bookingId,
      bookingStatus: 'CONFIRMED',
      paymentState: 'VERIFIED',
      feePaymentStatus: 'PAID',
      requiresRefundReview: false,
    });

    const persisted = await db
      .prepare('SELECT status, payment_state FROM station_bookings WHERE id = ?')
      .bind(created.bookingId)
      .first<any>();
    expect(persisted).toEqual({ status: 'CONFIRMED', payment_state: 'VERIFIED' });
  });

  it('catches UNIQUE idempotency collision on EXPIRED reactivation and returns LATE_VERIFIED with requiresRefundReview', async () => {
    const slotDate = futureWeekdayIso(2);
    const firstRes = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26ID0001',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.95.0.2'
    );
    expect(firstRes.status).toBe(201);
    const firstBooking = ((await firstRes.json()) as any).data;

    await db
      .prepare("UPDATE station_bookings SET hold_expires_at = datetime('now', '-2 minutes') WHERE id = ?")
      .bind(firstBooking.bookingId)
      .run();
    expect(await expirePendingStationSlots(db)).toBe(1);

    // Replacement booking for the exact same station/date/slot/vehicle while slot still has 1/2 spare capacity
    const replacementRes = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26ID0001',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.95.0.3'
    );
    expect(replacementRes.status).toBe(201);

    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const paymentRes = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
          origin: 'https://hsr.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          bookingId: firstBooking.bookingId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(paymentRes.status).toBe(200);
    expect(((await paymentRes.json()) as any).data).toMatchObject({
      bookingId: firstBooking.bookingId,
      bookingStatus: 'EXPIRED',
      paymentState: 'LATE_VERIFIED',
      feePaymentStatus: 'PAID',
      requiresRefundReview: true,
    });

    const row = await db
      .prepare('SELECT status, payment_state FROM station_bookings WHERE id = ?')
      .bind(firstBooking.bookingId)
      .first<any>();
    expect(row).toEqual({ status: 'EXPIRED', payment_state: 'LATE_VERIFIED' });
  });

  it('keeps past-date EXPIRED booking in EXPIRED with LATE_VERIFIED and requiresRefundReview on payment verification', async () => {
    const pastDate = pastWeekdayIso(3);
    const pastId = 'sb_past_expired_01';
    await db
      .prepare(
        `INSERT INTO station_bookings (
          id, station_id, slot_date, slot_code, vehicle_registration, vehicle_class,
          booked_cylinder_count, customer_name, customer_mobile,
          station_payable_inr, platform_fee_inr, booking_source, intake_channel,
          partner_status, status, cancel_token_hash, empty_tank_confirmed_at,
          platform_fee_label_snapshot, capacity_mode_snapshot, partner_commitment_state,
          payment_state, hold_expires_at, uses_hsr_allocation
        ) VALUES (
          ?, 'stn-alpha', ?, 'AM_1100_CAR', 'HR26PS0001', 'CAR',
          1, 'Past Customer', '+919876500111',
          1800, 199, 'DIRECT_WEB', NULL,
          'ACCEPTED', 'EXPIRED', ?, datetime('now', '-4 days'),
          'Express Slot Pass', 'PREALLOCATED_HSR_QUOTA', 'PREALLOCATED',
          'FAILED', datetime('now', '-3 days'), 1
        )`
      )
      .bind(pastId, pastDate, sha256('past-cancel-token-01'))
      .run();
    await db
      .prepare(
        `INSERT INTO booking_platform_fees (
          booking_id, station_id, fee_type, gross_fee_inr,
          taxable_value_paise, cgst_paise, sgst_paise, igst_paise, gst_rate_bps, payment_status
        ) VALUES (?, 'stn-alpha', 'PLATFORM_CONVENIENCE_FEE', 199, 19900, 0, 0, 0, 0, 'FAILED')`
      )
      .bind(pastId)
      .run();

    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const paymentRes = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
          origin: 'https://hsr.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          bookingId: pastId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(paymentRes.status).toBe(200);
    expect(((await paymentRes.json()) as any).data).toMatchObject({
      bookingId: pastId,
      bookingStatus: 'EXPIRED',
      paymentState: 'LATE_VERIFIED',
      feePaymentStatus: 'PAID',
      requiresRefundReview: true,
    });

    const row = await db
      .prepare('SELECT status, payment_state FROM station_bookings WHERE id = ?')
      .bind(pastId)
      .first<any>();
    expect(row).toEqual({ status: 'EXPIRED', payment_state: 'LATE_VERIFIED' });

    const alloc = await db
      .prepare('SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = ? AND slot_date = ?')
      .bind('stn-alpha', pastDate)
      .first<any>();
    expect(alloc).toBeNull();
  });

  it('rejects markAsVerified: false with 409 on VERIFIED/CONFIRMED/EXPIRED/CANCELLED and leaves DB unchanged', async () => {
    const slotDate = futureWeekdayIso(3);
    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const ownerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    const cases = [
      { id: 'sb_dg_confirmed', status: 'CONFIRMED', paymentState: 'VERIFIED', feeStatus: 'PAID', reg: 'HR26DG0001' },
      { id: 'sb_dg_pending_verified', status: 'PENDING', paymentState: 'VERIFIED', feeStatus: 'PAID', reg: 'HR26DG0002' },
      { id: 'sb_dg_expired', status: 'EXPIRED', paymentState: 'FAILED', feeStatus: 'FAILED', reg: 'HR26DG0003' },
      { id: 'sb_dg_cancelled', status: 'CANCELLED', paymentState: 'FAILED', feeStatus: 'FAILED', reg: 'HR26DG0004' },
    ] as const;

    for (const c of cases) {
      await db
        .prepare(
          `INSERT INTO station_bookings (
            id, station_id, slot_date, slot_code, vehicle_registration, vehicle_class,
            booked_cylinder_count, customer_name, customer_mobile,
            station_payable_inr, platform_fee_inr, booking_source, intake_channel,
            partner_status, status, cancel_token_hash, empty_tank_confirmed_at,
            platform_fee_label_snapshot, capacity_mode_snapshot, partner_commitment_state,
            payment_state, hold_expires_at, uses_hsr_allocation
          ) VALUES (
            ?, 'stn-alpha', ?, 'AM_1100_CAR', ?, 'CAR',
            1, 'Guard Customer', '+919876500222',
            1800, 199, 'DIRECT_WEB', NULL,
            'ACCEPTED', ?, ?, datetime('now'),
            'Express Slot Pass', 'PREALLOCATED_HSR_QUOTA', 'PREALLOCATED',
            ?, NULL, 0
          )`
        )
        .bind(c.id, slotDate, c.reg, c.status, sha256(`tok-${c.id}`), c.paymentState)
        .run();
      await db
        .prepare(
          `INSERT INTO booking_platform_fees (
            booking_id, station_id, fee_type, gross_fee_inr,
            taxable_value_paise, cgst_paise, sgst_paise, igst_paise, gst_rate_bps, payment_status
          ) VALUES (?, 'stn-alpha', 'PLATFORM_CONVENIENCE_FEE', 199, 19900, 0, 0, 0, 0, ?)`
        )
        .bind(c.id, c.feeStatus)
        .run();

      const res = await staffPaymentsPost({
        request: new Request('https://hsr.example/api/staff/payments/', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({
            bookingId: c.id,
            paymentMode: 'CASH',
            markAsVerified: false,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(res.status).toBe(409);

      const sbAfter = await db
        .prepare('SELECT status, payment_state FROM station_bookings WHERE id = ?')
        .bind(c.id)
        .first<any>();
      expect(sbAfter).toEqual({ status: c.status, payment_state: c.paymentState });

      const feeAfter = await db
        .prepare('SELECT payment_status FROM booking_platform_fees WHERE booking_id = ?')
        .bind(c.id)
        .first<any>();
      expect(feeAfter).toEqual({ payment_status: c.feeStatus });
    }
  });

  it('completes CONFIRMED station_bookings cleanly on certificate upload and rejects PENDING upload with 409', async () => {
    const slotDate = futureWeekdayIso(3);
    const deskToken = await createStaffSessionToken('desk@hsr.test', 'RECEPTIONIST', env);
    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const deskHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${deskToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };
    const ownerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    // Walk-in creates CONFIRMED station_booking directly
    const walkInRes = await manualBookingsPost({
      request: new Request('https://hsr.example/api/admin/manual-bookings/', {
        method: 'POST',
        headers: deskHeaders,
        body: JSON.stringify({
          mode: 'STATION_INTAKE',
          stationId: 'stn-alpha',
          slotDate,
          slotCode: 'AM_1100_CAR',
          intakeChannel: 'WALK_IN',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          vehicleRegistration: 'HR26CT0001',
          customerName: 'Certificate Customer',
          customerMobile: '9876500333',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(walkInRes.status).toBe(201);
    const confirmedBooking = ((await walkInRes.json()) as any).data;
    expect(confirmedBooking.status).toBe('CONFIRMED');

    // Without genuine PASS cylinder_test_records, final release is blocked cleanly (no synthetic PASS creation)
    const blockedNoReadingsRes = await staffCertUploadPost({
      request: new Request('https://hsr.example/api/staff/certificates/upload/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          bookingId: confirmedBooking.bookingId,
          pesoCertificateNumber: 'PESO-SB-CONF-001',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(blockedNoReadingsRes.status).toBe(409);
    expect(((await blockedNoReadingsRes.json()) as any).error?.code).toBe('TEST_PASS_REQUIRED');

    // Record genuine PASS readings first, then upload certificate to complete booking
    const readPassRes = await staffReadingsPost({
      request: new Request('https://hsr.example/api/staff/testing/readings/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          bookingId: confirmedBooking.bookingId,
          serialNumber: 'SB-CONF-CYL-1',
          manufacturer: 'EKC',
          visualCheck: 'SATISFACTORY',
          threadCheck: 'SATISFACTORY',
          internalCheck: 'SATISFACTORY',
          valveCheck: 'SATISFACTORY',
          originalTareWeightKg: 60.0,
          observedWeightKg: 59.8,
          minWallThicknessMm: 3.5,
          maxWallThicknessMm: 3.7,
          totalExpansionCc: 350,
          permanentExpansionCc: 8,
          internalDryingDone: true,
          neckStampingDone: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(readPassRes.status).toBe(200);

    const certRes = await staffCertUploadPost({
      request: new Request('https://hsr.example/api/staff/certificates/upload/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          bookingId: confirmedBooking.bookingId,
          pesoCertificateNumber: 'PESO-SB-CONF-001',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(certRes.status).toBe(200);
    expect(((await certRes.json()) as any).data.bookingStatus).toBe('COMPLETED');

    const sbCompleted = await db
      .prepare('SELECT status, booking_state FROM station_bookings WHERE id = ?')
      .bind(confirmedBooking.bookingId)
      .first<any>();
    expect(sbCompleted).toEqual({ status: 'COMPLETED', booking_state: 'COMPLETED' });

    // PENDING booking cannot complete via certificate upload
    const pendingRes = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26CT0002',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.95.0.4'
    );
    expect(pendingRes.status).toBe(201);
    const pendingBooking = ((await pendingRes.json()) as any).data;

    const pendingCertRes = await staffCertUploadPost({
      request: new Request('https://hsr.example/api/staff/certificates/upload/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          bookingId: pendingBooking.bookingId,
          pesoCertificateNumber: 'PESO-SB-PEND-002',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(pendingCertRes.status).toBe(409);

    const docsOnPending = await db
      .prepare('SELECT COUNT(*) AS cnt FROM documents WHERE booking_id = ?')
      .bind(pendingBooking.bookingId)
      .first<{ cnt: number }>();
    expect(docsOnPending?.cnt).toBe(0);
  });

  it('transitions booking_platform_fees on DECLINE_BOOKING & UPDATE_BOOKING_STATUS(CANCELLED) and blocks unverified CONFIRMED bypass', async () => {
    await db
      .prepare("UPDATE stations SET booking_capacity_mode = 'MANUAL_APPROVAL' WHERE id = 'stn-alpha'")
      .run();
    await db.prepare('UPDATE platform_settings SET partner_approval_timeout_minutes = 60 WHERE id = 1').run();
    await db
      .prepare(
        `INSERT INTO staff_users (
          email, role, staff_role, account_scope, default_station_id, can_access_all_stations, is_active
        ) VALUES ('partner-fee@alpha.in', 'RECEPTIONIST', 'RECEPTIONIST', 'PARTNER', 'stn-alpha', 0, 1)`
      )
      .run();
    await db
      .prepare("INSERT INTO station_staff_access (station_id, user_identifier, role, is_active) VALUES ('stn-alpha', 'partner-fee@alpha.in', 'STATION_OWNER', 1)")
      .run();

    const partnerToken = await createStaffSessionToken('partner-fee@alpha.in', 'RECEPTIONIST', env);
    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const partnerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${partnerToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };
    const ownerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    const slotDate = futureWeekdayIso(3);

    // 1. MANUAL_PENDING booking cannot bypass via UPDATE_BOOKING_STATUS('CONFIRMED') -> 409; DECLINE_BOOKING -> FAILED fee
    const r1 = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26PS1001',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.95.0.10'
    );
    expect(r1.status).toBe(201);
    const b1 = ((await r1.json()) as any).data;

    const bypassManual = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'UPDATE_BOOKING_STATUS',
          stationId: 'stn-alpha',
          bookingId: b1.bookingId,
          status: 'CONFIRMED',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(bypassManual.status).toBe(409);

    const declineRes = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'DECLINE_BOOKING',
          stationId: 'stn-alpha',
          bookingId: b1.bookingId,
          reason: 'Slot unavailable',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(declineRes.status).toBe(200);
    const fee1 = await db
      .prepare('SELECT payment_status FROM booking_platform_fees WHERE booking_id = ?')
      .bind(b1.bookingId)
      .first<any>();
    expect(fee1?.payment_status).toBe('FAILED');

    // 2. Accepted unpaid booking (fee > 0, payment_state = PENDING) cannot bypass to CONFIRMED -> 409; CANCELLED -> FAILED fee
    const r2 = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26PS1002',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.95.0.11'
    );
    expect(r2.status).toBe(201);
    const b2 = ((await r2.json()) as any).data;

    expect(
      (
        await partnerSchedulePost({
          request: new Request('https://hsr.example/api/partner/schedule/', {
            method: 'POST',
            headers: partnerHeaders,
            body: JSON.stringify({
              action: 'ACCEPT_BOOKING',
              stationId: 'stn-alpha',
              bookingId: b2.bookingId,
            }),
          }),
          locals: { runtime: { env } },
        } as any)
      ).status
    ).toBe(200);

    const bypassUnpaid = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'UPDATE_BOOKING_STATUS',
          stationId: 'stn-alpha',
          bookingId: b2.bookingId,
          status: 'CONFIRMED',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(bypassUnpaid.status).toBe(409);

    const cancelUnpaid = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'UPDATE_BOOKING_STATUS',
          stationId: 'stn-alpha',
          bookingId: b2.bookingId,
          status: 'CANCELLED',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(cancelUnpaid.status).toBe(200);
    const fee2 = await db
      .prepare('SELECT payment_status FROM booking_platform_fees WHERE booking_id = ?')
      .bind(b2.bookingId)
      .first<any>();
    expect(fee2?.payment_status).toBe('FAILED');

    // 3. Verified PAID booking cancelled by partner -> booking_platform_fees transitions to REFUND_PENDING (never premature REFUNDED)
    const r3 = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26PS1003',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.95.0.12'
    );
    expect(r3.status).toBe(201);
    const b3 = ((await r3.json()) as any).data;

    expect(
      (
        await partnerSchedulePost({
          request: new Request('https://hsr.example/api/partner/schedule/', {
            method: 'POST',
            headers: partnerHeaders,
            body: JSON.stringify({
              action: 'ACCEPT_BOOKING',
              stationId: 'stn-alpha',
              bookingId: b3.bookingId,
            }),
          }),
          locals: { runtime: { env } },
        } as any)
      ).status
    ).toBe(200);

    expect(
      (
        await staffPaymentsPost({
          request: new Request('https://hsr.example/api/staff/payments/', {
            method: 'POST',
            headers: ownerHeaders,
            body: JSON.stringify({
              bookingId: b3.bookingId,
              amountPaise: 19900,
              paymentMode: 'CASH',
              markAsVerified: true,
            }),
          }),
          locals: { runtime: { env } },
        } as any)
      ).status
    ).toBe(200);

    const cancelPaid = await partnerSchedulePost({
      request: new Request('https://hsr.example/api/partner/schedule/', {
        method: 'POST',
        headers: partnerHeaders,
        body: JSON.stringify({
          action: 'UPDATE_BOOKING_STATUS',
          stationId: 'stn-alpha',
          bookingId: b3.bookingId,
          status: 'CANCELLED',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(cancelPaid.status).toBe(200);
    const sb3 = await db
      .prepare('SELECT status, payment_state FROM station_bookings WHERE id = ?')
      .bind(b3.bookingId)
      .first<any>();
    expect(sb3).toEqual({ status: 'CANCELLED', payment_state: 'REFUND_PENDING' });
    const fee3 = await db
      .prepare('SELECT payment_status, refunded_at FROM booking_platform_fees WHERE booking_id = ?')
      .bind(b3.bookingId)
      .first<any>();
    expect(fee3?.payment_status).toBe('REFUND_PENDING');
    expect(fee3?.refunded_at).toBeNull();
  });

  it('decouples WALK_IN and DIRECT_STATION_PHONE from missing quotas and closed overrides while enforcing daily_peso_cap_cylinders', async () => {
    await db
      .prepare(
        `UPDATE stations
         SET daily_peso_cap_cylinders = 2, daily_peso_cap_confirmed = 1
         WHERE id = 'stn-beta'`
      )
      .run();

    const deskToken = await createStaffSessionToken('desk@hsr.test', 'RECEPTIONIST', env);
    const deskHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${deskToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };
    const slotDate = futureWeekdayIso(3);

    const sendIntake = (stationId: string, intakeChannel: 'HSR_PHONE' | 'DIRECT_STATION_PHONE' | 'WALK_IN', reg: string) =>
      manualBookingsPost({
        request: new Request('https://hsr.example/api/admin/manual-bookings/', {
          method: 'POST',
          headers: deskHeaders,
          body: JSON.stringify({
            mode: 'STATION_INTAKE',
            stationId,
            slotDate,
            slotCode: 'AM_1100_CAR',
            intakeChannel,
            vehicleClass: 'CAR',
            bookedCylinderCount: 1,
            vehicleRegistration: reg,
            customerName: 'Offline Customer',
            customerMobile: '9876500444',
          }),
        }),
        locals: { runtime: { env } },
      } as any);

    // stn-beta has zero station_weekday_quotas: HSR_PHONE fails, WALK_IN & DIRECT_STATION_PHONE succeed up to daily cap
    expect((await sendIntake('stn-beta', 'HSR_PHONE', 'HR26WK0001')).status).toBe(409);
    expect((await sendIntake('stn-beta', 'WALK_IN', 'HR26WK0002')).status).toBe(201);
    expect((await sendIntake('stn-beta', 'DIRECT_STATION_PHONE', 'HR26WK0003')).status).toBe(201);

    const overCapRes = await sendIntake('stn-beta', 'WALK_IN', 'HR26WK0004');
    expect(overCapRes.status).toBe(409);
    expect(((await overCapRes.json()) as any).error?.code).toBe('DAILY_CAPACITY_FULL');

    // stn-alpha has an explicit closed override: HSR_PHONE blocked, WALK_IN & DIRECT_STATION_PHONE allowed
    await db
      .prepare(
        `INSERT INTO station_date_overrides (
          station_id, slot_date, slot_code, is_closed, reason
        ) VALUES ('stn-alpha', ?, '__ALL__', 1, 'Holiday closure for online HSR quota')`
      )
      .bind(slotDate)
      .run();

    const hsrClosed = await sendIntake('stn-alpha', 'HSR_PHONE', 'HR26WK0005');
    expect(hsrClosed.status).toBe(409);
    expect(((await hsrClosed.json()) as any).error?.code).toBe('DATE_CLOSED');

    expect((await sendIntake('stn-alpha', 'WALK_IN', 'HR26WK0006')).status).toBe(201);
    expect((await sendIntake('stn-alpha', 'DIRECT_STATION_PHONE', 'HR26WK0007')).status).toBe(201);
  });

  it('unwraps { success, data } envelope and keeps BookingBottomSheet aligned with 1-8 public + assisted handoff policy', async () => {
    const sheetSource = await fs.readFile('src/components/booking/InlineBooking.tsx', 'utf8');
    expect(sheetSource).toContain('!onlineCount(cylinders)');
    expect(sheetSource).not.toContain("vehicleClass === 'TRUCK_BUS' ? 12 : 6");
    expect(sheetSource).toContain('payload?.data');
    expect(sheetSource).not.toContain('if (!payload?.station)');
    expect(sheetSource).not.toContain('setConfirmation(payload)');
    expect(sheetSource).not.toContain('clampWebCylinders(cylinders');
    expect(sheetSource.match(/selectableSlots\(/g)).toHaveLength(2);
    const eligibility = await fs.readFile('src/components/booking/checkout-terms.ts','utf8');
    expect(eligibility).toContain('remainingCylinders >= cylinders');
    expect(eligibility).toContain('remainingVehicles > 0');
  });

  it('enforces 1-8 public vs 1-12 FLEET_DESK cylinder contract, AM_0800_TRUCK=12 seed, GET availability & concurrency', async () => {
    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const ownerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    const createHeavy = await adminStationsPost({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          id: 'stn-heavy',
          name: 'Heavy Highway Hydrotest',
          legalEntityName: 'Heavy Energy Pvt Ltd',
          pesoLicenseNo: 'A/G/NC/HN/GCT/990',
          pesoValidUntil: '2028-12-31',
          state: 'Haryana',
          district: 'Rewari',
          cityOrHub: 'Bawal',
          addressLine: 'NH-48 Heavy Corridor',
          supportsCars: true,
          supportsHeavyTrucksBuses: true,
          dailyPesoCapCylinders: 25,
          carStationTariffInr: 1800,
          truckStationTariffPerCylInr: 900,
          bookingConsent: 'BOOKING_ENABLED',
          onboardingStatus: 'PARTNER_ACTIVE',
          seedDefaultWeekdayQuotas: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(createHeavy.status).toBe(201);

    const truckQuota = await db
      .prepare(
        `SELECT max_vehicles, max_cylinders
         FROM station_weekday_quotas
         WHERE station_id = 'stn-heavy' AND slot_code = 'AM_0800_TRUCK' LIMIT 1`
      )
      .first<{ max_vehicles: number; max_cylinders: number }>();
    expect(truckQuota).toEqual({ max_vehicles: 1, max_cylinders: 12 });

    const dayA = futureWeekdayIso(3);
    const dayB = futureWeekdayIso(6);

    // Public DIRECT_WEB: 9 rejected, 6–8 accepted
    const web9 = await postPublicReservation(
      env,
      {
        stationId: 'stn-heavy',
        slotDate: dayA,
        slotCode: 'AM_0800_TRUCK',
        vehicleRegistration: 'HR26HV0007',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 9,
        acceptedDisclosures: true,
      },
      '10.96.0.1'
    );
    expect(web9.status).toBe(400);
    expect(((await web9.json()) as any).error?.code).toBe('PUBLIC_CYLINDER_LIMIT_EXCEEDED');

    const web6 = await postPublicReservation(
      env,
      {
        stationId: 'stn-heavy',
        slotDate: dayA,
        slotCode: 'AM_0800_TRUCK',
        vehicleRegistration: 'HR26HV0006',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 6,
        acceptedDisclosures: true,
      },
      '10.96.0.2'
    );
    expect(web6.status).toBe(201);
    for (const count of [7,8]) {
      const date = futureWeekdayIso(count===7 ? 15 : 19);
      const reserve = (suffix:number) => postPublicReservation(env,{
        stationId:'stn-heavy',slotDate:date,slotCode:'AM_0800_TRUCK',
        vehicleRegistration:'HR26HV'+(count*1000+suffix),vehicleClass:'TRUCK_BUS',
        bookedCylinderCount:count,acceptedDisclosures:true,
      },'10.95.'+count+'.'+suffix);
      const responses = await Promise.all([reserve(1),reserve(2)]);
      expect(responses.filter(r=>r.status===201)).toHaveLength(1);
      const allocation=await db.prepare("SELECT booked_vehicles,booked_cylinders FROM station_slot_allocations WHERE station_id='stn-heavy' AND slot_date=? AND slot_code='AM_0800_TRUCK'").bind(date).first();
      expect(allocation).toEqual({booked_vehicles:1,booked_cylinders:count});
    }

    const deskSlots = async (auth: boolean, desk: boolean) => {
      const url = new URL('https://hsr.example/api/booking/reserve-slot/');
      url.search = new URLSearchParams({ stationId: 'stn-heavy', date: dayB, vehicleClass: 'TRUCK', cylinderCount: '12',
        bookingSource: desk ? 'FLEET_DESK' : 'DIRECT_WEB' }).toString();
      return reserveSlotGet({ request: new Request(url, { headers: auth ? ownerHeaders : {} }), url, locals: { runtime: { env } } } as any);
    };
    expect((await deskSlots(true, false)).status).toBe(400);
    expect((await deskSlots(false, true)).status).toBe(401);
    const deskOpen = await deskSlots(true, true);
    expect(deskOpen.status).toBe(200);
    expect((await deskOpen.json() as any).data.slots).toContainEqual(expect.objectContaining({
      slotCode: 'AM_0800_TRUCK', isAvailable: true, remainingCylinders: 12,
    }));

    // FLEET_DESK: 13 rejected, 12 accepted and consumes 12 cylinders
    const fleet13 = await postPublicReservation(
      env,
      {
        stationId: 'stn-heavy',
        slotDate: dayB,
        slotCode: 'AM_0800_TRUCK',
        vehicleRegistration: 'HR26HV0013',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 13,
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
      '10.96.0.3'
    );
    expect(fleet13.status).toBe(400);

    const fleet12 = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          stationId: 'stn-heavy',
          slotDate: dayB,
          slotCode: 'AM_0800_TRUCK',
          vehicleRegistration: 'HR26HV0012',
          vehicleClass: 'TRUCK_BUS',
          bookedCylinderCount: 12,
          customerName: 'Test Owner', customerMobile: '9811223344',
          bookingSource: 'FLEET_DESK',
          acceptedDisclosures: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(fleet12.status).toBe(201);

    const allocDayB = await db
      .prepare('SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = ? AND slot_date = ? AND slot_code = ?')
      .bind('stn-heavy', dayB, 'AM_0800_TRUCK')
      .first<any>();
    expect(allocDayB).toEqual({ booked_vehicles: 1, booked_cylinders: 12 });

    // Separate vehicle vs cylinder limits + GET cylinderCount availability + concurrency race
    const dayC = futureWeekdayIso(9);
    const dowC = new Date(`${dayC}T00:00:00Z`).getUTCDay();
    await db
      .prepare(
        `UPDATE station_weekday_quotas
         SET max_vehicles = 2, max_cylinders = 12
         WHERE station_id = 'stn-heavy' AND day_of_week = ? AND slot_code = 'AM_0800_TRUCK'`
      )
      .bind(dowC)
      .run();

    const cFirst = await postPublicReservation(
      env,
      {
        stationId: 'stn-heavy',
        slotDate: dayC,
        slotCode: 'AM_0800_TRUCK',
        vehicleRegistration: 'HR26HV1001',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 6,
        acceptedDisclosures: true,
      },
      '10.96.0.4'
    );
    expect(cFirst.status).toBe(201);

    const avail7 = await reserveSlotGet({
      url: new URL(`https://hsr.example/api/booking/reserve-slot/?stationId=stn-heavy&date=${dayC}&cylinderCount=7`),
      locals: { runtime: { env } },
    } as any);
    const truckAvail7 = ((await avail7.json()) as any).data.slots.find((s: any) => s.slotCode === 'AM_0800_TRUCK');
    expect(truckAvail7.isAvailable).toBe(false);

    const avail6 = await reserveSlotGet({
      url: new URL(`https://hsr.example/api/booking/reserve-slot/?stationId=stn-heavy&date=${dayC}&cylinderCount=6`),
      locals: { runtime: { env } },
    } as any);
    const truckAvail6 = ((await avail6.json()) as any).data.slots.find((s: any) => s.slotCode === 'AM_0800_TRUCK');
    expect(truckAvail6.isAvailable).toBe(true);

    const fleet7Over = await reserveSlotPost({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          stationId: 'stn-heavy',
          slotDate: dayC,
          slotCode: 'AM_0800_TRUCK',
          vehicleRegistration: 'HR26HV1002',
          vehicleClass: 'TRUCK_BUS',
          bookedCylinderCount: 7,
          customerName: 'Test Owner', customerMobile: '9811223344',
          bookingSource: 'FLEET_DESK',
          acceptedDisclosures: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(fleet7Over.status).toBe(409);

    const [race1, race2] = await Promise.all([
      postPublicReservation(
        env,
        {
          stationId: 'stn-heavy',
          slotDate: dayC,
          slotCode: 'AM_0800_TRUCK',
          vehicleRegistration: 'HR26HV1003',
          vehicleClass: 'TRUCK_BUS',
          bookedCylinderCount: 6,
          acceptedDisclosures: true,
        },
        '10.96.0.5'
      ),
      postPublicReservation(
        env,
        {
          stationId: 'stn-heavy',
          slotDate: dayC,
          slotCode: 'AM_0800_TRUCK',
          vehicleRegistration: 'HR26HV1004',
          vehicleClass: 'TRUCK_BUS',
          bookedCylinderCount: 6,
          acceptedDisclosures: true,
        },
        '10.96.0.6'
      ),
    ]);
    expect([race1.status, race2.status].sort((a, b) => a - b)).toEqual([201, 409]);

    const allocDayC = await db
      .prepare('SELECT booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id = ? AND slot_date = ? AND slot_code = ?')
      .bind('stn-heavy', dayC, 'AM_0800_TRUCK')
      .first<any>();
    expect(allocDayC).toEqual({ booked_vehicles: 2, booked_cylinders: 12 });
  });

  it('enforces acceptedDisclosures, pre-write UPI VPA check, 0 default fees, REFUND_PENDING cancellation & terminal verify guards', async () => {
    const slotDate = futureWeekdayIso(3);
    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const ownerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    const missingConsent = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26DC0001',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
      },
      '10.97.0.1'
    );
    expect(missingConsent.status).toBe(400);
    expect(((await missingConsent.json()) as any).error?.code).toBe('DISCLOSURE_REQUIRED');

    await db.prepare("UPDATE business_settings SET vpa_id = 'SETUP_REQUIRED', vpa_payee_name = 'SETUP_REQUIRED' WHERE id = 1").run();
    const unconfiguredPay = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26UP0001',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.97.0.2'
    );
    expect(unconfiguredPay.status).toBe(422);
    expect(((await unconfiguredPay.json()) as any).error?.code).toBe('ONLINE_PAYMENT_UNAVAILABLE');
    const orphanCount = await db
      .prepare("SELECT COUNT(*) AS cnt FROM station_bookings WHERE vehicle_registration = 'HR26UP0001'")
      .first<{ cnt: number }>();
    expect(orphanCount?.cnt).toBe(0);

    await db.prepare("UPDATE business_settings SET vpa_id = 'hsr@upi', vpa_payee_name = 'HSR Green Energy' WHERE id = 1").run();

    await adminStationsPost({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          id: 'stn-free-truck',
          name: 'Unconfigured Fee Station',
          legalEntityName: 'Unconfigured Co',
          pesoLicenseNo: 'A/G/NC/HN/GCT/991',
          pesoValidUntil: '2028-12-31',
          state: 'Haryana',
          district: 'Rewari',
          cityOrHub: 'Bawal',
          addressLine: 'NH-48 Free Corridor',
          supportsCars: true,
          supportsHeavyTrucksBuses: true,
          carStationTariffInr: 1800,
          truckStationTariffPerCylInr: 900,
          bookingConsent: 'BOOKING_ENABLED',
          onboardingStatus: 'PARTNER_ACTIVE',
          seedDefaultWeekdayQuotas: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);

    const zeroFeeRes = await postPublicReservation(
      env,
      {
        stationId: 'stn-free-truck',
        slotDate,
        slotCode: 'AM_0800_TRUCK',
        vehicleRegistration: 'HR26ZF0001',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 4,
        acceptedDisclosures: true,
      },
      '10.97.0.3'
    );
    expect(zeroFeeRes.status).toBe(201);
    const zeroFeeData = ((await zeroFeeRes.json()) as any).data;
    expect(zeroFeeData.platformFeeInr).toBe(0);
    expect(zeroFeeData.status).toBe('CONFIRMED');

    await adminStationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({
          action: 'UPDATE_TARIFF',
          stationId: 'stn-free-truck',
          defaultTruckFlatPlatformFeeInr: 350,
        }),
      }),
      locals: { runtime: { env } },
    } as any);

    const explicitFeeRes = await postPublicReservation(
      env,
      {
        stationId: 'stn-free-truck',
        slotDate: futureWeekdayIso(6),
        slotCode: 'AM_0800_TRUCK',
        vehicleRegistration: 'HR26ZF0002',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 4,
        acceptedDisclosures: true,
      },
      '10.97.0.4'
    );
    expect(explicitFeeRes.status).toBe(201);
    expect(((await explicitFeeRes.json()) as any).data.platformFeeInr).toBe(350);

    const paidRes = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26RF0001',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.97.0.5'
    );
    expect(paidRes.status).toBe(201);
    const paidBooking = ((await paidRes.json()) as any).data;

    expect(
      (
        await staffPaymentsPost({
          request: new Request('https://hsr.example/api/staff/payments/', {
            method: 'POST',
            headers: ownerHeaders,
            body: JSON.stringify({
              bookingId: paidBooking.bookingId,
              amountPaise: 19900,
              paymentMode: 'CASH',
              markAsVerified: true,
            }),
          }),
          locals: { runtime: { env } },
        } as any)
      ).status
    ).toBe(200);

    const delRes = await reserveSlotDelete({
      request: new Request('https://hsr.example/api/booking/reserve-slot/', {
        method: 'DELETE',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json' },
        body: JSON.stringify({
          bookingId: paidBooking.bookingId,
          cancelToken: paidBooking.cancelToken,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(delRes.status).toBe(200);
    const delFee = await db
      .prepare('SELECT payment_status, refunded_at FROM booking_platform_fees WHERE booking_id = ?')
      .bind(paidBooking.bookingId)
      .first<any>();
    expect(delFee?.payment_status).toBe('REFUND_PENDING');
    expect(delFee?.refunded_at).toBeNull();

    const verifyRefundPending = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          bookingId: paidBooking.bookingId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(verifyRefundPending.status).toBe(409);

    await db
      .prepare("UPDATE station_bookings SET payment_state = 'REFUNDED' WHERE id = ?")
      .bind(paidBooking.bookingId)
      .run();
    const verifyRefunded = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          bookingId: paidBooking.bookingId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(verifyRefunded.status).toBe(409);

    const noShowId = 'sb_noshow_guard_01';
    await db
      .prepare(
        `INSERT INTO station_bookings (
          id, station_id, slot_date, slot_code, vehicle_registration, vehicle_class,
          booked_cylinder_count, customer_name, customer_mobile,
          station_payable_inr, platform_fee_inr, booking_source, intake_channel,
          partner_status, status, cancel_token_hash, empty_tank_confirmed_at,
          platform_fee_label_snapshot, capacity_mode_snapshot, partner_commitment_state,
          payment_state, hold_expires_at, uses_hsr_allocation
        ) VALUES (
          ?, 'stn-alpha', ?, 'AM_1100_CAR', 'HR26NS0001', 'CAR',
          1, 'NoShow Customer', '+919876500999',
          1800, 199, 'DIRECT_WEB', NULL,
          'ACCEPTED', 'NO_SHOW', ?, datetime('now'),
          'Express Slot Pass', 'PREALLOCATED_HSR_QUOTA', 'PREALLOCATED',
          'PENDING', NULL, 0
        )`
      )
      .bind(noShowId, slotDate, sha256('noshow-tok-01'))
      .run();
    await db
      .prepare(
        `INSERT INTO booking_platform_fees (
          booking_id, station_id, fee_type, gross_fee_inr,
          taxable_value_paise, cgst_paise, sgst_paise, igst_paise, gst_rate_bps, payment_status
        ) VALUES (?, 'stn-alpha', 'PLATFORM_CONVENIENCE_FEE', 199, 19900, 0, 0, 0, 0, 'PENDING')`
      )
      .bind(noShowId)
      .run();

    const verifyNoShow = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          bookingId: noShowId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(verifyNoShow.status).toBe(409);
  });

  it('settles sb_... via bookingCode (preserving legacy), saves setAsDefault, and allows 1-12 offline intake without HSR quotas', async () => {
    const slotDate = futureWeekdayIso(3);
    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', env);
    const deskToken = await createStaffSessionToken('desk@hsr.test', 'RECEPTIONIST', env);
    const ownerHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };
    const deskHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${deskToken}`,
      origin: 'https://hsr.example',
      'content-type': 'application/json',
    };

    const sbCreate = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleRegistration: 'HR26SB0001',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        acceptedDisclosures: true,
      },
      '10.98.0.1'
    );
    expect(sbCreate.status).toBe(201);
    const sbData = ((await sbCreate.json()) as any).data;

    const wrongFee = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST', headers: ownerHeaders,
        body: JSON.stringify({ bookingId: sbData.bookingId, amountPaise: 150000, paymentMode: 'CASH', markAsVerified: true }),
      }), locals: { runtime: { env } },
    } as any);
    expect(wrongFee.status).toBe(409);
    expect((await wrongFee.json() as any).error.code).toBe('FEE_AMOUNT_MISMATCH');
    expect(await db.prepare('SELECT payment_status FROM booking_platform_fees WHERE booking_id=?').bind(sbData.bookingId).first())
      .toEqual({ payment_status: 'PENDING' });

    const settleByCode = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          bookingCode: sbData.bookingId,
          amountPaise: 19900,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(settleByCode.status).toBe(200);
    expect(((await settleByCode.json()) as any).data).toMatchObject({
      bookingId: sbData.bookingId,
      bookingStatus: 'CONFIRMED',
      paymentState: 'VERIFIED',
    });

    // Legacy bookings settlement by bookingCode still works
    await db.exec(`
      INSERT OR IGNORE INTO weekly_schedule (weekday, is_open, open_time, close_time, daily_capacity, slot_duration_minutes, config_version)
      VALUES (1, 1, '09:00', '17:00', 10, 60, 99);
      INSERT OR IGNORE INTO slot_templates (id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, sort_order, interval_minutes)
      VALUES (9951, 99, '09:00 AM', '09:00 AM', '09:00', '09:20', 1, 1, 20);
      INSERT OR IGNORE INTO daily_slot_snapshots (id, service_date, weekday, slot_template_id, config_version, slot_label_en, slot_label_hi, start_time, end_time, slot_capacity, daily_capacity, is_closed, interval_minutes, is_public)
      VALUES (9951, '${slotDate}', 1, 9951, 99, '09:00 AM', '09:00 AM', '09:00', '09:20', 1, 10, 0, 20, 1);
      INSERT OR IGNORE INTO customers (id, name, mobile_e164) VALUES (9001, 'Legacy A1', '+919800009001');
      INSERT OR IGNORE INTO vehicles (id, registration_normalized, registration_display, normalized_reg_no, display_reg_no)
      VALUES (9001, 'HR26LEG001', 'HR-26-LEG-001', 'HR26LEG001', 'HR-26-LEG-001');
      INSERT OR IGNORE INTO contact_phones (id, phone_e164, display_phone) VALUES ('ph_leg_a1', '+919800009001', '9800009001');
      INSERT OR IGNORE INTO parties (id, full_name) VALUES ('pty_leg_a1', 'Legacy A1');
      INSERT OR IGNORE INTO booking_groups (id, group_reference, booker_party_id, booker_phone_id, source_channel, subtotal_paise, total_payable_paise)
      VALUES ('bg_leg_a1', 'HSR-A1-LEG01', 'pty_leg_a1', 'ph_leg_a1', 'WEB_PUBLIC', 200000, 200000);
      INSERT INTO bookings (
        id, booking_code, status_token_hash, source, reservation_state, payment_state, service_date, slot_snapshot_id,
        customer_id, vehicle_id, category_id, category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot,
        base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot, total_price_paise_snapshot,
        advance_paise_snapshot, balance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
        slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot, config_version_snapshot,
        booking_group_id, station_id
      ) VALUES (
        9001, 'HSR-A1-LEG01', 'hash-a1-leg01', 'WEB', 'CONFIRMED', 'PAID_AT_COUNTER', '${slotDate}', 9951,
        9001, 9001, 4, 'Car', 'Car', 1, 200000, 0, 0, 200000, 0, 200000, '09:00 AM', '09:00 AM', '09:00', '09:20', 1, 10, 99,
        'bg_leg_a1', 'stn-alpha'
      );
    `);

    const settleLegacy = await staffPaymentsPost({
      request: new Request('https://hsr.example/api/staff/payments/', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          bookingCode: 'HSR-A1-LEG01',
          amountPaise: 200000,
          paymentMode: 'CASH',
          markAsVerified: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(settleLegacy.status).toBe(200);
    expect(((await settleLegacy.json()) as any).data.bookingCode).toBe('HSR-A1-LEG01');

    const assignRes = await adminStationsPatch({
      request: new Request('https://hsr.example/api/admin/stations/', {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({
          action: 'ASSIGN_STAFF',
          stationId: 'stn-beta',
          staffEmailOrPhone: 'desk@hsr.test',
          staffRole: 'STATION_OPERATOR',
          setAsDefault: true,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(assignRes.status).toBe(200);
    const deskRow = await db
      .prepare("SELECT default_station_id FROM staff_users WHERE email = 'desk@hsr.test'")
      .first<{ default_station_id: string }>();
    expect(deskRow?.default_station_id).toBe('stn-beta');

    await db
      .prepare(
        `UPDATE stations
         SET supports_heavy_trucks_buses = 1, daily_peso_cap_cylinders = 20, daily_peso_cap_confirmed = 1
         WHERE id = 'stn-beta'`
      )
      .run();

    const walk12 = await manualBookingsPost({
      request: new Request('https://hsr.example/api/admin/manual-bookings/', {
        method: 'POST',
        headers: deskHeaders,
        body: JSON.stringify({
          mode: 'STATION_INTAKE',
          stationId: 'stn-beta',
          slotDate,
          slotCode: 'OFFLINE_WALKIN',
          intakeChannel: 'WALK_IN',
          vehicleClass: 'TRUCK_BUS',
          bookedCylinderCount: 12,
          vehicleRegistration: 'HR26OF0012',
          customerName: 'Walkin Truck',
          customerMobile: '9876500555',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(walk12.status).toBe(201);

    const phone8 = await manualBookingsPost({
      request: new Request('https://hsr.example/api/admin/manual-bookings/', {
        method: 'POST',
        headers: deskHeaders,
        body: JSON.stringify({
          mode: 'STATION_INTAKE',
          stationId: 'stn-beta',
          slotDate,
          slotCode: 'OFFLINE_PHONE',
          intakeChannel: 'DIRECT_STATION_PHONE',
          vehicleClass: 'TRUCK_BUS',
          bookedCylinderCount: 8,
          vehicleRegistration: 'HR26OF0008',
          customerName: 'Phone Truck',
          customerMobile: '9876500556',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(phone8.status).toBe(201);

    const walkOverCap = await manualBookingsPost({
      request: new Request('https://hsr.example/api/admin/manual-bookings/', {
        method: 'POST',
        headers: deskHeaders,
        body: JSON.stringify({
          mode: 'STATION_INTAKE',
          stationId: 'stn-beta',
          slotDate,
          slotCode: 'OFFLINE_WALKIN',
          intakeChannel: 'WALK_IN',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          vehicleRegistration: 'HR26OF0001',
          customerName: 'Overflow Walkin',
          customerMobile: '9876500557',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(walkOverCap.status).toBe(409);
    expect(((await walkOverCap.json()) as any).error?.code).toBe('DAILY_CAPACITY_FULL');

    // Frontend & embed alignment contract assertions
    const [inlineSrc, embedSrc, stationsUiSrc] = await Promise.all([
      fs.readFile('src/components/booking/InlineBooking.tsx', 'utf8'),
      fs.readFile('public/embed.js', 'utf8'),
      fs.readFile('src/pages/admin/stations.astro', 'utf8'),
    ]);
    expect(inlineSrc).toContain('<CylinderPicker');
    expect(inlineSrc).not.toContain('?? 499');
    expect(inlineSrc).toContain('acceptedDisclosures,');
    expect(embedSrc).toContain("buildSafeUrl('/book/'");
    expect(embedSrc).not.toContain('reserve-slot');
    expect(embedSrc).not.toContain('Math.min(6,');
    expect(stationsUiSrc).toContain('setAsDefault:');
    expect(stationsUiSrc).not.toContain('setAsDefaultStation:');
  });

  async function pendingPayment() {
    const res = await postPublicReservation(env, {
      stationId: 'stn-alpha', slotDate: futureWeekdayIso(2), slotCode: 'AM_1100_CAR',
      vehicleClass: 'CAR', bookedCylinderCount: 1, vehicleRegistration: 'HR26AT0100',
      customerName: 'Deadline Test', customerMobile: '9876500901',
      bookingSource: 'DIRECT_WEB', acceptedDisclosures: true,
    }, '10.22.5.1');
    expect(res.status).toBe(201);
    const { bookingId: bookingCode, statusToken } = (await res.json() as any).data;
    const deadline = (value: string) => db.prepare(
      'UPDATE station_bookings SET hold_expires_at = ? WHERE id = ?'
    ).bind(value, bookingCode).run();
    const r2 = makeMockR2Bucket();
    const submit = async (upload: boolean) => {
      const form = new FormData();
      form.append('bookingCode', bookingCode);
      form.append('statusToken', statusToken);
      form.append('file', new File([new Uint8Array([137,80,78,71,13,10,26,10,0,0])], 'proof.png', {type:'image/png'}));
      const endpoint = upload ? uploadEvidencePost : submitEvidencePost;
      return endpoint({
        request: new Request('https://hsr.example/api/booking/' + (upload ? 'upload' : 'submit') + '-evidence/', {
          method: 'POST', headers: { origin: 'https://hsr.example', 'cf-connecting-ip': '10.22.5.2' },
          body: upload ? form : JSON.stringify({ bookingCode, statusToken, utr: '432198765432', source: 'WEB' }),
        }),
        locals: { runtime: { env: makeEnv(db, { EVIDENCE_BUCKET: r2 }) } },
      } as any);
    };
    return { bookingCode, deadline, submit, r2 };
  }

  for (const upload of [false, true]) {
    it.each([
      ['2030-06-01 12:01:00', '2030-06-01T12:00:59.999Z', true],
      ['2030-06-01 12:01:00', '2030-06-01T12:01:00.000Z', false],
      ['2030-06-01T12:01:00.000Z', '2030-06-01T12:01:00.001Z', false],
      ['2030-06-02 00:00:00', '2030-06-01T23:59:59.999Z', true],
    ] as const)((upload ? 'receipt' : 'UTR') + ' deadline %s at %s', async (end, now, valid) => {
      const {deadline, submit, r2} = await pendingPayment();
      await deadline(end);
      // Freeze SQLite's clock, leaving the production comparison and triggers intact.
      const prepare = db.prepare.bind(db);
      vi.spyOn(db, 'prepare').mockImplementation(sql => prepare(sql.replaceAll("'now'", "'" + now + "'")));
      const response = await submit(upload);
      if (valid) expect(response.status).toBe(200);
      else expect([404,409]).toContain(response.status);
      expect(r2.store.size).toBe(upload && valid ? 1 : 0);
      expect(await expirePendingStationSlots(db)).toBe(valid ? 0 : 1);
    });
  }

  it.each([true,false])('rejects legacy holds past the fallback deadline before cron (upload=%s)', async upload => {
    const {bookingCode,submit,r2}=await pendingPayment();
    await db.prepare("UPDATE station_bookings SET hold_expires_at=NULL,created_at=datetime('now','-2 days') WHERE id=?").bind(bookingCode).run();
    expect((await submit(upload)).status).toBe(404);
    expect(r2.store.size).toBe(0);
    const counts=await Promise.all([expirePendingStationSlots(db),expirePendingStationSlots(db)]);
    expect(counts[0]+counts[1]).toBe(1);
  });

  it('deletes staged evidence when cron expires the hold during R2 upload', async () => {
    const {deadline, submit, r2} = await pendingPayment();
    const put = r2.put.bind(r2);
    vi.spyOn(r2,'put').mockImplementation(async (...args) => {
      const staged = await put(...args);
      await deadline('2020-01-01 00:00:00');
      expect(await expirePendingStationSlots(db)).toBe(1);
      return staged;
    });
    expect((await submit(true)).status).toBe(409);
    expect(r2.store.size).toBe(0);
    expect(await expirePendingStationSlots(db)).toBe(0);
  });

  it('respects a partner extension made between cron selection and expiry', async () => {
    const {deadline, bookingCode} = await pendingPayment();
    await deadline('2020-01-01 00:00:00');
    const batch = db.batch.bind(db);
    vi.spyOn(db,'batch').mockImplementationOnce(async stmts => {
      await deadline('2099-01-01T00:00:00.000Z');
      return batch(stmts);
    });
    expect(await expirePendingStationSlots(db)).toBe(0);
    expect(await db.prepare('SELECT status FROM station_bookings WHERE id=?').bind(bookingCode).first('status')).toBe('PENDING');
  });

  it('supports station_bookings statusToken, UTR evidence, R2 upload, cron immunity, and zero-PII /api/status lookup', async () => {
    const slotDate = futureWeekdayIso(2);
    const dow = new Date(`${slotDate}T00:00:00Z`).getUTCDay();
    await db
      .prepare(
        `INSERT OR IGNORE INTO station_weekday_quotas (
          station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
          vehicle_class, max_vehicles, max_cylinders, is_enabled
        ) VALUES
          ('stn-alpha', ?, 'PM_1400_CAR', '14:00', '16:30', 'CAR', 2, 4, 1),
          ('stn-alpha', ?, 'AM_0800_TRUCK', '08:00', '11:00', 'TRUCK_BUS', 2, 12, 1)`
      )
      .bind(dow, dow)
      .run();

    // 1. Paid station booking returns statusToken, statusTrackerUrl, r2UploadAvailable, and grievanceOfficer
    const paidRes = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_1100_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR26AT0001',
        customerName: 'A2 Hidden Name',
        customerMobile: '9876500901',
        bookingSource: 'DIRECT_WEB',
        acceptedDisclosures: true,
      },
      '10.22.0.1'
    );
    expect(paidRes.status).toBe(201);
    const paidData = ((await paidRes.json()) as any).data;
    expect(paidData.status).toBe('PENDING');
    expect(paidData.platformFeeInr).toBe(199);
    expect(typeof paidData.statusToken).toBe('string');
    expect(paidData.statusToken.length).toBeGreaterThanOrEqual(24);
    expect(paidData.statusToken).not.toBe(paidData.cancelToken);
    expect(paidData.statusTrackerUrl).toBe(`/booking-status/${paidData.statusToken}/`);
    expect(paidData.r2UploadAvailable).toBe(false);
    expect(paidData.grievanceOfficer?.email).toBeTruthy();

    // Verify status_token_hash stored securely (not plaintext)
    const sbRow = await db
      .prepare('SELECT status_token_hash FROM station_bookings WHERE id = ?')
      .bind(paidData.bookingId)
      .first<{ status_token_hash: string | null }>();
    expect(sbRow?.status_token_hash).toBe(sha256(paidData.statusToken));

    // Zero-fee station booking returns truckNoshowStationShareInr: 0 (no hardcoded 250)
    await db
      .prepare('UPDATE stations SET default_truck_flat_platform_fee_inr = 0, default_car_platform_fee_inr = 0 WHERE id = ?')
      .bind('stn-alpha')
      .run();
    const zeroTruckRes = await postPublicReservation(
      env,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'AM_0800_TRUCK',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 4,
        vehicleRegistration: 'HR26AT0002',
        customerName: 'Zero Fee Truck',
        customerMobile: '9876500902',
        bookingSource: 'DIRECT_WEB',
        acceptedDisclosures: true,
      },
      '10.22.0.2'
    );
    expect(zeroTruckRes.status).toBe(201);
    const zeroTruckData = ((await zeroTruckRes.json()) as any).data;
    expect(zeroTruckData.platformFeeInr).toBe(0);
    expect(zeroTruckData.truckNoshowStationShareInr).toBe(0);

    // 2. Tampered token rejected by submit-evidence; valid UTR moves to PENDING_VERIFICATION / EVIDENCE_SUBMITTED without settling fee
    const badUtrRes = await submitEvidencePost({
      request: new Request('https://hsr.example/api/booking/submit-evidence/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json', 'cf-connecting-ip': '10.22.0.10' },
        body: JSON.stringify({
          bookingCode: paidData.bookingId,
          statusToken: 'x'.repeat(32),
          utr: '432198765432',
          source: 'WEB',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(badUtrRes.status).toBeGreaterThanOrEqual(400);

    const goodUtrRes = await submitEvidencePost({
      request: new Request('https://hsr.example/api/booking/submit-evidence/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json', 'cf-connecting-ip': '10.22.0.11' },
        body: JSON.stringify({
          bookingCode: paidData.bookingId,
          statusToken: paidData.statusToken,
          utr: '432198765432',
          source: 'WEB',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(goodUtrRes.status).toBe(200);
    expect(((await goodUtrRes.json()) as any).data).toMatchObject({
      paymentState: 'EVIDENCE_SUBMITTED',
      reservationState: 'PENDING_VERIFICATION',
    });

    const feeAfterUtr = await db
      .prepare('SELECT payment_status, payment_ref, payment_channel FROM booking_platform_fees WHERE booking_id = ?')
      .bind(paidData.bookingId)
      .first<any>();
    expect(feeAfterUtr?.payment_status).toBe('PENDING');
    expect(feeAfterUtr?.payment_ref).toBe('432198765432');
    expect(feeAfterUtr?.payment_channel).toBe('UPI_QR');

    // 3. After UTR submission, cron expiry must NOT auto-expire even when hold_expires_at is in the past
    await db
      .prepare("UPDATE station_bookings SET hold_expires_at = datetime('now', '-30 minutes') WHERE id = ?")
      .bind(paidData.bookingId)
      .run();
    const expiredCount = await expirePendingStationSlots(db as unknown as D1Database);
    expect(expiredCount).toBe(0);
    const sbAfterCron = await db
      .prepare('SELECT status, payment_submitted_at FROM station_bookings WHERE id = ?')
      .bind(paidData.bookingId)
      .first<any>();
    expect(sbAfterCron?.status).toBe('PENDING');
    expect(sbAfterCron?.payment_submitted_at).toBeTruthy();

    // 4. R2 upload-evidence works for station_bookings when EVIDENCE_BUCKET is bound & logs audit + evidence
    await db
      .prepare('UPDATE stations SET default_car_platform_fee_inr = 199 WHERE id = ?')
      .bind('stn-alpha')
      .run();
    const r2 = makeMockR2Bucket();
    const envWithR2 = makeEnv(db, { EVIDENCE_BUCKET: r2 });
    const paidR2Res = await postPublicReservation(
      envWithR2,
      {
        stationId: 'stn-alpha',
        slotDate,
        slotCode: 'PM_1400_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR26AT0003',
        customerName: 'A2 Upload Customer',
        customerMobile: '9876500903',
        bookingSource: 'DIRECT_WEB',
        acceptedDisclosures: true,
      },
      '10.22.0.3'
    );
    expect(paidR2Res.status).toBe(201);
    const paidR2Data = ((await paidR2Res.json()) as any).data;
    expect(paidR2Data.r2UploadAvailable).toBe(true);

    // Duplicate UTR on another station_booking must fail cleanly
    const dupUtrRes = await submitEvidencePost({
      request: new Request('https://hsr.example/api/booking/submit-evidence/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'content-type': 'application/json', 'cf-connecting-ip': '10.22.0.12' },
        body: JSON.stringify({
          bookingCode: paidR2Data.bookingId,
          statusToken: paidR2Data.statusToken,
          utr: '432198765432',
          source: 'WEB',
        }),
      }),
      locals: { runtime: { env: envWithR2 } },
    } as any);
    expect(dupUtrRes.status).toBeGreaterThanOrEqual(400);

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const formData = new FormData();
    formData.append('bookingCode', paidR2Data.bookingId);
    formData.append('statusToken', paidR2Data.statusToken);
    formData.append('file', new File([pngBytes], 'upi-proof.png', { type: 'image/png' }));

    const uploadRes = await uploadEvidencePost({
      request: new Request('https://hsr.example/api/booking/upload-evidence/', {
        method: 'POST',
        headers: { origin: 'https://hsr.example', 'cf-connecting-ip': '10.22.0.13' },
        body: formData,
      }),
      locals: { runtime: { env: envWithR2 } },
    } as any);
    expect(uploadRes.status).toBe(200);
    expect(((await uploadRes.json()) as any).data).toMatchObject({
      uploaded: true,
      paymentState: 'EVIDENCE_SUBMITTED',
      reservationState: 'PENDING_VERIFICATION',
    });
    expect(r2.store.size).toBe(1);

    // 5. Public GET /api/status/[bookingCode] supports station_bookings and exposes ZERO PII
    const badStatus = await statusGet({
      params: { bookingCode: paidData.bookingId },
      url: new URL(`https://hsr.example/api/status/${paidData.bookingId}?token=tamperedtoken000000000000000`),
      locals: { runtime: { env } },
    } as any);
    expect(badStatus.status).toBe(404);

    const goodStatus = await statusGet({
      params: { bookingCode: paidData.bookingId },
      url: new URL(`https://hsr.example/api/status/${paidData.bookingId}?token=${paidData.statusToken}`),
      locals: { runtime: { env } },
    } as any);
    expect(goodStatus.status).toBe(200);
    const statusJson: any = await goodStatus.json();
    const rawStatusStr = JSON.stringify(statusJson);
    expect(statusJson.data.bookingCode).toBe(paidData.bookingId);
    expect(statusJson.data.bookingType).toBe('STATION_BOOKING');
    expect(statusJson.data.reservationState).toBe('PENDING_VERIFICATION');
    expect(statusJson.data.paymentState).toBe('EVIDENCE_SUBMITTED');
    expect(statusJson.data.stationPayableInr).toBe(1800);
    expect(statusJson.data.platformFeeInr).toBe(199);
    expect(statusJson.data.customerName).toBeUndefined();
    expect(statusJson.data.customerMobile).toBeUndefined();
    expect(statusJson.data.vehicleRegistration).toBeUndefined();
    expect(rawStatusStr).not.toContain('A2 Hidden Name');
    expect(rawStatusStr).not.toContain('9876500901');
    expect(rawStatusStr).not.toContain('HR26AT0001');
  });

  it('enforces G.S.R. 789(E) disclosures, dynamic fee/refund copy (no false ₹250 when fee is 0), QR/UTR flow, and /booking-status/[token] station tracking', async () => {
    const [sheetSrc, bookStationSrc, trackerSrc, trackerLibSrc, finderSrc] = await Promise.all([
      fs.readFile('src/components/booking/InlineBooking.tsx', 'utf8'),
      fs.readFile('src/pages/book/[station].astro', 'utf8'),
      fs.readFile('src/pages/booking-status/[token].astro', 'utf8'),
      fs.readFile('src/lib/booking-status.ts', 'utf8'),
      fs.readFile('src/components/stations/StationFinder.tsx', 'utf8'),
    ]);

    // BookingBottomSheet G.S.R. 789(E) disclosures, unchecked consent, QR/UTR & tracker link
    const seller = await fs.readFile('src/components/booking/SellerDetails.tsx', 'utf8');
    expect(sheetSrc).toContain('<SellerDetails');
    expect(seller).toContain('legalEntityName');
    expect(seller).toContain('pesoLicense');
    expect(seller).toContain('pesoValidUntil');
    expect(seller).toContain('gstin');
    expect(sheetSrc).toContain('/legal/grievance/');
    expect(sheetSrc).toContain('useState(false)');
    expect(sheetSrc).toContain('acceptedDisclosures,');
    expect(sheetSrc).not.toContain('?? 250');
    expect(sheetSrc).not.toContain('₹250');
    expect(sheetSrc).toContain('/api/booking/submit-evidence/');
    expect(sheetSrc).toContain('/api/booking/upload-evidence/');
    expect(sheetSrc).toContain('/booking-status/');

    // book/[station].astro gates no-show penalty copy behind paid fee check
    expect(bookStationSrc).toContain('<InlineBooking');
    expect(sheetSrc).toContain('confirmation.platformFeeInr === 0');
    expect(bookStationSrc).not.toContain('data-noshow={platform?.truck_noshow_station_share_inr ?? 250}');

    // booking-status/[token].astro supports station_bookings securely by status_token_hash via booking-status.ts
    expect(trackerSrc).toContain('lookupBookingStatusByToken');
    expect(trackerLibSrc).toContain('FROM station_bookings');
    expect(trackerLibSrc).toContain('status_token_hash');
    expect(trackerLibSrc).not.toContain('OR b.booking_code =');

    // StationFinder removes dead disabled TWIN_CAR option from vehicle filter
    expect(finderSrc).not.toContain('<option value="TWIN_CAR" disabled>');
  });
});
