import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('cloudflare:workers', () => ({ env: {} }));
vi.mock('astro:content', () => ({ getCollection: vi.fn().mockResolvedValue([]) }));

import { createMockD1 } from './helpers/d1-mock';
import { onRequest } from '../src/middleware';
import { GET as getSitemap } from '../src/pages/sitemap.xml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/pages');

describe('bilingual route structure', () => {
  it('contains clean root English pages and static paired /hi/ SEO/content pages', () => {
    const pairedStatic = [
      'index.astro',
      'services.astro',
      'how-it-works.astro',
      'contact.astro',
      'about.astro',
      'blog/index.astro',
      'terms.astro',
      'privacy.astro',
      'refund.astro',
      'disclaimer.astro',
      'legal/grievance.astro',
    ];

    for (const file of pairedStatic) {
      expect(fs.existsSync(path.join(root, file))).toBe(true);
      expect(fs.existsSync(path.join(root, 'hi', file))).toBe(true);
    }

    const rootDynamic = [
      'book.astro',
      'book/[station].astro',
      'status/index.astro',
      'hsr-plant/index.astro',
      'stations/index.astro',
      'stations/[slug].astro',
      'cng/index.astro',
      'cng/cylinder-test.astro',
    ];
    for (const file of rootDynamic) {
      expect(fs.existsSync(path.join(root, file))).toBe(true);
    }

    expect(fs.existsSync(path.join(root, 'en'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'hi', 'book.astro'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'hi', 'hsr-plant'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'hi', 'status'))).toBe(false);
  });

  it('redirects legacy /en, /en/*, and removed /hi/* dynamic routes with HTTP 301', async () => {
    const cases: Array<{ from: string; expectedLocation: string }> = [
      { from: 'https://hsrcng.app/en', expectedLocation: '/' },
      { from: 'https://hsrcng.app/en/', expectedLocation: '/' },
      { from: 'https://hsrcng.app/en/book/?reg=HR26AB1234', expectedLocation: '/book/?reg=HR26AB1234' },
      { from: 'https://hsrcng.app/en/check-expiry/', expectedLocation: '/cng/cylinder-test/?action=check-due-date#retest-checker' },
      { from: 'https://hsrcng.app/hi/book/', expectedLocation: '/book/?lang=hi' },
      { from: 'https://hsrcng.app/hi/hsr-plant/', expectedLocation: '/hsr-plant/?lang=hi' },
      { from: 'https://hsrcng.app/hi/status/', expectedLocation: '/status/?lang=hi' },
      { from: 'https://hsrcng.app/hi/rss.xml', expectedLocation: '/rss.xml' },
    ];

    for (const tc of cases) {
      const url = new URL(tc.from);
      const res = (await onRequest(
        {
          url,
          request: new Request(url),
          cookies: { set: vi.fn(), get: vi.fn() },
          redirect: (loc: string, status = 302) => new Response(null, { status, headers: { location: loc } }),
          locals: {},
        } as any,
        async () => new Response('ok', { status: 200 })
      )) as Response;

      expect(res.status).toBe(301);
      expect(res.headers.get('location')).toBe(tc.expectedLocation);
    }
  });

  it('outputs valid Sitemaps 0.9 namespace and excludes DRAFT hsr-primary from /sitemap.xml', async () => {
    const db = createMockD1();
    try {
      const primary = await db
        .prepare(`SELECT onboarding_status FROM stations WHERE id = 'hsr-primary'`)
        .first<{ onboarding_status: string }>();
      expect(primary?.onboarding_status).toBe('DRAFT');

      const listed = await db
        .prepare(
          `SELECT id FROM stations WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED') ORDER BY id LIMIT 1`
        )
        .first<{ id: string }>();
      expect(listed?.id).toBeTruthy();

      const res = await getSitemap({
        url: new URL('https://hsrcng.app/sitemap.xml'),
        locals: { runtime: { env: { DB: db } } },
      } as any);

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('application/xml');

      const xml = await res.text();
      expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
      expect(xml).not.toContain('2005/09');
      expect(xml).toContain(`https://hsrcng.app/stations/${listed!.id}/`);
      expect(xml).not.toContain('/stations/hsr-primary/');
    } finally {
      db.close();
    }
  });
});
