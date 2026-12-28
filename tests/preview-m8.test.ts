import { createStaffSessionToken, SESSION_COOKIE_NAME } from '../src/lib/auth';
import { describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

vi.mock('cloudflare:workers', () => ({
  env: {},
}));

import { createMockD1 } from './helpers/d1-mock';
import { onRequest as middlewareOnRequest } from '../src/middleware';
import { POST as feedbackPost } from '../src/pages/api/feedback';
import { POST as resetTestDataPost } from '../src/pages/api/admin/reset-test-data';
import { POST as createHoldPost } from '../src/pages/api/booking/create-hold';

describe('Milestone M8: Preview Deployment Readiness & Public Demo Experience', () => {
  describe('Pillar 1: Security Headers & Middleware Isolation', () => {
    it('injects standard defensive security headers on all responses', async () => {
      const request = new Request('https://hsr.example/');
      const context: any = {
        url: new URL('https://hsr.example/'),
        request,
        cookies: {
          get: vi.fn(),
          set: vi.fn(),
        },
        redirect: vi.fn(),
        locals: { runtime: { env: {} } },
      };

      const next = vi.fn().mockResolvedValue(
        new Response('<h1>HSR CNG</h1>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })
      );

      const response = (await middlewareOnRequest(context, next)) as Response;
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(response.headers.get('X-Frame-Options')).toBe('DENY');
      expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      expect(response.headers.get('Permissions-Policy')).toContain('camera=()');
      expect(response.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    });

    it('injects X-Robots-Tag: noindex, nofollow on preview and dev hostnames', async () => {
      const previewHosts = [
        'https://hsr-preview.workers.dev/',
        'https://branch-preview.hsr.pages.dev/hi/',
        'http://localhost:4321/',
        'http://127.0.0.1:8787/',
      ];

      for (const urlStr of previewHosts) {
        const url = new URL(urlStr);
        const context: any = {
          url,
          request: new Request(urlStr),
          cookies: { get: vi.fn(), set: vi.fn() },
          redirect: vi.fn(),
          locals: { runtime: { env: {} } },
        };
        const next = vi.fn().mockResolvedValue(new Response('OK', { status: 200 }));
        const response = (await middlewareOnRequest(context, next)) as Response;
        expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
      }
    });

    it('does not inject X-Robots-Tag on production custom domain or configured workers.dev production host', async () => {
      for (const prodUrl of ['https://hsrtesting.in/', 'https://hsr.kumardeepakola.workers.dev/']) {
        const url = new URL(prodUrl);
        const context: any = {
          url,
          request: new Request(prodUrl),
          cookies: { get: vi.fn(), set: vi.fn() },
          redirect: vi.fn(),
          locals: { runtime: { env: { APP_BASE_URL: url.origin } } },
        };
        const next = vi.fn().mockResolvedValue(new Response('OK', { status: 200 }));
        const response = (await middlewareOnRequest(context, next)) as Response;
        expect(response.headers.get('X-Robots-Tag')).toBeNull();
      }
    });
  });

  describe('Pillar 2: Public Feedback API (/api/feedback)', () => {
    it('rejects cross-origin feedback submissions', async () => {
      const db = createMockD1();
      const request = new Request('https://preview.hsr.example/api/feedback/', {
        method: 'POST',
        headers: {
          'Origin': 'https://malicious.evil',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ comment: 'Testing feedback' }),
      });

      const response = await feedbackPost({
        request,
        locals: { runtime: { env: { DB: db } } },
      } as any);

      expect(response.status).toBe(403);
    });

    it('rejects comments that are too short (< 3 characters)', async () => {
      const db = createMockD1();
      const request = new Request('https://preview.hsr.example/api/feedback/', {
        method: 'POST',
        headers: {
          'Origin': 'https://preview.hsr.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ comment: 'hi' }),
      });

      const response = await feedbackPost({
        request,
        locals: { runtime: { env: { DB: db } } },
      } as any);

      expect(response.status).toBe(422);
      const data = (await response.json()) as any;
      expect(data.error).toBe('Validation failed');
    });

    it('records valid feedback and returns localized thank you message', async () => {
      const db = createMockD1();
      const request = new Request('https://preview.hsr.example/api/feedback/', {
        method: 'POST',
        headers: {
          'Origin': 'https://preview.hsr.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          rating: 5,
          category: 'ui_ux',
          name: 'Preview Tester',
          contact: 'tester@example.com',
          comment: 'The booking wizard layout and cylinder selector look very sharp!',
          locale: 'en',
        }),
      });

      const response = await feedbackPost({
        request,
        locals: { runtime: { env: { DB: db } } },
      } as any);

      expect(response.status).toBe(200);
      const data = (await response.json()) as any;
      expect(data.success).toBe(true);
      expect(data.message).toContain('Thank you for your feedback');

      // Check that feedback was inserted into audit events
      const events = await db.prepare(
        "SELECT * FROM booking_audit_events WHERE event_type = 'DEMO_FEEDBACK'"
      ).all();
      expect(events.results.length).toBeGreaterThan(0);
      const payload = JSON.parse(events.results[0].event_payload_json as string);
      expect(payload.rating).toBe(5);
      expect(payload.name).toBe('Preview Tester');
    });
  });

  describe('Pillar 3: Test Data Reset Helper (/api/admin/reset-test-data)', () => {
    it('blocks unauthenticated resets when host is not preview/dev (including live workers.dev production)', async () => {
      for (const prodOrigin of ['https://hsrtesting.in', 'https://hsr.kumardeepakola.workers.dev']) {
        const db = createMockD1();
        const env = {
          DB: db,
          APP_BASE_URL: prodOrigin,
          ACCESS_TEAM_DOMAIN: 'kumardeepakola.cloudflareaccess.com',
          ACCESS_AUDIENCE: 'aud-test',
        };

        const request = new Request(`${prodOrigin}/api/admin/reset-test-data/`, {
          method: 'POST',
          headers: {
            Origin: prodOrigin,
          },
        });

        const response = await resetTestDataPost({
          request,
          locals: { runtime: { env } },
        } as any);

        expect(response.status).toBe(401);
      }
    });

    async function owner(db: ReturnType<typeof createMockD1>) {
      await db.exec("INSERT INTO staff_users(email, role, is_active) VALUES('preview@example.test','OWNER',1)");
      const env={DB:db,HSR_ENVIRONMENT:'preview',SESSION_SECRET:crypto.randomUUID()} as unknown as Env;
      return { env, cookie: SESSION_COOKIE_NAME+'='+await createStaffSessionToken('preview@example.test','OWNER',env) };
    }

    it('allows only authenticated owners to reset holds in preview', async () => {
      const db = createMockD1();
      const env = {
        DB: db,
        APP_BASE_URL: 'https://preview.hsr.example',
      };

      // Set UPI in settings to allow create-hold
      await db
        .prepare('UPDATE business_settings SET vpa_id = ?, vpa_payee_name = ? WHERE id = 1')
        .bind('hsr@okaxis', 'HSR')
        .run();

      // Create a valid hold using createHoldPost
      const createReq = new Request('https://preview.hsr.example/api/booking/create-hold', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://preview.hsr.example',
        },
        body: JSON.stringify({
          locale: 'en',
          slotSnapshotId: 185,
          categoryId: 4,
          vehicleType: 'Car',
          customerName: 'Preview Tester',
          mobile: '9876543210',
          vehicleRegistration: 'HR26DQ5551',
          source: 'WEB',
          idempotencyKey: 'idemp-preview-test-001',
        }),
      });

      const createRes = await createHoldPost({
        request: createReq,
        locals: { runtime: { env: { ...env, TEST_MODE: '1' } } },
      } as any);
      expect(createRes.status).toBe(201);

      // Verify that booking was created in HELD state
      const beforeReset = await db
        .prepare("SELECT reservation_state FROM bookings WHERE reservation_state = 'HELD'")
        .all();
      expect(beforeReset.results.length).toBeGreaterThanOrEqual(1);

      const auth = await owner(db);
      const resetReq = new Request('https://preview.hsr.example/api/admin/reset-test-data/', {
        method: 'POST',
        headers: {
          'Origin': 'https://preview.hsr.example', cookie: auth.cookie,
        },
      });

      const production = await resetTestDataPost({
        request: resetReq, locals:{runtime:{env:{...auth.env, HSR_ENVIRONMENT:'production'}}}
      } as any);
      expect(production.status).toBe(403);
      const resetRes = await resetTestDataPost({
        request: resetReq,
        locals: { runtime: { env:auth.env } },
      } as any);

      expect(resetRes.status).toBe(200);
      const data = (await resetRes.json()) as any;
      expect(data.success).toBe(true);
      expect(data.bookingsCancelled).toBeGreaterThanOrEqual(1);

      // Verify that active HELD bookings are now 0
      const afterReset = await db
        .prepare("SELECT reservation_state FROM bookings WHERE reservation_state = 'HELD'")
        .all();
      expect(afterReset.results.length).toBe(0);
    });

    it('returns safe generic 500 error JSON without stack traces or internal details on DB failure', async () => {
      const db = createMockD1();
      const auth=await owner(db);
      vi.spyOn(db, 'batch').mockRejectedValueOnce(new Error('SQLITE_INTERNAL_SENSITIVE_DETAIL'));
      const resetReq = new Request('https://preview.hsr.example/api/admin/reset-test-data/', {
        method: 'POST',
        headers: {
          Origin: 'https://preview.hsr.example', cookie: auth.cookie,
        },
      });

      const res = await resetTestDataPost({
        request: resetReq,
        locals: { runtime: { env: auth.env } },
      } as any);

      expect(res.status).toBe(500);
      const raw = await res.text();
      expect(raw).not.toContain('SQLITE_INTERNAL_SENSITIVE_DETAIL');
      expect(raw).not.toContain('at ');
      expect(JSON.parse(raw)).toEqual({
        ok: false,
        error: {
          code: 'RESET_FAILED',
          message: 'Failed to reset test data.',
        },
      });
    });
  });

  describe('Pillar 4: Cloudflare Preview Isolation Configuration', () => {
    it('verifies cloudflare.config.ts has isolated preview D1 and R2 bindings without email', async () => {
      const configUrl = path.resolve(__dirname, '../cloudflare.config.ts');
      const source = fs.readFileSync(configUrl, 'utf8');

      // Booking-status URLs contain private capabilities.
      expect(source).toMatch(/invocationLogs:\s*false/);
      expect(source).toMatch(/traces:\s*telegramEnabled && !isPreview \? \{ enabled: false \} : \{\s*enabled:\s*true/);
      expect(source).toMatch(/issues:\s*\{\s*enabled:\s*true/);

      // Plaintext vars and secrets discipline
      expect(source).not.toMatch(/\bASSETS\s*:/);
      expect(source).not.toMatch(/\baccountId\s*:/);
      expect(source).toMatch(/R2_MAX_EVIDENCE_BYTES:\s*bindings\.text\(['"]1048576['"]\)/);
      for (const secretName of [
        'RESEND_API_KEY',
        'SESSION_SECRET',
        'ZOHO_CLIENT_ID',
        'ZOHO_CLIENT_SECRET',
        'ZOHO_REFRESH_TOKEN',
      ]) {
        expect(source).toMatch(new RegExp(`${secretName}:\\s*bindings\\.secret\\(\\)`));
      }

      // Production vs preview isolation (D1, R2, EMAIL, APP_BASE_URL, domains, triggers)
      expect(source).toContain('2167157a-4c00-4063-b183-c0a5bd12ed5d');
      expect(source).toContain('3220c6e5-64ff-4874-9d5d-0e237f5af9ad');
      expect(source).toContain('hsr-prod');
      expect(source).toContain('hsr-preview');
      expect(source).toMatch(/isPreview\s*\?\s*\{\s*\}\s*:\s*\{\s*EMAIL:\s*bindings\.sendEmail\(\)\s*\}/);
      expect(source).toMatch(/HSR_ENVIRONMENT:\s*bindings\.text\(isPreview\s*\?\s*['"]preview['"]\s*:\s*['"]production['"]\)/);
      expect(source).toMatch(/domains:\s*isPreview\s*\?\s*\[\]\s*:\s*\['hsrcng\.app'\]/);
      expect(source).toMatch(/triggers:\s*isPreview\s*\?\s*\[\]/);
      expect(source).toContain('https://copilot-build-cng-cylinder-hydro-testing-website-hsr.kumardeepakola.workers.dev');
      expect(fs.existsSync(path.resolve(__dirname, '../wrangler.jsonc'))).toBe(false);
    });

    it('verifies .nvmrc and .node-version match Node 24 in CI and Cloudflare Workers Builds', () => {
      const nvmrcPath = path.resolve(__dirname, '../.nvmrc');
      const nodeVersionPath = path.resolve(__dirname, '../.node-version');

      expect(fs.existsSync(nvmrcPath)).toBe(true);
      expect(fs.existsSync(nodeVersionPath)).toBe(true);

      const nvmrc = fs.readFileSync(nvmrcPath, 'utf8').trim();
      const nodeVersion = fs.readFileSync(nodeVersionPath, 'utf8').trim();

      expect(nvmrc).toBe('24');
      expect(nodeVersion).toBe('24');
      const workflow = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/ci.yml'), 'utf8');
      expect(workflow).toContain(`node-version: '${nodeVersion}'`);
    });

    it('verifies public/_headers contains defensive headers', () => {
      const headersPath = path.resolve(__dirname, '../public/_headers');
      expect(fs.existsSync(headersPath)).toBe(true);
      const headers = fs.readFileSync(headersPath, 'utf8');
      expect(headers).toContain('X-Content-Type-Options: nosniff');
      expect(headers).toContain('X-Frame-Options: DENY');
      expect(headers).toContain('Referrer-Policy: strict-origin-when-cross-origin');
      expect(headers).toContain('Permissions-Policy: camera=()');
    });
  });
});
