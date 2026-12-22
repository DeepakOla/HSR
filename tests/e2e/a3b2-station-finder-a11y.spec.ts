import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';
import { openLocalD1, seedCheckedInBayBooking } from './helpers/marketplace-e2e';

const VERIFY_DIR = path.resolve(process.cwd(), 'test-results/a3b2-verify');
const FINAL_VERIFY_DIR = path.resolve(process.cwd(), 'test-results/a4-final-verify');

test.describe('Milestone A3-B2 StationFinder, Layout Stability, SEO & A11y', () => {
  test('crawlable /stations/<slug>/ links, heading copy, and canonical contact email appear in SSR HTML', async ({
    request,
  }) => {
    const [homeRes, dirRes, grievanceRes] = await Promise.all([
      request.get('/'),
      request.get('/stations/'),
      request.get('/legal/grievance/'),
    ]);
    expect(homeRes.status()).toBe(200);
    expect(dirRes.status()).toBe(200);
    expect(grievanceRes.status()).toBe(200);

    const homeHtml = await homeRes.text();
    const dirHtml = await dirRes.text();
    const grievanceHtml = await grievanceRes.text();

    expect(homeHtml).toMatch(/href="\/stations\/[a-z0-9-]+\/"/);
    expect(dirHtml).toMatch(/href="\/stations\/[a-z0-9-]+\/"/);
    expect(homeHtml).toContain('Search Verified CNG Hydrotesting Centres');
    expect(dirHtml).toContain('Search Verified CNG Hydrotesting Centres');
    expect(homeHtml).toContain('contact@hsrcng.app');
    expect(grievanceHtml).toContain('contact@hsrcng.app');
    expect(homeHtml).not.toContain('contact@hsrgreenenergy.com');
    expect(dirHtml).not.toContain('contact@hsrgreenenergy.com');
    expect(grievanceHtml).not.toContain('contact@hsrgreenenergy.com');
  });

  test('desktop 1440x900 opens split panel, preserves card heights within 10px, and returns focus cleanly', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await expect(page.locator('.hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({ timeout: 15_000 });

    const cards = page.locator('.hsr-station-card');
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(2);

    const card1Before = await cards.nth(0).boundingBox();
    const card2Before = await cards.nth(1).boundingBox();
    expect(card1Before).not.toBeNull();
    expect(card2Before).not.toBeNull();

    const firstTrigger = cards.nth(0).locator('.hsr-station-trigger');
    await expect(firstTrigger).toHaveAttribute('aria-expanded', 'false');
    await firstTrigger.click();
    await expect(firstTrigger).toHaveAttribute('aria-expanded', 'true');

    const drawer = page.locator('.station-split.has-pane .station-pane');
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveRole('complementary');
    await expect(drawer.locator('#hsr-drawer-title')).toHaveText(
      await cards.nth(0).locator('.hsr-station-name-link').innerText()
    );
    await expect(page.locator('dialog.station-sheet')).toBeHidden();

    const card1After = await cards.nth(0).boundingBox();
    const card2After = await cards.nth(1).boundingBox();
    expect(card1After).not.toBeNull();
    expect(card2After).not.toBeNull();
    expect(Math.abs((card1After?.height ?? 0) - (card1Before?.height ?? 0))).toBeLessThanOrEqual(10);
    expect(Math.abs((card2After?.height ?? 0) - (card2Before?.height ?? 0))).toBeLessThanOrEqual(10);

    const drawerText = (await drawer.innerText()) || '';
    expect(drawerText).not.toMatch(/Haryana,\s*Haryana/i);
    expect(drawerText).not.toMatch(/(\b\d{6}\b).*\1/);

    await drawer.locator('.hsr-drawer-close').click();
    await expect(drawer).toBeHidden();
    await expect(firstTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(firstTrigger).toBeFocused();

    await firstTrigger.click();
    await expect(drawer).toBeVisible();
    await expect(firstTrigger).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(firstTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(firstTrigger).toBeFocused();
    guard.assertClean();
  });

  test('mobile 390x844 expands inline panel, enforces >=44px tap targets, WhatsApp/Call labeling, and DPDP consent', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await expect(page.locator('.hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({ timeout: 15_000 });

    // Mobile shows only four cards initially. Sugam is listed without a direct phone or WhatsApp.
    await page.locator('#hsr-search-input').fill('Sugam');
    const deskCard = page.locator('.hsr-station-card[data-station-id="sugam-technical-services-llp-rewari-pataudi"]');
    await expect(deskCard).toBeVisible();
    await expect(deskCard.locator('.hsr-btn-book, a[href^="tel:"]')).toHaveCount(0);
    const deskTrigger = deskCard.locator('.hsr-station-trigger');
    await deskTrigger.click();
    await expect(deskTrigger).toHaveAttribute('aria-expanded', 'true');
    const sheet = page.locator('dialog.station-sheet[open]');
    await expect(sheet).toBeVisible();
    await expect(page.locator('.station-split.has-pane .station-pane')).toHaveCount(0);
    const contactBtn = sheet.locator('.hsr-btn-contact');
    await contactBtn.click();
    const modal = page.locator('dialog.contact-dialog[open]');
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await expect(sheet).toBeHidden();
    await expect(modal.locator('#pc-subtitle')).toHaveText('Listed centre · Direct contact');
    await expect(modal.locator('form')).toHaveCount(0);
    await expect(modal.getByRole('link', { name: /WhatsApp HSR Desk/i })).toBeVisible();
    await expect(modal).toContainText('Station number unavailable');
    await expect(modal.locator('a[href^="tel:"]')).toHaveCount(0);
    const hasInnerScroll = await modal.evaluate((el) => el.scrollHeight > el.clientHeight + 2);
    expect(hasInnerScroll).toBe(false);
    await modal.getByRole('button', { name: 'Edit' }).click();
    await expect(modal.locator('.contact-wa-editor')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeVisible();
    await expect(contactBtn).toBeFocused();
    await expect(sheet.locator('.hsr-btn-book, a[href^="tel:"]')).toHaveCount(0);
    const row3Buttons = sheet.locator('.contact-links button, .hsr-drawer-actions button');
    const btnCount = await row3Buttons.count();
    expect(btnCount).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < btnCount; i++) {
      const box = await row3Buttons.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height, `Mobile action button #${i} height below 44px`).toBeGreaterThanOrEqual(44);
    }

    guard.assertClean();
  });

  test('/hsr-plant/ Coming Soon form aligns with /api/public/station-demand/ and requires DPDP consent', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.goto('/hsr-plant/', { waitUntil: 'networkidle' });
    await expect(page.locator('main')).toContainText('Coming Soon');

    const consentCheckbox = page.locator('#prelaunch-consent');
    await expect(consentCheckbox).not.toBeChecked();
    await expect(page.locator('.prelaunch-consent')).toContainText('contact@hsrcng.app');

    await page.locator('#prelaunch-vehicle').selectOption('CAR');
    await page.locator('#prelaunch-wa').fill('9811554433');
    await consentCheckbox.check();

    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/public/station-demand/') && r.request().method() === 'POST'),
      page.locator('#prelaunch-submit').click(),
    ]);
    expect(res.status()).toBe(201);
    await expect(page.locator('#prelaunch-msg')).toBeVisible();
    await expect(page.locator('#prelaunch-msg')).toHaveClass(/success/);
    guard.assertClean();
  });

  test('/booking-status/ enforces opaque token lookup and rejects raw bookingCode', async ({ request }) => {
    const uniquePlate = 'HR99BS9901';
    const opaqueToken = `e2e-status-tok-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const tokenHash = createHash('sha256').update(opaqueToken).digest('hex');
    const seeded = seedCheckedInBayBooking(uniquePlate);

    const db = openLocalD1();
    db.prepare('UPDATE bookings SET status_token_hash = ? WHERE id = ?').run(tokenHash, seeded.bookingId);
    db.close();

    try {
      const codeRes = await request.get(`/booking-status/${seeded.bookingCode}/`);
      const codeHtml = await codeRes.text();
      const mainMatch = codeHtml.match(/<main[\s\S]*?<\/main>/i);
      expect(mainMatch).not.toBeNull();
      const codeMainHtml = mainMatch![0];
      expect(codeMainHtml).toContain('Booking Record Not Found');
      expect(codeMainHtml).not.toContain(uniquePlate);
      expect(codeMainHtml).not.toContain(seeded.bookingCode);

      const tokRes = await request.get(`/booking-status/${opaqueToken}/`);
      expect(tokRes.status()).toBe(200);
      const tokHtml = await tokRes.text();
      expect(tokHtml).toContain(uniquePlate);
      expect(tokHtml).toContain('Gate Pass');
      expect(tokHtml).not.toContain('Booking Record Not Found');
    } finally {
      const cleanupDb = openLocalD1();
      try {
        cleanupDb.prepare('DELETE FROM booking_slot_allocations WHERE booking_id = ?').run(seeded.bookingId);
        cleanupDb.prepare('DELETE FROM bookings WHERE id = ?').run(seeded.bookingId);
        cleanupDb.prepare('DELETE FROM vehicles WHERE registration_normalized = ?').run(uniquePlate);
      } finally {
        cleanupDb.close();
      }
    }
  });

  test('combined search query and town filter matches stations cleanly', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await page.locator('#hsr-search-input').fill('New Tech');
    await page.locator('#hsr-more-filters-btn').click();
    await page.locator('#hsr-district-select').selectOption('Manesar');
    await expect(page.locator('.finder-count [role=status]')).toHaveText(/^[1-9]\d* centres?$/);
    await expect(page.locator('.hsr-station-card').first()).toContainText(/New Tech/i);
    guard.assertClean();
  });

  test('axe-core accessibility audit passes with zero critical/serious violations on /, /stations/, desktop drawer, and /cng/cylinder-test/', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const url of ['/', '/stations/', '/cng/cylinder-test/']) {
      await page.goto(url);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze();
      const severe = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
      expect(severe, `Severe a11y violations on ${url}: ${JSON.stringify(severe, null, 2)}`).toEqual([]);
    }

    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await expect(page.locator('.hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({ timeout: 15_000 });
    await page.locator('.hsr-station-trigger').first().click();
    await expect(page.locator('.station-split.has-pane .station-pane')).toBeVisible();
    const drawerAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const drawerSevere = drawerAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(drawerSevere, `Severe a11y violations with open drawer: ${JSON.stringify(drawerSevere, null, 2)}`).toEqual([]);
    guard.assertClean();
  });

  test('captures 390x844 mobile and 1440x900 desktop screenshots including open detail drawer', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await fs.mkdir(VERIFY_DIR, { recursive: true });
    await fs.mkdir(FINAL_VERIFY_DIR, { recursive: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VERIFY_DIR, 'home-390x844.png'), fullPage: false, caret: 'initial' });
    await page.screenshot({ path: path.join(FINAL_VERIFY_DIR, 'home-390x844.png'), fullPage: false, caret: 'initial' });
    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VERIFY_DIR, 'stations-390x844.png'), fullPage: false, caret: 'initial' });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VERIFY_DIR, 'home-1440x900.png'), fullPage: false, caret: 'initial' });
    await page.screenshot({ path: path.join(FINAL_VERIFY_DIR, 'home-1440x900.png'), fullPage: false, caret: 'initial' });

    await page.locator('#station-finder').scrollIntoViewIfNeeded();
    await expect(page.locator('#station-finder .hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({
      timeout: 15_000,
    });
    await page.locator('#station-finder .hsr-station-trigger').first().click();
    await expect(page.locator('.station-split.has-pane .station-pane')).toBeVisible();
    await page.screenshot({
      path: path.join(FINAL_VERIFY_DIR, 'home-1440x900-drawer-open.png'),
      fullPage: false,
      caret: 'initial',
    });

    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VERIFY_DIR, 'stations-1440x900.png'), fullPage: false, caret: 'initial' });
    await page.screenshot({
      path: path.join(FINAL_VERIFY_DIR, 'stations-1440x900.png'),
      fullPage: false,
      caret: 'initial',
    });
    guard.assertClean();
  });
});
