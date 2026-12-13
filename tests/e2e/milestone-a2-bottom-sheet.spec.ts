import { expect, test } from '@playwright/test';
import {
  BASE_URL,
  E2E_STATIONS,
  cleanupMarketplaceFixtures,
  getNextWeekdayIst,
  seedMarketplaceFixtures,
  waitForIslandHydration,
} from './helpers/marketplace-e2e';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';

test.beforeAll(() => {
  seedMarketplaceFixtures();
});

test.afterAll(() => {
  cleanupMarketplaceFixtures();
});

test.describe('Milestone A2: StationFinder BottomSheet Disclosures, UPI QR/UTR & Live Tracker', () => {
  test('A2-01 Paid partner BookingBottomSheet shows G.S.R. 789(E) disclosures, creates PENDING hold, submits UTR, and tracks live at /booking-status/[token]/', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    const weekday = getNextWeekdayIst(1);

    await page.goto('/');
    await waitForIslandHydration(page, '#station-finder');
    const finder = page.locator('#station-finder');

    await expect(finder.locator('.hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({ timeout: 15_000 });
    const activeCard = finder.locator(`.hsr-station-card[data-station-id="${E2E_STATIONS.ACTIVE}"]`);
    await expect(activeCard).toBeVisible({ timeout: 15_000 });
    const activeTrigger = activeCard.locator('.hsr-station-trigger');
    if ((await activeTrigger.getAttribute('aria-expanded')) !== 'true') {
      await activeTrigger.click();
    }
    await expect(activeTrigger).toHaveAttribute('aria-expanded', 'true');
    if ((page.viewportSize()?.width ?? 1280) >= 1024) {
      const detailDrawer = page.locator('#hsr-station-detail-drawer');
      await expect(detailDrawer).toBeVisible();
      await detailDrawer.getByRole('button', { name: /Book Slot/i }).click();
    } else {
      await activeCard.getByRole('button', { name: /Book Slot/i }).click();
    }

    const sheet = page.locator('.hsr-booking-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('E2E Energy Testing Pvt Ltd');
    await expect(sheet).toContainText('A/G/NC/HN/E2E/01');
    await expect(sheet).toContainText('2028-12-31');
    await expect(sheet).toContainText('06AAACE1234F1Z5');
    await expect(sheet.locator('a[href="/terms/"]')).toBeVisible();
    await expect(sheet.locator('a[href="/refund/"]')).toBeVisible();
    await expect(sheet.locator('a[href="/legal/grievance/"]')).toBeVisible();

    const consentCheckbox = sheet.locator('.hsr-sheet-consent input[type="checkbox"]');
    await expect(consentCheckbox).not.toBeChecked();

    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/reserve-slot/') && r.url().includes(weekday) && r.status() === 200),
      sheet.locator('#bs-date').fill(weekday),
    ]);
    await sheet.locator('#bs-slot option[value="AM_0900_CAR"]').waitFor({ state: 'attached', timeout: 10_000 });
    await sheet.locator('#bs-slot').selectOption('AM_0900_CAR');
    await sheet.locator('#bs-reg').fill('HR99AT0010');
    await sheet.locator('#bs-name').fill('A2 E2E Customer');
    await sheet.locator('#bs-mobile').fill('9811223344');
    await consentCheckbox.check();

    const [reserveRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST'),
      sheet.getByRole('button', { name: /Book Gate Pass/i }).click(),
    ]);
    expect(reserveRes.status()).toBe(201);
    const reserveJson = (await reserveRes.json()) as any;
    const bookingData = reserveJson.data;
    expect(bookingData.status).toBe('PENDING');
    expect(bookingData.platformFeeInr).toBe(199);
    expect(typeof bookingData.statusToken).toBe('string');
    expect(bookingData.upiQrDataUrl).toMatch(/^data:image\/png;base64,/);

    await expect(sheet.locator('img[alt="UPI Payment QR"]')).toBeVisible();

    const utrField = sheet.locator('input[placeholder="432198765432"]');
    await expect(utrField).toBeVisible();
    await utrField.fill('432198760010');

    const [evRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/submit-evidence/') && r.request().method() === 'POST'),
      sheet.getByRole('button', { name: /Submit UPI UTR Reference/i }).click(),
    ]);
    expect(evRes.status()).toBe(200);
    await expect(sheet).toContainText('Payment Evidence Submitted');

    const statusApiRes = await page.request.get(
      `${BASE_URL}/api/status/${bookingData.bookingId}/?token=${bookingData.statusToken}`
    );
    expect(statusApiRes.status()).toBe(200);
    const statusRaw = await statusApiRes.text();
    expect(statusRaw).toContain('PENDING_VERIFICATION');
    expect(statusRaw).toContain('EVIDENCE_SUBMITTED');
    expect(statusRaw).not.toContain('A2 E2E Customer');
    expect(statusRaw).not.toContain('9811223344');
    expect(statusRaw).not.toContain('HR99AT0010');

    await sheet.locator(`a[href="/booking-status/${bookingData.statusToken}/"]`).click();
    await page.waitForURL(new RegExp(`/booking-status/${bookingData.statusToken}/`));
    await expect(page.locator('main')).toContainText('E2E Active PESO Partner Plant');
    await expect(page.locator('main')).toContainText('HR99AT0010');
    await expect(page.locator('main')).toContainText('PENDING_VERIFICATION');
    await expect(page.locator('main')).toContainText('432198760010');

    guard.assertClean();
  });

  test('A2-02 Zero-fee station never shows hardcoded ₹250 penalty in BookingBottomSheet or /book/[station]/', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    const weekday = getNextWeekdayIst(1);

    await page.goto(`/book/${E2E_STATIONS.ZERO_FEE}/`);
    await expect(page.locator('#ms-book-form')).not.toContainText('₹250');

    await page.goto('/');
    await waitForIslandHydration(page, '#station-finder');
    const finder = page.locator('#station-finder');

    await expect(finder.locator('.hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({ timeout: 15_000 });
    const zeroCard = finder.locator(`.hsr-station-card[data-station-id="${E2E_STATIONS.ZERO_FEE}"]`);
    await expect(zeroCard).toBeVisible({ timeout: 15_000 });
    await zeroCard.getByRole('button', { name: /Book Slot/i }).click();

    const sheet = page.locator('.hsr-booking-sheet');
    await expect(sheet).toBeVisible();
    await sheet.locator('#bs-class').selectOption('TRUCK_BUS');
    await expect(sheet).toContainText('₹0');
    expect(await sheet.innerText()).not.toContain('₹250');

    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/reserve-slot/') && r.url().includes(weekday) && r.status() === 200),
      sheet.locator('#bs-date').fill(weekday),
    ]);
    await sheet.locator('#bs-slot option[value="AM_1100_TRUCK"]').waitFor({ state: 'attached', timeout: 10_000 });
    await sheet.locator('#bs-slot').selectOption('AM_1100_TRUCK');
    await sheet.locator('#bs-reg').fill('HR99AT0011');
    await sheet.locator('#bs-name').fill('Zero Fee Fleet');
    await sheet.locator('#bs-mobile').fill('9811223345');
    await sheet.locator('.hsr-sheet-consent input[type="checkbox"]').check();

    const [reserveRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST'),
      sheet.getByRole('button', { name: /Book Gate Pass/i }).click(),
    ]);
    expect(reserveRes.status()).toBe(201);
    const bookingData = ((await reserveRes.json()) as any).data;
    expect(bookingData.status).toBe('CONFIRMED');
    expect(bookingData.platformFeeInr).toBe(0);
    expect(bookingData.truckNoshowStationShareInr).toBe(0);
    expect(await sheet.innerText()).not.toContain('₹250');
    guard.assertClean();
  });
});
