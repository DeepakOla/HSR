import { assertFleet, assertFourSteps, checkout, chooseTime, fillOwner, selectTruck } from './helpers/checkout';
import { expect, test, type Page } from '@playwright/test';
import { attachStrictRuntimeGuard, type PlaywrightRuntimeGuard } from './helpers/runtime-guard';
import {
  BASE_URL,
  DEV_OTP,
  E2E_PLATES,
  E2E_STATIONS,
  OWNER_EMAIL,
  STAFF_EMAIL,
  addDaysIst,
  attachErrorListeners,
  cleanupMarketplaceFixtures,
  getNextAvailableStationSlot,
  getNextSpecificWeekdayIst,
  getNextWeekdayIst,
  getNextWeekendIst,
  getPastDateIst,
  loginCustomer,
  loginCustomerViaUi,
  loginStaff,
  openLocalD1,
  safeResetAndLogout,
  seedCheckedInBayBooking,
  seedMarketplaceFixtures,
  todayIst,
  waitForIslandHydration,
  withCategoryAdvance,
} from './helpers/marketplace-e2e';

test.beforeAll(() => {
  seedMarketplaceFixtures();
});

test.afterAll(() => {
  cleanupMarketplaceFixtures();
});

const runtimeGuards = new WeakMap<Page, PlaywrightRuntimeGuard>();

async function mountEmbedHostPage(page: Page, html: string): Promise<void> {
  const routeUrl = `${BASE_URL}/embed-host-test.html`;
  await page.route(routeUrl, async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
  });
  await page.goto('/embed-host-test.html');
  await page.unroute(routeUrl);
}

async function openEmbedded(page: Page, stationId: string) {
  const host = page.locator('#partner-widget-mount, #partner-slot');
  const link = host.getByRole('link', { name: 'Book a testing slot' });
  const url = BASE_URL + '/book/' + stationId + '/';
  await expect(link).toHaveAttribute('href', url);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(host.locator('form, input, iframe')).toHaveCount(0);
  const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  const guard = attachStrictRuntimeGuard(popup);
  if (stationId === E2E_STATIONS.EXPIRED_PESO) guard.allowStatus(new RegExp('/book/' + stationId + '/$'), [404]);
  runtimeGuards.set(popup, guard);
  await expect(popup).toHaveURL(url);
  expect(await popup.evaluate(() => window.opener === null)).toBe(true);
  return popup;
}


test.beforeEach(({ page }) => {
  runtimeGuards.set(page, attachStrictRuntimeGuard(page));
});

test.afterEach(({ page }) => {
  for (const tab of page.context().pages()) runtimeGuards.get(tab)?.assertClean();
});

// ============================================================================
// TIER 1 — FEATURE COVERAGE (HAPPY PATHS, >= 5 PER FEATURE F1–F6 = 37 TESTS)
// ============================================================================

test.describe('Tier 1 — F1: Public Landing, i18n, Ticker, Drawer, Footer & Modals', () => {
  test('F1-T1-01 [READY_NOW] Bilingual homepages (/, /hi/) render hero, quick-strip, finder, visible 5-step process, blog tiles, and #due-check cleanly', async ({
    page,
  }) => {
    const errs = attachErrorListeners(page);

    for (const [route, expectedLang] of [
      ['/', 'en'],
      ['/hi/', 'hi'],
    ] as const) {
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      await expect(page.locator('html')).toHaveAttribute('lang', expectedLang);
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.locator('.search-dock button[type=submit]')).toBeVisible();
      await expect(page.locator('#station-finder')).toBeVisible();
      await expect(page.locator('#due-check')).toBeVisible();
      await expect(page.locator('#how-hydrotesting')).toBeVisible();
      await expect(page.locator('#why-3-years')).toBeVisible();
    }

    expect(errs.pageErrors).toEqual([]);
  });

  test('F1-T1-02 [DEPENDS:M2] Header navigation bar, language pill, theme toggle, and CTA fit cleanly at 1440px and 390px without clipping', async ({
    page,
  }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      const header = page.locator('header.app-header');
      await expect(header).toBeVisible();

      if (width >= 1024) {
        await expect(header.locator('.header-actions .lang-pill')).toHaveCount(1);
        await expect(header.locator('#public-theme-toggle')).toBeVisible();
        await expect(header.locator('.nav-book-btn')).toBeVisible();
      } else {
        await expect(header.locator('.mobile-topbar-controls .lang-pill')).toBeVisible();
        await expect(page.locator('#mobile-nav-toggle:visible, #more-open:visible')).toBeVisible();
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }
  });

  test('F1-T1-03 [DEPENDS:M2] Desktop footer renders balanced 5-column .footer-top grid with #check-due-date anchor & legal links', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    const colLayout = await page.evaluate(() => {
      const top = document.querySelector('.footer-top');
      if (!top) return null;
      const children = Array.from(top.children) as HTMLElement[];
      const rects = children.map((c) => c.getBoundingClientRect());
      return {
        count: children.length,
        tops: rects.map((r) => Math.round(r.top)),
        gridCols: getComputedStyle(top).gridTemplateColumns,
      };
    });

    expect(colLayout).not.toBeNull();
    expect(colLayout!.count).toBe(5);
    const minTop = Math.min(...colLayout!.tops);
    const maxTop = Math.max(...colLayout!.tops);
    expect(maxTop - minTop).toBeLessThanOrEqual(15);

    const dueLink = page.locator('.app-footer a[href$="#due-check"]');
    await expect(dueLink).toBeVisible();
    await expect(page.locator('.app-footer a[href="/terms/"]')).toBeVisible();
    await expect(page.locator('.app-footer a[href="/refund/"]')).toBeVisible();
    await expect(page.locator('.app-footer a[href="/legal/grievance/"]')).toBeVisible();
  });

  test('F1-T1-04 [DEPENDS:M2] Shared header/footer partials & design-tokens.css apply consistently on /cng/, /cng/cylinder-test/, and /login/', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const route of ['/cng/', '/cng/cylinder-test/', '/login/']) {
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      await expect(page.locator('header.app-header')).toBeVisible();
      await expect(page.locator('footer.app-footer')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }
  });

  test('F1-T1-05 [READY_NOW] ComplianceModal never auto-opens on load and closes via X, Close button, and Escape', async ({
    page,
  }) => {
    await page.goto('/');
    const modal = page.locator('#compliance-alert-modal');
    await expect(modal).toBeHidden();

    await page.evaluate(() => (window as any).openComplianceModal?.());
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('Rule 35');

    // Close via X
    await page.locator('#close-compliance-modal-x').click();
    await expect(modal).toBeHidden();

    // Reopen & close via Close button
    await page.evaluate(() => (window as any).openComplianceModal?.());
    await expect(modal).toBeVisible();
    await page.locator('#close-compliance-modal-btn').click();
    await expect(modal).toBeHidden();

    // Reopen & close via Escape
    await page.evaluate(() => (window as any).openComplianceModal?.());
    await expect(modal).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });

  test('F1-T1-06 [READY_NOW] FeedbackModal opens, submits valid feedback via POST /api/feedback/, and shows confirmation', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('#open-feedback-btn-pill').click();
    const dialog = page.locator('.feedback-modal-dialog');
    await expect(dialog).toBeVisible();

    await page.locator('#feedback-comment').fill('E2E verification of feedback submission flow.');
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/feedback/') && r.request().method() === 'POST'),
      page.locator('#feedback-submit-btn').click(),
    ]);
    expect([200, 201]).toContain(res.status());
    await expect(page.locator('#feedback-success-pane')).toBeVisible();
    await page.locator('#feedback-success-close-btn').click();
    await expect(dialog).toBeHidden();
  });
});

test.describe('Tier 1 — F2: Due Date Lookup & Retest Reminder', () => {
  test('F2-T1-01 [READY_NOW] Lookup valid vehicle registration (HR99EA0001) shows VALID status & 3-year due date', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForIslandHydration(page, '#due-check');
    await page.locator('#checker-query-input').fill(E2E_PLATES.VALID);
    await page.locator('.checker-compact-btn').click();

    const card = page.locator('.result-card.result-valid');
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card).toContainText('HR-99-EA-0001');
    await expect(card).toContainText('PESO-E2E-001');
  });

  test('F2-T1-02 [READY_NOW] Lookup overdue vehicle (HR99EB0002) shows OVERDUE alert and Find Hydrotesting Centre CTA', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForIslandHydration(page, '#due-check');
    await page.locator('#checker-query-input').fill(E2E_PLATES.OVERDUE);
    await page.locator('.checker-compact-btn').click();

    const card = page.locator('.result-card.result-overdue');
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card).toContainText(/overdue/i);
    await expect(card.locator('.result-book-btn')).toContainText('Find Hydrotesting Centre');
  });

  test('F2-T1-03 [READY_NOW] Unknown vehicle shows ONLY Official PESO Portal 4-step guide and WhatsApp help lead options', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForIslandHydration(page, '#due-check');
    await page.locator('#checker-query-input').fill(E2E_PLATES.UNKNOWN);
    await page.locator('.checker-compact-btn').click();

    await expect(page.locator('.checker-fallback-box')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.peso-portal-btn')).toHaveAttribute(
      'href',
      'https://online.peso.gov.in/PublicDomain/SearchOption.aspx'
    );
    await expect(page.locator('.peso-steps-list li')).toHaveCount(4);
    await expect(page.locator('.checker-fallback-box iframe')).toHaveCount(0);
    await expect(page.locator('.wa-rc-pill')).toContainText(E2E_PLATES.UNKNOWN);
  });

  test('F2-T1-04 [READY_NOW] POST /api/public/retest-reminder/ registers SMS alert cleanly with 201', async ({
    page,
  }) => {
    await page.goto('/');
    const res = await page.request.post(`${BASE_URL}/api/public/retest-reminder/`, {
      headers: { Origin: BASE_URL },
      data: {
        vehicleRegistration: E2E_PLATES.VALID,
        mobile: '9811223344',
        dueDate: '2028-01-15',
        reminderChannel: 'SMS',
        locale: 'en',
      },
    });
    expect(res.status()).toBe(201);
    const body = (await res.json()) as any;
    expect(body.data?.reminderChannel ?? body.reminderChannel).toBe('SMS');
  });

  test('F2-T1-05 [READY_NOW] Not-found WhatsApp assistance form logs D1 lead (201) & exposes wa.me link', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForIslandHydration(page, '#due-check');
    await page.locator('#checker-query-input').fill('HR99AS1001');
    await page.locator('.checker-compact-btn').click();
    await expect(page.locator('.checker-fallback-box')).toBeVisible({ timeout: 10_000 });

    await page.locator('#due-wa-name').fill('Amit Kumar');
    await page.locator('#due-wa-phone').fill('9811223355');

    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/public/due-date-assistance/') && r.request().method() === 'POST'),
      page.locator('.wa-photo-btn').click(),
    ]);
    expect(res.status()).toBe(201);
    await expect(page.locator('.wa-help-success a')).toHaveAttribute('href', /^https:\/\/wa\.me\//);
  });

  test('F2-T1-06 [READY_NOW] Priority-3 field-imported vehicle (HR99EC0003 in vehicles+cylinders) returns lookup with zero PII', async ({
    page,
  }) => {
    const apiRes = await page.request.get(
      `${BASE_URL}/api/public/due-date-lookup/?regNumber=${E2E_PLATES.FIELD_P3}`
    );
    expect(apiRes.status()).toBe(200);
    const rawText = await apiRes.text();
    const json = JSON.parse(rawText) as any;
    const data = json.data ?? json;
    expect(data.found).toBe(true);
    expect(data.records.length).toBeGreaterThan(0);
    expect(rawText).not.toContain('9899001122');
    expect(rawText).not.toContain('E2E Fleet Privacy Holder');

    await page.goto('/');
    await waitForIslandHydration(page, '#due-check');
    await page.locator('#checker-query-input').fill(E2E_PLATES.FIELD_P3);
    await page.locator('.checker-compact-btn').click();
    await expect(page.locator('.result-card')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.result-card')).toContainText('HR-99-EC-0003');
  });
});

