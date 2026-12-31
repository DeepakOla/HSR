import { test, expect } from '@playwright/test';
import { loginStaff, openLocalD1, seedMarketplaceFixtures, cleanupMarketplaceFixtures } from './helpers/marketplace-e2e';

test('paused marketplace retains discovery without offering online checkout', async ({ page }) => {
  seedMarketplaceFixtures();
  const db = openLocalD1();
  try {
    await page.setViewportSize({width:360,height:800});
    await loginStaff(page);
    db.prepare('UPDATE platform_settings SET booking_enabled=0 WHERE id=1').run();
    await page.goto('/admin/controls/');
    await expect(page.locator('#pc-enabled')).toHaveValue('0');
    await page.context().clearCookies();
    for (const suffix of ['', '?lang=hi']) {
      await page.goto('/pricing/' + suffix);
      const row = page.locator('[data-station-id^="axn-motors"]');
      await expect(row).toBeVisible();
      await expect(row.locator('.pricing-book-btn')).toHaveCount(0);
      await expect(row.locator('.pricing-contact-btn:visible')).toBeVisible();
    }
    await loginStaff(page);
    db.exec('CREATE TEMP TABLE saved_settings AS SELECT * FROM platform_settings');
    db.exec('DELETE FROM platform_settings WHERE id=1');
    await page.goto('/admin/controls/');
    await expect(page.getByText('Booking settings unavailable.', {exact:false})).toBeVisible();
    await expect(page.locator('#controls-form')).toHaveCount(0);
  } finally {
    db.exec('CREATE TEMP TABLE IF NOT EXISTS saved_settings AS SELECT * FROM platform_settings; INSERT OR IGNORE INTO platform_settings SELECT * FROM saved_settings');
    db.close();
    cleanupMarketplaceFixtures();
  }
});
