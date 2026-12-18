import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';
import {
  BASE_URL,
  E2E_STATIONS,
  loginCustomer,
  loginStaff,
  openLocalD1,
  seedMarketplaceFixtures,
  STAFF_EMAIL,
} from './helpers/marketplace-e2e';

const VERIFY_DIR = path.resolve(process.cwd(), 'test-results/phase2b-verify');

const VIEWPORTS = [
  { name: '360x800', width: 360, height: 800 },
  { name: '390x844', width: 390, height: 844 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
] as const;

async function assertZeroOverflowAndHeaderFit(page: Page, routeLabel: string, width: number) {
  const metrics = await page.evaluate(() => {
    const sw = document.documentElement.scrollWidth;
    const iw = window.innerWidth;
    const clipped: string[] = [];
    const headerEls = document.querySelectorAll(
      'header a, header button, .top-command-bar a, .top-command-bar button, .site-header a, .site-header button'
    );
    headerEls.forEach((el) => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      if (r.right > iw + 2 || r.left < -2) {
        clipped.push(`${el.tagName}.${el.className}(${Math.round(r.left)}..${Math.round(r.right)} vs ${iw})`);
      }
    });
    const smallInputs: string[] = [];
    if (iw < 768) {
      document
        .querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="file"]), select, textarea')
        .forEach((inp) => {
          const st = window.getComputedStyle(inp);
          if (st.display === 'none' || st.visibility === 'hidden') return;
          const r = inp.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return;
          const fsVal = parseFloat(st.fontSize);
          if (fsVal < 15.9) {
            smallInputs.push(`${inp.id || inp.tagName}:${fsVal}px`);
          }
        });
    }
    return { sw, iw, clipped, smallInputs };
  });

  expect(metrics.sw, `${routeLabel} @ ${width}px has horizontal overflow (${metrics.sw} > ${metrics.iw})`).toBeLessThanOrEqual(
    metrics.iw + 1
  );
  expect(metrics.clipped, `${routeLabel} @ ${width}px clipped header controls`).toEqual([]);
  expect(metrics.smallInputs, `${routeLabel} @ ${width}px inputs <16px`).toEqual([]);
}

