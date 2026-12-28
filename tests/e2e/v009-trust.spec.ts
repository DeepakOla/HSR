import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('Trustworthy pricing, licence states and a pre-launch desk on a dark phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/pricing/');
  await expect(page.locator('html')).toHaveClass(/dark/);
  for (const prefix of [
    'delhi-cng-cylinder',
    'mgp-projects',
    'vsm-cylinder',
    'somi-ctf',
  ]) {
    const row = page.locator(`tr[data-station-id^="${prefix}"]`);
    await expect(row).toHaveAttribute('data-heavy', '0');
    for (const kind of ['TRUCK', 'BUS']) {
      await expect(row.locator(`td[data-col-veh="${kind}"]`)).toHaveText(
        'Not offered',
      );
    }
  }
  await page.evaluate(() => localStorage.setItem('hsr_theme', 'light'));
  for (const path of ['/contact/', '/hi/contact/']) {
    await page.goto(path);
    await expect(page.locator('html.dark')).toHaveCount(0);
    await expect(page.locator('.contact-details .whatsapp-link')).toBeVisible();
    await expect(page.locator('.content-page-card')).not.toContainText(
      /express turnaround|2 से 3 घंटे|Get directions/,
    );
    await expect(
      page.locator('.content-page-card a[href*="/book/"]'),
    ).toHaveCount(0);
  }
  await page.goto('/cng-hydrotesting/gurugram/');
  expect((await page.title()).match(/Gurugram/g)).toHaveLength(1);
  await expect(page.locator('.local-note')).toContainText('nearby centres');
});

test('Help and information pages expose usable actions in dark mode', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const path of [
    '/services/',
    '/hi/how-it-works/',
    '/blog/',
    '/contact/',
    '/cng/',
    '/cng/cylinder-test/',
    '/login/',
  ]) {
    await page.goto(path, { waitUntil: 'networkidle' });
    if (['/services/', '/hi/how-it-works/', '/blog/'].includes(path)) {
      await expect(page.locator('.desk-actions a')).toHaveCount(3);
      await expect(page.locator('.desk-actions .btn-primary')).toHaveAttribute(
        'href',
        path.startsWith('/hi/') ? '/book/?lang=hi' : '/book/',
      );
    }
    if (path === '/login/')
      await expect(page.locator('meta[name=robots]')).toHaveAttribute(
        'content',
        /noindex/,
      );
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      audit.violations
        .filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))
        .map((v) => [v.id, v.nodes.map((n) => n.target)]),
      path,
    ).toEqual([]);
  }
});
