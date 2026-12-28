import { test, expect } from '@playwright/test';
import { checkout, chooseTime, fillOwner, assertFourSteps } from './helpers/checkout';
import {
  seedMarketplaceFixtures,
  cleanupMarketplaceFixtures,
  E2E_STATIONS,
  getNextWeekdayIst,
  loginStaff,
  openLocalD1,
} from './helpers/marketplace-e2e';

test.beforeAll(() => seedMarketplaceFixtures());
test.afterAll(() => {
  const db = openLocalD1();
  try {
    db.prepare('DELETE FROM station_settings WHERE setting_key=?').run('booking_fee_basis:' + E2E_STATIONS.ACTIVE);
  } finally {
    db.close();
  }
  cleanupMarketplaceFixtures();
});

for (const lang of ['', 'hi/'])
  for (const denied of [true, false]) {
    test(`GPS fallback ${lang} denied=${denied}`, async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 800 });
      await page.addInitScript(
        (deny) =>
          Object.defineProperty(navigator, 'geolocation', {
            value: deny ? { getCurrentPosition: (_ok: unknown, fail: () => void) => fail() } : undefined,
          }),
        denied,
      );
      await page.goto('/' + lang);
      await expect(page.locator('astro-island[ssr] #hsr-state-select')).toHaveCount(0);
      const writes: string[] = [];
      page.on('request', (r) => {
        if (r.method() === 'POST') writes.push(new URL(r.url()).pathname);
      });
      await page
        .getByRole('button', { name: /Near me|मेरे पास/i })
        .first()
        .click();
      await expect(page.locator('#hsr-state-select')).toBeFocused();
      await expect(page.locator('#hsr-district-select')).toBeVisible();
      expect(writes).toEqual([]);
    });
  }

for (const [rate, basis, count, total] of [
  [0, 'BOOKING', 1, 0],
  [1, 'BOOKING', 1, 1],
  [49, 'CYLINDER', 2, 98],
  [99, 'BOOKING', 2, 99],
] as const) {
  test(`owner fees ₹${rate} ${basis} through checkout`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await loginStaff(page);
    await page.goto('/admin/');
    await page.getByRole('button', { name: 'Open More Menu' }).click();
    await page.locator('#tool-search').fill('fees');
    await page.locator('.sidebar-nav a[href="/admin/controls/"]').click();
    await page.selectOption('#fee-station', E2E_STATIONS.ACTIVE);
    await page.selectOption('#fee-basis', basis);
    await page.getByRole('button', { name: 'Car / Auto ₹' + rate, exact: true }).click();
    await page.selectOption('#fee-count', String(count));
    await expect(page.locator('#fee-total')).toContainText('Auto ₹' + total + ' ·');
    await page.getByRole('button', { name: 'Save booking fees' }).click();
    await expect(page.locator('#fee-result')).toHaveText('Booking fees saved.');
    await page.context().clearCookies();
    await page.goto('/book/');
    await assertFourSteps(page);
    const c = checkout(page);
    await c.station.selectOption(E2E_STATIONS.ACTIVE);
    await c.count.selectOption(String(count));
    await chooseTime(page, getNextWeekdayIst(2));
    await expect(c.fee).toHaveText('₹' + total);
    await fillOwner(page, 'HR26QA' + (3100 + rate), 'Synthetic Driver', '9811334455');
    const pending = page.waitForResponse(
      (r) => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST',
    );
    await c.submit.click();
    const res = await pending;
    expect(res.status()).toBe(201);
    const booking = (await res.json()).data;
    expect(booking.platformFeeInr).toBe(total);
    await expect(page.locator('.hsr-booking-confirmation')).toBeVisible();
    if (total) {
      await expect(page.locator('img[alt="UPI Payment QR"]')).toBeVisible();
      const reference = '51' + String(Date.now()).slice(-10);
      await page.locator('input[placeholder="432198765432"]').fill(reference);
      const uploaded = page.waitForResponse((r) => r.url().includes('/api/booking/submit-evidence/'), {
        timeout: 6000,
      });
      await page.getByRole('button', { name: /Submit UPI UTR Reference/ }).click();
      expect((await uploaded).status()).toBe(200);
      await expect(page.locator('.hsr-booking-confirmation')).toContainText('Verification Pending');
      if (rate === 99) {
        await loginStaff(page);
        await page.goto('/admin/');
        await page.getByRole('link', { name: /Payment evidence/ }).click();
        await expect(page.getByRole('heading', { name: 'Payment evidence awaiting review' })).toBeVisible();
        await page.fill('#pay-group-ref', booking.bookingId);
        await page.fill('#pay-amount', '100');
        await page.fill('#pay-utr', reference);
        const verify = async () => {
          const result = page.waitForResponse(
            (r) => r.url().includes('/api/staff/payments/') && r.request().method() === 'POST',
          );
          await page.click('#pay-submit-btn');
          return result;
        };
        expect((await (await verify()).json()).error.code).toBe('FEE_AMOUNT_MISMATCH');
        await expect(page.locator('#pay-feedback')).toHaveText(
          'Enter the exact HSR fee for this booking, excluding the station tariff.',
        );
        await expect(page.locator('.mgmt-mobile-bottom-bar')).toBeHidden();
        await expect(page.locator('#pay-submit-btn')).toBeEnabled();
        await page.fill('#pay-amount', '99');
        expect((await verify()).status()).toBe(200);
        // Successful verification reloads the page. Assert both persisted records instead of a discarded response body.
        const db = openLocalD1();
        try {
          expect(
            db
              .prepare(
                `SELECT b.payment_state,b.status,f.payment_status,f.gross_fee_inr
            FROM station_bookings b JOIN booking_platform_fees f ON b.id=f.booking_id WHERE b.id=?`,
              )
              .get(booking.bookingId),
          ).toMatchObject({
            payment_state: 'VERIFIED',
            payment_status: 'PAID',
            status: 'CONFIRMED',
            gross_fee_inr: 99,
          });
        } finally {
          db.close();
        }
      }
    } else await expect(page.locator('img[alt="UPI Payment QR"]')).toHaveCount(0);
  });
}
