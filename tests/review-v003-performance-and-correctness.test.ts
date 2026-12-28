import { describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';

vi.mock('cloudflare:workers', () => ({
  env: {},
}));

import { POST as fleetEnquiryPost } from '../src/pages/api/public/fleet-enquiry';
import { createMockD1 } from './helpers/d1-mock';

describe('⚡ v0.0.3 Verification: Speed, SEO, Theme Unification, Fleet & Status Correctness', () => {
  it('verifies HomePage.astro implements marketplace station finder, single dock, visible 5-step process, #why-3-years, and local SVG hero image', async () => {
    const homeContent = await fs.readFile('src/components/HomePage.astro', 'utf-8');

    expect(homeContent).not.toContain('id="quick-strip"');
    expect(homeContent).toContain('id="station-finder"');
    expect(homeContent).toContain('id="due-check"');
    expect(homeContent).toContain('id="how-hydrotesting"');
    expect(homeContent).toContain('id="why-3-years"');
    expect(homeContent).toContain('Mandatory 3-Year Rule');
    expect(homeContent).toContain('Match the cylinder serial number');
    expect(homeContent).not.toContain('Shantipath CNG Station');

    // Marketplace station search instead of hardcoded own-station tariffs or permanent demand form
    expect(homeContent).toContain('Search CNG Hydrotesting Centres');
    expect(homeContent).not.toContain('id="home-demand-form"');

    const stationsPage = await fs.readFile('src/pages/stations/index.astro', 'utf-8');
    expect(stationsPage).toContain('id="dir-demand-form"');
    expect(stationsPage).toContain('id="filter-demand-form"');

    // Local vector hero image (0 cross-origin roundtrips)
    expect(homeContent).toContain('src="/images/nh48-road.svg"');
    const hero = await fs.readFile('public/images/nh48-road.svg', 'utf-8');
    expect(hero).toContain('viewBox="0 0 820 430"');
    expect(hero).not.toMatch(/<script|href="https?:/i);
    expect(homeContent).not.toContain('images.unsplash.com');
  });

  it('verifies BaseLayout.astro has og:image, twitter:image, sitemap has /cng/, and FeedbackModal has zero React island overhead', async () => {
    const layoutContent = await fs.readFile('src/layouts/BaseLayout.astro', 'utf-8');

    // OpenGraph and Twitter images
    expect(layoutContent).toContain('property="og:image"');
    expect(layoutContent).toContain('name="twitter:image"');

    // FeedbackModal is native Astro component with 0 KB React island
    expect(layoutContent).toContain("import FeedbackModal from '../components/FeedbackModal.astro';");
    expect(layoutContent).toContain('<FeedbackModal locale={locale} />');
    expect(layoutContent).not.toContain('<FeedbackModal client:idle');

    // Check sitemap contains /cng/
    const sitemapContent = await fs.readFile('src/pages/sitemap.xml.ts', 'utf-8');
    expect(sitemapContent).toContain("'/cng/'");
  });

  it('verifies DueDateChecker provides lean 2-step lookup with official PESO & WhatsApp fallback (zero iframe)', async () => {
    const checkerContent = await fs.readFile('src/components/home/DueDateChecker.tsx', 'utf-8');
    expect(checkerContent).toContain('https://online.peso.gov.in/PublicDomain/SearchOption.aspx');
    expect(checkerContent).toContain('/api/public/due-date-assistance/');
    expect(checkerContent).not.toContain('<iframe');
  });

  it('verifies CustomerLayout.astro imports design-tokens.css and unifies industrial palette', async () => {
    const custContent = await fs.readFile('src/layouts/CustomerLayout.astro', 'utf-8');
    expect(custContent).toContain("import '../styles/design-tokens.css';");
    const tokens = await fs.readFile('src/styles/design-tokens.css', 'utf-8');
    expect(tokens).toContain('--color-primary: var(--color-navy-900);');
    expect(tokens).toContain('--color-navy-900: #0a1128;');
    expect(tokens).toContain('--color-accent: var(--color-action);');
    expect(tokens).toContain('--color-action: #c2410c;');
    expect(tokens).toContain('--color-steel: var(--color-steel-600);');
    expect(custContent).not.toMatch(/--color-(primary|accent|steel)\s*:/);
  });

  it('verifies InlineBooking.tsx has terms acceptance, PENDING VERIFICATION status, and fleet desk handoff', async () => {
    const inlineContent = await fs.readFile('src/components/booking/InlineBooking.tsx', 'utf-8');

    // Terms and conditions acceptance (12-hour free cancellation & reciprocal refund compliant copy)
    expect(inlineContent).toContain('id="booking-terms-checkbox"');
    expect(inlineContent).toContain('12-hour free cancellation');
    expect(inlineContent).toContain('Payment Evidence Submitted — Verification Pending');
    expect(inlineContent).toContain('Call HSR Desk');
    expect(inlineContent).toContain('driver ? driverMobile');
  });

  it('validates /api/public/fleet-enquiry/ endpoint correctly stores fleet leads', async () => {
    const db = createMockD1();

    // 1. Rejects invalid mobile
    const badPhoneReq = new Request('https://hsr.example/api/public/fleet-enquiry/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://hsr.example' },
      body: JSON.stringify({
        contactName: 'Fleet Manager', consentGiven: true,
        contactPhone: '12345',
        vehicles: [{ id: '1', vehicleType: 'Car', cylinderCount: 1, registration: 'HR26AB1234' }],
      }),
    });
    const badRes = await fleetEnquiryPost({ request: badPhoneReq, locals: { runtime: { env: { DB: db } } } } as any);
    expect(badRes.status).toBe(400);

    // 2. Rejects empty vehicles
    const emptyVehiclesReq = new Request('https://hsr.example/api/public/fleet-enquiry/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://hsr.example' },
      body: JSON.stringify({
        contactName: 'Fleet Manager', consentGiven: true,
        contactPhone: '9876543210',
        vehicles: [],
      }),
    });
    const emptyRes = await fleetEnquiryPost({ request: emptyVehiclesReq, locals: { runtime: { env: { DB: db } } } } as any);
    expect(emptyRes.status).toBe(400);

    // 3. Accepts valid fleet enquiry and logs to DB
    const validReq = new Request('https://hsr.example/api/public/fleet-enquiry/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://hsr.example' },
      body: JSON.stringify({
        contactName: 'Deepak Fleet Logistics', consentGiven: true,
        contactPhone: '9876543210',
        fleetDate: '2026-11-20',
        vehicles: [
          { id: '1', vehicleType: 'Passenger Car', cylinderCount: 1, registration: 'HR26DQ5551' },
          { id: '2', vehicleType: 'Commercial Van', cylinderCount: 2, registration: 'DL01AB1234' },
        ],
      }),
    });
    const validRes = await fleetEnquiryPost({ request: validReq, locals: { runtime: { env: { DB: db } } } } as any);
    const validJson: any = await validRes.json();
    if (validRes.status !== 200) console.error('fleetEnquiry error:', validJson);
    expect(validRes.status).toBe(200);
    expect(validJson.success).toBe(true);
    expect(validJson.data.vehicleCount).toBe(2);

    // Check DB record
    const event = await db
      .prepare("SELECT * FROM booking_audit_events WHERE event_type = 'FLEET_ENQUIRY' ORDER BY id DESC LIMIT 1")
      .first<any>();
    expect(event).toBeDefined();
    const payload = JSON.parse(event.event_payload_json);
    expect(payload).toEqual({ enquiryId: event.actor_id, vehicleCount: 2 });
    expect(JSON.stringify([event, validJson])).not.toMatch(/9876543210|Deepak|HR26DQ5551/);
    const lead = await db.prepare('SELECT * FROM enquiries WHERE id=?').bind(event.actor_id).first<any>();
    expect(lead).toMatchObject({ vehicle_class: 'FLEET', customer_mobile: '+919876543210', customer_name: 'Deepak Fleet Logistics' });
    expect(JSON.parse(lead.notes).vehicles[1].cylinderCount).toBe(2);
    expect(await db.prepare('SELECT purpose_code FROM consent_records WHERE enquiry_id=?').bind(event.actor_id).first())
      .toEqual({ purpose_code: 'FLEET_CALLBACK' });
  });

  it('verifies marketplace homepage removes hardcoded tariffs, preserves checker clarity, mobile drawer navigation, and clean 301 redirects', async () => {
    // 1. Marketplace homepage has zero hardcoded Track A tariffs or InlineBooking widget
    const homeContent = await fs.readFile('src/components/HomePage.astro', 'utf-8');
    expect(homeContent).not.toContain('<InlineBooking');
    expect(homeContent).not.toContain('₹2,950');
    expect(homeContent).not.toContain('₹5,900');
    expect(homeContent).not.toContain('₹11,800');
    expect(homeContent).not.toContain('₹17,700');
    expect(homeContent).not.toContain('/api/public/station-demand/');

    const stationsContent = await fs.readFile('src/pages/stations/index.astro', 'utf-8');
    expect(stationsContent).toContain('/api/public/station-demand/');

    // 2. Checker input clarity without emoji obstruction
    const checkerContent = await fs.readFile('src/components/home/DueDateChecker.tsx', 'utf-8');
    expect(checkerContent).not.toContain('🚗/📱');
    expect(checkerContent).toContain('Find Hydrotesting Centre');

    // 3. Shared mobile menu drawer via SiteHeader on CNG pages
    const siteHeader = await fs.readFile('src/components/SiteHeader.astro', 'utf-8');
    expect(siteHeader).toContain('id="mobile-nav-toggle"');
    expect(siteHeader).toContain('id="mobile-nav-drawer"');
    expect(siteHeader).toContain('copy.nav.customerPortal');

    const cngIndex = await fs.readFile('src/pages/cng/index.astro', 'utf-8');
    expect(cngIndex).toContain('<BaseLayout');
    expect(siteHeader).toContain('id="mobile-nav-drawer"');

    const cngTest = await fs.readFile('src/pages/cng/cylinder-test.astro', 'utf-8');
    expect(cngTest).toContain('<BaseLayout');
    expect(cngTest).not.toContain('/website-guide/');

    // 4. 301 Permanent Redirects for legacy /en/* and check-expiry routes
    const middlewareContent = await fs.readFile('src/middleware.ts', 'utf-8');
    expect(middlewareContent).toContain("'/cng/cylinder-test/?action=check-due-date#retest-checker'");
    expect(middlewareContent).toContain("pathname.startsWith('/en/')");

    const sitemapContent = await fs.readFile('src/pages/sitemap.xml.ts', 'utf-8');
    expect(sitemapContent).not.toContain("'/en/'");
    expect(sitemapContent).not.toContain("'/en/check-expiry/'");
    expect(sitemapContent).not.toContain("'/hi/check-expiry/'");

    // 5. Clean BaseLayout + SiteHeader/SiteFooter customer workspace routing and footer links
    const layoutContent = await fs.readFile('src/layouts/BaseLayout.astro', 'utf-8');
    const footerContent = await fs.readFile('src/components/SiteFooter.astro', 'utf-8');
    const i18nContent = await fs.readFile('src/lib/i18n.ts', 'utf-8');
    expect(layoutContent).toContain('<SiteFooter');
    expect(footerContent).toContain('/user/');
    expect(footerContent).toContain('copy.nav.customerPortal');
    expect(i18nContent).toContain("customerPortal: 'Sign In'");
    expect(layoutContent).not.toContain("getAnchor('pricing')");
  });
});