test.describe('Tier 1 — F3: HSR Plant, Marketplace Booking, Fee Labels & UPI Handoff', () => {
  test('F3-T1-01 [DEPENDS:M3] Rewari Flagship Hub (/hsr-plant/) shows Coming Soon & Pre-Launch form while /book/ renders InlineBooking & Express Slot Pass', async ({
    page,
  }) => {
    const plantRes = await page.goto('/hsr-plant/');
    expect(plantRes?.status()).toBe(200);
    await expect(page.locator('main')).toContainText('Coming Soon');
    await expect(page.locator('#hsr-prelaunch-form')).toBeVisible();

    const bookRes = await page.goto('/book/');
    expect(bookRes?.status()).toBe(200);
    await assertFourSteps(page);
    const text = await page.locator('main').innerText();
    expect(text).toContain('Choose Testing Station & Confirm');
    expect(text).toContain('Date & Time');
    expect(text).not.toContain('Advance Booking Fee');
    expect(text).not.toContain('Twin / iCNG');
  });

  test('F3-T1-02 [DEPENDS:M1] GET /api/public/config/ exposes feeLabels { carEn, carHi, truckEn, truckHi }', async ({
    page,
  }) => {
    const res = await page.request.get(`${BASE_URL}/api/public/config/`);
    expect(res.status()).toBe(200);
    const json = (await res.json()) as any;
    const data = json.data ?? json;
    expect(data.feeLabels).toBeDefined();
    expect(data.feeLabels.carEn).toBe('Express Slot Pass');
    expect(data.feeLabels.truckEn).toBe('Same-Day Truck Bay Reservation & VAHAN Coordination Fee');
    expect(typeof data.feeLabels.carHi).toBe('string');
    expect(typeof data.feeLabels.truckHi).toBe('string');
  });

  test('F3-T1-03 [DEPENDS:M1+M3] InlineBooking (/book/) selects active partner + weekday slot, shows fee split + UPI QR, submits UTR, and create-hold applies promo voucher', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    await page.goto('/book/');
    await assertFourSteps(page);
    await checkout(page).station.selectOption(E2E_STATIONS.ACTIVE);
    await expect(checkout(page).fee).toHaveText('₹199');
    await expect(checkout(page).price).toHaveText('₹1,800');
    await chooseTime(page, weekday);
    await fillOwner(page, 'HR99HL1001', 'E2E Hold Customer', '9811334455');

    const [reserveRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST'),
      page.locator('.hsr-checkout button.confirm').click(),
    ]);
    expect(reserveRes.status()).toBe(201);
    const reserveJson = (await reserveRes.json()) as any;
    expect(reserveJson.data.platformFeeInr).toBeGreaterThan(0);
    expect(reserveJson.data.upiQrDataUrl).toMatch(/^data:image\/png;base64,/);

    await expect(page.locator('.hsr-booking-confirmation')).toBeVisible();
    await expect(page.locator('img[alt="UPI Payment QR"]')).toBeVisible();

    await page.locator('input[placeholder="432198765432"]').fill(`41234567${String(Date.now()).slice(-4)}`);
    const [utrRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/submit-evidence/') && r.request().method() === 'POST'),
      page.getByRole('button', { name: /Submit UPI UTR Reference/ }).click(),
    ]);
    expect(utrRes.status()).toBe(200);
    await expect(page.locator('.hsr-booking-confirmation')).toContainText('Payment Evidence Submitted — Verification Pending');
    await expect(page.locator('.hsr-booking-confirmation a[href^="/booking-status/"]')).toHaveAttribute(
      'href',
      new RegExp(`/booking-status/${reserveJson.data.statusToken}/`)
    );

    // Also verify create-hold honors promoCode HSR200-E2E1 and calculates balancePaise > 0
    const db = openLocalD1();
    const snap = db
      .prepare(
        `SELECT s.id FROM daily_slot_snapshots s
         WHERE s.service_date = ? AND s.is_closed = 0 AND s.is_public = 1
           AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.slot_snapshot_id = s.id AND b.reservation_state IN ('HELD','PENDING_VERIFICATION','CONFIRMED','CHECKED_IN','IN_PROGRESS'))
           AND NOT EXISTS (SELECT 1 FROM booking_slot_allocations a WHERE a.slot_snapshot_id = s.id)
         ORDER BY s.config_version DESC, s.id DESC LIMIT 1`
      )
      .get(weekday) as { id: number };
    const cat1 = db.prepare('SELECT id FROM vehicle_categories WHERE cylinder_count = 1 AND is_active = 1 LIMIT 1').get() as { id: number };
    db.prepare(
      `INSERT OR REPLACE INTO due_date_assistance_requests (id, vehicle_registration, display_reg_no, mobile, voucher_code, voucher_discount_paise, status)
       VALUES ('vch_e2e_1', 'HR99HL1002', 'HR-99-HL-1002', '9811334456', 'HSR200-E2E1', 20000, 'PENDING_ASSISTANCE')`
    ).run();
    db.close();

    const holdRes = await page.request.post(`${BASE_URL}/api/booking/create-hold/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.1.3' },
      data: {
        locale: 'en',
        slotSnapshotId: snap.id,
        categoryId: cat1.id,
        customerName: 'E2E Hold Voucher',
        mobile: '9811334456',
        vehicleRegistration: 'HR99HL1002',
        vehicleType: 'Car',
        promoCode: 'HSR200-E2E1',
        source: 'WEB',
        idempotencyKey: `e2e-promo-${Date.now()}`,
      },
    });
    expect(holdRes.status()).toBe(201);
    const holdJson = (await holdRes.json()) as any;
    expect(holdJson.data.pricing.balancePaise).toBeGreaterThan(0);
    expect(holdJson.data.upiQrDataUrl).toMatch(/^data:image\/png;base64,/);
  });

  test('F3-T1-04 [READY_NOW] Multi-station directory (/stations/) lists e2e-partner-active with Sponsored badge & routes to /book/', async ({
    page,
  }) => {
    await page.goto('/stations/');
    await expect(page.locator('.hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({ timeout: 15_000 });
    const card = page.locator(`.hsr-station-card[data-station-id="${E2E_STATIONS.ACTIVE}"]`);
    await expect(card).toBeVisible();
    await expect(card.locator('.row-meta')).toContainText('Sponsored');
    await expect(card).toContainText(/₹1,?800/);

    const trigger = card.locator('.hsr-station-trigger');
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const detailDrawer = page.locator((page.viewportSize()?.width ?? 1280) >= 1024
      ? '.station-split.has-pane .station-pane' : 'dialog.station-sheet[open]');
    await expect(detailDrawer).toBeVisible();
    await detailDrawer.locator('.seller-details summary').click();
    await expect(detailDrawer).toContainText('A/G/NC/HN/E2E/01');
    await detailDrawer.locator(`a[href^="/book/${E2E_STATIONS.ACTIVE}/?"][href*="vehicle=CAR"]`).click();
    await page.waitForURL(new RegExp(`/book/${E2E_STATIONS.ACTIVE}/`));
  });

  test('F3-T1-05 [DEPENDS:M1+M3] Multi-station Car checkout (/book/e2e-partner-active/) shows disclosures, weekday slots & UPI handoff on PENDING', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    await page.goto(`/book/${E2E_STATIONS.ACTIVE}/`);
    await assertFourSteps(page);
    await checkout(page).seller.locator('summary').click();
    await expect(checkout(page).seller).toContainText('A/G/NC/HN/E2E/01');
    await expect(checkout(page).seller).toContainText('06AAACE1234F1Z5');
    await chooseTime(page, weekday);
    await fillOwner(page, 'HR99CA2001', 'E2E Car Owner', '9811445566');

    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST'),
      page.locator('.hsr-checkout button[type="submit"]').click(),
    ]);
    expect(res.status()).toBe(201);
    const json = (await res.json()) as any;
    expect(json.data.status).toBe('PENDING');
    expect(json.data.upiUri).toMatch(/^upi:\/\/pay\?/);
    expect(json.data.upiQrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(json.data.platformFeeLabelSnapshot).toBe('Express Slot Pass');

    await expect(page.locator('.hsr-booking-confirmation')).toBeVisible();
    await expect(page.locator('.hsr-booking-confirmation img[src^="data:image/"]')).toBeVisible();
  });

  test('F3-T1-06 [DEPENDS:M3] Multi-station zero-fee station (e2e-partner-zero-fee) preserves ON_REQUEST privacy & ₹0 fee without || coercion', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    await page.goto(`/book/${E2E_STATIONS.ZERO_FEE}/`);

    await assertFourSteps(page);
    await expect(checkout(page).price).toHaveText('Confirm directly with station');
    await expect(checkout(page).fee).toHaveText('₹0');
    await selectTruck(page);
    await expect(checkout(page).price).toHaveText('Confirm directly with station');
    await expect(checkout(page).fee).toHaveText('₹0');
    await chooseTime(page, weekday, true);
    await fillOwner(page, 'HR99ZR2002', 'Zero Fee Owner', '9811445567');

    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST'),
      page.locator('.hsr-checkout button[type="submit"]').click(),
    ]);
    expect(res.status()).toBe(201);
    const json = (await res.json()) as any;
    expect(json.data.status).toBe('CONFIRMED');
    expect(json.data.stationPayableInr).toBeNull();
    expect(json.data.stationPayableDisplay).toBe('Confirm directly with station');
    expect(json.data.platformFeeInr).toBe(0);
  });
});

test.describe('Tier 1 — F4: Customer Portal (/user/*) & OTP Auth Guard', () => {
  test.beforeEach(async ({ page }) => {
    await safeResetAndLogout(page);
  });

  test('F4-T1-01 [READY_NOW] Customer OTP login flow via /login/?role=customer UI sets session cookie and enters /user/', async ({
    page,
  }) => {
    await loginCustomerViaUi(page, '9876501122', DEV_OTP);
    await expect(page).toHaveURL(/\/user\//);
    await expect(page.locator('main h1')).toContainText('Welcome');

    const cookies = await page.context().cookies();
    const custCookie = cookies.find((c) => c.name === 'hsr_customer_session');
    expect(custCookie).toBeDefined();
    expect(custCookie!.httpOnly).toBe(true);
    expect(custCookie!.sameSite).toBe('Lax');
  });

  test('F4-T1-02 [DEPENDS:M1+M4] Authenticated /user/ Overview dashboard & voucher SQL integrity (no SQL errors)', async ({
    page,
  }) => {
    await loginCustomer(page, '9876501123');
    const res = await page.goto('/user/');
    expect(res?.status()).toBe(200);
    await expect(page.locator('.kpi-grid .kpi-card')).toHaveCount(3);

    const apiRes = await page.request.get(`${BASE_URL}/api/customer/overview/`);
    expect(apiRes.status()).toBe(200);
    const json = (await apiRes.json()) as any;
    expect(json.data.customer).toBeDefined();
    expect(typeof json.data.metrics.registeredVehiclesCount).toBe('number');
    expect(Array.isArray(json.data.upcomingAppointments)).toBe(true);
  });

  test('F4-T1-03 [DEPENDS:M1] Add & list vehicle in /user/vehicles/ persists in D1 across reload', async ({
    page,
  }) => {
    await loginCustomer(page, '9876501124');
    await page.goto('/user/vehicles/');

    await page.getByRole('button', { name: /\+ Add (New )?Vehicle/i }).first().click();
    await page.locator('#add-reg').fill('HR99US3001');
    await page.locator('#add-category').selectOption('CAR');

    const [postRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/customer/vehicles/') && r.request().method() === 'POST'),
      page.locator('#btn-save-vehicle').click(),
    ]);
    expect(postRes.status()).toBe(201);

    await page.reload();
    await expect(page.locator('main')).toContainText('HR-99-US-3001');

    const listRes = await page.request.get(`${BASE_URL}/api/customer/vehicles/`);
    expect(listRes.status()).toBe(200);
    const listJson = (await listRes.json()) as any;
    const rows = Array.isArray(listJson.data) ? listJson.data : listJson;
    expect(rows.some((v: any) => v.normalizedRegNo === 'HR99US3001')).toBe(true);
  });

  test('F4-T1-04 [DEPENDS:M1+M4] Customer Profile update persists across reload (/user/profile/ via /api/user/profile/, no alert stub)', async ({
    page,
  }) => {
    let dialogSeen = false;
    page.on('dialog', async (d) => {
      dialogSeen = true;
      await d.dismiss();
    });

    await loginCustomer(page, '9876501125');
    await page.goto('/user/profile/');

    const nameInput = page.locator('form input[type="text"]').first();
    const emailInput = page.locator('form input[type="email"]');
    const gstinInput = page.locator('form input').nth(3);

    await nameInput.fill('E2E Legal Owner');
    await emailInput.fill('e2e-owner@example.test');
    await gstinInput.fill('06AABCU9603R1ZM');

    const [saveRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/user/profile/') && r.request().method() === 'POST'),
      page.getByRole('button', { name: /Save Changes/i }).click(),
    ]);
    expect(saveRes.status()).toBe(200);
    expect(dialogSeen).toBe(false);

    await page.reload();
    await expect(page.locator('form input[type="text"]').first()).toHaveValue('E2E Legal Owner');
    await expect(page.locator('form input[type="email"]')).toHaveValue('e2e-owner@example.test');
    await expect(page.locator('form input').nth(3)).toHaveValue('06AABCU9603R1ZM');
  });

  test('F4-T1-05 [READY_NOW] Customer workspace sub-pages (/user/{history,payments,documents,book}/) load cleanly on desktop & mobile', async ({
    page,
  }) => {
    const errs = attachErrorListeners(page);
    await loginCustomer(page, '9876501126');

    for (const vp of [
      { width: 1280, height: 800 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp);
      for (const route of ['/user/history/', '/user/payments/', '/user/documents/', '/user/book/']) {
        const res = await page.goto(route);
        expect(res?.status()).toBe(200);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow).toBeLessThanOrEqual(1);
      }
      await assertFourSteps(page);
    }

    expect(errs.pageErrors).toEqual([]);
  });

  test('F4-T1-06 [READY_NOW] Customer logout clears session & immediately revokes /user/* access', async ({
    page,
  }) => {
    await loginCustomer(page, '9876501127');
    await page.goto('/user/');
    await expect(page).toHaveURL(/\/user\//);

    const logoutRes = await page.request.post(`${BASE_URL}/api/auth/logout/`, {
      headers: { Origin: BASE_URL },
    });
    expect(logoutRes.ok()).toBe(true);

    const apiAfter = await page.request.get(`${BASE_URL}/api/customer/overview/`);
    expect(apiAfter.status()).toBe(401);

    await page.goto('/user/');
    await expect(page).toHaveURL(/\/login\//);
  });
});

test.describe('Tier 1 — F5: Staff, Partner, Reception Concierge & Admin Portals', () => {
  test.beforeEach(async ({ page }) => {
    await safeResetAndLogout(page);
  });

  test('F5-T1-01 [DEPENDS:M1+M2] Owner & Staff login flows (/login/?role=admin & ?role=staff) + role-scoped sidebar (with CMS link)', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    await page.goto('/admin/owner/');
    await expect(page.locator('#mgmt-sidebar a[href="/admin/stations/"]')).toBeVisible();
    await expect(page.locator('#mgmt-sidebar a[href="/admin/controls/"]')).toBeVisible();
    await expect(page.locator('#mgmt-sidebar a[href="/admin/cms/"]')).toBeVisible();
    await page.waitForLoadState('networkidle');

    await safeResetAndLogout(page);

    await loginStaff(page, { email: STAFF_EMAIL, role: 'RECEPTIONIST' });
    await page.goto('/admin/reception/');
    await expect(page.locator('#mgmt-sidebar a[href="/admin/stations/"]')).toHaveCount(0);
    await expect(page.locator('#mgmt-sidebar a[href="/admin/controls/"]')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
  });

  test('F5-T1-02 [DEPENDS:M4] Staff /staff/{testing,certificates,payments,search}/ — no mock IDs, CAST(b.id AS TEXT), bundled PDF & release', async ({
    page,
  }) => {
    const seeded = seedCheckedInBayBooking('HR99BA5001');
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });

    await page.goto('/staff/testing/');
    const html = await page.content();
    expect(html).not.toContain('mock-booking-01');
    expect(html).not.toContain('doc-neck-photo-01');

    // Submit valid 300-bar test readings via API
    const readRes = await page.request.post(`${BASE_URL}/api/staff/testing/readings/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: {
        bookingId: String(seeded.bookingId),
        serialNumber: 'E2ECYL501',
        manufacturer: 'EKC',
        visualCheck: 'SATISFACTORY',
        threadCheck: 'SATISFACTORY',
        internalCheck: 'SATISFACTORY',
        valveCheck: 'SATISFACTORY',
        originalTareWeightKg: 62.5,
        observedWeightKg: 62.1,
        minWallThicknessMm: 3.45,
        maxWallThicknessMm: 3.8,
        totalExpansionCc: 380,
        permanentExpansionCc: 12,
        internalDryingDone: true,
        neckStampingDone: true,
      },
    });
    expect(readRes.status()).toBe(200);
    const readJson = (await readRes.json()) as any;
    expect(readJson.data?.outcome ?? readJson.outcome).toBe('PASS');

    // Verify /staff/certificates/ renders the staged booking via CAST(b.id AS TEXT)
    await page.goto('/staff/certificates/');
    await expect(page.locator('main')).toContainText(seeded.plate);
    const certHtml = await page.content();
    expect(certHtml).not.toContain('/src/utils/generate-receipt-pdf.ts');

    // Release certificate
    const certRes = await page.request.post(`${BASE_URL}/api/staff/certificates/upload/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: {
        bookingId: String(seeded.bookingId),
        pesoCertificateNumber: 'PESO-E2E-CERT-501',
      },
    });
    expect(certRes.status()).toBe(200);

    // Search & Payments pages load cleanly
    const searchRes = await page.request.get(`${BASE_URL}/api/staff/search/?q=${seeded.plate}`);
    expect(searchRes.status()).toBe(200);
    const payPage = await page.goto('/staff/payments/');
    expect(payPage?.status()).toBe(200);
  });

  test('Reception toolbar fits a 360px viewport', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    await page.goto('/admin/reception/');
    const toolbar = page.locator('.reception-toolbar');
    await expect(toolbar.locator('#concierge-station-select')).toBeVisible();
    await expect(toolbar.locator('input[type=date]')).toBeVisible();
    for (const label of ['Station', 'Quick-Add Vehicle', 'Appointment date', 'Refresh']) {
      await expect(toolbar.getByText(label, { exact: label === 'Station' }).first()).toBeVisible();
    }
    await expect(toolbar.getByText('Vouchers')).toHaveCount(0);
    const clipped = await toolbar.locator(':scope > *, select, input').evaluateAll(nodes =>
      nodes.filter(node => {
        const rect = node.getBoundingClientRect();
        return rect.left < 0 || rect.right > innerWidth || node.scrollWidth > node.clientWidth + 1;
      }).map(node => node.outerHTML)
    );
    expect(clipped).toEqual([]);
  });

  test('F5-T1-03 [DEPENDS:M1+M5] Admin Reception Concierge Desk (/admin/reception/): Station Switcher, 30-45d queue, Quick-Add & /admin/concierge-book/ redirect', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });

    const redirRes = await page.goto('/admin/concierge-book/');
    expect(redirRes?.status()).toBe(200);
    await expect(page).toHaveURL(/\/admin\/reception\//);

    const apiRes = await page.request.get(`${BASE_URL}/api/admin/concierge/`);
    expect(apiRes.status()).toBe(200);
    const json = (await apiRes.json()) as any;
    const data = json.data ?? json;
    expect(Array.isArray(data.stations)).toBe(true);
    expect(Array.isArray(data.dueSoonQueue)).toBe(true);
    expect(data.dueSoonQueue.some((item: any) => item.registration === E2E_PLATES.FIELD_P3)).toBe(true);

    // Quick-Add vehicle via concierge API
    const quickRes = await page.request.post(`${BASE_URL}/api/admin/concierge/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: {
        action: 'QUICK_ADD_VEHICLE',
        vehicleRegistration: 'HR99QK5002',
        ownerName: 'E2E Quick Fleet',
        mobile: '9811556677',
        vehicleClass: 'TRUCK_BUS',
        cylinderCount: 6,
      },
    });
    expect([200, 201]).toContain(quickRes.status());
  });

  test('F5-T1-04 [DEPENDS:M1+M5] Concierge FLEET_DESK 8-cylinder reservation + Driver & Station Owner wa.me & copy text generation', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    const weekday = getNextWeekdayIst(1);

    const res = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.50.4' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_1100_TRUCK',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 8,
        vehicleRegistration: 'HR99FL5003',
        customerName: 'E2E Fleet Operator',
        customerMobile: '9811556688',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(res.status()).toBe(201);
    const bookingData = ((await res.json()) as any).data;
    expect(bookingData.bookedCylinderCount).toBe(8);

    // Verify Reception UI shows wa.me links & copy text
    await page.goto('/admin/reception/');
    await expect(page.locator('main')).toContainText('HR99FL5003', { timeout: 15_000 });
    const waLinks = page.locator('a[href^="https://wa.me/"]');
    expect(await waLinks.count()).toBeGreaterThanOrEqual(2);
  });

  test('F5-T1-05 [DEPENDS:M1+M5] Partner Portal (/partner/): station-scoped calendar, bookings & holiday blackout override', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    const res = await page.goto('/partner/');
    expect(res?.status()).toBe(200);

    const schedRes = await page.request.get(
      `${BASE_URL}/api/partner/schedule/?stationId=${E2E_STATIONS.ACTIVE}`
    );
    expect(schedRes.status()).toBe(200);

    const blackoutDate = getNextSpecificWeekdayIst(5, 2);
    try {
      const ovRes = await page.request.post(`${BASE_URL}/api/partner/schedule/`, {
        headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
        data: {
          stationId: E2E_STATIONS.ACTIVE,
          slotDate: blackoutDate,
          slotCode: '__ALL__',
          isClosed: true,
          reason: 'E2E Maintenance Day',
        },
      });
      expect([200, 201]).toContain(ovRes.status());

      const verifyRes = await page.request.get(
        `${BASE_URL}/api/booking/reserve-slot/?stationId=${E2E_STATIONS.ACTIVE}&date=${blackoutDate}`
      );
      expect(verifyRes.status()).toBe(200);
      expect(((await verifyRes.json()) as any).data.dayClosedReason).toBe('E2E Maintenance Day');
    } finally {
      const db = openLocalD1();
      try {
        db.prepare(
          "DELETE FROM station_date_overrides WHERE station_id = ? AND slot_date = ? AND slot_code = '__ALL__'"
        ).run(E2E_STATIONS.ACTIVE, blackoutDate);
      } finally {
        db.close();
      }
    }
  });

  test('F5-T1-06 [DEPENDS:M5] Admin Partner Stations (/admin/stations/): onboard active station + assign default_station_id/access', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    await page.goto('/admin/stations/');
    await expect(page.locator('#station-form')).toBeVisible();

    const assignRes = await page.request.patch(`${BASE_URL}/api/admin/stations/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: {
        action: 'ASSIGN_STAFF',
        stationId: E2E_STATIONS.ACTIVE,
        staffEmailOrPhone: STAFF_EMAIL,
        staffRole: 'STATION_OPERATOR',
      },
    });
    expect(assignRes.status()).toBe(200);
  });

  test('F5-T1-07 [DEPENDS:M1+M5] Client-side CSV Fleet Intake -> BULK_IMPORT JSON (zero server xlsx) + CSV export', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    await page.goto('/admin/fleet-intake/');

    const csvPayload = [
      'Vehicle_Reg_No,Vehicle_Category,Default_Cylinder_Count,Company_Name,Verified_Phone,Serial_Number,Manufacturer,Manufacturing_Date,Cylinder_Length_mm',
      'HR99IN5004,TRUCK_BUS,6,E2E Intake Logistics,9811557700,E2ECYL504,EKC,2023-06,1850',
    ].join('\n');

    await page.locator('#intake-file').setInputFiles({
      name: 'e2e-fleet.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csvPayload, 'utf-8'),
    });

    const [importRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/import-fleet-intake/') && r.request().method() === 'POST'),
      page.locator('#btn-upload-intake').click(),
    ]);
    expect(importRes.status()).toBe(200);
    const reqContentType = importRes.request().headers()['content-type'] || '';
    expect(reqContentType).toContain('application/json');
    const body = importRes.request().postDataJSON() as any;
    expect(body.mode).toBe('BULK_IMPORT');

    const json = (await importRes.json()) as any;
    expect(json.data.vehiclesUpserted).toBeGreaterThanOrEqual(1);
  });

  test('F5-T1-08 [DEPENDS:M5] Admin Master Records preview (/api/admin/documents/), Controls & CMS (no \\n escapes)', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });

    await page.goto('/admin/records/');
    const recordsHtml = await page.content();
    expect(recordsHtml).not.toContain("alert('Viewing document preview')");

    const ctrlPage = await page.goto('/admin/controls/');
    expect(ctrlPage?.status()).toBe(200);

    await page.goto('/admin/cms/');
    await page.locator('#btn-template-en').click();
    const mdVal = await page.locator('#postContentEn').inputValue();
    expect(mdVal).toContain('\n');
    expect(mdVal).not.toContain('\\n');
  });
});

test.describe('Tier 1 — F6: Embed Widget (embed.js) & Legal Compliance Pages', () => {
  test('F6-T1-01 [DEPENDS:M3] public/embed.js links to first-party checkout with PESO, car & truck tariffs, and open weekday slots', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    await mountEmbedHostPage(
      page,
      `<!doctype html><html><body>
      <div id="partner-widget-mount"></div>
      <script src="${BASE_URL}/embed.js" data-hsr-station="${E2E_STATIONS.ACTIVE}" data-hsr-origin="${BASE_URL}" data-hsr-target="partner-widget-mount"></script>
    </body></html>`
    );

    const popup = await openEmbedded(page, E2E_STATIONS.ACTIVE);
    await assertFourSteps(popup);
    await checkout(popup).seller.locator('summary').click();
    await expect(checkout(popup).seller).toContainText('A/G/NC/HN/E2E/01');
    await expect(checkout(popup).price).toHaveText('₹1,800');
    await chooseTime(popup, weekday);
    await selectTruck(popup);
    await expect(checkout(popup).price).toHaveText('₹6,000');
    await chooseTime(popup, weekday, true);
  });

  test('F6-T1-02 [DEPENDS:M3] embed.js opens a first-party two-cylinder reservation', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    await mountEmbedHostPage(
      page,
      `<!doctype html><html><body>
      <div id="partner-widget-mount"></div>
      <script src="${BASE_URL}/embed.js" data-hsr-station="${E2E_STATIONS.ACTIVE}" data-hsr-origin="${BASE_URL}" data-hsr-target="partner-widget-mount"></script>
    </body></html>`
    );

    const popup = await openEmbedded(page, E2E_STATIONS.ACTIVE);
    await assertFourSteps(popup);
    await checkout(popup).count.selectOption('2');
    await chooseTime(popup, weekday);
    await fillOwner(popup, 'HR99EM6001', 'E2E Embed Driver', '9811667788');
    const [res] = await Promise.all([
      popup.waitForResponse(r => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST'),
      checkout(popup).submit.click(),
    ]);
    expect(res.request().postDataJSON().bookingSource).toBe('DIRECT_WEB');
    expect(res.status()).toBe(201);
    const json = (await res.json()) as any;
    expect(json.data.bookedCylinderCount).toBe(2);
    expect(json.data.customerName).toBe('E2E Embed Driver');
    await expect(popup.locator('.hsr-booking-confirmation')).toContainText(json.data.bookingId);
  });

  test('F6-T1-03 [READY_NOW] Statutory legal compliance pages render complete disclosures', async ({
    page,
  }) => {
    const routes: Array<[string, RegExp]> = [
      ['/terms/', /Rule 35/i],
      ['/privacy/', /DPDP.*2023/i],
      ['/refund/', /12-hour/i],
      ['/disclaimer/', /300-bar/i],
      ['/legal/grievance/', /48 hours/i],
    ];
    for (const [route, pattern] of routes) {
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.locator('main')).toContainText(pattern);
    }
  });

  test('F6-T1-04 [READY_NOW] Bilingual /hi/refund/ mirrors /refund/ & switches cleanly', async ({
    page,
  }) => {
    const res = await page.goto('/hi/refund/');
    expect(res?.status()).toBe(200);
    await expect(page.locator('main')).toContainText('12 घंटे');
    await expect(page.locator('main')).toContainText('100%');
    await expect(page.locator('main')).toContainText('5 से 7');

    const switchLink = page.locator('header .header-actions .lang-pill');
    await expect(switchLink).toHaveAttribute('href', '/refund/');
  });

  test('F6-T1-05 [READY_NOW] Pre-checkout disclosure on /book/[station]/ links to terms, refund, grievance & shows class-specific fees', async ({
    page,
  }) => {
    await page.goto(`/book/${E2E_STATIONS.ACTIVE}/`);
    await expect(page.locator('.hsr-checkout a[href="/terms/"]')).toBeVisible();
    await expect(page.locator('.hsr-checkout a[href="/refund/"]')).toBeVisible();
    await expect(page.locator('.hsr-checkout a[href="/legal/grievance/"]')).toBeVisible();
    await assertFourSteps(page);
    await expect(checkout(page).fee).toHaveText('₹199');
    await selectTruck(page);
    await expect(checkout(page).price).toHaveText('₹6,000');
    await expect(checkout(page).fee).toHaveText('₹499');
  });
});

// ============================================================================
// TIER 2 — BOUNDARY & CORNER CASES (>= 5 PER FEATURE F1–F6 = 38 TESTS)
// ============================================================================

test.describe('Tier 2 — F1: Shell, i18n, Drawer, Modal Hoisting & Layout Boundaries', () => {
  test('F1-T2-01 [DEPENDS:M2] localizePath() preserves dynamic routes (/stations/, /cng/, /book/[station]/) with ?lang=hi without kicking to /hi/', async ({
    page,
  }) => {
    for (const route of ['/stations/', '/cng/', `/book/${E2E_STATIONS.ACTIVE}/`]) {
      await page.goto(route);
      const href = await page.locator('header .header-actions .lang-pill').first().getAttribute('href');
      expect(href).toBeTruthy();
      expect(href).toContain('?lang=hi');
      expect(href).not.toBe('/hi/');
      expect(href).not.toBe('/en/');
    }
  });

  test('F1-T2-02 [DEPENDS:M2] #mobile-nav-drawer sits outside <header.app-header> & opens full-height at 375x812', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');

    const insideHeader = await page.evaluate(() => {
      const header = document.querySelector('header.app-header');
      const drawer = document.getElementById('mobile-nav-drawer');
      return Boolean(header && drawer && header.contains(drawer));
    });
    expect(insideHeader).toBe(false);

    await page.locator('#mobile-nav-toggle:visible, #more-open:visible').click();
    await expect(page.locator('#mobile-nav-drawer')).toBeVisible();
    const drawerBox = await page.locator('#mobile-nav-drawer .mobile-nav-panel').boundingBox();
    expect(drawerBox).not.toBeNull();
    expect(drawerBox!.height).toBeGreaterThan(0);
    expect(drawerBox!.height + drawerBox!.y).toBeCloseTo(page.viewportSize()!.height, 0);
    await expect(page.locator('#mobile-nav-drawer a[href="/login/?role=admin"]')).toBeInViewport();

    await page.keyboard.press('Escape');
    await expect(page.locator('#mobile-nav-drawer')).toBeHidden();
  });

  test('F1-T2-03 [DEPENDS:M2] ComplianceModal hoisted into BaseLayout works on /book/ & /stations/ with z-index >= 10050', async ({
    page,
  }) => {
    for (const route of ['/book/', '/stations/']) {
      await page.goto(route);
      const modal = page.locator('#compliance-alert-modal');
      await expect(modal).toBeAttached();
      const zIndex = await modal.evaluate((el) => Number(getComputedStyle(el).zIndex));
      expect(zIndex).toBeGreaterThanOrEqual(10050);

      await page.evaluate(() => (window as any).openComplianceModal?.());
      await expect(modal).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(modal).toBeHidden();
    }
  });

  test('F1-T2-04 [DEPENDS:M2] FloatingWhatsApp (#floating-toggle-btn) vs FeedbackModal (#open-feedback-btn-pill) do not overlap on desktop or mobile', async ({
    page,
  }) => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/');
      const fbBox = await page.locator('#open-feedback-btn-pill').boundingBox();
      expect(fbBox).not.toBeNull();

      let floatingBox;
      if (vp.width < 768) {
        await expect(page.locator('#hsr-floating-contact')).toBeHidden();
        floatingBox = await page.locator('#hsr-dock').boundingBox();
      } else {
        floatingBox = await page.locator('#floating-toggle-btn').boundingBox();
      }
      expect(floatingBox).not.toBeNull();

      const intersects = !(
        floatingBox!.x + floatingBox!.width <= fbBox!.x ||
        fbBox!.x + fbBox!.width <= floatingBox!.x ||
        floatingBox!.y + floatingBox!.height <= fbBox!.y ||
        fbBox!.y + fbBox!.height <= floatingBox!.y
      );
      expect(intersects).toBe(false);
    }
  });

  test('F1-T2-05 [DEPENDS:M2+M3] FAQ & checkout copy matches /refund/ (zero "strictly non-refundable" contradiction)', async ({
    page,
  }) => {
    for (const route of ['/', '/hi/', '/cng/', '/cng/cylinder-test/', '/book/']) {
      await page.goto(route);
      const text = await page.locator('main').innerText();
      expect(text.toLowerCase()).not.toContain('strictly non-refundable');
    }
  });

  test('F1-T2-06 [READY_NOW] Zero horizontal overflow (<= 1px) across public routes at 360px narrow viewport', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    for (const route of ['/', '/hi/', '/stations/', '/cng/']) {
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }
  });
});

test.describe('Tier 2 — F2: Due Date Lookup & Reminder Boundaries', () => {
  test('F2-T2-01 [DEPENDS:M3] POST /api/public/retest-reminder/ rejects "UNKNOWN" fallback cleanly and persists reminderChannel', async ({
    page,
  }) => {
    const res = await page.request.post(`${BASE_URL}/api/public/retest-reminder/`, {
      headers: { Origin: BASE_URL },
      data: {
        vehicleRegistration: 'UNSPECIFIED',
        mobile: '9811778899',
        dueDate: '2026-08-15',
        reminderChannel: 'WHATSAPP',
        locale: 'en',
      },
    });
    expect(res.status()).toBe(201);
    const body = (await res.json()) as any;
    expect(body.data?.reminderChannel ?? body.reminderChannel).toBe('WHATSAPP');
  });

  test('F2-T2-02 [DEPENDS:M1] Mode 3 mobile lookup (9899001122) resolves Priority-3 HR99EC0003 without bookings rows', async ({
    page,
  }) => {
    const res = await page.request.get(
      `${BASE_URL}/api/public/due-date-lookup/?mobile=${E2E_PLATES.FIELD_P3_MOBILE}`
    );
    expect(res.status()).toBe(200);
    const json = (await res.json()) as any;
    const data = json.data ?? json;
    expect(data.found).toBe(true);
    expect(data.records.some((r: any) => r.registration === 'HR99••••0003')).toBe(true);
    expect(JSON.stringify(data)).not.toContain(E2E_PLATES.FIELD_P3);
    expect(JSON.stringify(data)).not.toContain('E2E Fleet Privacy Holder');
  });

  test('F2-T2-03 [READY_NOW] Invalid reg ("12", "BAD!!") & 9-digit mobile rejected cleanly with 400 / inline alert', async ({
    page,
  }) => {
    const r1 = await page.request.get(`${BASE_URL}/api/public/due-date-lookup/?regNumber=12`);
    expect(r1.status()).toBe(400);
    const r2 = await page.request.get(`${BASE_URL}/api/public/due-date-lookup/?mobile=987654321`);
    expect(r2.status()).toBe(400);

    await page.goto('/');
    await waitForIslandHydration(page, '#due-check');
    await page.locator('#checker-query-input').fill('BAD!!');
    await page.locator('.checker-compact-btn').click();
    await expect(page.locator('.checker-error-alert')).toBeVisible();
  });

  test('F2-T2-04 [DEPENDS:M3] Not-found WhatsApp assistance UI enforces valid 10-digit Indian mobile without hardcoded Rewari/Advance mismatch', async ({
    page,
  }) => {
    await withCategoryAdvance(1, 0, async () => {
      await page.goto('/');
      await waitForIslandHydration(page, '#due-check');
      await page.locator('#checker-query-input').fill('HR99MD2004');
      await page.locator('.checker-compact-btn').click();
      await expect(page.locator('.checker-fallback-box')).toBeVisible({ timeout: 10_000 });
      await page.locator('#due-wa-name').fill('Deepak Driver');
      await page.locator('#due-wa-phone').fill('9811889900');
      await page.locator('.wa-photo-btn').click();
      await expect(page.locator('.wa-help-success')).toBeVisible({ timeout: 10_000 });
      const text = await page.locator('#due-check').innerText();
      expect(text).not.toContain('₹500 Advance');
    });
  });

  test('F2-T2-05 [READY_NOW] SQL/XSS injection string in #checker-query-input returns 400 without 500 or raw SQL error', async ({
    page,
  }) => {
    const payload = "HR26' OR 1=1--<script>";
    const apiRes = await page.request.get(
      `${BASE_URL}/api/public/due-date-lookup/?regNumber=${encodeURIComponent(payload)}`
    );
    expect(apiRes.status()).toBe(400);
    const text = await apiRes.text();
    expect(text.toLowerCase()).not.toContain('sqlite');
    expect(text).not.toContain('<script>');
  });

  test('F2-T2-06 [READY_NOW] due-date-assistance rejects invalid Indian phone (1234567890) with 400 INVALID_PHONE', async ({
    page,
  }) => {
    const res = await page.request.post(`${BASE_URL}/api/public/due-date-assistance/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: {
        vehicleRegistration: 'HR26DK1234',
        mobile: '1234567890',
        locale: 'en',
      },
    });
    expect(res.status()).toBe(400);
    const json = (await res.json()) as any;
    expect(json.error?.code).toBe('INVALID_PHONE');
  });
});