test.describe('Phase 2B-2 Multi-Viewport Layout Audit, Search, Pricing & Privacy Gate', () => {
  test.beforeAll(async () => {
    seedMarketplaceFixtures();
    await fs.mkdir(VERIFY_DIR, { recursive: true });
  });

  test('audits public routes (/, /stations/, /pricing/, /book/) across all 4 viewports + EN/HI/Dark + screenshots', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const guard = attachStrictRuntimeGuard(page);

    for (const route of ['/', '/stations/', '/pricing/', '/book/']) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      if (route === '/' || route === '/stations/') {
        await expect(page.locator('.hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({ timeout: 15_000 });
      }
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(80);
        await assertZeroOverflowAndHeaderFit(page, route, vp.width);

        if (route === '/') {
          await page.screenshot({ path: path.join(VERIFY_DIR, `after-home-${vp.width}.png`), fullPage: false });
        } else if (route === '/stations/' && (vp.width === 360 || vp.width === 1440)) {
          await page.screenshot({ path: path.join(VERIFY_DIR, `after-stations-${vp.width}.png`), fullPage: false });
        } else if (route === '/pricing/' && (vp.width === 360 || vp.width === 1440)) {
          await page.screenshot({ path: path.join(VERIFY_DIR, `after-pricing-${vp.width}.png`), fullPage: false });
        }
      }
    }

    // Hero CTA hierarchy & zero phone/WA buttons in Hero + equal row heights at 1440x900
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.hsr-finder-wrap[data-hydrated="true"]')).toBeVisible({ timeout: 15_000 });

    const hero = page.locator('#hero');
    await expect(hero.locator('h1')).toHaveText('CNG Cylinder Hydrotesting');
    await expect(page.locator('.search-dock button[type=submit]')).toHaveText('Find centres');
    await expect(page.locator('.hsr-station-card button.hsr-btn-book').first()).toHaveText('Book Slot');
    await expect(page.locator('a[href="/pricing/"]:visible').first()).toBeVisible();
    await expect(hero.locator('a[href^="tel:"]')).toHaveCount(0);
    await expect(hero.locator('a[href*="wa.me"]')).toHaveCount(0);
    await expect(page.locator('.mobile-topbar-search-row')).toHaveCount(0);
    await expect(page.locator('.finder-count input[type=checkbox]')).toHaveCount(1);

    // Equal desktop card row height check (<= 2px variance within same row)
    const rowDiffs = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.hsr-station-card')).map((el) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), height: r.height, text: (el.textContent || '').trim() };
      });
      const diffs: number[] = [];
      for (let i = 0; i < cards.length; i++) {
        for (let j = i + 1; j < cards.length; j++) {
          if (Math.abs(cards[i].top - cards[j].top) <= 4) {
            diffs.push(Math.abs(cards[i].height - cards[j].height));
          }
        }
      }
      const doubleConfirm = cards.filter((c) => (c.text.match(/Confirm on Call/gi) || []).length > 1);
      return { maxDiff: diffs.length ? Math.max(...diffs) : 0, doubleConfirmCount: doubleConfirm.length };
    });
    expect(rowDiffs.maxDiff).toBeLessThanOrEqual(2);
    expect(rowDiffs.doubleConfirmCount).toBe(0);

    // FloatingWhatsApp auto-hides cleanly when Details drawer opens
    await page.locator('.hsr-station-trigger').first().scrollIntoViewIfNeeded();
    await page.locator('.hsr-station-trigger').first().click();
    await expect(page.locator('#hsr-station-detail-drawer')).toBeVisible();
    await expect(page.locator('.hsr-floating-contact')).toHaveClass(/is-auto-hidden/);
    await page.locator('.hsr-drawer-close').click();
    await expect(page.locator('#hsr-station-detail-drawer')).toBeHidden();

    // Hindi (/hi/) and Dark mode layout parity
    await page.goto('/hi/', { waitUntil: 'domcontentloaded' });
    await assertZeroOverflowAndHeaderFit(page, '/hi/', 1440);
    await page.evaluate(() => {
      localStorage.setItem('hsr_theme', 'dark');
      document.documentElement.classList.add('dark');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await page.goto('/pricing/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveClass(/dark/);
    await assertZeroOverflowAndHeaderFit(page, '/pricing/ [dark]', 1440);
    await page.evaluate(() => {
      localStorage.removeItem('hsr_theme');
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
    });

    // Accessibility audit on key public pages
    for (const url of ['/', '/stations/', '/pricing/', '/book/']) {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      const axeRes = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      const severe = axeRes.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
      expect(severe, `Axe violations on ${url}: ${JSON.stringify(severe)}`).toEqual([]);
    }

    guard.assertClean();
  });

  test('verifies /pricing/ 360px 5-col table, ON_REQUEST zero-leak & non-₹0 sorting, and global search aliases', async ({
    page,
  }) => {
    const guard = attachStrictRuntimeGuard(page);
    const db = openLocalD1();
    try {
      db.prepare(`UPDATE stations SET car_base_inr = 1919, car_exact_total_inr = 1919 WHERE id = ?`).run(
        E2E_STATIONS.ZERO_FEE
      );
    } finally {
      db.close();
    }

    try {
      // 360px mobile 5-column zero-overflow check + ON_REQUEST private value zero-leak
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto('/pricing/', { waitUntil: 'networkidle' });
      await assertZeroOverflowAndHeaderFit(page, '/pricing/', 360);

      const visibleHeaders360 = await page.locator('#pricing-comparison-table thead th:visible').count();
      expect(visibleHeaders360).toBe(5);
      const pricingHtml = await page.content();
      expect(pricingHtml).not.toContain('1919');
      expect(pricingHtml).not.toContain('1,919');
      expect(pricingHtml).not.toContain('hsr-primary');

      // 1440px sorting keeps ON_REQUEST AFTER priced stations + Contact modal works
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/pricing/', { waitUntil: 'networkidle' });
      const visibleHeaders1440 = await page.locator('#pricing-comparison-table thead th:visible').count();
      expect(visibleHeaders1440).toBe(6);

      await page.locator('#pricing-sort-select').selectOption('low');
      const sortedCheck = await page.evaluate((zfId) => {
        const rows = Array.from(document.querySelectorAll('#pricing-comparison-table tr.pricing-station-row:not([hidden])'));
        const firstText = rows[0]?.textContent || '';
        const zfIdx = rows.findIndex((r) => r.getAttribute('data-station-id') === zfId);
        return { firstText, zfIdx, total: rows.length };
      }, E2E_STATIONS.ZERO_FEE);
      expect(sortedCheck.firstText).toContain('₹');
      expect(sortedCheck.zfIdx).toBeGreaterThan(0);

      await page.locator('.pricing-contact-btn:visible').first().click();
      const pricingDlg = page.locator('#pricing-contact-dialog[open]');
      await expect(pricingDlg).toBeVisible();
      const dlgInnerScroll = await pricingDlg.evaluate((el) => el.scrollHeight > el.clientHeight + 2);
      expect(dlgInnerScroll).toBe(false);
      await page.locator('#pc-close').click();
      await expect(page.locator('#pricing-contact-dialog')).toBeHidden();

      // Content-page global search popover (rew/req/gurgoan + flex rows) + clean mobile drawer
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/about/', { waitUntil: 'networkidle' });
      await page.locator('#mobile-nav-toggle:visible, #more-open:visible').click();
      await expect(page.locator('#mobile-nav-drawer')).toBeVisible();
      await expect(page.locator('#mobile-nav-drawer input[type="search"]')).toHaveCount(0);
      await expect(page.locator('#mobile-nav-drawer')).not.toContainText('5-Step Hydrotesting');
      await page.locator('#mobile-nav-close').click();

      await page.locator('#more-open').click();
      await page.locator('#more-search').click();
      const hdrInput = page.locator('#header-search-input');
      await expect(hdrInput).toBeVisible();

      for (const query of ['rew', 'req', 'gurgoan']) {
        await hdrInput.fill(query);
        const firstHit = page.locator('#header-search-results .header-search-item').first();
        await expect(firstHit, `Expected search hit for "${query}"`).toBeVisible();
        const displayMode = await firstHit.evaluate((el) => getComputedStyle(el).display);
        expect(displayMode).toBe('flex');
      }

      // Check sitemap excludes e2e-* fixtures without TEST_MODE=1
      const smRes = await page.request.get(`${BASE_URL}/sitemap.xml`);
      expect(smRes.status()).toBe(200);
      const smText = await smRes.text();
      expect(smText).not.toContain('e2e-partner-active');
      expect(smText).not.toContain('/hsr-primary/');
    } finally {
      const cleanupDb = openLocalD1();
      try {
        cleanupDb.prepare(`UPDATE stations SET car_base_inr = NULL, car_exact_total_inr = NULL WHERE id = ?`).run(
          E2E_STATIONS.ZERO_FEE
        );
      } finally {
        cleanupDb.close();
      }
    }

    guard.assertClean();
  });

  test('audits /admin/enquiries/, /admin/stations/, /partner/, and /user/ across viewports + sidebar persistence', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const guard = attachStrictRuntimeGuard(page);

    // 1. Owner Admin routes: /admin/enquiries/ & /admin/stations/
    await loginStaff(page, { role: 'OWNER' });
    for (const route of ['/admin/enquiries/', '/admin/stations/']) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(route, { waitUntil: 'networkidle' });
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(100);
        await assertZeroOverflowAndHeaderFit(page, route, vp.width);
      }
    }

    // Verify stacked full-width CRM geometry (>= 120px inputs, stacked above leaderboard)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/admin/enquiries/', { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VERIFY_DIR, 'after-admin-enquiries-1440.png'), fullPage: false });

    const crmGeometry = await page.evaluate(() => {
      const form = document.querySelector('#manual-enq-form');
      const leaderboard = document.querySelector('.leaderboard-table');
      const formRect = form?.getBoundingClientRect();
      const lbRect = leaderboard?.getBoundingClientRect();
      const inputWidths = Array.from(
        document.querySelectorAll('#manual-enq-form input:not([type="checkbox"]), #manual-enq-form select')
      ).map((el) => el.getBoundingClientRect().width);
      return {
        minInputWidth: inputWidths.length ? Math.min(...inputWidths) : 0,
        followBottom: document.querySelector('#follow-ups')!.getBoundingClientRect().bottom,
        formTop: formRect!.top,
        formBottom: formRect!.bottom,
        lbTop: lbRect?.top ?? 0,
      };
    });
    expect(crmGeometry.minInputWidth).toBeGreaterThanOrEqual(120);
    expect(crmGeometry.followBottom).toBeGreaterThan(0);
    expect(crmGeometry.followBottom).toBeLessThanOrEqual(crmGeometry.formTop);
    expect(crmGeometry.formBottom).toBeLessThanOrEqual(crmGeometry.lbTop + 8);

    // Sidebar collapse persistence via localStorage
    await page.evaluate(() => localStorage.removeItem('hsr_admin_sidebar_collapsed'));
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#sidebar-toggle-btn').click();
    const savedCollapsed = await page.evaluate(() => localStorage.getItem('hsr_admin_sidebar_collapsed'));
    expect(savedCollapsed).toBe('true');
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('#mgmt-sidebar')).toHaveClass(/collapsed/);
    // Reset sidebar preference
    await page.evaluate(() => localStorage.removeItem('hsr_admin_sidebar_collapsed'));

    // Admin enquiries WCAG AA
    const adminAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(adminAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

    // 2. Partner Portal (/partner/)
    await loginStaff(page, { email: STAFF_EMAIL, role: 'RECEPTIONIST' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/partner/', { waitUntil: 'networkidle' });
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(100);
      await assertZeroOverflowAndHeaderFit(page, '/partner/', vp.width);
    }

    // 3. Customer Portal (/user/)
    await page.context().clearCookies();
    await loginCustomer(page, 'e2e-audit@example.test');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/user/', { waitUntil: 'networkidle' });
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(100);
      await assertZeroOverflowAndHeaderFit(page, '/user/', vp.width);
    }

    guard.assertClean();
  });
});
