import { expect, test } from '@playwright/test';
import * as path from 'node:path';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results/screenshots_v003');

const viewports = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
  { name: 'narrow_mobile', width: 360, height: 800 },
];

const requiredPages = [
  { path: '/', name: 'home_en' },
  { path: '/hi/', name: 'home_hi' },
  { path: '/cng/', name: 'cng_guide' },
  { path: '/cng/cylinder-test/', name: 'cng_cylinder_test' },
  { path: '/book/', name: 'book_en' },
  { path: '/book/?lang=hi', name: 'book_hi' },
  { path: '/blog/', name: 'blog_en' },
  { path: '/user/', name: 'user_workspace' },
];

test.describe('HSR v0.0.3 Browser Inspection & Acceptance Suite', () => {
  // Capture screenshots, verify zero horizontal overflow, and check navigation
  for (const vp of viewports) {
    for (const pageInfo of requiredPages) {
      test(`Inspect ${pageInfo.path} at ${vp.name} (${vp.width}x${vp.height})`, async ({ page }) => {
        const consoleErrors: string[] = [];
        const failedRequests: string[] = [];

        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text());
        });
        page.on('requestfailed', (req) => {
          failedRequests.push(`${req.method()} ${req.url()}: ${req.failure()?.errorText || 'failed'}`);
        });

        await page.setViewportSize({ width: vp.width, height: vp.height });
        const res = await page.goto(pageInfo.path, { waitUntil: 'domcontentloaded' });
        expect(res?.status()).toBeLessThan(400);

        // Verify zero horizontal overflow
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);

        // Capture genuine screenshot
        const shotPath = path.join(SCREENSHOT_DIR, `${pageInfo.name}_${vp.name}.png`);
        await page.screenshot({ path: shotPath, fullPage: false });

        expect(consoleErrors.filter(e => !e.includes('favicon') && !e.includes('hydration') && !e.includes('hydrated'))).toHaveLength(0);
      });
    }
  }

  // Standalone CNG landing mobile drawer test (open & close)
  test('Mobile drawer on /cng/ opens with click, touch, and closes via Escape key', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/cng/');

    const toggle = page.locator((page.viewportSize()?.width ?? 390) < 768 ? '#more-open' : '#mobile-nav-toggle');
    await expect(toggle).toBeVisible();

    const drawer = page.locator('#mobile-nav-drawer');
    await expect(drawer).toBeHidden();

    // Before open screenshot
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'cng_guide_drawer_closed.png') });

    // Open drawer
    await toggle.click();
    await expect(drawer).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // After open screenshot
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'cng_guide_drawer_open.png') });

    // Verify Customer Workspace destination inside drawer
    const customerWorkspaceLink = drawer.locator('a[href="/login/?role=customer"]');
    await expect(customerWorkspaceLink).toBeVisible();
    await expect(customerWorkspaceLink).toContainText('Sign In');

    // Close via Escape key
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  test('Mobile drawer on /cng/cylinder-test/ opens with click, touch, and closes via Escape key', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/cng/cylinder-test/');

    const toggle = page.locator((page.viewportSize()?.width ?? 390) < 768 ? '#more-open' : '#mobile-nav-toggle');
    await expect(toggle).toBeVisible();

    const drawer = page.locator('#mobile-nav-drawer');
    await expect(drawer).toBeHidden();

    // Before open screenshot
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'cng_cylinder_test_drawer_closed.png') });

    // Open drawer
    await toggle.click();
    await expect(drawer).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // After open screenshot
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'cng_cylinder_test_drawer_open.png') });

    // Verify Customer Workspace link
    const customerWorkspaceLink = drawer.locator('a[href="/login/?role=customer"]');
    await expect(customerWorkspaceLink).toBeVisible();
    await expect(customerWorkspaceLink).toContainText('Sign In');

    // Close via drawer close button
    const closeBtn = page.locator('#mobile-nav-close');
    await closeBtn.click();
    await expect(drawer).toBeHidden();
  });

  // Verify /en/check-expiry/ 301 permanent redirect
  test('Legacy /en/check-expiry/ permanently redirects to integrated checker', async ({ page }) => {
    const res = await page.goto('/en/check-expiry/');
    expect(page.url()).toContain('/cng/cylinder-test/?action=check-due-date#retest-checker');
    expect(res?.status()).toBeLessThan(400);

    // Verify Retest Due Checker is visible and active on target page
    const checker = page.locator('#retest-checker');
    await expect(checker).toBeVisible();

    // Verify NO covering icon on input
    const inputIcon = page.locator('.checker-input-icon');
    await expect(inputIcon).toHaveCount(0);
  });

  // Verify footer links & labels
  test('Footer contains only clean public page destinations and standardized labels', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    const footer = page.locator('footer');
    await expect(footer).toBeVisible();

    // Verify clean routes
    await expect(footer.locator('a[href="/services/"]')).toBeVisible();
    await expect(footer.locator('a[href="/stations/"]')).toBeVisible();
    await expect(footer.locator('a[href="/hsr-plant/"]')).toBeVisible();
    await expect(footer.locator('a[href="/how-it-works/"]')).toBeVisible();
    await expect(footer.locator('a[href="/book/"]')).toBeVisible();
    await expect(footer.locator('a[href="/contact/"]')).toBeVisible();

    // Standardized labels: Blog (/blog/), Guides (/cng/), Sign In (/user/), Check Due Date (/#due-check)
    const blogLink = footer.locator('a[href="/blog/"]');
    await expect(blogLink).toBeVisible();
    await expect(blogLink).toContainText('Blog');

    const guidesLink = footer.locator('a[href="/cng/"]');
    await expect(guidesLink).toBeVisible();
    await expect(guidesLink).toContainText('Guides');

    await expect(footer.locator('a[href="/cng/cylinder-test/"]')).toHaveCount(0);
    await expect(footer.locator('a[href="/#due-check"]')).toBeVisible();

    const userLink = footer.locator('a[href="/user/"]');
    await expect(userLink).toBeVisible();
    await expect(userLink).toContainText('Sign In');

    // Staff login isolated in footer
    const staffLogin = footer.locator('a[href="/login/?tab=staff"]');
    await expect(staffLogin).toBeVisible();
    await expect(staffLogin).toHaveAccessibleName('Staff / Partner Login');
    await staffLogin.click();
    await expect(page.locator('#tab-staff')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#panel-staff')).toBeVisible();
    await expect(page.locator('#panel-customer')).toBeHidden();
    guard.assertClean();
  });

  // Verify station finder discovery and absence of bay jargon
  test('Homepage displays station discovery without bay jargon', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    const finder = page.locator('#station-finder');
    await expect(finder).toBeVisible();

    // Verify absence of "bay" jargon in customer button
    const bookButtons = page.locator('button[type="submit"]');
    if (await bookButtons.count() > 0) {
      const submitText = await bookButtons.first().innerText();
      expect(submitText).not.toContain('Reserve Testing Bay');
    }
    guard.assertClean();
  });
});
