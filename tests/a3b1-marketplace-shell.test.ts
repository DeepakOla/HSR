import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import { sanitizeInternalRedirect } from '../src/lib/security';

describe('Milestone A3-B1: Brand SVG Logos, Fuse Search Header, Login Guard, Clean Copy & Migration 0027', () => {
  it('sanitizeInternalRedirect rejects open redirects and allows clean internal paths', () => {
    expect(sanitizeInternalRedirect('/user/')).toBe('/user/');
    expect(sanitizeInternalRedirect('/admin/owner/?tab=1#top')).toBe('/admin/owner/?tab=1#top');
    expect(sanitizeInternalRedirect('/stations/?area=rewari')).toBe('/stations/?area=rewari');

    expect(sanitizeInternalRedirect('//evil.com')).toBe('');
    expect(sanitizeInternalRedirect('//evil.com/path')).toBe('');
    expect(sanitizeInternalRedirect('/\\evil.com')).toBe('');
    expect(sanitizeInternalRedirect('https://evil.com/phish')).toBe('');
    expect(sanitizeInternalRedirect('http://evil.com')).toBe('');
    expect(sanitizeInternalRedirect('javascript:alert(1)')).toBe('');
    expect(sanitizeInternalRedirect('user/')).toBe('');
    expect(sanitizeInternalRedirect('')).toBe('');
    expect(sanitizeInternalRedirect(null)).toBe('');
  });

  it('verifies HSR SVG logos match light, dark, and avatar specs with locked canonical cylinder geometry', async () => {
    const light = await fs.readFile('public/images/hsr-logo-light.svg', 'utf-8');
    const dark = await fs.readFile('public/images/hsr-logo-dark.svg', 'utf-8');
    const avatar = await fs.readFile('public/images/hsr-avatar.svg', 'utf-8');

    expect(light).toContain('#00875A');
    expect(light).toContain('#0F172A');
    expect(light).toContain('CNG TESTING NETWORK');
    expect(light).toContain('width="41" height="16.5" rx="8.25"');
    expect(light).not.toContain('RULE 35 COMPLIANT');

    expect(dark).toContain('#5CE6A0');
    expect(dark).toContain('#0B132B');
    expect(dark).toContain('CNG TESTING NETWORK');
    expect(dark).toContain('width="41" height="16.5" rx="8.25"');

    expect(avatar).toContain('#00875A');
    expect(avatar).toContain('HSR');
    expect(avatar).toContain('width="41" height="16.5" rx="8.25"');
  });

  it('verifies SiteHeader uses Fuse.js client search, SVG logos, streamlined nav, and clean Sign In link', async () => {
    const header = await fs.readFile('src/components/SiteHeader.astro', 'utf-8');
    const searchHelper = await fs.readFile('src/lib/header-search.ts', 'utf-8');
    expect(searchHelper).toContain("import Fuse from 'fuse.js';");
    expect(header).toContain("createHeaderSearchFuse");
    expect(header).toContain('Ask HSR Desk on WhatsApp');
    expect(header).toContain('id="header-search-input"');
    expect(header).toContain('/images/hsr-logo-light.svg');
    expect(header).toContain('/images/hsr-logo-dark.svg');
    expect(header).toContain('Hydrotesting Centres');
    expect(header).toContain('For Fleets');
    expect(header).toContain('Partner With Us');
    expect(header).toContain('/login/?role=customer');
    expect(header).not.toContain('Find Nearby CNG');
    expect(header).not.toContain('Check Due Date</a>');
  });

  it('verifies SiteFooter & FeedbackModal use HSR — CNG Testing Network copy without preview clutter', async () => {
    const footer = await fs.readFile('src/components/SiteFooter.astro', 'utf-8');
    expect(footer).toContain('HSR — CNG Testing Network');
    expect(footer).toContain('/#due-check');
    expect(footer).not.toContain('/cng/cylinder-test/');
    expect(footer).not.toContain('Precision Hydro Test Station');
    expect(footer).not.toContain('instant PESO certification');

    const feedback = await fs.readFile('src/components/FeedbackModal.astro', 'utf-8');
    expect(feedback).not.toContain('Preview Experience Feedback');
    expect(feedback).not.toContain('testing HSR preview');
    expect(feedback).toContain('Share Feedback');
  });

  it('verifies HomePage has no DueDateChecker in Hero, removes duplicate quick strip, uncollapsed 5-step process & 4 blog cards', async () => {
    const home = await fs.readFile('src/components/HomePage.astro', 'utf-8');
    const heroSlice = home.slice(home.indexOf('id="hero"'), home.indexOf('id="station-finder"'));
    expect(heroSlice).not.toContain('DueDateChecker');
    expect(heroSlice).not.toContain('#open-compliance-notice-btn');

    expect(home).not.toContain('id="quick-strip"');
    expect(home).toContain('id="due-check"');
    expect(home).toContain('id="how-hydrotesting"');
    expect(home).toContain('id="why-3-years"');
    expect(home).not.toContain('<details class="process-accordion">');
    expect(home).toContain('Match the cylinder serial number');
    expect(home).not.toContain('Shantipath CNG Station');
    expect(home).toContain('Check the applicable rules and your policy');
    expect(home).not.toContain('up to ₹10,000');
  });

  it('verifies login page uses single centered 420px card, 2-tab pill switcher, and sanitizeInternalRedirect', async () => {
    const login = await fs.readFile('src/pages/login/index.astro', 'utf-8');
    expect(login).toContain('max-width: 420px');
    expect(login).toContain('Vehicle Owner / Fleet');
    expect(login).toContain('Station Partner / Staff');
    expect(login).toContain('+91');
    expect(login).toContain('resend-otp-btn');
    expect(login).toContain("loginTarget(rawRedirect, 'customer')");
    expect(login).toContain('loginTarget(rawRedirect, workspace, stations)');
    expect(await fs.readFile('src/lib/login-target.ts','utf-8')).toContain('const target = sanitizeInternalRedirect(raw)');
    expect(login).toContain('Need help? Call HSR');
  });

  it('verifies /book/ removes Twin/iCNG preset clutter and /hsr-plant/ is Coming Soon', async () => {
    const inline = await fs.readFile('src/components/booking/InlineBooking.tsx', 'utf-8');
    expect(inline).not.toContain('Twin / iCNG');
    expect(inline).not.toContain('twin-icng-chip');

    const hsrPlant = await fs.readFile('src/pages/hsr-plant/index.astro', 'utf-8');
    expect(hsrPlant).toContain('Coming Soon');
    expect(hsrPlant).not.toContain('<InlineBooking');
    expect(hsrPlant).toContain('areaTown:');
    expect(hsrPlant).toContain('vehicleType:');
    expect(hsrPlant).toContain('whatsappMobile:');
    expect(hsrPlant).toContain('prelaunch-consent');
    expect(hsrPlant).toContain('contact@hsrcng.app');
  });

  it('matches NCR Hinglish typos and vehicle/compliance aliases via shared header search Fuse helper', async () => {
    const { createHeaderSearchFuse, runHeaderSearch } = await import('../src/lib/header-search');
    const fuse = createHeaderSearchFuse([
      {
        kind: 'station',
        title: 'New Tech Fuels (Unit 1 — Kherki Daula)',
        subtitle: 'Kherki Daula · Gurugram · NH-48',
        town: 'Kherki Daula Gurugram',
        corridor: 'NH-48 Delhi – Jaipur',
        pesoDoc: 'FORM-GCT A/G/NC/HN/GCT/01',
        tags: 'car auto eeco truck bus',
        href: '/stations/new-tech-fuels-unit-1/',
      },
      {
        kind: 'station',
        title: 'Bhiwadi Highway Testing Centre',
        subtitle: 'Bhiwadi Industrial Area',
        town: 'Bhiwadi Alwar',
        corridor: 'NH-48',
        pesoDoc: 'FORM-GCT',
        tags: 'truck bus commercial cascade car auto',
        href: '/stations/bhiwadi-test/',
      },
      {
        kind: 'guide',
        title: 'Expired CNG Plate Fines, Challans & Insurance Risk',
        subtitle: 'Guide · MV Act Sec. 190(2)',
        town: 'Haryana NCR',
        corridor: '',
        pesoDoc: 'Section 190(2)',
        tags: 'fine challan plate retest cascade',
        href: '/blog/cng-expired-plate-fines-insurance-risk/',
      },
    ]);

    for (const q of ['gurgaon', 'bhiwari', 'chalan', 'gct', 'cascade', 'truck', 'bus', 'auto', 'plate', 'retest']) {
      const hits = runHeaderSearch(fuse, q);
      expect(hits.length, `Expected search alias "${q}" to return at least 1 match`).toBeGreaterThan(0);
    }
    expect(runHeaderSearch(fuse, 'gurgaon')[0].href).toContain('new-tech-fuels');
    expect(runHeaderSearch(fuse, 'bhiwari')[0].href).toContain('bhiwadi-test');
    expect(runHeaderSearch(fuse, 'chalan')[0].href).toContain('cng-expired-plate');
    expect(runHeaderSearch(fuse, 'zzzznomatch99')).toEqual([]);
  });

  it('verifies migration 0027 has no BEGIN/COMMIT and removes stale single-plant & bay wording', async () => {
    const sql = await fs.readFile('migrations/0027_marketplace_truthful_copy.sql', 'utf-8');
    expect(sql.toUpperCase()).not.toContain('BEGIN TRANSACTION');
    expect(sql.toUpperCase()).not.toContain('COMMIT');
    expect(sql).toContain('HSR — CNG Testing Network');
    expect(sql).toContain("WHERE id = 'shiva-motors-bamnoli-dwarka-delhi'");
  });
});
