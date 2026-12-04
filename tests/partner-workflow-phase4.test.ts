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
import { GET as reserveSlotGet, POST as reserveSlotPost } from '../src/pages/api/booking/reserve-slot';
import { expirePendingStationSlots } from '../src/lib/cron-multiplexer';
import { createMockD1, type MockD1Database } from './helpers/d1-mock';

function makeEnv(db: MockD1Database): Env {
  return {
    DB: db as unknown as D1Database,
    SESSION_SECRET: 'phase4_test_secret_hsr_2026',
    ACCESS_TEAM_DOMAIN: 'hsr-test.cloudflareaccess.com',
    ACCESS_AUDIENCE: 'test-aud-phase4',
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
      body: JSON.stringify(body),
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
      .prepare(
        `INSERT INTO stations (
          id, name, legal_entity_name, peso_license_no, peso_valid_until,
          state, district, city_or_hub, address_line,
          supports_cars, supports_heavy_trucks_buses,
          car_station_tariff_inr, truck_station_tariff_per_cyl_inr,
          default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
          onboarding_status, booking_consent, peso_verified
        ) VALUES
          ('stn-alpha', 'Alpha Hydrotest', 'Alpha Energy Pvt Ltd', 'A/G/NC/HN/GCT/901', '2028-12-31',
           'Haryana', 'Rewari', 'Dharuhera', 'NH-48 Sector 4', 1, 1, 1800, 900, 199, 499, 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 1),
          ('stn-beta', 'Beta Hydrotest', 'Beta Fuels Pvt Ltd', 'A/G/NC/HN/GCT/902', '2028-12-31',
           'Haryana', 'Gurugram', 'Manesar', 'IMT Chowk', 1, 0, 1700, NULL, 199, 499, 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 1)`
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
    expect(loginSource).toContain("selected={initialRole === 'partner'}");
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
          pin: '7777',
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

    // 3. Verified PAID booking cancelled by partner -> booking_platform_fees transitions to REFUNDED with refunded_at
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
    expect(fee3?.payment_status).toBe('REFUNDED');
    expect(fee3?.refunded_at).toBeTruthy();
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

  it('unwraps { success, data } envelope and caps TRUCK_BUS DIRECT_WEB cylinders at 6 in BookingBottomSheet', async () => {
    const sheetSource = await fs.readFile('src/components/stations/BookingBottomSheet.tsx', 'utf8');
    expect(sheetSource).toContain('max={6}');
    expect(sheetSource).not.toContain("vehicleClass === 'TRUCK_BUS' ? 12 : 6");
    expect(sheetSource).toContain('payload?.data');
    expect(sheetSource).not.toContain('if (!payload?.station)');
    expect(sheetSource).not.toContain('setConfirmation(payload)');
  });
});
