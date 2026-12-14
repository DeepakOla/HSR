import { test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { OWNER_EMAIL, cleanupMarketplaceFixtures, loginStaff, seedMarketplaceFixtures } from './helpers/marketplace-e2e';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results/screenshots');

test.describe('⚡ Visual Screenshots & Interactive Portal Verification', () => {
  test.beforeAll(() => {
    seedMarketplaceFixtures();
  });

  test.afterAll(() => {
    cleanupMarketplaceFixtures();
  });

  test('authenticates staff as owner and captures screenshots across all management desks', async ({ page }) => {
    test.setTimeout(120000);
    const guard = attachStrictRuntimeGuard(page);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

    // 1. Visit Login at Desktop size & authenticate with verified D1 staff session
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login/?role=staff', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_login_desktop.png'), fullPage: true, caret: 'initial' });
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });

    // Visit /admin/ for Overview Screen
    await page.goto('/admin/', { waitUntil: 'networkidle' });

    // 2. Overview Screen
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_overview_desktop.png'), fullPage: true, caret: 'initial' });

    // Test Desktop Sidebar Collapse Toggle
    const toggleBtn = page.locator('#sidebar-toggle-btn');
    if (await toggleBtn.count() > 0) {
      await toggleBtn.click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_overview_sidebar_collapsed.png'), caret: 'initial' });
      // Re-expand
      await toggleBtn.click();
      await page.waitForTimeout(300);
    }

    // 3. Switch to HSR Plant — Setup / Draft workspace -> Reception Desk (/admin/reception/)
    await page.click('a.ws-pill[href="/admin/?workspace=plant"]');
    await page.waitForURL(/\/admin\/\?workspace=plant/);
    await page.click('a.nav-item[href="/admin/reception/"]');
    await page.waitForURL(/\/admin\/reception\/?/);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04_reception_desktop.png'), fullPage: true, caret: 'initial' });

    // 4. Cylinder Register (/admin/cylinder-register/) via Plant sidebar navigation
    await page.click('a.nav-item[href="/admin/cylinder-register/"]');
    await page.waitForURL(/\/admin\/cylinder-register\/?/);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05_cylinder_register_desktop.png'), fullPage: true, caret: 'initial' });

    // 5. Master Station Records (/admin/records/) via Plant sidebar navigation
    await page.click('a.nav-item[href="/admin/records/"]');
    await page.waitForURL(/\/admin\/records\/?/);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06_records_desktop.png'), fullPage: true, caret: 'initial' });

    // 6. Switch back to HSR Network workspace -> Owner Settings (/admin/owner/)
    await page.click('a.ws-pill[href="/admin/"]');
    await page.waitForURL(/\/admin\/?$/);
    await page.click('a.nav-item[href="/admin/owner/"]');
    await page.waitForURL(/\/admin\/owner\/?/);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07_owner_settings_desktop.png'), fullPage: true, caret: 'initial' });

    // 7. Tablet Viewport (768 x 1024)
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08_owner_settings_tablet.png'), fullPage: true, caret: 'initial' });

    // 8. Mobile Viewport (375 x 812)
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '09_owner_settings_mobile.png'), fullPage: true, caret: 'initial' });

    // Test Mobile Drawer Opening & switch to Plant workspace for bottom dock Verification
    const hamburgerBtn = page.locator('#sidebar-toggle-btn');
    if (await hamburgerBtn.count() > 0) {
      await hamburgerBtn.click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '10_mobile_drawer_open.png'), caret: 'initial' });
      await page.click('a.ws-pill[href="/admin/?workspace=plant"]');
      await page.waitForURL(/\/admin\/\?workspace=plant/);
    }

    // Mobile Reception Desk via Plant bottom dock
    const receptionTab = page.locator('a.mobile-tab[href="/admin/reception/"]');
    if (await receptionTab.count() > 0) {
      await receptionTab.click({ force: true });
      await page.waitForURL(/\/admin\/reception\/?/);
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '11_reception_mobile.png'), fullPage: true, caret: 'initial' });
    }

    // Mobile Cylinder Register via Plant bottom dock
    const registerTab = page.locator('a.mobile-tab[href="/admin/cylinder-register/"]');
    if (await registerTab.count() > 0) {
      await registerTab.click({ force: true });
      await page.waitForURL(/\/admin\/cylinder-register\/?/);
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '12_cylinder_register_mobile.png'), fullPage: true, caret: 'initial' });
    }

    guard.assertClean();
  });
});
