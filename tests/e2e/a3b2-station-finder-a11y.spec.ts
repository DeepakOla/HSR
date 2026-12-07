import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';

const VERIFY_DIR = path.resolve(process.cwd(), 'test-results/a3b2-verify');

test.describe('Milestone A3-B2 StationFinder, Layout Stability, SEO & A11y', () => {
  test('crawlable /stations/<slug>/ links appear in initial SSR HTML on / and /stations/', async ({ request }) => {
    const [homeRes, dirRes] = await Promise.all([request.get('/'), request.get('/stations/')]);
    expect(homeRes.status()).toBe(200);
    expect(dirRes.status()).toBe(200);
    const homeHtml = await homeRes.text();
    const dirHtml = await dirRes.text();
    expect(homeHtml).toMatch(/href="\/stations\/[a-z0-9-]+\/"/);
    expect(dirHtml).toMatch(/href="\/stations\/[a-z0-9-]+\/"/);
  });

  test('desktop 1440x900 expanding Card 1 keeps neighboring Card 2 height within 10px and avoids duplicate suffixes', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/stations/', { waitUntil: 'networkidle' });
    const cards = page.locator('.hsr-station-card');
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(2);

    const card2Before = await cards.nth(1).boundingBox();
    expect(card2Before).not.toBeNull();

    const firstTrigger = cards.nth(0).locator('.hsr-station-trigger');
    await firstTrigger.click();
    await expect(firstTrigger).toHaveAttribute('aria-expanded', 'true');

    const card2After = await cards.nth(1).boundingBox();
    expect(card2After).not.toBeNull();
    expect(Math.abs((card2After?.height ?? 0) - (card2Before?.height ?? 0))).toBeLessThanOrEqual(10);

    const drawerText = (await cards.nth(0).locator('.hsr-station-panel').textContent()) || '';
    expect(drawerText).not.toMatch(/Haryana,\s*Haryana/i);
    expect(drawerText).not.toMatch(/(\b\d{6}\b).*\1/);
    guard.assertClean();
  });

  test('combined search query and town filter matches stations cleanly', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await page.locator('#hsr-search-input').fill('New Tech');
    await page.locator('.hsr-town-pill', { hasText: 'Manesar' }).click();
    await expect(page.locator('.hsr-match-count')).toContainText('PESO-listed station');
    guard.assertClean();
  });

  test('axe-core accessibility audit passes with zero critical/serious violations on /, /stations/, /cng/cylinder-test/', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    for (const url of ['/', '/stations/', '/cng/cylinder-test/']) {
      await page.goto(url);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze();
      const severe = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
      expect(severe, `Severe a11y violations on ${url}: ${JSON.stringify(severe, null, 2)}`).toEqual([]);
    }
    guard.assertClean();
  });

  test('captures 390x844 mobile and 1440x900 desktop screenshots of / and /stations/', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await fs.mkdir(VERIFY_DIR, { recursive: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VERIFY_DIR, 'home-390x844.png'), fullPage: false, caret: 'initial' });
    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VERIFY_DIR, 'stations-390x844.png'), fullPage: false, caret: 'initial' });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VERIFY_DIR, 'home-1440x900.png'), fullPage: false, caret: 'initial' });
    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VERIFY_DIR, 'stations-1440x900.png'), fullPage: false, caret: 'initial' });
    guard.assertClean();
  });
});
