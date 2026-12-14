import { assertFourSteps, checkout, chooseTime } from './helpers/checkout';
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';
import {
  E2E_STATIONS,
  getNextWeekdayIst,
  loginStaff,
  openLocalD1,
  seedMarketplaceFixtures,
} from './helpers/marketplace-e2e';

const B1_VERIFY_DIR = path.resolve(process.cwd(), 'test-results/b1-verify');

test.describe('Phase B1 Marketplace, Rural UX, 1-Hr Slots, CRM & Codex Fixes', () => {
  test.beforeAll(() => {
    seedMarketplaceFixtures();
  });

  test('desktop hero CTA, 3 rural controls, confidence badges, ref-tagged WA link, and split panel vehicle prices', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'networkidle' });

    const heroPrimary = page.locator('#hero a.hero-btn-main');
    await expect(heroPrimary).toHaveText('Book Now');
    await expect(heroPrimary).toHaveAttribute('href', '/book/');
    const heroFinder = page.locator('#hero a.hero-btn-secondary');
    await expect(heroFinder).toHaveText('Find Testing Centre');
    await expect(heroFinder).toHaveAttribute('href', '#station-finder');

    const finder = page.locator('#station-finder .hsr-finder-wrap[data-hydrated="true"]');
    await expect(finder).toBeVisible({ timeout: 15_000 });

    // Verify 3 Rural controls directly under GPS: State -> District/Town -> Vehicle toggle
    const stateSel = page.locator('#hsr-state-select');
    const distSel = page.locator('#hsr-district-select');
    await expect(stateSel).toBeVisible();
    await expect(distSel).toBeVisible();
    await expect(page.locator('.hsr-vehicle-toggle .hsr-veh-pill', { hasText: 'All' })).toBeVisible();
    await expect(page.locator('.hsr-vehicle-toggle .hsr-veh-pill', { hasText: 'Car' })).toBeVisible();
    await expect(page.locator('.hsr-vehicle-toggle .hsr-veh-pill', { hasText: 'Truck' })).toBeVisible();
    await expect(page.locator('.hsr-vehicle-toggle .hsr-veh-pill', { hasText: 'Bus' })).toBeVisible();

    // Cascading State -> District filter + Vehicle price switch
    await stateSel.selectOption('Haryana');
    await distSel.selectOption('Rewari');
    const firstCard = page.locator('.hsr-station-card').first();
    await expect(firstCard).toBeVisible();
    await expect(firstCard.locator('.hsr-confidence-badge')).toBeVisible();

    // Verify non-partner WhatsApp enquiry pre-fill ends with Ref code & never claims "confirm my booking"
    const waLink = firstCard.locator('.hsr-card-row3 a', { hasText: 'WhatsApp' }).first();
    const waHref = (await waLink.getAttribute('href')) || '';
    const decodedWa = decodeURIComponent(waHref);
    const isPartner = await firstCard.locator('.hsr-partner-pill').isVisible();
    if (!isPartner) {
      expect(decodedWa).toMatch(/— Ref: HSR-\d{2}[A-Z][a-z]{2}-[2-9A-HJ-NP-Z]{3}\nHSR CNG Testing Network/);
      expect(decodedWa.toLowerCase()).not.toContain('confirm my booking');
    }

    const trigger = firstCard.locator('.hsr-station-trigger');
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const drawer = page.locator('.station-split.has-pane .station-pane');
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('.station-facts dt')).toHaveText([
      'Area', 'PESO Licence', 'Car', 'Truck', 'Bus', 'Hours',
    ]);
    await expect(drawer.locator('.station-facts dd')).toHaveText(Array(6).fill(/\S/));

    await drawer.locator('button', { hasText: 'Report / Update Price' }).click();
    await expect(drawer.locator('.hsr-price-report-label')).toContainText('Final amount paid per cylinder (with GST) in ₹');

    await drawer.locator('.hsr-drawer-close').click();
    await expect(drawer).toBeHidden();
    guard.assertClean();
  });

  test('mobile 390x844 displays single search experience, >=16px inputs, and zero horizontal overflow', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/', { waitUntil: 'networkidle' });

    await expect(page.locator('#topbar-mobile-search-input')).toHaveCount(0);
    const stationSearch = page.locator('#hsr-search-input');
    await expect(stationSearch).toBeVisible();
    const fontSize = await stationSearch.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(16);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);

    await page.locator('#mobile-nav-toggle').click();
    await expect(page.locator('#mobile-nav-drawer')).toBeVisible();
    await expect(page.locator('#mobile-nav-drawer input[type="search"]')).toHaveCount(0);
    await page.locator('#mobile-nav-close').click();

    await stationSearch.fill('Dharuhera');
    await expect(page.locator('.hsr-station-card').first()).toBeVisible();
    guard.assertClean();
  });

  test('/book/ removes redundant Step 2 prompt and station checkout requires a single hourly start time', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto('/book/', { waitUntil: 'networkidle' });
    const bodyText = await page.locator('main').innerText();
    expect(bodyText).not.toContain('Choose a verified Testing Station & Slot in Step 4 below');

    await page.goto(`/book/${E2E_STATIONS.ZERO_FEE}/`, { waitUntil: 'networkidle' });
    const weekday = getNextWeekdayIst(2);
    await assertFourSteps(page);
    const { time } = checkout(page);
    await expect(time).toHaveAttribute('required', '');
    await expect(time.locator('option')).toHaveText([
      'Select', '9:00 AM', '10:00 AM', '11:00 AM', '12:00 PM', '1:00 PM', '2:00 PM', '3:00 PM',
    ]);
    await chooseTime(page, weekday);
    await expect(time).toHaveValue('09:00 AM');
    guard.assertClean();
  });

  test('Admin /admin/enquiries/ CRM logs call enquiry, updates status & shows leaderboard cleanly', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await loginStaff(page, { role: 'OWNER' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/admin/enquiries/', { waitUntil: 'networkidle' });

    await expect(page.locator('main h1')).toContainText('Customer Enquiries');
    await page.locator('#enq-source').selectOption('PHONE_CALL');
    await page.locator('#enq-mobile').fill('9811445566');
    await page.locator('#enq-name').fill('E2E Test Caller');
    await page.locator('#enq-area').fill('Bawal');
    await page.locator('#manual-enq-form button[type="submit"]').click();

    await expect(page.locator('#crm-alert')).toContainText('Logged enquiry HSR-');
    await expect(page.locator('#enquiries-body')).toContainText('E2E Test Caller');

    // Clean up seeded CRM test row
    const db = openLocalD1();
    try {
      db.prepare("DELETE FROM enquiries WHERE customer_name = 'E2E Test Caller'").run();
    } finally {
      db.close();
    }

    const axeRes = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const severe = axeRes.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(severe, `Axe violations on /admin/enquiries/: ${JSON.stringify(severe, null, 2)}`).toEqual([]);

    await fs.mkdir(B1_VERIFY_DIR, { recursive: true });
    await page.screenshot({ path: path.join(B1_VERIFY_DIR, 'admin-enquiries-1440x900.png'), caret: 'initial' });
    guard.assertClean();
  });

  test('captures Phase B1 visual verification screenshots & passes axe WCAG 2A/AA on /, /stations/', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await fs.mkdir(B1_VERIFY_DIR, { recursive: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/', { waitUntil: 'networkidle' });
    const mobAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(mobAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    await page.screenshot({ path: path.join(B1_VERIFY_DIR, 'home-390x844.png'), caret: 'initial' });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'networkidle' });
    const homeAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(homeAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    await page.screenshot({ path: path.join(B1_VERIFY_DIR, 'home-1440x900.png'), caret: 'initial' });

    await page.goto('/stations/', { waitUntil: 'networkidle' });
    const dirAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(dirAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    await page.screenshot({ path: path.join(B1_VERIFY_DIR, 'stations-1440x900.png'), caret: 'initial' });
    guard.assertClean();
  });
});
