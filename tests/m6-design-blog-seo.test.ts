import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import { buildOrganizationSchema, buildStationSchemas, buildBreadcrumbSchema } from '../src/lib/seo';
import { calculateReadingTime } from '../src/lib/reading-time';
import type { BusinessSettings } from '../src/lib/types';

describe('Milestone M6: UI/UX Redesign, Blog & Local SEO', () => {
  describe('Direction A Design System Tokens & Styles', () => {
    it('verifies design-tokens.css defines Direction A industrial palette and accessible focus', async () => {
      const css = await fs.readFile('src/styles/design-tokens.css', 'utf-8');

      // Industrial Navy & Steel Blue
      expect(css).toContain('--color-navy-700: #1e3a8a');
      expect(css).toContain('--color-steel-600: #2563eb');

      // Action Amber/Orange (WCAG AA compliant)
      expect(css).toContain('--color-action: #c2410c');
      expect(css).toContain('--color-action-hover: #9a3412');

      // Touch target minimum (48px)
      expect(css).toContain('min-height: 48px');

      // Keyboard focus visibility
      expect(css).toContain(':focus-visible');
      expect(css).toContain('outline: 3px solid');
    });

    it('verifies BaseLayout.astro imports design-tokens.css, provides Schema.org JSON-LD, and renders shared SiteHeader/SiteFooter', async () => {
      const layout = await fs.readFile('src/layouts/BaseLayout.astro', 'utf-8');
      const header = await fs.readFile('src/components/SiteHeader.astro', 'utf-8');

      expect(layout).toContain("import '../styles/design-tokens.css'");
      expect(layout).toContain('<script type="application/ld+json"');
      expect(layout).toContain('buildOrganizationSchema');
      expect(layout).toContain('buildWebsiteSchema');
      expect(layout).toContain('<SiteHeader');
      expect(header).toContain('/pricing/');
      expect(header).toContain('/stations/');
    });
  });

  describe('Local SEO & Schema.org Structured Data', () => {
    const mockSettings: BusinessSettings = {
      business_name_en: 'HSR Hydro Testing',
      business_name_hi: 'एचएसआर हाइड्रो टेस्टिंग',
      city: 'Rewari',
      address_line: 'Near Industrial Area, Rewari, Haryana',
      map_url: 'https://maps.google.com/?cid=12345',
      contact_phone: '+919910055355',
      whatsapp_number: '+919910055355',
      contact_email: 'info@hsr.test',
      vpa_id: 'hsr@upi',
      vpa_payee_name: 'HSR Green Energy',
      hold_minutes: 15,
      flat_advance_paise: 50000,
      r2_enabled: 0,
      evidence_budget_bytes: 10485760,
      timezone: 'Asia/Kolkata',
      seo_title_en: 'HSR CNG Testing Rewari',
      seo_title_hi: 'एचएसआर सीएनजी टेस्टिंग रेवाड़ी',
      seo_desc_en: 'Certified CNG Cylinder Testing in Rewari',
      seo_desc_hi: 'रेवाड़ी में प्रमाणित सीएनजी टेस्टिंग',
    };

    it('builds valid Organization and station LocalBusiness + Service + 5-decimal GeoCoordinates schema', () => {
      const orgSchema: any = buildOrganizationSchema({
        siteOrigin: 'https://hsrcng.app',
        locale: 'en',
        contactPhone: mockSettings.contact_phone,
        contactEmail: mockSettings.contact_email,
      });
      expect(orgSchema['@context']).toBe('https://schema.org');
      expect(orgSchema['@type']).toBe('Organization');
      expect(orgSchema.name).toBe('HSR — CNG Testing Network');
      expect(orgSchema.contactPoint?.telephone).toBe('+919910055355');

      const stationSchemas: any[] = buildStationSchemas({
        siteOrigin: 'https://hsrcng.app',
        station: {
          id: 'sugam-gurugram',
          name: 'Sugam Hydrotesting Station',
          addressLine: 'Sector 37, Gurugram, Haryana',
          district: 'Gurugram',
          state: 'Haryana',
          pincode: '122001',
          latitude: 28.45951234,
          longitude: 77.02661234,
          contactPhone: '+919910055355',
          pesoLicense: 'A/G/NC/HN/001',
        },
        avgRating: 4.8,
        reviewCount: 4,
      });

      const localBiz = stationSchemas.find((s) => s['@type'] === 'LocalBusiness');
      expect(localBiz?.geo?.latitude).toBe(28.45951);
      expect(localBiz?.aggregateRating?.reviewCount).toBe(4);
    });

    it('omits SETUP_REQUIRED fields from Schema.org output without inventing unverified details', () => {
      const orgSchema: any = buildOrganizationSchema({
        siteOrigin: 'https://hsrcng.app',
        locale: 'en',
        contactPhone: 'SETUP_REQUIRED',
        contactEmail: 'SETUP_REQUIRED',
      });

      expect(orgSchema.contactPoint?.telephone).toBeUndefined();
      expect(orgSchema.contactPoint?.email).toBe('contact@hsrcng.app');
    });

    it('builds valid Schema.org BreadcrumbList schema', () => {
      const breadcrumb: any = buildBreadcrumbSchema([
        { name: 'Home', url: 'https://hsr-cng.com/' },
        { name: 'Technical Guides', url: 'https://hsr-cng.com/blog/' },
        { name: 'Testing Rules', url: 'https://hsr-cng.com/blog/cng-testing-rules/' },
      ]);

      expect(breadcrumb['@type']).toBe('BreadcrumbList');
      expect(breadcrumb.itemListElement).toHaveLength(3);
      expect(breadcrumb.itemListElement[0].name).toBe('Home');
      expect(breadcrumb.itemListElement[2].position).toBe(3);
    });
  });

  describe('Reading Time Calculation', () => {
    it('estimates reading time accurately in English', () => {
      const shortText = 'One two three four five';
      expect(calculateReadingTime(shortText, 'en')).toBe('1 min read');

      const longText = new Array(500).fill('word').join(' ');
      expect(calculateReadingTime(longText, 'en')).toBe('3 min read');
    });

    it('estimates reading time accurately in Hindi', () => {
      const shortText = 'एक दो तीन चार पाँच';
      expect(calculateReadingTime(shortText, 'hi')).toBe('1 मिनट पठन');

      const longText = new Array(650).fill('शब्द').join(' ');
      expect(calculateReadingTime(longText, 'hi')).toBe('4 मिनट पठन');
    });
  });

  describe('Astro Content Collections (Blog)', () => {
    it('verifies content.config.ts defines blog collection schema', async () => {
      const config = await fs.readFile('src/content.config.ts', 'utf-8');
      expect(config).toContain("defineCollection({");
      expect(config).toContain("loader: glob({ pattern: '**/*.{md,mdx}'");
      expect(config).toContain('pubDate: z.coerce.date()');
      expect(config).toContain("locale: z.enum(['en', 'hi'])");
    });

    it('verifies initial English and Hindi blog articles exist with valid frontmatter', async () => {
      const enArticle = await fs.readFile('src/content/blog/en/cng-cylinder-testing-rules-frequency-peso.md', 'utf-8');
      expect(enArticle).toContain('title: "CNG Cylinder Hydro Testing Rules & Frequency in India: Complete Guide"');
      expect(enArticle).toContain('locale: "en"');
      expect(enArticle).toContain('tags:');

      const hiArticle = await fs.readFile('src/content/blog/hi/cng-cylinder-hydro-testing-niyam-samay-seemaye.md', 'utf-8');
      expect(hiArticle).toContain('title: "भारत में सीएनजी सिलेंडर हाइड्रो टेस्टिंग के नियम और समय सीमा"');
      expect(hiArticle).toContain('locale: "hi"');
    });
  });

  describe('Root RSS Feed & Redirects', () => {
    it('verifies root RSS route handler exports valid GET with root blog URLs', async () => {
      const rssSource = await fs.readFile('src/pages/rss.xml.ts', 'utf-8');
      expect(rssSource).toContain('export const GET: APIRoute');
      expect(rssSource).toContain("getCollection('blog'");
      expect(rssSource).toContain('https://hsrcng.app');
      expect(rssSource).toContain('application/xml');
    });

    it('verifies legacy /en/rss.xml and /hi/rss.xml redirect cleanly to /rss.xml', async () => {
      const middlewareSource = await fs.readFile('src/middleware.ts', 'utf-8');
      expect(middlewareSource).toContain("'/hi/rss.xml'");
      expect(middlewareSource).toContain("stripped === '/rss.xml'");
    });
  });
});