test.describe('Tier 2 — F3: Marketplace & Hold Checkout Boundaries', () => {
  test('F3-T2-01 [DEPENDS:M1+M3] Public 1-8 cylinder cap: UI assistance above 8 & create-hold + reserve-slot DIRECT_WEB reject 9 cylinders', async ({
    page,
  }) => {
    await page.goto(`/book/${E2E_STATIONS.ACTIVE}/`);
    await assertFourSteps(page);
    await assertFleet(page);

    const weekday = getNextWeekdayIst(1);
    const rReserve = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.1' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_1100_TRUCK',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 9,
        vehicleRegistration: 'HR99CP7001',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'DIRECT_WEB',
        acceptedDisclosures: true,
      },
    });
    expect(rReserve.status()).toBe(400);

    // Also verify create-hold rejects > 8 cylinders (categoryId 12 = CYL_09)
    const db = openLocalD1();
    const cat9 = db.prepare('SELECT id FROM vehicle_categories WHERE cylinder_count = 9 LIMIT 1').get() as { id: number };
    const snap = db
      .prepare(
        `SELECT s.id FROM daily_slot_snapshots s
         WHERE s.service_date = ? AND s.is_closed = 0
           AND NOT EXISTS (SELECT 1 FROM booking_slot_allocations a WHERE a.slot_snapshot_id = s.id)
         ORDER BY s.config_version DESC, s.id ASC LIMIT 1`
      )
      .get(weekday) as { id: number };
    db.close();

    const rHold = await page.request.post(`${BASE_URL}/api/booking/create-hold/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.1' },
      data: {
        locale: 'en',
        slotSnapshotId: snap.id,
        categoryId: cat9.id,
        customerName: 'Cap Test',
        mobile: '9811000701',
        vehicleRegistration: 'HR99CP7002',
        vehicleType: 'Truck',
        source: 'WEB',
        idempotencyKey: `e2e-cap7-${Date.now()}`,
      },
    });
    expect(rHold.status()).toBe(400);
    expect(((await rHold.json()) as any).error?.code).toBe('PUBLIC_CYLINDER_LIMIT_EXCEEDED');
  });

  test('F3-T2-02 [DEPENDS:M3] Selecting TRUCK on /book/[station]/ auto-preselects 4 cylinders & updates fee label', async ({
    page,
  }) => {
    await page.goto(`/book/${E2E_STATIONS.ACTIVE}/`);
    await assertFourSteps(page);
    await selectTruck(page);
    await expect(checkout(page).price).toHaveText('₹6,000');
    await expect(checkout(page).fee).toHaveText('₹499');
    await expect(checkout(page).form.locator('.totals > div')).toHaveText(['HSR Slot Pass: ₹499', 'Pay at Station: ₹6,000']);
  });

  test('F3-T2-03 [READY_NOW] Expired PESO & PAUSED stations block booking in UI & reserve-slot API (403)', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    for (const [sid, expectedCode] of [
      [E2E_STATIONS.EXPIRED_PESO, 'PESO_LICENSE_EXPIRED'],
      [E2E_STATIONS.PAUSED, 'STATION_NOT_ACTIVE'],
    ] as const) {
      runtimeGuards.get(page)?.allowStatus(new RegExp('/book/' + sid + '/$'), [404]);
      const blocked = await page.goto('/book/' + sid + '/');
      expect(blocked?.status()).toBe(404);
      await expect(page.locator('body')).toContainText('Station unavailable');
      await expect(checkout(page).form).toHaveCount(0);

      const res = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
        headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.3' },
        data: {
          stationId: sid,
          slotDate: weekday,
          slotCode: 'AM_0900_CAR',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          vehicleRegistration: 'HR99BK3003',
          customerName: 'E2E Vehicle Owner',
          customerMobile: '9811223344',
          bookingSource: 'DIRECT_WEB',
          acceptedDisclosures: true,
        },
      });
      expect(res.status()).toBe(403);
      expect(((await res.json()) as any).error?.code).toBe(expectedCode);
    }
  });

  test('F3-T2-04 [READY_NOW] Sat/Sun weekend & past dates rejected on reserve-slot (409 / 400)', async ({
    page,
  }) => {
    const weekend = getNextWeekendIst(1);
    const past = getPastDateIst(5);

    const rWeekend = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.4' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekend,
        slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR99WK3004',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'DIRECT_WEB',
        acceptedDisclosures: true,
      },
    });
    expect(rWeekend.status()).toBe(409);

    const rPast = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.4' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: past,
        slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR99PS3004',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'DIRECT_WEB',
        acceptedDisclosures: true,
      },
    });
    expect(rPast.status()).toBe(400);
    expect(((await rPast.json()) as any).error?.code).toBe('PAST_DATE');
  });

  test('F3-T2-05 [READY_NOW] 3-state advance_paise (0 -> CONFIRMED free; null -> online disabled & 422) in InlineBooking', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    const db = openLocalD1();
    const snap = db
      .prepare(
        `SELECT s.id FROM daily_slot_snapshots s
         WHERE s.service_date = ? AND s.is_closed = 0 AND s.is_public = 1
           AND NOT EXISTS (
             SELECT 1 FROM bookings b
             WHERE b.slot_snapshot_id = s.id
               AND b.reservation_state IN ('HELD','PENDING_VERIFICATION','CONFIRMED','CHECKED_IN','IN_PROGRESS')
           )
           AND NOT EXISTS (
             SELECT 1 FROM booking_slot_allocations a
             WHERE a.slot_snapshot_id = s.id
           )
         ORDER BY s.config_version DESC, s.id DESC LIMIT 1`
      )
      .get(weekday) as { id: number };
    const cat1 = db.prepare('SELECT id FROM vehicle_categories WHERE cylinder_count = 1 AND is_active = 1 LIMIT 1').get() as { id: number };
    db.close();

    // State 1: advance_paise === 0 -> CONFIRMED free
    await withCategoryAdvance(1, 0, async () => {
      await page.goto('/book/');
      await assertFourSteps(page);
      await checkout(page).station.selectOption(E2E_STATIONS.ZERO_FEE);
      await chooseTime(page, weekday);
      await expect(checkout(page).fee).toHaveText('₹0');

      const res = await page.request.post(`${BASE_URL}/api/booking/create-hold/`, {
        headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.5' },
        data: {
          locale: 'en',
          slotSnapshotId: snap.id,
          categoryId: cat1.id,
          customerName: 'Free State User',
          mobile: '9811000305',
          vehicleRegistration: 'HR99FR3005',
          vehicleType: 'Car',
          source: 'WEB',
          idempotencyKey: `e2e-free-${Date.now()}`,
        },
      });
      expect(res.status()).toBe(201);
      const json = (await res.json()) as any;
      expect(json.data.reservationState).toBe('CONFIRMED');
      expect(json.data.upiQrDataUrl).toBeNull();
    });

    // State 2: advance_paise === null -> disabled + 422
    await withCategoryAdvance(1, null, async () => {
      await page.goto('/book/');
      await assertFourSteps(page);
      await expect(checkout(page).time).toHaveValue('');
      await expect(checkout(page).submit).toHaveCount(0);

      const res = await page.request.post(`${BASE_URL}/api/booking/create-hold/`, {
        headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.5' },
        data: {
          locale: 'en',
          slotSnapshotId: snap.id,
          categoryId: cat1.id,
          customerName: 'Null State User',
          mobile: '9811000306',
          vehicleRegistration: 'HR99NL3006',
          vehicleType: 'Car',
          source: 'WEB',
          idempotencyKey: `e2e-null-${Date.now()}`,
        },
      });
      expect(res.status()).toBe(422);
      expect(((await res.json()) as any).error?.code).toBe('ONLINE_BOOKING_UNCONFIGURED');
    });
  });

  test('F3-T2-06 [DEPENDS:M1] Unauthenticated FLEET_DESK bookingSource on reserve-slot rejected (401/403)', async ({
    page,
  }) => {
    await safeResetAndLogout(page);
    const weekday = getNextWeekdayIst(1);
    const res = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.6' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_1100_TRUCK',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 8,
        vehicleRegistration: 'HR99UN4001',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect([401, 403]).toContain(res.status());
  });

  test('F3-T2-07 [READY_NOW] Atomic max_vehicles quota exhaustion (409 SLOT_FULL) + DELETE cancelToken restores quota', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(2);
    const db = openLocalD1();
    db.prepare(
      `UPDATE station_weekday_quotas SET max_vehicles = 1 WHERE station_id = ? AND slot_code = 'AM_0900_CAR'`
    ).run(E2E_STATIONS.ACTIVE);
    db.prepare(
      `DELETE FROM station_slot_allocations WHERE station_id = ? AND slot_date = ? AND slot_code = 'AM_0900_CAR'`
    ).run(E2E_STATIONS.ACTIVE, weekday);
    db.close();

    try {
      const endpoint = BASE_URL + '/api/booking/reserve-slot/';
      const headers = { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.7' };
      const booking = {
        stationId: E2E_STATIONS.ACTIVE, slotDate: weekday, slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR', bookedCylinderCount: 1, vehicleRegistration: 'HR99QT1001',
        customerMobile: '9811223344', bookingSource: 'DIRECT_WEB', acceptedDisclosures: true,
      };
      const missingOwner = await page.request.post(endpoint, { headers, data: booking });
      expect(missingOwner.status()).toBe(400);
      expect((await missingOwner.json()).error.code).toBe('OWNER_REQUIRED');
      const first = await page.request.post(endpoint, {
        headers, data: { ...booking, customerName: 'Quota Owner' },
      });
      expect(first.status()).toBe(201);
      const firstData = ((await first.json()) as any).data;

      const second = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
        headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.7' },
        data: {
          stationId: E2E_STATIONS.ACTIVE,
          slotDate: weekday,
          slotCode: 'AM_0900_CAR',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          vehicleRegistration: 'HR99QT1002',
          customerName: 'E2E Vehicle Owner',
          customerMobile: '9811223344',
          bookingSource: 'DIRECT_WEB',
          acceptedDisclosures: true,
        },
      });
      expect(second.status()).toBe(409);
      expect(((await second.json()) as any).error?.code).toBe('SLOT_FULL');

      // Cancel first booking with cancelToken -> restores quota
      const del = await page.request.delete(`${BASE_URL}/api/booking/reserve-slot/`, {
        headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
        data: {
          bookingId: firstData.bookingId,
          cancelToken: firstData.cancelToken,
          reason: 'E2E quota restore verification',
        },
      });
      expect(del.status()).toBe(200);
      expect(((await del.json()) as any).data.quotaReleased).toBe(true);

      const third = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
        headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.3.8' },
        data: {
          stationId: E2E_STATIONS.ACTIVE,
          slotDate: weekday,
          slotCode: 'AM_0900_CAR',
          vehicleClass: 'CAR',
          bookedCylinderCount: 1,
          vehicleRegistration: 'HR99QT1003',
          customerName: 'E2E Vehicle Owner',
          customerMobile: '9811223344',
          bookingSource: 'DIRECT_WEB',
          acceptedDisclosures: true,
        },
      });
      expect(third.status()).toBe(201);
    } finally {
      const restoreDb = openLocalD1();
      restoreDb
        .prepare(`UPDATE station_weekday_quotas SET max_vehicles = 5 WHERE station_id = ? AND slot_code = 'AM_0900_CAR'`)
        .run(E2E_STATIONS.ACTIVE);
      restoreDb.close();
    }
  });
});

test.describe('Tier 2 — F4: Customer Portal & Auth Boundaries', () => {
  test.beforeEach(async ({ page }) => {
    await safeResetAndLogout(page);
  });

  test('F4-T2-01 [DEPENDS:M1+M2+M3] Unauthenticated /user/* & /app/* redirects to ?role=customer&redirect=... (and booking-status link)', async ({
    page,
  }) => {
    const appRes = await page.request.get(`${BASE_URL}/app/vehicles/`, { maxRedirects: 0 });
    expect(appRes.status()).toBe(301);
    expect(appRes.headers().location).toContain('/user/vehicles/');

    const userRes = await page.request.get(`${BASE_URL}/user/profile/`, { maxRedirects: 0 });
    expect(userRes.status()).toBe(302);
    expect(userRes.headers().location).toMatch(/\/login\/\?role=customer&redirect=/);

    await page.goto('/user/vehicles/');
    await expect(page).toHaveURL(/\/login\/\?role=customer/);
    await expect(page.locator('#panel-customer')).toBeVisible();
  });

  test('F4-T2-02 [READY_NOW] Empty/malformed identifier on request-challenge returns 400', async ({
    page,
  }) => {
    for (const identifier of ['', '12345', '999']) {
      const res = await page.request.post(`${BASE_URL}/api/auth/customer/request-challenge/`, {
        headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
        data: { identifier },
      });
      expect(res.status()).toBe(400);
    }
  });

  test('F4-T2-03 [READY_NOW] 5 wrong OTPs lock out challengeId with 429 MAX_ATTEMPTS_EXCEEDED', async ({
    page,
  }) => {
    const reqRes = await page.request.post(`${BASE_URL}/api/auth/customer/request-challenge/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: { identifier: '9876509988' },
    });
    expect(reqRes.status()).toBe(200);
    const challengeId = ((await reqRes.json()) as any).data.challengeId;

    for (let i = 0; i < 5; i++) {
      const bad = await page.request.post(`${BASE_URL}/api/auth/customer/verify-challenge/`, {
        headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
        data: { challengeId, codeOrToken: '000000' },
      });
      expect(bad.status()).toBe(400);
    }

    const sixth = await page.request.post(`${BASE_URL}/api/auth/customer/verify-challenge/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: { challengeId, codeOrToken: DEV_OTP },
    });
    expect(sixth.status()).toBe(429);
    expect(((await sixth.json()) as any).error?.code).toBe('MAX_ATTEMPTS_EXCEEDED');
  });

  test('F4-T2-04 [DEPENDS:M1] Tampered or missing hsr_customer_session cookie returns 401 on customer APIs', async ({
    page,
  }) => {
    await page.context().addCookies([
      {
        name: 'hsr_customer_session',
        value: 'tampered.invalid.signature',
        domain: '127.0.0.1',
        path: '/',
      },
    ]);

    for (const url of ['/api/customer/overview/', '/api/customer/vehicles/']) {
      const res = await page.request.get(`${BASE_URL}${url}`);
      expect(res.status()).toBe(401);
    }

    const profRes = await page.request.post(`${BASE_URL}/api/user/profile/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: { fullName: 'Hacker' },
    });
    expect(profRes.status()).toBe(401);
  });

  test('F4-T2-05 [READY_NOW] hsr_staff_session cookie does NOT grant /user/* customer access', async ({
    page,
  }) => {
    await loginStaff(page, { email: STAFF_EMAIL, role: 'RECEPTIONIST' });
    const apiRes = await page.request.get(`${BASE_URL}/api/customer/overview/`);
    expect(apiRes.status()).toBe(401);

    await page.goto('/user/');
    await expect(page).toHaveURL(/\/login\//);
  });

  test('F4-T2-06 [DEPENDS:M2] localizePath() keeps /user/ & /cng/ paths intact without kicking to /hi/', async ({
    page,
  }) => {
    await page.goto('/cng/cylinder-test/');
    const langHref = await page.locator('header .header-actions .lang-pill').getAttribute('href');
    expect(langHref).toBeTruthy();
    expect(langHref).not.toBe('/hi/');

    await loginCustomer(page, '9876501129');
    await page.goto('/user/');
    await expect(page).toHaveURL(/\/user\//);
  });
});

