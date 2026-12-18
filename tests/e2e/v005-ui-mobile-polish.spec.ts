import { test, expect } from '@playwright/test';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';
import { E2E_STATIONS, openLocalD1, seedMarketplaceFixtures } from './helpers/marketplace-e2e';

const SHOT_DIR = path.resolve(process.cwd(), '.tmp/visual-qa');

test.describe('v0.0.5 UI, 3-Click Row, 5-Action Contact Popup & Mobile Polish', () => {
  test.beforeAll(async () => {
    seedMarketplaceFixtures();
    await fs.mkdir(SHOT_DIR, { recursive: true });
  });

  test('desktop 1440x900: 3-click row, 50/50 split, zero-scroll 5-action Contact popup & WhatsApp Edit toggle', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    const db = openLocalD1();
    try {
      // Ensure E2E listed station has a phone so all listed-only actions render in E2E too
      db.prepare(
        `UPDATE stations SET contact_phone_e164 = '+919811009900' WHERE id = 'ganika-auto-services-rewari' AND (contact_phone_e164 IS NULL OR contact_phone_e164 = '')`
      ).run();
    } catch {
      // Safe fallback if fixture id absent
    } finally {
      db.close();
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.locator('#station-finder .hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator('#hsr-dock')).toBeHidden();
    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-1440-home-density-light.png') });
    const visibleDesktopRows = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.hsr-station-card'));
      return cards.filter((c) => {
        const r = c.getBoundingClientRect();
        return r.top < window.innerHeight && r.bottom > 0;
      }).length;
    });
    expect(visibleDesktopRows).toBeGreaterThanOrEqual(4);

    // Verify 3-click partner row on /
    const partnerCard = page.locator(`.hsr-station-card[data-station-id="${E2E_STATIONS.ACTIVE}"]`);
    if ((await partnerCard.count()) === 0) {
      await page.locator('#hsr-search-input').fill('E2E Partner Active');
    }
    await expect(partnerCard).toBeVisible();

    // Click #2: scroll row into viewport center, click price/meta/empty row space -> opens 50/50 split
    await partnerCard.evaluate((el) => el.scrollIntoView({ behavior: 'instant', block: 'center' }));
    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-1440-rows-light.png') });
    const rowPriceBox = await partnerCard.locator('.row-price').boundingBox();
    expect(rowPriceBox).not.toBeNull();
    await page.mouse.click(rowPriceBox!.x + rowPriceBox!.width / 2, rowPriceBox!.y + rowPriceBox!.height / 2);
    const splitPane = page.locator('.station-split.has-pane .station-pane');
    await expect(splitPane).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-1440-split-light.png') });

    // Switch back cleanly & verify Click #3 on Contact (Partner)
    await partnerCard.locator('.row-action .hsr-btn-contact').click();
    const dlg = page.locator('#pricing-contact-dialog[open]');
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('#pc-subtitle')).toHaveText('Verified booking partner');
    await expect(dlg.locator('form')).toHaveCount(0);
    await expect(dlg.locator('.contact-action.is-book')).toContainText('Book Slot');
    await expect(dlg.getByRole('link', { name: /WhatsApp HSR Desk/i })).toBeVisible();
    await expect(dlg.getByRole('link', { name: /Call HSR Desk/i })).toBeVisible();
    await expect(dlg.getByRole('link', { name: /WhatsApp Station/i })).toHaveCount(0);

    // Ensure WhatsApp template omits unselected Vehicle/Cylinders initially & Edit toggle works
    const snippetBefore = await dlg.locator('.contact-wa-snippet').innerText();
    expect(snippetBefore).toContain('Hi HSR Desk');
    expect(snippetBefore).not.toMatch(/Car \(1 cylinder\)|Truck|Bus/);
    expect(await dlg.evaluate((el) => el.scrollHeight <= el.clientHeight + 2)).toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-1440-contact-partner-light.png') });

    await dlg.getByRole('button', { name: 'Edit' }).click();
    const editor = dlg.locator('.contact-wa-editor');
    await expect(editor).toBeVisible();
    await editor.fill('Custom desk message from Playwright');
    await expect(dlg.getByRole('link', { name: /WhatsApp HSR Desk/i })).toHaveAttribute(
      'href',
      /Custom%20desk%20message/
    );
    await expect(dlg.evaluate((el) => el.scrollHeight <= el.clientHeight + 2)).resolves.toBe(true);
    await page.locator('#pc-close').click();
    await expect(dlg).toBeHidden();

    // Verify vehicle selection carries into WhatsApp preview when chosen
    await page.locator('#hsr-search-input').fill('');
    await page.locator('#hsr-vehicle-select').selectOption('TRUCK');
    await partnerCard.locator('.row-action .hsr-btn-contact').click();
    await expect(dlg.locator('.contact-wa-snippet')).toContainText('Truck');
    await page.locator('#pc-close').click();

    // Listed-only station Contact check (WhatsApp Station + Direct Call + HSR Desk + Directions)
    await page.locator('#hsr-vehicle-select').selectOption('ALL');
    const listedCard = page.locator('.hsr-station-card:not([data-station-id^="e2e-"]):not(:has(.hsr-btn-book))').first();
    await expect(listedCard).toBeVisible();
    await listedCard.locator('.row-action .hsr-btn-contact').click();
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('#pc-subtitle')).toHaveText('Listed centre · Direct contact');
    await expect(dlg.locator('.contact-action.is-book')).toHaveCount(0);
    await expect(dlg).toContainText('WhatsApp Station');
    await expect(dlg).toContainText('Ask station directly');
    await expect(dlg).toContainText('WhatsApp HSR Desk');
    await expect(dlg).toContainText('HSR booking support');
    await expect(dlg.evaluate((el) => el.scrollHeight <= el.clientHeight + 2)).resolves.toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-1440-contact-listed-light.png') });
    await page.locator('#pc-close').click();

    // Capture Dark mode on homepage Contact & rows too
    await page.locator('#public-theme-toggle').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await partnerCard.locator('.row-action .hsr-btn-contact').click();
    await expect(dlg).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-1440-contact-partner-dark.png') });
    await page.locator('#pc-close').click();
    await page.locator('#public-theme-toggle').click();

    // Click #1: Station name opens /stations/[slug]/
    const stationNameHref = await partnerCard.locator('.hsr-station-name-link').getAttribute('href');
    expect(stationNameHref).toMatch(new RegExp(`^/stations/${E2E_STATIONS.ACTIVE}/`));
    await partnerCard.locator('.hsr-station-name-link').click();
    await page.waitForURL(new RegExp(`/stations/${E2E_STATIONS.ACTIVE}/`));
    await expect(page.locator('main h1')).toBeVisible();

    // /pricing/ Dark Mode Contact popup & no "Call Direct" duplicate text
    await page.goto('/pricing/', { waitUntil: 'networkidle' });
    await page.locator('#public-theme-toggle').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.locator('#pricing-comparison-table')).not.toContainText('Call Direct');
    await page.locator('.pricing-contact-btn:visible').first().click();
    await expect(dlg).toBeVisible();
    expect(await dlg.evaluate((el) => el.scrollHeight <= el.clientHeight + 2)).toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-1440-pricing-contact-dark.png') });
    await page.locator('#pc-close').click();

    // Reset theme
    await page.locator('#public-theme-toggle').click();
    guard.assertClean();
  });

  test('mobile 360x800: compact header, 4-tab dock, More bottom sheet, single overlay, Light/Dark & HI screenshots', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.locator('#station-finder .hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({
      timeout: 15_000,
    });

    // Header <480px: logo + lang ONLY (no duplicate Account icon, no search trigger, no hamburger, no FAB)
    await expect(page.locator('.app-header .phone-account')).toHaveCount(0);
    await expect(page.locator('.app-header .mobile-topbar-lang')).toBeVisible();
    await expect(page.locator('#mobile-search-jump')).toBeHidden();
    await expect(page.locator('#mobile-nav-toggle')).toBeHidden();
    await expect(page.locator('#hsr-floating-contact')).toBeHidden();
    await expect(page.locator('#hsr-search-input')).toHaveAttribute('placeholder', 'Town or station');

    // 5-tab dock visible & fits cleanly within 360px: Home | Prices | More | Book | Profile
    const dock = page.locator('#hsr-dock');
    await expect(dock).toBeVisible();
    await expect(dock.locator('a, button')).toHaveCount(5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-360-home-dock-light.png') });

    // Confirm station #1 starts cleanly above the 5-tab bottom bar
    const dockTop = (await dock.boundingBox())!.y;
    const card1Top = (await page.locator('.hsr-station-card').first().boundingBox())!.y;
    expect(card1Top).toBeLessThan(dockTop - 20);

    // Scroll station cards cleanly into viewport above bottom dock
    await page.evaluate(() => {
      const cards = document.querySelectorAll('.hsr-station-card');
      cards[0]?.scrollIntoView({ block: 'center' });
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-360-rows-light.png') });

    // Contact popup auto-hides dock cleanly & has zero inner scrollbars
    await page.locator('.hsr-station-card .hsr-btn-contact').first().click();
    const dlg = page.locator('#pricing-contact-dialog[open]');
    await expect(dlg).toBeVisible();
    await expect(dock).toBeHidden();
    // Verify dialog stays completely inside 360px horizontally too & zero inner scrollbars
    const rectOk = await dlg.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= window.innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 2;
    });
    expect(rectOk).toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-360-contact-light.png') });
    await page.locator('#pc-close').click();
    await expect(dock).toBeVisible();

    // More bottom sheet opens 2-col grid with HSR Desk WhatsApp/Call, Admin Login + Staff Login + Theme toggle
    await page.locator('#more-open').click();
    const drawer = page.locator('#mobile-nav-drawer[open]');
    await expect(drawer).toBeVisible();
    await expect(dock).toBeHidden();
    await expect(drawer.locator('.mobile-desk-strip a[href^="https://wa.me/"]')).toBeVisible();
    await expect(drawer.locator('.mobile-desk-strip a[href^="tel:"]')).toBeVisible();
    await expect(drawer.locator('a[href="/login/?role=admin"]')).toBeVisible();
    await expect(drawer.locator('a[href="/login/?role=staff"]')).toBeVisible();
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-360-more-light.png') });

    // Toggle Dark mode via #mobile-theme-toggle inside More sheet and wait for transitions
    await drawer.locator('#mobile-theme-toggle').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-360-more-dark.png') });
    await page.locator('#mobile-nav-close').click();
    await expect(dock).toBeVisible();

    // Pricing mobile dark mode + zero overflow
    await page.goto('/pricing/', { waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveClass(/dark/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('.pricing-contact-btn:visible').first().click();
    await expect(dlg).toBeVisible();
    expect(await dlg.evaluate((el) => el.scrollHeight <= el.clientHeight + 2)).toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-360-pricing-contact-dark.png') });
    await page.locator('#pc-close').click();

    // Hindi mobile /hi/ home + light mode + zero overflow
    await page.evaluate(() => {
      localStorage.setItem('hsr_theme', 'light');
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await page.goto('/hi/', { waitUntil: 'networkidle' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.locator('#hsr-dock')).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-360-hi-light.png') });

    guard.assertClean();
  });
});
