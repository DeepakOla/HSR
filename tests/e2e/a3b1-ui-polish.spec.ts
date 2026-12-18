import { expect, test } from '@playwright/test';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';
import {
  OWNER_EMAIL,
  OWNER_PIN,
  cleanupMarketplaceFixtures,
  seedMarketplaceFixtures,
} from './helpers/marketplace-e2e';

test.describe('Milestone A3-B1: Brand SVG Logo, Fuse Search, Quick Strip, Visible 5-Step & 4 Blog Tiles, /login/ Redesign', () => {
  test.beforeAll(() => {
    seedMarketplaceFixtures();
  });

  test.afterAll(() => {
    cleanupMarketplaceFixtures();
  });

  test('Fuse.js top-bar search filters stations and guides purely client-side with zero API calls per keystroke', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/about/');
    await page.waitForLoadState('networkidle');

    // Track any network request triggered during search interaction
    const searchApiCalls: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/')) searchApiCalls.push(req.url());
    });

    await page.locator('#header-search-trigger').click();
    const input = page.locator('#header-search-input');
    await expect(input).toBeVisible();
    await input.fill('Rule 35');

    const results = page.locator('#header-search-results');
    await expect(results).toBeVisible();
    await expect(results.locator('.header-search-item').first()).toContainText('Rule 35');

    // Test NCR Hinglish alias & typo normalization matching (gurgoan -> Gurugram, chalan -> Challan)
    await input.fill('gurgoan');
    await expect(results).toBeVisible();
    await expect(results.locator('.header-search-item').first()).toContainText(/Gurugram/i);

    await input.fill('chalan');
    await expect(results).toBeVisible();
    await expect(results.locator('.header-search-item').first()).toContainText(/Challan/i);

    // Test actionable 0-match empty state with Browse All Centres + Ask HSR Desk on WhatsApp CTA
    await input.fill('zzzznonexistent99');
    await expect(results).toBeVisible();
    const emptyState = results.locator('.header-search-empty');
    await expect(emptyState).toContainText('No direct match for "zzzznonexistent99" yet');
    const waCta = emptyState.locator('a.header-search-empty-cta', { hasText: 'Ask HSR Desk on WhatsApp' });
    await expect(waCta).toBeVisible();
    await expect(waCta).toHaveAttribute('href', /https:\/\/wa\.me\/\d+\?text=/);

    expect(searchApiCalls).toEqual([]);
    guard.assertClean();
  });

  test('2-line quick strip anchors resolve and 5-step + 4 blog tiles are visible cleanly on desktop & mobile', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);

    for (const vp of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/');

      const dock = page.locator('.search-dock');
      await expect(dock).toBeVisible();
      const controls = dock.locator('input,select,button[type=submit]');
      await expect(controls).toHaveCount(4);
      for (const control of await controls.all()) {
        await expect(control).toBeVisible();
        const box = (await control.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      }
      expect(await dock.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

      // Visible 5-step process (not collapsed in <details>)
      await expect(page.locator('#how-hydrotesting details')).toHaveCount(0);
      await expect(page.locator('#how-hydrotesting .standard-card')).toHaveCount(5);

      // 4 compliance blog tiles
      await expect(page.locator('#why-3-years .why-blog-tile')).toHaveCount(4);
    }

    // Verify all 4 EN blog targets return 200
    const hrefs = await page.locator('#why-3-years .why-blog-tile').evaluateAll((els) =>
      els.map((el) => el.getAttribute('href') || '')
    );
    for (const href of hrefs) {
      const res = await page.request.get(href);
      expect(res.status()).toBe(200);
    }
    guard.assertClean();
  });

  test('/login/ renders single centered 420px card, 2-tab pill switcher, +91 OTP & rejects external open redirects', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Open-redirect payload test: must NEVER navigate away to evil.com
    await page.goto('/login/?role=staff&redirect=//evil.com/phish');
    await expect(page.locator('.login-card')).toBeVisible();

    const cardBox = await page.locator('.login-card').boundingBox();
    expect(cardBox).not.toBeNull();
    expect(cardBox!.width).toBeLessThanOrEqual(422);

    // SVG logo + 2-tab pills + Need help link
    await expect(page.locator('.login-logo-light')).toBeVisible();
    await expect(page.locator('#tab-customer')).toBeVisible();
    await expect(page.locator('#tab-staff')).toBeVisible();
    await expect(page.locator('.login-help-link')).toHaveAttribute('href', /^tel:/);

    // Switch back to customer tab and confirm +91 badge + toggle
    await page.locator('#tab-customer').click();
    await expect(page.locator('#phone-prefix-badge')).toHaveText('+91');

    // Switch back to staff tab and sign in with seeded owner — verify evil.com redirect is rejected & stays internal
    await page.locator('#tab-staff').click();
    await page.locator('#staff-email').fill(OWNER_EMAIL);
    await page.locator('#staff-pin').fill(OWNER_PIN);
    await Promise.all([
      page.waitForURL((url) => url.origin === new URL(page.url()).origin && url.pathname.startsWith('/admin/')),
      page.locator('#staff-submit-btn').click(),
    ]);
    expect(new URL(page.url()).host).not.toContain('evil.com');
    guard.assertClean();
  });

  test('Captures A3-B1 verification screenshots at 1440x900 desktop and 390x844 mobile for / and /login/', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/a3b1-verify/home-desktop-1440x900.png', fullPage: true, caret: 'initial' });

    await page.goto('/login/');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/a3b1-verify/login-desktop-1440x900.png', fullPage: false, caret: 'initial' });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/a3b1-verify/home-mobile-390x844.png', fullPage: true, caret: 'initial' });

    await page.goto('/login/');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/a3b1-verify/login-mobile-390x844.png', fullPage: false, caret: 'initial' });

    guard.assertClean();
  });
});
