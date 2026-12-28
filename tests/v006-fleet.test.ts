import { expect, it, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { hashMobileSha256 } from '../src/lib/crm-refs';
import { fleetSummary, openAssistance, plantPlanning } from '../src/lib/fleet-overview';
import { GET as fleetTab } from '../src/pages/api/admin/import-fleet-intake';
import { createStaffSessionToken, SESSION_COOKIE_NAME } from '../src/lib/auth';
import { POST } from '../src/pages/api/public/fleet-enquiry';
import { POST as adminEnquiriesPost } from '../src/pages/api/admin/enquiries';
import { syncToZohoCrm } from '../src/lib/zoho-crm';

vi.mock('cloudflare:workers', () => ({ env: {} }));
vi.mock('../src/lib/zoho-crm', () => ({
  syncToZohoCrm: vi.fn(async () => ({ success: true })),
  buildZohoDescription: JSON.stringify,
}));
const vehicle = { vehicleType: 'Bus', cylinderCount: 12 };
const lead = { consentGiven: true, contactName: 'Test Fleet', contactPhone: '9876543210', vehicles: [vehicle, vehicle] };
const post = (env: object, body: object = lead, waitUntil = vi.fn()) => POST({
  request: new Request('https://hsr.test/api/public/fleet-enquiry/', {
    method: 'POST', headers: { origin: 'https://hsr.test',
      'cf-connecting-ip': 'E2E_TEST_MODE' in env ? '192.0.2.10' : '192.0.2.11', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }),
  locals: { runtime: { env }, cfContext: { waitUntil } },
} as any);

it('never accepts a single heavy vehicle as a fleet or reports success without a durable consented lead', async () => {
  const DB = createMockD1();
  for (const change of [{ vehicles: [vehicle] }, { vehicles: [vehicle, { ...vehicle, cylinderCount: 13 }] },
    { consentGiven: false }, { contactPhone: '9999999999' }]) {
    expect((await post({ DB }, { ...lead, ...change })).status).toBe(400);
  }
  expect((await post({})).status).toBe(503);
  expect((await post({ DB, TURNSTILE_SECRET_KEY: 'test' })).status).toBe(403);
  await DB.prepare('INSERT INTO erasure_suppressions(mobile_sha256) VALUES (?)').bind(await hashMobileSha256(lead.contactPhone)).run();
  expect((await post({ DB })).status).toBe(409);
  expect(await DB.prepare("SELECT id FROM enquiries WHERE vehicle_class='FLEET'").first()).toBeNull();
});

it('only schedules the optional CRM export in production after D1 accepts the request', async () => {
  const env = { DB: createMockD1(), ZOHO_CLIENT_ID: 'test', ZOHO_CLIENT_SECRET: 'test', ZOHO_REFRESH_TOKEN: 'test' };
  const wait = vi.fn();
  expect((await post({ ...env, HSR_ENVIRONMENT: 'preview' }, lead, wait)).status).toBe(200);
  expect((await post({ ...env, HSR_ENVIRONMENT: 'production', E2E_TEST_MODE: '1' }, lead, wait)).status).toBe(200);
  expect(syncToZohoCrm).not.toHaveBeenCalled();
  expect(wait).not.toHaveBeenCalled();
  expect((await post({ ...env, HSR_ENVIRONMENT: 'production' }, lead, wait)).status).toBe(200);
  expect(wait).toHaveBeenCalledOnce();
  expect(syncToZohoCrm).toHaveBeenCalledOnce();
  const id = vi.mocked(syncToZohoCrm).mock.calls[0][2];
  expect(await env.DB.prepare('SELECT id FROM enquiries WHERE id=?').bind(id).first()).toEqual({ id });
});

it('reads migrated fleet tables without treating calculator users as callbacks or sharing Plant research', async () => {
  const DB = createMockD1();
  await DB.exec(`
    INSERT INTO due_date_assistance_requests(vehicle_registration, display_reg_no, voucher_code, status)
    VALUES ('HR26AA1234', 'HR26 AA 1234', 'help1', 'PENDING_ASSISTANCE'), ('HR26AA5678', 'HR26 AA 5678', 'help2', 'RESOLVED');
    INSERT INTO prelaunch_waitlist_leads(id, vehicle_registration, display_reg_no, phone_e164, contact_phone,
      calculated_expiry_date, days_until_expiry, voucher_code, source)
    VALUES ('calc1', 'HR26AA0011', 'HR26 AA 0011', '+919876543210', '9876543210', '2027-12-30', 100, 'expiry1', 'EXPIRY_CALCULATOR');
    INSERT INTO staff_users(email,role,is_active) VALUES('desk@ops.test','RECEPTIONIST',1);
  `);
  expect(await openAssistance(DB)).toEqual([expect.objectContaining({ registration: 'HR26 AA 1234' })]);
  expect(await fleetSummary(DB)).toMatchObject({ assistance: 1, calculations: 1 });
  expect(await plantPlanning(DB)).toHaveLength(3);
  const env = { DB, SESSION_SECRET: crypto.randomUUID() } as Env;
  const cookie = SESSION_COOKIE_NAME + '=' + await createStaffSessionToken('desk@ops.test', 'RECEPTIONIST', env);
  for (const tab of ['overview','competitors','properties','directory','rules']) {
    const url = new URL('https://hsr.test/api/admin/import-fleet-intake/?tab=' + tab);
    const res = await fleetTab({ request: new Request(url, { headers: { cookie } }), url, locals: { runtime: { env } } } as any);
    expect(res.status).toBe(tab === 'overview' ? 200 : 403);
    expect(JSON.stringify(await res.json())).not.toMatch(/9876543210|propertiesCount|competitorsCount/);
  }
});

it('allows CRM status updates to preserve full 6-vehicle fleet notes exceeding 500 characters', async () => {
  const DB = createMockD1();
  try {
    await DB.exec("INSERT INTO staff_users(email,role,is_active) VALUES('desk@ops.test','RECEPTIONIST',1)");
    const env = { DB, SESSION_SECRET: crypto.randomUUID(), HSR_ENVIRONMENT: 'preview' } as Env;
    const sixVehicles = Array.from({ length: 6 }, (_, i) => ({
      registration: `HR26AB100${i}`,
      vehicleType: 'Heavy Truck',
      cylinderCount: 4,
    }));
    const fleetLead = {
      consentGiven: true,
      contactName: 'Long Fleet Lead',
      contactPhone: '9876543211',
      fleetDate: '2026-12-28',
      vehicles: sixVehicles,
      locale: 'en' as const,
    };
    const submitRes = await post(env, fleetLead);
    expect(submitRes.status).toBe(200);
    const stored = await DB.prepare("SELECT id, notes FROM enquiries WHERE customer_name = 'Long Fleet Lead'").first<{
      id: string;
      notes: string;
    }>();
    expect(stored).not.toBeNull();
    expect(stored!.notes.length).toBeGreaterThan(500);

    const cookie = SESSION_COOKIE_NAME + '=' + (await createStaffSessionToken('desk@ops.test', 'RECEPTIONIST', env));
    const updateRes = await adminEnquiriesPost({
      request: new Request('https://hsr.test/api/admin/enquiries/', {
        method: 'POST',
        headers: { origin: 'https://hsr.test', 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          action: 'UPDATE_STATUS',
          id: stored!.id,
          status: 'CONTACTED',
          notes: stored!.notes,
        }),
      }),
      locals: { runtime: { env } },
    } as any);
    expect(updateRes.status).toBe(200);

    const updated = await DB.prepare('SELECT status, notes FROM enquiries WHERE id = ?')
      .bind(stored!.id)
      .first<{ status: string; notes: string }>();
    expect(updated).toEqual({ status: 'CONTACTED', notes: stored!.notes });
  } finally {
    DB.close();
  }
});
