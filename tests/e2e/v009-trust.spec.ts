import {
  seedCheckedInBayBooking,
  loginCustomer,
  openLocalD1,
  seedMarketplaceFixtures,
  cleanupMarketplaceFixtures,
} from './helpers/marketplace-e2e';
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

test('Dark mode keeps the selected retest action and populated customer records readable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addInitScript(() => localStorage.setItem('hsr_theme', 'dark'));
  const contrast = async (area: string) => {
    const audit = await new AxeBuilder({ page })
      .include(area)
      .withRules(['color-contrast'])
      .analyze();
    expect
      .soft(
        audit.violations.flatMap((v) =>
          v.nodes.map((n) => [n.target, n.failureSummary]),
        ),
        area,
      )
      .toEqual([]);
  };
  await page.goto('/cng/cylinder-test/?action=check-due-date');
  for (const name of ['Help me find it', 'I know my date']) {
    const tab = page.getByRole('button', { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await tab.evaluate((el) =>
      el.parentElement!.setAttribute('data-qa-retest', ''),
    );
    await contrast('[data-qa-retest]');
  }
  seedMarketplaceFixtures();
  const db = openLocalD1();
  try {
    const { bookingId } = seedCheckedInBayBooking('HR99BA5099');
    const { partyId } = await loginCustomer(page, '9876501123');
    expect(partyId).toBeTruthy();
    db.prepare('UPDATE bookings SET rc_owner_party_id=? WHERE id=?').run(
      partyId!,
      bookingId,
    );
    db.prepare(
      `INSERT INTO documents (id,booking_id,doc_type,r2_object_key,file_name,mime_type)
      VALUES ('qa-doc-v009',?,'TAX_INVOICE_PDF','qa-doc-v009','test-invoice.pdf','application/pdf')`,
    ).run(String(bookingId));
    await page.goto('/user/documents/');
    const file = page.getByText('test-invoice.pdf', { exact: true });
    await expect(file).toBeVisible();
    await file.evaluate((el) =>
      el.parentElement!.setAttribute('data-qa-document', ''),
    );
    await contrast('[data-qa-document]');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(360);
  } finally {
    db.close();
    cleanupMarketplaceFixtures();
  }
});
