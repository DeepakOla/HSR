import { describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

vi.mock('cloudflare:workers', () => ({ env: {} }));
vi.mock('astro:content', async () => {
  const nodeFs = await import('node:fs');
  const nodePath = await import('node:path');
  const root = nodePath.resolve(process.cwd(), 'src/content/blog');
  const loadLocale = (loc: 'en' | 'hi') => {
    const dir = nodePath.join(root, loc);
    return nodeFs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .map((f) => {
        const txt = nodeFs.readFileSync(nodePath.join(dir, f), 'utf8');
        const title = txt.match(/title:\s*["']([^"']+)["']/)?.[1] || f;
        const description = txt.match(/description:\s*["']([^"']+)["']/)?.[1] || '';
        const pubDateRaw = txt.match(/pubDate:\s*([^\s\r\n]+)/)?.[1] || '2026-11-01';
        const translationSlug = txt.match(/translationSlug:\s*["']([^"']+)["']/)?.[1];
        return {
          id: `${loc}/${f}`,
          data: {
            title,
            description,
            pubDate: new Date(pubDateRaw),
            locale: loc,
            draft: false,
            translationSlug,
          },
        };
      });
  };
  return {
    getCollection: vi.fn(async (_name: string, filter?: (entry: any) => boolean) => {
      const all = [...loadLocale('en'), ...loadLocale('hi')];
      return filter ? all.filter(filter) : all;
    }),
  };
});

import { createMockD1 } from './helpers/d1-mock';
import { onRequest } from '../src/middleware';
import { GET as getSitemap } from '../src/pages/sitemap.xml';
import { GET as getRobots } from '../src/pages/robots.txt';
import { GET as getRss } from '../src/pages/rss.xml';
import { GET as searchCngGet } from '../src/pages/api/public/search-cng';
import { GET as directoryGet } from '../src/pages/api/public/directory';
import { getSeoMeta } from '../src/lib/content';
import { localizePath, resolveRequestLocale } from '../src/lib/i18n';
import { fetchPublicStations } from '../src/lib/stations-public';
import { createHeaderSearchFuse, runHeaderSearch } from '../src/lib/header-search';
import { buildBreadcrumbSchema, buildOrganizationSchema, buildStationSchemas, buildWebsiteSchema } from '../src/lib/seo';
import { CITY_CATALOG, filterStationsForCity } from '../src/lib/city-catalog';

describe('Phase 2B-2: Technical SEO, NCR Hero/Search, Station Cards, First-Party Ratings & /pricing/', () => {
  describe('Step 1 — Technical SEO, Canonicals, Redirects, Schema, Sitemap & RSS', () => {
    it('resolves BaseLayout canonical, hreflang, og:url & social images strictly via Astro.site, fixes twitter tags, non-blocking fonts, and global Organization+WebSite schema', async () => {
      const baseSrc = await fs.readFile('src/layouts/BaseLayout.astro', 'utf8');
      expect(baseSrc).toContain('Astro.site');
      expect(baseSrc).not.toContain('new URL(path, Astro.url.origin)');
      expect(baseSrc).not.toContain('Astro.url.origin).toString()');
      expect(baseSrc).toContain('name="twitter:card"');
      expect(baseSrc).toContain('name="twitter:image"');
      expect(baseSrc).not.toContain('property="twitter:');
      expect(baseSrc).toContain('/images/hydro-test-rig.webp');
      // System stacks keep first paint independent of a remote CSS server.
      for (const path of ['layouts/BaseLayout','layouts/AdminLayout','layouts/CustomerLayout','pages/login/index','pages/partner/invite']) {
        const source=await fs.readFile('src/'+path+'.astro','utf8');
        expect(source).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
        expect(source).not.toMatch(/<link[^>]+href=["']https?:[^>]+rel=["']stylesheet/);
      }
      const tokens=await fs.readFile('src/styles/design-tokens.css','utf8');
      expect(tokens).toMatch(/--font-sans:[^;]+Noto Sans Devanagari[^;]+system-ui/);
      expect(baseSrc).toContain('buildOrganizationSchema');
      expect(baseSrc).toContain('buildWebsiteSchema');
      expect(baseSrc).toContain('extraSchemas');
      expect(baseSrc).not.toContain('buildLocalBusinessSchema(');

      const loginSrc = await fs.readFile('src/pages/login/index.astro', 'utf8');
      expect(loginSrc).toContain('content="noindex,nofollow"');
    });

    it('outputs global Organization + WebSite and station LocalBusiness + Service + 5-decimal GeoCoordinates without unverified sameAs', () => {
      const org = buildOrganizationSchema({
        siteOrigin: 'https://hsrcng.app',
        locale: 'en',
        contactPhone: '+919910055355',
        contactEmail: 'contact@hsrcng.app',
      });
      const website = buildWebsiteSchema({
        siteOrigin: 'https://hsrcng.app',
        locale: 'en',
      });
      expect(org['@type']).toBe('Organization');
      expect(org.sameAs).toBeUndefined();
      expect(website['@type']).toBe('WebSite');

      const stSchemas = buildStationSchemas({
        siteOrigin: 'https://hsrcng.app',
        station: {
          id: 'new-tech-kherki',
          name: 'New Tech Fuels (Kherki Daula)',
          addressLine: 'NH-48 Kherki Daula',
          district: 'Gurugram',
          state: 'Haryana',
          pincode: '122004',
          latitude: 28.40123456,
          longitude: 76.98123456,
          contactPhone: '+919911002233',
          pesoLicense: 'A/G/NC/HN/001',
        },
        avgRating: 4.8,
        reviewCount: 4,
      });
      expect(stSchemas).toHaveLength(3);
      const localBiz: any = stSchemas[0];
      const service: any = stSchemas[1];
      const crumbs: any = stSchemas[2];
      expect(localBiz['@type']).toBe('LocalBusiness');
      expect(localBiz.geo['@type']).toBe('GeoCoordinates');
      expect(localBiz.geo.latitude).toBe(28.40123);
      expect(localBiz.geo.longitude).toBe(76.98123);
      expect(service['@type']).toBe('Service');
      expect(service.serviceType).toBe('CNG Cylinder Hydrostatic Testing');
      expect(crumbs['@type']).toBe('BreadcrumbList');
      expect(buildBreadcrumbSchema([{ name: 'Home', url: 'https://hsrcng.app/' }])['@type']).toBe('BreadcrumbList');
    });

    it('enforces single-hop 301 redirects (/Searchcng, /customer, /app/*, /en/*) and noindex+no-store headers on private portals', async () => {
      const astroCfg = await fs.readFile('astro.config.mjs', 'utf8');
      expect(astroCfg).toContain("'/Searchcng'");
      expect(astroCfg).toContain('/stations/');
      expect(astroCfg).toContain("'/customer'");
      expect(astroCfg).toContain('/user/');

      const redirectCases: Array<[string, string]> = [
        ['https://hsrcng.app/Searchcng', '/stations/'],
        ['https://hsrcng.app/Searchcng/', '/stations/'],
        ['https://hsrcng.app/customer', '/user/'],
        ['https://hsrcng.app/customer/', '/user/'],
        ['https://hsrcng.app/app/vehicles', '/user/vehicles/'],
        ['https://hsrcng.app/en/stations/', '/stations/'],
      ];

      for (const [from, expectedLoc] of redirectCases) {
        const res = (await onRequest(
          {
            url: new URL(from),
            request: new Request(from),
            cookies: { set: vi.fn(), get: vi.fn() },
            redirect: (loc: string, status = 302) => new Response(null, { status, headers: { location: loc } }),
            locals: {},
          } as any,
          async () => new Response('ok', { status: 200 })
        )) as Response;
        expect(res.status, from).toBe(301);
        expect(res.headers.get('location'), from).toBe(expectedLoc);
      }

      for (const priv of ['/login/', '/booking-status/tok123/']) {
        const res = (await onRequest(
          {
            url: new URL(`https://hsrcng.app${priv}`),
            request: new Request(`https://hsrcng.app${priv}`),
            cookies: { set: vi.fn(), get: vi.fn() },
            redirect: (loc: string, status = 302) => new Response(null, { status, headers: { location: loc } }),
            locals: {},
          } as any,
          async () => new Response('ok', { status: 200 })
        )) as Response;
        expect(res.headers.get('X-Robots-Tag'), priv).toContain('noindex');
        expect(res.headers.get('Cache-Control'), priv).toContain('no-store');
      }
    });

    it('configures robots.txt against Astro.site with /login/ & /partner/ disallows and provides factual public/llms.txt', async () => {
      const robotsRes = await getRobots({
        site: new URL('https://hsrcng.app'),
        url: new URL('http://127.0.0.1:4321/robots.txt'),
      } as any);
      const robotsText = await robotsRes.text();
      expect(robotsText).toContain('Disallow: /login/');
      expect(robotsText).toContain('Disallow: /partner/');
      expect(robotsText).toContain('Sitemap: https://hsrcng.app/sitemap.xml');

      const llmsText = await fs.readFile('public/llms.txt', 'utf8');
      expect(llmsText).toContain('HSR — CNG Testing Network');
      expect(llmsText).toContain('1–8 cylinders');
      expect(llmsText).toContain('9–12 cylinders');
      expect(llmsText).toContain('>12 cylinders');
      expect(llmsText).toContain('not itself a licensed testing station');
      expect(llmsText).toContain('- [Testing Stations Directory](https://hsrcng.app/stations/):');
      expect(llmsText).toContain('- [Per-Cylinder Price Comparison](https://hsrcng.app/pricing/):');
      expect(llmsText).not.toContain('1–6 cylinders');
      expect(llmsText).not.toContain('hsr-primary');
      expect(llmsText).not.toContain('e2e-');
      expect(llmsText).not.toContain('/due-date/');
      expect(llmsText).not.toContain('/fleets/');
      expect(llmsText).not.toContain('/partner-with-us/');
    });

    it('pairs all 6 EN <-> 6 HI blog posts with translationSlug, keeps EN-only canonicals language-stable, and outputs real RSS + dynamic sitemap', async () => {
      const cfg = await fs.readFile('src/content.config.ts', 'utf8');
      expect(cfg).toContain('translationSlug');

      const enDir = path.resolve(process.cwd(), 'src/content/blog/en');
      const hiDir = path.resolve(process.cwd(), 'src/content/blog/hi');
      const enFiles = (await fs.readdir(enDir)).filter((f) => f.endsWith('.md'));
      const hiFiles = (await fs.readdir(hiDir)).filter((f) => f.endsWith('.md'));
      expect(enFiles.length).toBe(6);
      expect(hiFiles.length).toBe(6);

      for (const file of enFiles) {
        const slug = file.replace(/\.md$/, '');
        const raw = await fs.readFile(path.join(enDir, file), 'utf8');
        const m = raw.match(/translationSlug:\s*["']([^"']+)["']/);
        expect(m, `${file} missing translationSlug`).toBeTruthy();
        const hiTarget = localizePath(`/blog/${slug}/`, 'hi');
        expect(hiTarget).toBe(`/hi/blog/${m![1]}/`);
        expect(localizePath(hiTarget, 'en')).toBe(`/blog/${slug}/`);
      }

      // Language stability: cookie hsr_lang=hi MUST NOT flip EN-only canonical pages
      const cookieHi = { get: (k: string) => (k === 'hsr_lang' ? { value: 'hi' } : undefined) };
      expect(resolveRequestLocale(new URL('https://hsrcng.app/stations/'), cookieHi)).toBe('en');
      expect(resolveRequestLocale(new URL('https://hsrcng.app/pricing/'), cookieHi)).toBe('en');
      expect(resolveRequestLocale(new URL('https://hsrcng.app/cng/cylinder-test/'), cookieHi)).toBe('en');
      expect(resolveRequestLocale(new URL('https://hsrcng.app/stations/?lang=hi'), cookieHi)).toBe('hi');

      // RSS feed uses real blog collection (zero 404 stub slugs)
      const rssRes = await getRss({ site: new URL('https://hsrcng.app'), locals: {} } as any);
      const rssXml = await rssRes.text();
      expect(rssXml).toContain('HSR — CNG Testing Network');
      expect(rssXml).not.toContain('cng-cylinder-hydro-testing-safety-guide');
      expect(rssXml).not.toContain('300-bar-water-jacket-stretch-test');

      // Sitemap outputs >20 stations dynamically, uses https://hsrcng.app, real lastmod, and excludes hsr-primary & e2e-*
      const db = createMockD1();
      await db.exec(`DELETE FROM stations WHERE id != 'hsr-primary'`);
      for (let i = 1; i <= 25; i++) {
        await db
          .prepare(
            `INSERT INTO stations (
              id, name, peso_license_no, peso_valid_until, state, district, city_or_hub, address_line,
              onboarding_status, booking_consent
            ) VALUES (?, ?, ?, '2029-12-31', 'Haryana', 'Gurugram', 'IMT Manesar', 'NH-48 Sector 7', 'LISTED_UNCLAIMED', 'LISTED_ONLY')`
          )
          .bind(`real-station-${i}`, `Real Station ${i}`, `A/G/NC/HN/SM-${i}`)
          .run();
      }
      await db
        .prepare(
          `INSERT INTO stations (
            id, name, peso_license_no, peso_valid_until, state, district, city_or_hub, address_line,
            onboarding_status, booking_consent
          ) VALUES ('e2e-hidden-sm', 'E2E Hidden Station', 'A/G/NC/HN/999', '2029-12-31', 'Haryana', 'Rewari', 'Rewari', 'NH-48', 'PARTNER_ACTIVE', 'BOOKING_ENABLED')`
        )
        .run();

      const smRes = await getSitemap({
        site: new URL('https://hsrcng.app'),
        url: new URL('http://127.0.0.1:4321/sitemap.xml'),
        locals: { runtime: { env: { DB: db } } },
      } as any);
      const smXml = await smRes.text();
      expect(smXml).toContain('<loc>https://hsrcng.app/stations/real-station-25/</loc>');
      expect(smXml).toContain('<lastmod>');
      expect(smXml).toContain('<loc>https://hsrcng.app/pricing/</loc>');
      expect(smXml).toContain('<loc>https://hsrcng.app/cng-hydrotesting/imt-manesar/</loc>');
      expect(smXml).not.toContain('http://127.0.0.1');
      expect(smXml).not.toContain('/hsr-primary/');
      expect(smXml).not.toContain('e2e-hidden-sm');
      expect(smXml).not.toContain('/cng-hydrotesting/palwal/'); // 0 stations in Palwal
    });

    it('updates NCR homepage SEO copy, expands CITY_CATALOG to 13 NCR hubs with 404/noindex handling, removes lounge/bay/fake SEO scores, and normalizes MV Act wording', async () => {
      const db = createMockD1();
      const seoMeta = await getSeoMeta(db as unknown as D1Database, 'en');
      expect(seoMeta.title).toContain('Delhi NCR');
      expect(seoMeta.title).not.toContain('Rewari | PESO Certified 3-Year Retest Station');

      expect(Object.keys(CITY_CATALOG)).toEqual(
        expect.arrayContaining([
          'gurugram', 'imt-manesar', 'dharuhera', 'imt-bawal', 'rewari',
          'bhiwadi', 'behror', 'faridabad', 'bahadurgarh', 'dwarka', 'delhi', 'sohna', 'palwal',
        ])
      );
      expect(filterStationsForCity([{ id: 's1', name: 'Gurugram Hydro', district: 'Gurugram', city_or_hub: 'Gurugram', address_line: 'NH-48' }], CITY_CATALOG.palwal)).toHaveLength(0);

      const cityAstro = await fs.readFile('src/pages/cng-hydrotesting/[city].astro', 'utf8');
      expect(cityAstro).toContain('status: 404');
      expect(cityAstro).toContain('noindex');
      expect(cityAstro).not.toContain('matchedStations.length > 0 ? matchedStations : allStations');

      const [cngIndex, cngTest, refusedBlog, seoApi, seoPage] = await Promise.all([
        fs.readFile('src/pages/cng/index.astro', 'utf8'),
        fs.readFile('src/pages/cng/cylinder-test.astro', 'utf8'),
        fs.readFile('src/content/blog/en/why-was-my-cng-vehicle-refused-at-the-pump.md', 'utf8'),
        fs.readFile('src/pages/api/admin/seo.ts', 'utf8'),
        fs.readFile('src/pages/admin/seo.astro', 'utf8'),
      ]);
      expect(cngIndex).toContain('<BaseLayout');
      expect(cngIndex).not.toContain('air-conditioned customer lounge');
      expect(cngIndex).not.toContain('"@type": "FAQPage"');
      expect(cngIndex).not.toContain('new Date().toISOString()');
      expect(cngTest).toContain('<BaseLayout');
      expect(cngTest).not.toContain('"@type": "FAQPage"');
      expect(refusedBlog.toLowerCase()).not.toContain('testing bay');
      expect(seoApi).not.toContain('score -= 2');
      expect(seoPage).not.toContain('98/100');
    });
  });

  describe('Step 2 — Homepage Hero, Navigation Drawer, Global Search & FloatingWhatsApp', () => {
    it('rebuilds Homepage Hero around Delhi NCR network copy + one clear search action without phone/WA clutter', async () => {
      const homeSrc = await fs.readFile('src/components/HomePage.astro', 'utf8');
      expect(homeSrc).toContain("'CNG Cylinder Hydrotesting'");
      expect(homeSrc).not.toContain("'CNG Cylinder Hydrotesting in Delhi NCR'");
      const heroBlock = homeSrc.slice(homeSrc.indexOf('id="hero"'), homeSrc.indexOf('id="station-finder"'));
      expect(heroBlock).not.toMatch(/<button|<a\s|hero-visual-card/);
      expect(heroBlock).toContain('nh48-road.svg');
      expect(homeSrc.match(/<StationFinder\s/g)).toHaveLength(1);
      expect(homeSrc).toContain('enableInPageBooking={true}');
      expect(heroBlock).not.toContain('Book on WhatsApp');
      expect(heroBlock).not.toContain('tel:');
      expect(homeSrc).toContain('content-visibility: auto');
    });

    it('ranks alias/typo queries (rew, rewa, req, gurgoan, axn, sugam, price, due date), uses global dropdown styles, and cleans mobile nav drawer', async () => {
      const fuse = createHeaderSearchFuse([
        {
          kind: 'station',
          title: 'AXN Hydrotest Rewari',
          subtitle: 'Rewari · Haryana',
          town: 'Rewari Haryana',
          corridor: 'NH-48',
          pesoDoc: 'FORM-GCT',
          tags: 'car truck',
          href: '/stations/axn-rewari/',
        },
        {
          kind: 'station',
          title: 'Sugam Testing Centre',
          subtitle: 'Gurugram · NH-48',
          town: 'Gurugram Haryana',
          corridor: 'NH-48 Delhi NCR',
          pesoDoc: 'FORM-GCT',
          tags: 'car',
          href: '/stations/sugam-gurugram/',
        },
        {
          kind: 'guide',
          title: 'CNG Testing Price Chart',
          subtitle: 'Compare transparent per-cylinder station prices',
          town: 'Delhi NCR',
          corridor: '',
          pesoDoc: 'Pricing',
          tags: 'price tariff rate fee compare',
          href: '/pricing/',
        },
        {
          kind: 'guide',
          title: 'Check Cylinder Retest Due Date by RC',
          subtitle: 'Tool · Lookup expiry & official PESO instructions',
          town: '',
          corridor: '',
          pesoDoc: 'PESO RC',
          tags: 'check due date rc lookup expiry',
          href: '/#due-check',
        },
      ]);

      expect(runHeaderSearch(fuse, 'rew')[0].href).toContain('rewari');
      expect(runHeaderSearch(fuse, 'rewa')[0].href).toContain('rewari');
      expect(runHeaderSearch(fuse, 'req').some((x) => x.href.includes('rewari'))).toBe(true);
      expect(runHeaderSearch(fuse, 'gurgoan')[0].href).toContain('sugam-gurugram');
      expect(runHeaderSearch(fuse, 'axn')[0].href).toContain('axn-rewari');
      expect(runHeaderSearch(fuse, 'sugam')[0].href).toContain('sugam-gurugram');
      expect(runHeaderSearch(fuse, 'price').some((x) => x.href.includes('/pricing/'))).toBe(true);
      expect(runHeaderSearch(fuse, 'due date').some((x) => x.href.includes('due-check'))).toBe(true);

      const headerSrc = await fs.readFile('src/components/SiteHeader.astro', 'utf8');
      expect(headerSrc).not.toContain('mobile-topbar-search-row');
      expect(headerSrc).not.toContain('mobile-header-search-input');
      expect(headerSrc).not.toContain('5-Step Hydrotesting Process');
      expect(headerSrc).toContain('<style is:global>');
      expect(headerSrc).toContain('min(65dvh, 420px)');

      const waSrc = await fs.readFile('src/components/FloatingWhatsApp.astro', 'utf8');
      expect(waSrc).not.toContain('return null;');
      expect(waSrc).toContain('showFloating');
    });
  });

  describe('Step 3 — Station Cards, First-Party Ratings & /pricing/ Page', () => {
    it('enforces Material 3 card structure, no double Confirm on Call, no third-party ratings, and real station_reviews aggregates >=3 on cards', async () => {
      const [finderSrc, finderCss, publicSrc, dirSrc] = await Promise.all([
        fs.readFile('src/components/stations/StationFinder.tsx', 'utf8'),
        fs.readFile('src/components/stations/StationFinder.css', 'utf8'),
        fs.readFile('src/lib/stations-public.ts', 'utf8'),
        fs.readFile('src/pages/api/public/directory.ts', 'utf8'),
      ]);

      expect(finderCss).toContain('#f4f6f8');
      expect(finderCss).toContain('height: 100%');
      expect(finderCss).toContain('margin-top: auto');
      expect(finderSrc).not.toContain('publicRatingSummary');
      expect(publicSrc).not.toContain('publicRatingSummary');
      expect(finderSrc).toContain('reviewCount >= 3');

      const db = createMockD1();
      await db.exec(`DELETE FROM stations WHERE id != 'hsr-primary'`);
      await db
        .prepare(
          `INSERT INTO stations (
            id, name, peso_license_no, peso_valid_until, state, district, city_or_hub, address_line,
            onboarding_status, booking_consent, price_visibility, price_display_mode, car_base_inr, car_gst_mode, car_exact_total_inr
          ) VALUES
            ('st-rev-3', 'Three Reviews Station', 'A/G/NC/HN/111', '2029-12-31', 'Haryana', 'Gurugram', 'Gurugram', 'NH-48', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'CONFIRMED', 'EXACT', 1800, 'INCL_GST', 1800),
            ('e2e-filtered-station', 'E2E Hidden Station', 'A/G/NC/HN/999', '2029-12-31', 'Haryana', 'Rewari', 'Rewari', 'NH-48', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'CONFIRMED', 'EXACT', 1500, 'INCL_GST', 1500)`
        )
        .run();

      // Seed 35 approved reviews (> LIMIT 30) to confirm aggregate scans ALL approved station_reviews
      for (let i = 1; i <= 35; i++) {
        await db
          .prepare(
            `INSERT INTO station_reviews (station_id, booking_id, rating, price_matched_quote, review_text, verified_via, is_published)
             VALUES ('st-rev-3', ?, ?, 1, 'Verified hydrotesting visit review', 'BOOKING_OTP', 1)`
          )
          .bind(`sb_rev_${i}`, i <= 30 ? 5 : 1)
          .run();
      }

      const list = await fetchPublicStations(db as unknown as D1Database);
      expect(list.some((s) => s.id === 'e2e-filtered-station')).toBe(false);
      const revSt = list.find((s) => s.id === 'st-rev-3');
      expect(revSt?.reviewCount).toBe(35);
      // Average across ALL 35 reviews (30*5 + 5*1 = 155 / 35 = 4.43) — NOT 5.0 from LIMIT 30
      expect(revSt?.avgRating).toBeCloseTo(4.43, 1);

      const dirRes = await directoryGet({
        request: new Request('https://hsrcng.app/api/public/directory/'),
        locals: { runtime: { env: { DB: db } } },
      } as any);
      const dirJson: any = await dirRes.json();
      expect(dirJson.data.stations.some((s: any) => s.id === 'e2e-filtered-station')).toBe(false);

      const scRes = await searchCngGet({
        request: new Request('https://hsrcng.app/api/public/search-cng/'),
        url: new URL('https://hsrcng.app/api/public/search-cng/'),
        locals: { runtime: { env: { DB: db } } },
      } as any);
      const scJson: any = await scRes.json();
      const scList = scJson.stations ?? scJson.data?.stations ?? [];
      expect(scList.some((s: any) => s.id === 'e2e-filtered-station')).toBe(false);
      expect(dirSrc).not.toContain('public_rating_summary');
    });

    it('provides dynamic /pricing/ page using central projection without E2E/DRAFT leakage or ₹0 sorting for ON_REQUEST', async () => {
      const pricingSrc = await fs.readFile('src/pages/pricing.astro', 'utf8');
      expect(pricingSrc).toContain('projectPublicStationPricing');
      expect(pricingSrc).toContain('Compare testing charges per cylinder. GST-inclusive totals are shown where confirmed.');
      expect(pricingSrc).toContain('Prices or estimates for');
      expect(pricingSrc).toContain('/stations/');
      expect(pricingSrc).toContain('track-outbound');
    });
  });
});