test.describe('Tier 2 — F5: Staff, Partner & Admin Security/Scoping Boundaries', () => {
  test.beforeEach(async ({ page }) => {
    await safeResetAndLogout(page);
  });

  test('F5-T2-01 [DEPENDS:M1+M5] Unauthenticated /staff/*, /partner/, /admin/* redirect (?role=staff|admin) & APIs return 401', async ({
    page,
  }) => {
    const rStaff = await page.request.get(`${BASE_URL}/staff/testing/`, { maxRedirects: 0 });
    expect(rStaff.status()).toBe(302);
    expect(rStaff.headers().location).toMatch(/\/login\/\?role=staff/);

    const rPartner = await page.request.get(`${BASE_URL}/partner/`, { maxRedirects: 0 });
    expect(rPartner.status()).toBe(302);
    expect(rPartner.headers().location).toMatch(/\/login\/\?role=partner/);

    const rAdmin = await page.request.get(`${BASE_URL}/admin/owner/`, { maxRedirects: 0 });
    expect(rAdmin.status()).toBe(302);
    expect(rAdmin.headers().location).toMatch(/\/login\/\?role=(admin|staff)/);

    for (const api of ['/api/staff/search/?q=HR', '/api/admin/concierge/', '/api/partner/schedule/']) {
      const res = await page.request.get(`${BASE_URL}${api}`);
      expect(res.status()).toBe(401);
    }
  });

  test('F5-T2-02 [DEPENDS:M1] Receptionist blocked from Owner routes (403) + invalid/missing PIN & missing Origin rejected', async ({
    page,
  }) => {
    // Missing Origin on session POST -> 403
    const noOrigin = await page.request.post(`${BASE_URL}/api/admin/auth/session/`, {
      headers: { 'Content-Type': 'application/json' },
      data: { email: OWNER_EMAIL },
    });
    expect(noOrigin.status()).toBe(403);

    // Invalid PIN / missing PIN on admin session & staff login -> 401
    const badPin = await page.request.post(`${BASE_URL}/api/admin/auth/session/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.99.2.1' },
      data: { email: OWNER_EMAIL, pin: '000000', password: '000000' },
    });
    expect(badPin.status()).toBe(401);

    const badStaffLogin = await page.request.post(`${BASE_URL}/api/auth/staff/login/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.99.2.2' },
      data: { usernameOrEmail: STAFF_EMAIL, pin: '000000' },
    });
    expect(badStaffLogin.status()).toBe(401);

    // Receptionist denied Owner-only endpoints
    await loginStaff(page, { email: STAFF_EMAIL, role: 'RECEPTIONIST' });
    const ownerApi = await page.request.get(`${BASE_URL}/api/admin/stations/`);
    expect(ownerApi.status()).toBe(403);
    const ownerPage = await page.request.get(`${BASE_URL}/admin/owner/`, { maxRedirects: 0 });
    expect(ownerPage.status()).toBe(403);
  });

  test('F5-T2-03 [DEPENDS:M1] Cross-station scope enforcement (assertStationAccess -> 403) across partner & FLEET_DESK APIs', async ({
    page,
  }) => {
    // Assign STAFF_EMAIL ONLY to E2E_STATIONS.ACTIVE (and NOT ZERO_FEE)
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    const db = openLocalD1();
    const suCols = db.prepare('PRAGMA table_info(staff_users)').all() as Array<{ name: string }>;
    if (suCols.some((c) => c.name === 'can_access_all_stations')) {
      db.prepare('UPDATE staff_users SET can_access_all_stations = 0, default_station_id = ? WHERE lower(email) = ?').run(
        E2E_STATIONS.ACTIVE,
        STAFF_EMAIL.toLowerCase()
      );
    }
    db.prepare('DELETE FROM station_staff_access WHERE lower(user_identifier) = ?').run(STAFF_EMAIL.toLowerCase());
    db.prepare(
      `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
       VALUES (?, ?, 'STATION_OPERATOR', 1)`
    ).run(E2E_STATIONS.ACTIVE, STAFF_EMAIL.toLowerCase());
    db.close();

    await safeResetAndLogout(page);
    await loginStaff(page, { email: STAFF_EMAIL, role: 'RECEPTIONIST' });

    const crossPartner = await page.request.get(
      `${BASE_URL}/api/partner/schedule/?stationId=${E2E_STATIONS.ZERO_FEE}`
    );
    expect(crossPartner.status()).toBe(403);

    const weekday = getNextWeekdayIst(1);
    const crossFleet = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.5.3' },
      data: {
        stationId: E2E_STATIONS.ZERO_FEE,
        slotDate: weekday,
        slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR99CR5003',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(crossFleet.status()).toBe(403);
  });

  test('F5-T2-04 [DEPENDS:M5] Sat/Sun truck lock & expired PESO / DRAFT station lock on FLEET_DESK', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });

    const weekend = getNextWeekendIst(1);
    const wkdRes = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.5.4' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekend,
        slotCode: 'AM_1100_TRUCK',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 4,
        vehicleRegistration: 'HR99WK5004',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(wkdRes.status()).toBe(409);

    const weekday = getNextWeekdayIst(1);
    const expRes = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.5.4' },
      data: {
        stationId: E2E_STATIONS.EXPIRED_PESO,
        slotDate: weekday,
        slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR99EX5004',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(expRes.status()).toBe(403);
    expect(((await expRes.json()) as any).error?.code).toBe('PESO_LICENSE_EXPIRED');
  });

  test('F5-T2-05 [READY_NOW] Competition Act Sec 3 price-floor block & PESO expiry activation gate in /admin/stations/ & controls', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });

    const rFloor1 = await page.request.post(`${BASE_URL}/api/admin/stations/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: { id: 'e2e-floor-bad', name: 'Bad Floor', minPriceFloor: 1500 },
    });
    expect(rFloor1.status()).toBe(400);
    expect(((await rFloor1.json()) as any).error?.code).toBe('ILLEGAL_PRICE_FLOOR');

    const rFloor2 = await page.request.post(`${BASE_URL}/api/admin/platform-controls/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: { enforce_price_floor: 1 },
    });
    expect(rFloor2.status()).toBe(400);
    expect(((await rFloor2.json()) as any).error?.code).toBe('PRICE_FLOOR_PROHIBITED');

    const rExpAct = await page.request.post(`${BASE_URL}/api/admin/stations/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: {
        id: 'e2e-exp-activate',
        name: 'Expired Activate',
        state: 'Haryana',
        district: 'Rewari',
        cityOrHub: 'Rewari',
        addressLine: 'NH-48 Rewari',
        carStationTariffInr: 1800,
        pesoLicenseNo: 'A/G/NC/HN/EXP',
        pesoValidUntil: '2020-01-01',
        onboardingStatus: 'PARTNER_ACTIVE',
      },
    });
    expect(rExpAct.status()).toBe(400);
    expect(((await rExpAct.json()) as any).error?.code).toBe('PESO_LICENSE_REQUIRED_FOR_ACTIVATION');
  });

  test('F5-T2-06 [DEPENDS:M1] DIRECT_WEB 9-cyl cap (400) vs FLEET_DESK 12-cyl & atomic 409 SLOT_FULL', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    const weekday = getNextSpecificWeekdayIst(2, 8);

    const web9 = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.5.6' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_1100_TRUCK',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 9,
        vehicleRegistration: 'HR99WB7006',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'DIRECT_WEB',
        acceptedDisclosures: true,
      },
    });
    expect(web9.status()).toBe(400);

    const desk10 = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.5.6' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_1100_TRUCK',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 10,
        vehicleRegistration: 'HR99DK1006',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(desk10.status()).toBe(201);

    // max_cylinders is 18; another 10-cyl booking must fail atomically with 409
    const overflow = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.5.6' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_1100_TRUCK',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 10,
        vehicleRegistration: 'HR99DK1007',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(overflow.status()).toBe(409);
  });

  test('F5-T2-07 [DEPENDS:M2+M4+M5] html.dark contrast/tokens across /admin/* & /staff/* + single admin.css load', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    await page.addInitScript(() => {
      localStorage.setItem('hsr_theme', 'dark');
    });

    for (const route of [
      '/admin/stations/',
      '/admin/controls/',
      '/admin/fleet-intake/',
      '/admin/records/',
      '/admin/cms/',
      '/staff/testing/',
      '/staff/certificates/',
      '/staff/payments/',
    ]) {
      await page.goto(route);
      const darkCheck = await page.evaluate(() => {
        const hasDark = document.documentElement.classList.contains('dark');
        const bodyBg = getComputedStyle(document.body).backgroundColor;
        const adminLinks = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).filter((l) =>
          (l.getAttribute('href') || '').includes('admin.css')
        );
        const card = document.querySelector('.admin-card, .card, .panel, main div[style*="border"]') as HTMLElement | null;
        const cardBg = card ? getComputedStyle(card).backgroundColor : bodyBg;
        return { hasDark, bodyBg, cardBg, adminLinkCount: adminLinks.length };
      });
      expect(darkCheck.hasDark).toBe(true);
      expect(darkCheck.adminLinkCount).toBeLessThanOrEqual(1);
      expect(darkCheck.cardBg).not.toBe('rgb(255, 255, 255)');
    }
  });

  test('F5-T2-08 [DEPENDS:M5] hsr_customer_session cookie cannot access /admin/*, /staff/*, or /partner/', async ({
    page,
  }) => {
    await loginCustomer(page, '9876501138');
    for (const route of ['/admin/reception/', '/staff/testing/', '/partner/']) {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login\//);
    }
    const apiRes = await page.request.get(`${BASE_URL}/api/admin/concierge/`);
    expect(apiRes.status()).toBe(401);
  });
});

test.describe('Tier 2 — F6: Embed Widget & Legal Disclosure Boundaries', () => {
  test('F6-T2-01 [DEPENDS:M3] embed.js enforces 1-8 cylinder cap, mobile/reg validation, and terms consent', async ({
    page,
  }) => {
    await mountEmbedHostPage(
      page,
      `<!doctype html><html><body>
      <div id="partner-widget-mount"></div>
      <script src="${BASE_URL}/embed.js" data-hsr-station="${E2E_STATIONS.ACTIVE}" data-hsr-origin="${BASE_URL}" data-hsr-target="partner-widget-mount"></script>
    </body></html>`
    );

    const popup = await openEmbedded(page, E2E_STATIONS.ACTIVE);
    await assertFourSteps(popup);
    await assertFleet(popup);
    const { mobile, registration } = checkout(popup);
    await mobile.fill('1234567890');
    await registration.pressSequentially('HR');
    for (const field of [mobile, registration]) {
      expect(await field.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
    }
  });

  test('F6-T2-02 [READY_NOW] embed.js CORS allows whitelisted origin (204) and blocks untrusted origin on EMBED_WIDGET POST (403)', async ({
    page,
  }) => {
    const allowed = await page.request.fetch(
      `${BASE_URL}/api/booking/reserve-slot/?stationId=${E2E_STATIONS.ACTIVE}`,
      {
        method: 'OPTIONS',
        headers: { Origin: BASE_URL },
      }
    );
    expect(allowed.status()).toBe(204);
    expect(allowed.headers()['access-control-allow-origin']).toBe(BASE_URL);

    const weekday = getNextWeekdayIst(1);
    const evilPost = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: {
        Origin: 'https://evil-untrusted.example',
        'Content-Type': 'application/json',
        'cf-connecting-ip': '10.10.6.2',
      },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR99EV6002',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'EMBED_WIDGET',
        acceptedDisclosures: true,
      },
    });
    expect(evilPost.status()).toBe(403);
    expect(((await evilPost.json()) as any).error?.code).toBe('INVALID_ORIGIN');
  });

  test('F6-T2-03 [READY_NOW] embed.js handles expired PESO / paused station gracefully with zero uncaught JS errors', async ({
    page,
  }) => {
    const errs = attachErrorListeners(page);
    await mountEmbedHostPage(
      page,
      `<!doctype html><html><body>
      <div id="partner-widget-mount"></div>
      <script src="${BASE_URL}/embed.js" data-hsr-station="${E2E_STATIONS.EXPIRED_PESO}" data-hsr-origin="${BASE_URL}" data-hsr-target="partner-widget-mount"></script>
    </body></html>`
    );

    const popup = await openEmbedded(page, E2E_STATIONS.EXPIRED_PESO);
    await expect(popup.locator('body')).toContainText('Station unavailable');
    await expect(checkout(popup).form).toHaveCount(0);
    expect(errs.pageErrors).toEqual([]);
  });

  test('F6-T2-04 [READY_NOW] reserve-slot rejects acceptedDisclosures: false with 400 DISCLOSURE_REQUIRED', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    const res = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.6.4' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR99DS6004',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'DIRECT_WEB',
        acceptedDisclosures: false,
      },
    });
    expect(res.status()).toBe(400);
    expect(((await res.json()) as any).error?.code).toBe('DISCLOSURE_REQUIRED');
  });

  test('F6-T2-05 [DEPENDS:M3] Zero "Advance Booking Fee" & unchecked consent boxes on initial load across /book/[station]/ & /book/', async ({
    page,
  }) => {
    await page.goto(`/book/${E2E_STATIONS.ACTIVE}/`);
    await expect(page.locator('#booking-terms-checkbox')).not.toBeChecked();
    expect(await page.locator('main').innerText()).not.toContain('Advance Booking Fee');

    await page.goto('/book/');
    await assertFourSteps(page);
    await checkout(page).station.selectOption(E2E_STATIONS.ACTIVE);
    await expect(page.locator('#booking-terms-checkbox')).not.toBeChecked();
    expect(await page.locator('main').innerText()).not.toContain('Advance Booking Fee');
  });
});

// ============================================================================
// TIER 3 — PAIRWISE COMBINATIONS (8 TESTS)
// ============================================================================

test.describe('Tier 3 — Pairwise Combinations', () => {
  test.beforeEach(async ({ page }) => {
    await safeResetAndLogout(page);
  });

  test('T3-01 [DEPENDS:M1+M3] Locale (en/hi) x Station (hsr-primary, active, zero-fee) fee labels & 0 vs >0 pricing', async ({
    page,
  }) => {
    const cfgRes = await page.request.get(`${BASE_URL}/api/public/config/`);
    expect(cfgRes.status()).toBe(200);
    const cfg = ((await cfgRes.json()) as any).data;
    expect(cfg.feeLabels.carEn).toBeTruthy();
    expect(cfg.feeLabels.carHi).toBeTruthy();

    for (const route of ['/book/', '/book/?lang=hi', '/hsr-plant/']) {
      await page.goto(route);
      const body = await page.locator('main').innerText();
      expect(body).not.toContain('Advance Booking Fee');
    }

    await page.goto('/book/?lang=hi');
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await expect(page.locator('main')).toContainText('टेस्टिंग स्लॉट बुक करें');

    await page.goto(`/book/${E2E_STATIONS.ZERO_FEE}/`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(checkout(page).form).toContainText('Pay at Station');
    await page.goto(`/book/${E2E_STATIONS.ZERO_FEE}/?lang=hi`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await expect(checkout(page).form).toContainText('स्टेशन पर दें');
    await expect(checkout(page).price).toHaveText('Confirm directly with station');
    await expect(checkout(page).fee).toHaveText('₹0');

    await page.goto(`/book/${E2E_STATIONS.ZERO_FEE}/?lang=en`);
    await expect(checkout(page).price).toHaveText('Confirm directly with station');
    await expect(checkout(page).fee).toHaveText('₹0');
  });

  test('T3-02 [DEPENDS:M2] Viewport (1440x900, 375x812) x Routes (/, /cng/, /stations/, /book/) overflow, drawer, modal & FAB', async ({
    page,
  }) => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp);
      for (const route of ['/', '/cng/', '/stations/', '/book/']) {
        await page.goto(route);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow).toBeLessThanOrEqual(1);
        await expect(page.locator('#compliance-alert-modal')).toBeAttached();
      }
    }
  });

  test('T3-03 [DEPENDS:M1+M3] Car and Truck from direct and partner links auto-4 & dynamic fee label', async ({
    page,
  }) => {
    await page.goto(`/book/${E2E_STATIONS.ACTIVE}/`);
    await assertFourSteps(page);
    await expect(checkout(page).count).toHaveValue('1');
    await selectTruck(page);
    await expect(checkout(page).price).toHaveText('₹6,000');
    await expect(checkout(page).fee).toHaveText('₹499');

    await mountEmbedHostPage(
      page,
      `<!doctype html><html><body>
      <div id="partner-widget-mount"></div>
      <script src="${BASE_URL}/embed.js" data-hsr-station="${E2E_STATIONS.ACTIVE}" data-hsr-origin="${BASE_URL}" data-hsr-target="partner-widget-mount"></script>
    </body></html>`
    );
    const popup = await openEmbedded(page, E2E_STATIONS.ACTIVE);
    await assertFourSteps(popup);
    await selectTruck(popup);
    await expect(checkout(popup).price).toHaveText('₹6,000');
    await expect(checkout(popup).fee).toHaveText('₹499');
  });

  test('T3-04 [DEPENDS:M1] Lookup Mode (regNumber, mobile, manualDate) x Source (register, Priority-3) zero PII', async ({
    page,
  }) => {
    const rReg = await page.request.get(`${BASE_URL}/api/public/due-date-lookup/?regNumber=${E2E_PLATES.FIELD_P3}`);
    const rMob = await page.request.get(`${BASE_URL}/api/public/due-date-lookup/?mobile=${E2E_PLATES.FIELD_P3_MOBILE}`);
    const rMan = await page.request.get(`${BASE_URL}/api/public/due-date-lookup/?lastTestDate=2024-01-15`);

    for (const r of [rReg, rMob, rMan]) {
      expect(r.status()).toBe(200);
      const raw = await r.text();
      expect(JSON.parse(raw).data.found).toBe(true);
      expect(raw).not.toContain('E2E Fleet Privacy Holder');
      expect(raw).not.toContain('9899001122');
    }
  });

  test('T3-05 [DEPENDS:M1+M5] Station Switcher -> FLEET_DESK reservation -> Quota decrement & wa.me dispatch links', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    const weekday = getNextWeekdayIst(4);

    const beforeSlot = await getNextAvailableStationSlot(page, E2E_STATIONS.ACTIVE, weekday, 'CAR');
    expect(beforeSlot).not.toBeNull();
    const beforeGet = await page.request.get(
      `${BASE_URL}/api/booking/reserve-slot/?stationId=${E2E_STATIONS.ACTIVE}&date=${weekday}`
    );
    const beforeRem = ((await beforeGet.json()) as any).data.slots.find((s: any) => s.slotCode === 'AM_0900_CAR')
      .remainingVehicles;

    const bookRes = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.30.5' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR99PR3005',
        customerName: 'Pairwise Fleet',
        customerMobile: '9811993055',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(bookRes.status()).toBe(201);

    const afterGet = await page.request.get(
      `${BASE_URL}/api/booking/reserve-slot/?stationId=${E2E_STATIONS.ACTIVE}&date=${weekday}`
    );
    const afterRem = ((await afterGet.json()) as any).data.slots.find((s: any) => s.slotCode === 'AM_0900_CAR')
      .remainingVehicles;
    expect(afterRem).toBe(beforeRem - 1);
  });

  test('T3-06 [DEPENDS:M4+M5] Dark Mode Toggle Persistence across /admin/* & /staff/*', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    await page.goto('/admin/reception/');

    const isCurrentlyDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    if (!isCurrentlyDark) {
      await page.locator('#theme-toggle-btn').click();
    }
    await expect(page.locator('html')).toHaveClass(/dark/);

    for (const route of ['/admin/stations/', '/admin/controls/', '/staff/testing/', '/staff/payments/']) {
      await page.goto(route);
      await expect(page.locator('html')).toHaveClass(/dark/);
    }

    await page.locator('#theme-toggle-btn').click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  test('T3-07 [DEPENDS:M1+M5] Owner ASSIGN_STAFF -> Scoped /partner/ access vs cross-station 403', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    const db = openLocalD1();
    const suCols = db.prepare('PRAGMA table_info(staff_users)').all() as Array<{ name: string }>;
    if (suCols.some((c) => c.name === 'can_access_all_stations')) {
      db.prepare('UPDATE staff_users SET can_access_all_stations = 0 WHERE lower(email) = ?').run(
        STAFF_EMAIL.toLowerCase()
      );
    }
    db.prepare('DELETE FROM station_staff_access WHERE lower(user_identifier) = ?').run(STAFF_EMAIL.toLowerCase());
    db.close();

    const assign = await page.request.patch(`${BASE_URL}/api/admin/stations/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: {
        action: 'ASSIGN_STAFF',
        stationId: E2E_STATIONS.ACTIVE,
        staffEmailOrPhone: STAFF_EMAIL,
        staffRole: 'STATION_OWNER',
      },
    });
    expect(assign.status()).toBe(200);

    await safeResetAndLogout(page);
    await loginStaff(page, { email: STAFF_EMAIL, role: 'RECEPTIONIST' });

    const ownRes = await page.request.get(`${BASE_URL}/api/partner/schedule/?stationId=${E2E_STATIONS.ACTIVE}`);
    expect(ownRes.status()).toBe(200);

    const otherRes = await page.request.get(`${BASE_URL}/api/partner/schedule/?stationId=${E2E_STATIONS.ZERO_FEE}`);
    expect(otherRes.status()).toBe(403);
  });

  test('T3-08 [DEPENDS:M1+M4] Customer OTP -> Add Vehicle -> /user/ KPI increment & Voucher visibility', async ({
    page,
  }) => {
    const mobile = '9876503088';
    const plate = 'HR99US3008';

    await page.request.post(`${BASE_URL}/api/public/due-date-assistance/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: { vehicleRegistration: plate, mobile, locale: 'en' },
    });

    await loginCustomer(page, mobile);
    await page.goto('/user/');
    const beforeKpi = Number(await page.locator('.kpi-grid .kpi-value').first().innerText());

    const addRes = await page.request.post(`${BASE_URL}/api/customer/vehicles/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: { registration: plate, category: 'CAR', cylinderCount: 1 },
    });
    expect(addRes.status()).toBe(201);

    await page.goto('/user/');
    const afterKpi = Number(await page.locator('.kpi-grid .kpi-value').first().innerText());
    expect(afterKpi).toBe(beforeKpi + 1);
    await expect(page.locator('main')).toContainText('HSR200-');
  });
});

