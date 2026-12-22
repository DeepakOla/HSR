import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { createStaffSessionToken, SESSION_COOKIE_NAME } from '../src/lib/auth';
import { cylinderLabel } from '../src/lib/booking-policy';
import { boundedRequest, evidenceByteLimit } from '../src/lib/request-limits';
import { profileURL } from '../src/lib/social-profiles';
import { buildOrganizationSchema } from '../src/lib/seo';
import { getBusinessSettings } from '../src/lib/db';
import { POST as save } from '../src/pages/api/admin/settings';
import { GET as config } from '../src/pages/api/public/config';
import { POST as challenge } from '../src/pages/api/auth/customer/request-challenge';

vi.mock('cloudflare:workers', () => ({ env: {} }));

it('publishes the same verified profiles in public config and JSON-LD and revokes on partial edit', async () => {
  const DB = createMockD1();
  try {
    const env = { DB, SESSION_SECRET: crypto.randomUUID() } as unknown as Env;
    await DB.exec("INSERT INTO staff_users(email,role,is_active) VALUES('profiles@example.test','OWNER',1)");
    const cookie = SESSION_COOKIE_NAME + '=' + await createStaffSessionToken('profiles@example.test', 'OWNER', env);
    const locals = { runtime: { env } };
    const origin = 'https://hsr.example';
    const update = (data: object) => save({ locals, request: new Request(origin + '/api/admin/settings/', {
      method: 'POST', headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(data),
    }) } as any);
    const read = async () => {
      const settings = await getBusinessSettings(DB);
      const schema = buildOrganizationSchema({ settings, siteOrigin: origin, locale: 'hi' });
      const result = await (await config({ locals } as any)).json() as any;
      return [schema.sameAs, result.data.socialLinks];
    };
    const profile = 'https://www.instagram.com/hsr_demo_centre';
    const values = { social_instagram: profile, social_youtube: '', social_facebook: '', social_twitter: '' };
    expect(await read()).toEqual([undefined, {}]);
    expect((await update({ ...values, show_social_media: 1 })).status).toBe(200);
    expect(await read()).toEqual([undefined, {}]);
    expect((await update({ show_social_media: 2 })).status).toBe(400);
    expect((await update({ ...values, show_social_media: 2, social_instagram: 'http://instagram.com/user' })).status).toBe(400);
    expect((await update({ ...values, show_social_media: 2 })).status).toBe(200);
    expect(await read()).toEqual([[profile], { instagram: profile }]);
    expect((await update({ social_instagram: profile + '2' })).status).toBe(200);
    expect(await read()).toEqual([undefined, {}]);
    expect(profileURL('facebook', 'https://facebook.com/hsrgreenenergy')).toBeUndefined();
    expect(profileURL('instagram', 'https://instagram.com.example.org/user')).toBeUndefined();
  } finally { DB.close(); }
});

it('counts consumed challenges in the atomic OTP issuance window and rejects malformed bodies', async () => {
  const DB = createMockD1();
  try {
    const origin = 'https://hsr.example';
    const submit = (identifier: unknown) => challenge({ locals: { runtime: { env: { DB } } },
      request: new Request(origin + '/api/auth/customer/request-challenge/', {
        method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ identifier }),
      }) } as any);
    expect((await submit({})).status).toBe(400);
    for (let i = 0; i < 5; ++i) {
      await DB.prepare(`INSERT INTO auth_challenges(id, target_channel, identifier, code_hash, expires_at, consumed_at)
        VALUES (?, 'SMS_OTP', '+919876543211', 'dummy', datetime('now','+1 minute'), datetime('now'))`).bind('quota' + i).run();
    }
    expect((await submit('9876543211')).status).toBe(429);
    expect(await DB.prepare('SELECT COUNT(*) AS total FROM auth_challenges').first()).toEqual({ total: 5 });
  } finally { DB.close(); }
});

it('bounds both advertised and streamed API bodies without changing signed bytes', async () => {
  const url = 'https://hsr.example/api/webhooks/whatsapp/';
  const raw = ' { "text" : "नमस्ते" }\n';
  const checked = await boundedRequest(new Request(url, { method: 'POST', body: raw, headers: { 'x-event': 'id' } }));
  expect(checked).toBeInstanceOf(Request);
  expect(checked.headers.get('x-event')).toBe('id');
  expect(await checked.text()).toBe(raw);
  for (const options of [{ body: raw, headers: { 'content-length': '1048577' } }, { body: new Uint8Array(1048577) }]) {
    expect(await boundedRequest(new Request(url, { ...options, method: 'POST' }))).toMatchObject({ status: 413 });
  }
  expect([undefined, '2048', '2097152', '-1', 'bogus'].map(evidenceByteLimit)).toEqual([1048576, 2048, 1048576, 0, 0]);
});

