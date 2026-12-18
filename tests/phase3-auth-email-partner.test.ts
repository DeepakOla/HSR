import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  env: {},
}));

import { POST as identifyPost } from '../src/pages/api/auth/identify';
import { POST as partnerPost } from '../src/pages/api/partner/schedule';
import { createStaffSessionToken, SESSION_COOKIE_NAME } from '../src/lib/auth';
import { dispatchOtpChallenge, sendTransactionalEmail } from '../src/lib/zero-cost-messaging';
import { createMockD1 } from './helpers/d1-mock';

describe('Phase 3: Unified Auth Identify, Partner Team RBAC & Cloudflare Email Dispatch', () => {
  it('identifies customer mobile, non-staff email, and registered staff/partner emails without leaking roles', async () => {
    const db = createMockD1();
    await db
      .prepare("INSERT INTO staff_users (email, role, staff_role, is_active) VALUES ('partner-boss@station.in', 'RECEPTIONIST', 'RECEPTIONIST', 1)")
      .run();

    const env = { DB: db } as any;
    const mkReq = (identifier: string) =>
      new Request('https://hsrcng.app/api/auth/identify/', {
        method: 'POST',
        headers: { Origin: 'https://hsrcng.app', 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier }),
      });

    const mobRes = await identifyPost({ request: mkReq('9811223344'), locals: { runtime: { env } } } as any);
    expect(mobRes.status).toBe(200);
    expect(((await mobRes.json()) as any).data.kind).toBe('MOBILE_CUSTOMER');

    const custEmailRes = await identifyPost({ request: mkReq('driver@example.com'), locals: { runtime: { env } } } as any);
    expect(custEmailRes.status).toBe(200);
    expect(((await custEmailRes.json()) as any).data.kind).toBe('EMAIL_CUSTOMER');

    const staffRes = await identifyPost({ request: mkReq('partner-boss@station.in'), locals: { runtime: { env } } } as any);
    const staffRaw = await staffRes.text();
    expect(staffRes.status).toBe(200);
    expect(JSON.parse(staffRaw).data.kind).toBe('STAFF_OR_PARTNER');
    expect(staffRaw).not.toContain('RECEPTIONIST');
    expect(staffRaw).not.toContain('STATION_OWNER');
  });

  it('allows STATION_OWNER to add/toggle station operators, while blocking STATION_OPERATOR & global OWNER escalation', async () => {
    const db = createMockD1();
    await db
      .prepare(
        `INSERT INTO stations (id, name, district, city_or_hub, address_line, onboarding_status)
         VALUES ('stn-p3', 'P3 Station', 'Rewari', 'Dharuhera', 'NH-48', 'PARTNER_ACTIVE')`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO staff_users (email, role, staff_role, default_station_id, can_access_all_stations, is_active)
         VALUES ('owner-p3@station.in', 'RECEPTIONIST', 'RECEPTIONIST', 'stn-p3', 0, 1),
                ('op-existing@station.in', 'RECEPTIONIST', 'RECEPTIONIST', 'stn-p3', 0, 1)`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
         VALUES ('stn-p3', 'owner-p3@station.in', 'STATION_OWNER', 1),
                ('stn-p3', 'op-existing@station.in', 'STATION_OPERATOR', 1)`
      )
      .run();

    const env = { DB: db, SESSION_SECRET: 'test-secret-phase3' } as any;
    const ownerTok = await createStaffSessionToken('owner-p3@station.in', 'RECEPTIONIST', env);
    const opTok = await createStaffSessionToken('op-existing@station.in', 'RECEPTIONIST', env);

    // 1. STATION_OPERATOR cannot add/manage team
    const opRes = await partnerPost({
      request: new Request('https://hsrcng.app/api/partner/schedule/', {
        method: 'POST',
        headers: {
          Origin: 'https://hsrcng.app',
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${opTok}`,
        },
        body: JSON.stringify({
          action: 'UPSERT_STAFF',
          stationId: 'stn-p3',
          email: 'rogue@station.in',
          pin: '123456',
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(opRes.status).toBe(403);

    // 2. STATION_OWNER can add an operator (forced to STATION_OPERATOR & scoped to stn-p3)
    const addRes = await partnerPost({
      request: new Request('https://hsrcng.app/api/partner/schedule/', {
        method: 'POST',
        headers: {
          Origin: 'https://hsrcng.app',
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${ownerTok}`,
        },
        body: JSON.stringify({
          action: 'UPSERT_STAFF',
          stationId: 'stn-p3',
          email: 'new-op@station.in',
          pin: '567890',
          stationRole: 'STATION_OWNER', // Should downgrade to STATION_OPERATOR for non-platform-owner
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(addRes.status).toBe(200);
    const addJson = (await addRes.json()) as any;
    expect(addJson.data.stationRole).toBe('STATION_OPERATOR');

    const addedRow = await db
      .prepare("SELECT role, default_station_id, can_access_all_stations, length(password_hash) AS pw_len FROM staff_users WHERE email = 'new-op@station.in'")
      .first<any>();
    expect(addedRow?.role).toBe('RECEPTIONIST');
    expect(addedRow?.default_station_id).toBe('stn-p3');
    expect(addedRow?.can_access_all_stations).toBe(0);
    expect(addedRow?.pw_len).toBeGreaterThan(20);

    // 3. Toggle deactivate
    const toggleRes = await partnerPost({
      request: new Request('https://hsrcng.app/api/partner/schedule/', {
        method: 'POST',
        headers: {
          Origin: 'https://hsrcng.app',
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${ownerTok}`,
        },
        body: JSON.stringify({
          action: 'TOGGLE_STAFF',
          stationId: 'stn-p3',
          email: 'new-op@station.in',
          isActive: false,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(toggleRes.status).toBe(200);
  });

  it('prioritizes Resend with Idempotency-Key when RESEND_API_KEY is set, falling back to Cloudflare EMAIL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 're_123' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const sendMock = vi.fn().mockResolvedValue(undefined);

    try {
      const resendResult = await dispatchOtpChallenge(
        {
          HSR_ENVIRONMENT: 'production', RESEND_API_KEY: 're_test_key',
          EMAIL: { send: sendMock } as any,
          EMAIL_FROM: 'HSR CNG Network <noreply@hsrcng.app>',
          PUBLIC_SITE_URL: 'https://hsrcng.app',
        },
        { identifier: 'driver@hsrcng.app', channel: 'EMAIL_MAGIC_LINK', code: '654321', magicToken: 'tok-123', idempotencyKey: 'chal_123' }
      );
      expect(resendResult).toEqual({ dispatched: true, provider: 'RESEND' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.resend.com/emails');
      expect((fetchMock.mock.calls[0][1] as any).headers['Idempotency-Key']).toBe('chal_123');
      expect(sendMock).not.toHaveBeenCalled();

      // When RESEND_API_KEY is unset, falls back to Cloudflare EMAIL binding
      const cfResult = await dispatchOtpChallenge(
        { HSR_ENVIRONMENT: 'production', EMAIL: { send: sendMock } as any, EMAIL_FROM: 'HSR CNG Network <noreply@hsrcng.app>', PUBLIC_SITE_URL: 'https://hsrcng.app' },
        { identifier: 'driver@hsrcng.app', channel: 'EMAIL_MAGIC_LINK', code: '654321', magicToken: 'tok-123' }
      );
      expect(cfResult).toEqual({ dispatched: true, provider: 'CLOUDFLARE_EMAIL' });
      expect(sendMock).toHaveBeenCalledTimes(1);
      expect(sendMock.mock.calls[0][0].from.email).toBe('noreply@hsrcng.app');
      expect(sendMock.mock.calls[0][0].from.name).toBe('HSR CNG Network');
      expect(sendMock.mock.calls[0][0].text).toContain('https://hsrcng.app/login/');
    } finally {
      vi.unstubAllGlobals();
    }

    // Without EMAIL or RESEND_API_KEY, returns NONE without calling external fetch
    const noneResult = await sendTransactionalEmail({}, { to: 'driver@example.com', subject: 'Test', text: 'Body' });
    expect(noneResult).toEqual({ dispatched: false, provider: 'NONE' });
  });
});
