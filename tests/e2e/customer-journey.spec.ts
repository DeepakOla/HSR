import { assertFleet, assertFourSteps, checkout } from './helpers/checkout';
import { expect, test } from '@playwright/test';
import { attachStrictRuntimeGuard } from './helpers/runtime-guard';

test.describe('Customer Booking & Demo Preview Journeys (E2E)', () => {
  test('renders clean root and Hindi homepages with language toggle', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);

    // English Home (clean root)
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('header .lang-pill').first()).toHaveAttribute('href', '/hi/');
    await expect(page.locator('#station-finder')).toBeVisible();

    // Hindi Home
    await page.goto('/hi/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await expect(page.locator('header .lang-pill').first()).toHaveAttribute('href', '/');
    guard.assertClean();
  });

  test('floating feedback button opens interactive feedback dialog', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const feedbackPill = page.locator('.feedback-floating-btn');
    await expect(feedbackPill).toBeVisible();

    await feedbackPill.click();
    const modal = page.locator('.feedback-modal-dialog');
    await expect(modal).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#feedback-title')).toContainText('Share Feedback');

    // Close modal
    await page.locator('.feedback-close-btn').click();
    await expect(modal).not.toBeVisible();
    guard.assertClean();
  });

  test('booking page displays industrial booking wizard with staff portal link in footer', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.goto('/book/');
    // Check that booking heading is rendered
    await expect(page.locator('main h1')).toBeVisible();

    // Check staff login link in footer
    const staffLink = page.locator('.app-footer .staff-login-link[href="/login/?tab=staff"]');
    await expect(staffLink).toBeVisible();
    await expect(staffLink).toHaveAttribute('href', '/login/?tab=staff');
    await staffLink.click();
    await expect(page.locator('#tab-staff')).toHaveAttribute('aria-selected', 'true');
    guard.assertClean();
  });

  test('mobile navigation drawer opens and closes smoothly', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');

    const toggle = page.locator((page.viewportSize()?.width ?? 390) < 768 ? '#more-open' : '#mobile-nav-toggle');
    await expect(toggle).toBeVisible();

    const drawer = page.locator('#mobile-nav-drawer');
    await expect(drawer).toBeHidden();

    // Open drawer
    await toggle.click();
    await expect(drawer).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // Close via close button
    const closeBtn = page.locator('#mobile-nav-close');
    await closeBtn.click();
    await expect(drawer).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    guard.assertClean();
  });

  test('homepage renders Due-Date Checker and book page renders four-step checkout with optional driver and fleet contact', async ({ page }) => {
    const guard = attachStrictRuntimeGuard(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Check Due Date Checker is rendered directly on homepage
    const dueDateCard = page.locator('.due-date-checker-card');
    await expect(dueDateCard).toBeVisible();
    await expect(page.locator('#due-check')).toBeVisible();
    await expect(page.locator('#how-hydrotesting')).toBeVisible();
    await expect(page.locator('#why-3-years')).toBeVisible();
    await expect(page.locator('#fleets')).toBeVisible();

    // Navigate to dedicated booking page
    await page.goto('/book/');
    await assertFourSteps(page);
    const { form } = checkout(page);
    const driver = form.getByRole('checkbox', { name: /Someone else bringing/ });
    await expect(driver).not.toBeChecked();
    await driver.check();
    await expect(form.getByLabel('Driver Name')).toBeVisible();
    await expect(form.getByLabel('Driver Mobile')).toBeVisible();
    await driver.uncheck();
    await expect(form.getByLabel('Driver Mobile')).toHaveCount(0);
    await checkout(page).station.selectOption({ index: 1 });
    await expect(checkout(page).consent).not.toBeChecked();
    await assertFleet(page);
    guard.assertClean();
  });
});