it('keeps the marketplace description bilingual and both status paths quantity-aware', () => {
  const footer = readFileSync('src/components/SiteFooter.astro', 'utf8');
  expect(footer).toContain('directory & booking marketplace');
  expect(footer).toContain('जाँच केंद्रों की सूची और बुकिंग सेवा');
  expect(footer.toUpperCase()).not.toContain('VERIFIED PESO TESTING NETWORK');
  expect(readFileSync('src/pages/booking-status/[token].astro', 'utf8').match(/cylinderLabel\(/g)).toHaveLength(2);
  expect([cylinderLabel(1), cylinderLabel(8), cylinderLabel(1, 'hi')]).toEqual(['1 Cylinder','8 Cylinders','1 सिलेंडर']);
});

it('limits alternate origins to previews and keeps invocation logging disabled', () => {
  const config = readFileSync('cloudflare.config.ts', 'utf8');
  for (const entry of ['workersDev: isPreview', 'previewUrls: isPreview', 'invocationLogs: false']) expect(config).toContain(entry);
});

it('uses only Cloudflare attribution for audit IPs', async () => {
  const { extractAuditIp } = await import('../src/lib/audit');
  const headers = new Headers({ 'x-forwarded-for': '192.0.2.55' });
  expect(extractAuditIp(new Request('https://hsr.example', { headers }))).toBeNull();
  headers.set('cf-connecting-ip', '2001:db8::42');
  expect(extractAuditIp(new Request('https://hsr.example', { headers }))).toBe('2001:db8::42');
});

it('checks repository artifacts and synthetic credential signatures offline', async () => {
  const { violation } = await import('../scripts/check-repo-hygiene.mjs');
  for (const path of ['public/x/doc.sql', 'public/.env', '.tmp/a', 'worker.cpuprofile', 'public/backup.zip']) {
    expect(violation(path, '')).toBe('private artifact');
  }
  expect(violation('src/example.ts', 'ghp_' + 'x'.repeat(36))).toBe('possible credential');
  expect(violation('.env.example', 'SESSION_SECRET=')).toBeUndefined();
  expect(readFileSync('.github/workflows/ci.yml', 'utf8')).toContain('node scripts/check-repo-hygiene.mjs');
});

it('keeps the project skill baseline and aliases connected', async () => {
  const { readdirSync, existsSync } = await import('node:fs');
  for (const root of ['.agents', '.claude', '.aider-desk']) {
    for (const skill of readdirSync(root + '/skills')) {
      const file = root + '/skills/' + skill + '/SKILL.md';
      if (!existsSync(file)) continue;
      const target = root === '.agents' ? '../../rules/hsr-marketplace-guardrails.md' : '../../../.agents/skills/' + skill + '/SKILL.md';
      expect(readFileSync(file, 'utf8')).toContain('](' + target + ')');
      expect(existsSync(root + '/skills/' + skill + '/' + target)).toBe(true);
    }
  }
  const rules = readFileSync('.agents/rules/hsr-marketplace-guardrails.md', 'utf8');
  for (const phrase of ['cf 1.2.0', 'Node 24', '0039', 'WCAG 2.2 AA', '3:1', 'OWASP']) expect(rules).toContain(phrase);
});

it('does not recommend station prices or promise a test turnaround', () => {
  const partner = readFileSync('src/pages/partner/index.astro', 'utf8');
  expect(partner).toContain('Your station sets its own rates');
  expect(partner).not.toMatch(/typical NCR|NCR typical/i);
  expect(readFileSync('src/components/status/CustomerStatusView.tsx', 'utf8')).not.toMatch(/हमारी Verified|Express 2-3 hour/);
  expect(readFileSync('public/llms.txt', 'utf8')).toContain('Version: 2');
});

it('keeps the login redirect helper browser-only without server dependencies', () => {
  expect(readFileSync('src/pages/login/index.astro', 'utf8')).toContain("import { loginTarget } from '../../lib/login-target'");
  expect(readFileSync('src/lib/login-target.ts', 'utf8')).not.toMatch(/^import /m);
});
