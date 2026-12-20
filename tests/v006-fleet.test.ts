import { expect, it, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { hashMobileSha256 } from '../src/lib/crm-refs';
import { POST } from '../src/pages/api/public/fleet-enquiry';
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
    method: 'POST', headers: { origin: 'https://hsr.test', 'content-type': 'application/json' },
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
  expect(syncToZohoCrm).not.toHaveBeenCalled();
  expect(wait).not.toHaveBeenCalled();
  expect((await post({ ...env, HSR_ENVIRONMENT: 'production' }, lead, wait)).status).toBe(200);
  expect(wait).toHaveBeenCalledOnce();
  expect(syncToZohoCrm).toHaveBeenCalledOnce();
  const id = vi.mocked(syncToZohoCrm).mock.calls[0][2];
  expect(await env.DB.prepare('SELECT id FROM enquiries WHERE id=?').bind(id).first()).toEqual({ id });
});