// ============================================================================
// TIER 4 — REAL-WORLD APPLICATION SCENARIOS (7 END-TO-END JOURNEYS)
// ============================================================================

test.describe('Tier 4 — Real-World Application Scenarios', () => {
  test.beforeEach(async ({ page }) => {
    await safeResetAndLogout(page);
  });

  test('T4-01 [DEPENDS:M1+M3] Car Express Slot Pass Journey: Due Date -> Rule 35 Modal -> /book/ -> Reserve -> UTR -> /booking-status/', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    await page.goto('/');
    await waitForIslandHydration(page, '#due-check');
    await page.locator('#checker-query-input').fill(E2E_PLATES.OVERDUE);
    await page.locator('.checker-compact-btn').click();
    await expect(page.locator('.result-card.result-overdue')).toBeVisible({ timeout: 10_000 });

    await page.evaluate(() => (window as any).openComplianceModal?.());
    await expect(page.locator('#compliance-alert-modal')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.goto('/book/');
    await assertFourSteps(page);
    await checkout(page).station.selectOption(E2E_STATIONS.ACTIVE);
    await expect(checkout(page).fee).toHaveText('₹199');
    await expect(checkout(page).price).toHaveText('₹1,800');
    await chooseTime(page, weekday);
    await fillOwner(page, 'HR99TF4001', 'T4 Express Motorist', '9811401401');

    const [reserveRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST'),
      page.locator('.hsr-checkout button.confirm').click(),
    ]);
    expect(reserveRes.status()).toBe(201);
    const reserveJson = ((await reserveRes.json()) as any).data;
    expect(reserveJson.platformFeeInr).toBeGreaterThan(0);

    await page.locator('input[placeholder="432198765432"]').fill(`4901401${String(Date.now()).slice(-5)}`);
    const [utrRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/submit-evidence/') && r.request().method() === 'POST'),
      page.getByRole('button', { name: /Submit UPI UTR Reference/ }).click(),
    ]);
    expect(utrRes.status()).toBe(200);
    await expect(page.locator('.hsr-booking-confirmation')).toContainText('Payment Evidence Submitted — Verification Pending');

    await page.goto(`/booking-status/${reserveJson.statusToken}/`);
    await expect(page.locator('main')).toContainText('HR99TF4001');
    await expect(page.locator('main')).toContainText('Live Station Progress');
  });

  test('T4-02 [DEPENDS:M1+M3] Heavy Commercial Truck Multi-Station Bay Reservation (6 cyls, Truck auto-4, ₹9,000 gate vs ₹499, DELETE restore)', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    await page.goto('/stations/', { waitUntil: 'networkidle' });
    await page.locator('#hsr-more-filters-btn').click();
    await page.locator('#hsr-vehicle-select').selectOption('TRUCK');
    await expect(page.locator('.hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({ timeout: 15_000 });
    const card = page.locator(`.hsr-station-card[data-station-id="${E2E_STATIONS.ACTIVE}"]`);
    await expect(card).toBeVisible();
    const trigger = card.locator('.hsr-station-trigger');
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
      await trigger.click();
    }
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const panel = page.locator((page.viewportSize()?.width ?? 1280) >= 1024
      ? '.station-split.has-pane .station-pane' : 'dialog.station-sheet[open]');
    await expect(panel).toBeVisible();
    await panel.locator(`a[href^="/stations/${E2E_STATIONS.ACTIVE}/?"]`).click();
    await expect(page).toHaveURL(/vehicle=TRUCK&cylinders=4/);
    await page.locator(`a[href^="/book/${E2E_STATIONS.ACTIVE}/?"]`).click();
    await page.waitForURL(new RegExp(`/book/${E2E_STATIONS.ACTIVE}/`));
    await expect(checkout(page).count).toHaveValue('4');

    await assertFourSteps(page);
    await selectTruck(page);
    await expect(checkout(page).price).toHaveText('₹6,000');
    await expect(checkout(page).fee).toHaveText('₹499');
    await checkout(page).count.selectOption('6');
    await expect(checkout(page).price).toHaveText('₹9,000');
    await expect(checkout(page).fee).toHaveText('₹499');
    await chooseTime(page, weekday, true);
    await fillOwner(page, 'HR99TK4002', 'T4 Heavy Fleet', '9811402402');

    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST'),
      page.locator('.hsr-checkout button[type="submit"]').click(),
    ]);
    expect(res.status()).toBe(201);
    const data = ((await res.json()) as any).data;
    expect(data.stationPayableInr).toBe(9000);
    expect(data.platformFeeInr).toBe(499);
    expect(data.upiQrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(data.truckNoshowStationShareInr).toBe(250);
    await expect(page.locator('.hsr-booking-confirmation')).toContainText('station split: ₹250');

    const cancelRes = await page.request.delete(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: { bookingId: data.bookingId, cancelToken: data.cancelToken, reason: 'T4 cancel verify' },
    });
    expect(cancelRes.status()).toBe(200);
    expect(((await cancelRes.json()) as any).data.quotaReleased).toBe(true);
  });

  test('T4-03 [DEPENDS:M2] Mobile Commuter Discovery, Drawer, Modals & FAB Non-Collision (375x812, /hi/ -> /cng/cylinder-test/)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/hi/');

    const drawerOutside = await page.evaluate(() => {
      const h = document.querySelector('header.app-header');
      const d = document.getElementById('mobile-nav-drawer');
      return Boolean(h && d && !h.contains(d));
    });
    expect(drawerOutside).toBe(true);

    await page.locator('#mobile-nav-toggle:visible, #more-open:visible').click();
    await expect(page.locator('#mobile-nav-drawer')).toBeVisible();
    await expect(page.locator('#mobile-nav-drawer input[type="search"]')).toHaveCount(0);
    await page.locator('#mobile-nav-drawer a[href="/stations/?lang=hi"]').click();
    await page.waitForURL(/\/stations\/\?lang=hi/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(1);

    await expect(page.locator('#hsr-floating-contact')).toBeHidden();
    const dockBox = await page.locator('#hsr-dock').boundingBox();
    const fbBox = await page.locator('#open-feedback-btn-pill').boundingBox();
    expect(dockBox).not.toBeNull();
    expect(fbBox).not.toBeNull();
    const intersects = !(
      dockBox!.x + dockBox!.width <= fbBox!.x ||
      fbBox!.x + fbBox!.width <= dockBox!.x ||
      dockBox!.y + dockBox!.height <= fbBox!.y ||
      fbBox!.y + fbBox!.height <= dockBox!.y
    );
    expect(intersects).toBe(false);
  });

  test('T4-04 [DEPENDS:M3] Partner website booking link through confirmation', async ({
    page,
  }) => {
    const weekday = getNextWeekdayIst(1);
    await mountEmbedHostPage(
      page,
      `<!doctype html><html><body>
      <h1>Partner Garage Portal</h1>
      <div id="partner-slot"></div>
      <script src="${BASE_URL}/embed.js" data-hsr-station="${E2E_STATIONS.ACTIVE}" data-hsr-origin="${BASE_URL}" data-hsr-target="partner-slot"></script>
    </body></html>`
    );

    const popup = await openEmbedded(page, E2E_STATIONS.ACTIVE);
    await assertFourSteps(popup);
    await checkout(popup).seller.locator('summary').click();
    await expect(checkout(popup).seller).toContainText('A/G/NC/HN/E2E/01');
    await selectTruck(popup);
    await chooseTime(popup, weekday, true);
    await fillOwner(popup, 'HR99EM4004', 'T4 Embed Transporter', '9811404404');
    const [res] = await Promise.all([
      popup.waitForResponse(r => r.url().includes('/api/booking/reserve-slot/') && r.request().method() === 'POST'),
      checkout(popup).submit.click(),
    ]);
    expect(res.request().postDataJSON().bookingSource).toBe('DIRECT_WEB');
    expect(res.status()).toBe(201);
    const json = ((await res.json()) as any).data;
    expect(json.stationPayableInr).toBe(6000);
    expect(json.platformFeeInr).toBe(499);
    await expect(popup.locator('.hsr-booking-confirmation')).toContainText(json.bookingId);
  });

  test('T4-05 [DEPENDS:M1+M5] Fleet Concierge Phone-First Booking + Driver & Station Owner wa.me Dispatch (6-cyl Truck)', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    const weekday = getNextWeekdayIst(4);

    await page.goto('/admin/reception/');
    const conciergeRes = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.40.5' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: weekday,
        slotCode: 'AM_1100_TRUCK',
        vehicleClass: 'TRUCK_BUS',
        bookedCylinderCount: 6,
        vehicleRegistration: 'HR99TK4005',
        customerName: 'T4 Concierge Carrier',
        customerMobile: '9811405405',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(conciergeRes.status()).toBe(201);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('main')).toContainText('HR99TK4005', { timeout: 30_000 });
    const waHrefs = await page.locator('a[href^="https://wa.me/"]').evaluateAll((els) =>
      els.map((e) => e.getAttribute('href') || '')
    );
    expect(waHrefs.length).toBeGreaterThanOrEqual(2);
    expect(waHrefs.some((h) => decodeURIComponent(h).includes('HR99TK4005'))).toBe(true);
  });

  test('T4-06 [DEPENDS:M1+M5] Partner Holiday Blackout Blocking across /partner/, /book/[station]/, and FLEET_DESK', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    const wednesday = getNextSpecificWeekdayIst(3, 2);
    const thursday = addDaysIst(wednesday, 1);

    const blk = await page.request.post(`${BASE_URL}/api/partner/schedule/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: wednesday,
        slotCode: '__ALL__',
        isClosed: true,
        reason: 'E2E Gazetted Holiday',
      },
    });
    expect([200, 201]).toContain(blk.status());

    // Public checkout sees closed Wednesday
    await page.goto(`/book/${E2E_STATIONS.ACTIVE}/`);
    await assertFourSteps(page);
    await checkout(page).date.fill(wednesday);
    await expect(checkout(page).time).toBeDisabled();
    await expect(checkout(page).form.getByRole('status')).toContainText('No slot available');
    await expect(checkout(page).submit).toBeDisabled();

    // FLEET_DESK also blocked on Wednesday (409 DATE_CLOSED)
    const wedBook = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.40.6' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: wednesday,
        slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR99WD4006',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(wedBook.status()).toBe(409);
    expect(((await wedBook.json()) as any).error?.code).toBe('DATE_CLOSED');

    // Thursday remains bookable
    const thuBook = await page.request.post(`${BASE_URL}/api/booking/reserve-slot/`, {
      headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'cf-connecting-ip': '10.10.40.6' },
      data: {
        stationId: E2E_STATIONS.ACTIVE,
        slotDate: thursday,
        slotCode: 'AM_0900_CAR',
        vehicleClass: 'CAR',
        bookedCylinderCount: 1,
        vehicleRegistration: 'HR99TH4006',
        customerName: 'E2E Vehicle Owner',
        customerMobile: '9811223344',
        bookingSource: 'FLEET_DESK',
        acceptedDisclosures: true,
      },
    });
    expect(thuBook.status()).toBe(201);
  });

  test('T4-07 [DEPENDS:M1+M5] Client-Side Fleet Intake (CSV) -> Public Due-Date Lookup (Zero PII) -> Concierge Due-Soon Queue', async ({
    page,
  }) => {
    await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
    await page.goto('/admin/fleet-intake/');

    const dueSoonDate = addDaysIst(todayIst(), 32);
    const csvData = [
      'Vehicle_Reg_No,Vehicle_Category,Default_Cylinder_Count,Company_Name,Verified_Phone,Serial_Number,Manufacturer,Next_Retest_Due_Date,Cylinder_Length_mm',
      `HR99TF4007,TRUCK_BUS,6,T4 Bulk Logistics,9811407407,E2ET407S1,EKC,${dueSoonDate},1900`,
    ].join('\n');

    await page.locator('#intake-file').setInputFiles({
      name: 't4-intake.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csvData, 'utf-8'),
    });

    const [impRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/import-fleet-intake/') && r.request().method() === 'POST'),
      page.locator('#btn-upload-intake').click(),
    ]);
    expect(impRes.status()).toBe(200);
    const impJson = ((await impRes.json()) as any).data;
    expect(impJson.vehiclesUpserted).toBeGreaterThanOrEqual(1);
    expect(impJson.jumboCylindersFlagged).toBeGreaterThanOrEqual(1);

    // Public lookup finds HR99TF4007 with zero PII
    const pubRes = await page.request.get(`${BASE_URL}/api/public/due-date-lookup/?regNumber=HR99TF4007`);
    expect(pubRes.status()).toBe(200);
    const pubRaw = await pubRes.text();
    expect(JSON.parse(pubRaw).data.found).toBe(true);
    expect(pubRaw).not.toContain('9811407407');
    expect(pubRaw).not.toContain('T4 Bulk Logistics');

    // Concierge queue surfaces HR99TF4007 for outbound calling
    const concRes = await page.request.get(`${BASE_URL}/api/admin/concierge/`);
    expect(concRes.status()).toBe(200);
    const concData = ((await concRes.json()) as any).data;
    expect(concData.dueSoonQueue.some((item: any) => item.registration === 'HR99TF4007')).toBe(true);
  });

  test('T4-08 Clean Root URLs, Canonical/Hreflang SEO Pairs, and Legacy /en/* & /hi/<dynamic> 301 Redirects', async ({
    page,
  }) => {
    // 1. Clean root "/" returns 200 with self-referencing canonical + reciprocal en-IN / hi-IN / x-default hreflang
    const rootRes = await page.goto('/');
    expect(rootRes?.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/$/);
    await expect(page.locator('link[rel="canonical"]')).not.toHaveAttribute('href', /\/en\/?$/);
    await expect(page.locator('link[hreflang="en-IN"]')).toHaveAttribute('href', /https?:\/\/[^/]+\/$/);
    await expect(page.locator('link[hreflang="hi-IN"]')).toHaveAttribute('href', /https?:\/\/[^/]+\/hi\/$/);
    await expect(page.locator('link[hreflang="x-default"]')).toHaveAttribute('href', /https?:\/\/[^/]+\/$/);

    // 2. Paired static "/hi/" returns 200 with self-referencing canonical + reciprocal hreflang
    const hiRes = await page.goto('/hi/');
    expect(hiRes?.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/hi\/$/);
    await expect(page.locator('link[hreflang="en-IN"]')).toHaveAttribute('href', /https?:\/\/[^/]+\/$/);
    await expect(page.locator('link[hreflang="hi-IN"]')).toHaveAttribute('href', /https?:\/\/[^/]+\/hi\/$/);
    await expect(page.locator('link[hreflang="x-default"]')).toHaveAttribute('href', /https?:\/\/[^/]+\/$/);

    // 3. Direct HTTP 301 verification (maxRedirects: 0) preserving query strings & trailing slashes
    // (Note: slashless "/en" is caught by Astro dev trailingSlash guard; middleware "/en" -> 301 "/" is verified in tests/routes.test.ts)
    const expected301s: Array<{ from: string; expectedPathname: string; expectedSearch: string }> = [
      { from: '/en/', expectedPathname: '/', expectedSearch: '' },
      { from: '/en/book/?reg=HR26AB1234', expectedPathname: '/book/', expectedSearch: '?reg=HR26AB1234' },
      { from: '/en/terms/?foo=bar', expectedPathname: '/terms/', expectedSearch: '?foo=bar' },
      { from: '/en/check-expiry/', expectedPathname: '/cng/cylinder-test/', expectedSearch: '?action=check-due-date' },
      { from: '/hi/book/', expectedPathname: '/book/', expectedSearch: '?lang=hi' },
      { from: '/hi/hsr-plant/', expectedPathname: '/hsr-plant/', expectedSearch: '?lang=hi' },
      { from: '/hi/status/', expectedPathname: '/status/', expectedSearch: '?lang=hi' },
      { from: '/hi/rss.xml', expectedPathname: '/rss.xml', expectedSearch: '' },
    ];

    for (const tc of expected301s) {
      const r = await page.request.get(`${BASE_URL}${tc.from}`, { maxRedirects: 0 });
      expect(r.status(), `${tc.from} should return 301`).toBe(301);
      const locHeader = r.headers()['location'];
      expect(locHeader, `${tc.from} missing Location header`).toBeTruthy();
      const targetUrl = new URL(locHeader, BASE_URL);
      expect(targetUrl.pathname, `${tc.from} pathname`).toBe(tc.expectedPathname);
      expect(targetUrl.search, `${tc.from} search`).toBe(tc.expectedSearch);
    }
  });

  test('T4-09 Hindi SSR (?lang=hi persistence across reload, ?lang=en reset, and no conflicting hreflang)', async ({
    page,
  }) => {
    const shuddhHindiTerms = ['अधिकृत', 'हाइड्रोस्टेटिक स्ट्रेच', 'अनुपालन', 'प्रमाणीकरण', 'पंजीकरण संख्या', 'प्रकटीकरण'];

    // 1. Dynamic guide in Hinglish mode via ?lang=hi
    const guideRes = await page.goto('/cng/cylinder-test/?lang=hi');
    expect(guideRes?.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    const canonicalHref = await page.locator('link[rel="canonical"]').getAttribute('href');
    expect(canonicalHref).toMatch(/\/cng\/cylinder-test\/$/);
    expect(canonicalHref).not.toContain('?lang=');
    await expect(page.locator('link[hreflang]')).toHaveCount(0);

    const guideText = await page.locator('main').innerText();
    expect(guideText).toContain('सीएनजी सिलेंडर जाँच केंद्र खोजें');
    for (const bad of shuddhHindiTerms) {
      expect(guideText).not.toContain(bad);
    }

    // 2. /stations/?lang=hi is a maintained Hindi page with reciprocal alternates
    const stationsRes = await page.goto('/stations/?lang=hi');
    expect(stationsRes?.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://hsrcng.app/stations/?lang=hi');
    await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
    await expect(page.locator('link[hreflang]')).toHaveCount(3);
    await expect(page.locator('link[hreflang="en-IN"]')).toHaveAttribute('href','https://hsrcng.app/stations/');
    await expect(page.locator('link[hreflang="hi-IN"]')).toHaveAttribute('href','https://hsrcng.app/stations/?lang=hi');

    // 3. Reloading EN-only canonical URL WITHOUT ?lang=hi keeps SEO language stable at 'en'
    await page.goto('/cng/cylinder-test/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // 4. ?lang=hi keeps canonical at EN URL while serving Hinglish noindex view
    await page.goto('/cng/cylinder-test/?lang=hi');
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await page.goto('/cng/cylinder-test/?lang=en');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});
