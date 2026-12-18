import { describe, expect, it } from 'vitest';
import { checkoutTerms } from '../src/components/booking/checkout-terms';
import * as fs from 'node:fs/promises';
import { validateVehicleRegistration } from '../src/lib/vehicle-registration';
import { VEHICLE_OPTIONS, inr } from '../src/lib/booking-wizard-helpers';

describe('Website Redesign & Inline Booking Verification', () => {
  it('uses the platform no-show policy for a paid station with a null fee_refund_policy', () => {
    const data = { slots: [], platform: { feeRefundPolicy: 'NON_REFUNDABLE_NO_SHOW' as const } };
    const terms = checkoutTerms(199, null, data, false);
    expect(terms).toContain('Late cancellations and no-shows are non-refundable.');
    expect(terms).not.toContain('12 hours');
    expect(checkoutTerms(199, null, data, true)).toContain('रिफंड नहीं मिलेगा');
    expect(checkoutTerms(199, 'FREE_12H_CANCEL', data, false)).toContain('12 hours');
    expect(checkoutTerms(199, null, null, false)).toBeNull();
    expect(checkoutTerms(0, null, data, false)).toBe('');
  });

  it('verifies InlineBooking component file exists and implements 3 tiers and calendar', async () => {
    const inlineContent = await fs.readFile('src/components/booking/InlineBooking.tsx', 'utf-8');
    expect(inlineContent).toContain('export default function InlineBooking');
    expect(inlineContent).toContain("'CAR', 'TRUCK', 'BUS'");
    expect(inlineContent).toContain('type="date"');
    expect(inlineContent).toContain('Vehicle Owner Name (as on RC)');
    expect(inlineContent).toContain('Driver Mobile');
    expect(inlineContent).toContain('No slot available.');
    expect(inlineContent.replace(/^import [^;]+;/gm, '')).not.toContain('/stations/');
    expect(inlineContent).toContain('Book Testing Slot');
    expect(inlineContent).not.toContain('Reserve Testing Bay');
  });

  it('verifies HomePage.astro implements the simplified trust architecture with DueDateChecker', async () => {
    const homeContent = await fs.readFile('src/components/HomePage.astro', 'utf-8');
    expect(homeContent).toContain('id="hero"');
    expect(homeContent).toContain('HSR — CNG Testing Network');
    expect(homeContent).toContain('id="due-check"');
    expect(homeContent).toContain('DueDateChecker');
    expect(homeContent).toContain('id="how-hydrotesting"');
    expect(homeContent).toContain('id="why-3-years"');
    expect(homeContent).toContain('id="fleets"');

    // Dedicated booking page embeds InlineBooking
    const bookContent = await fs.readFile('src/pages/book.astro', 'utf-8');
    expect(bookContent).toContain('InlineBooking');
  });

  it('verifies zero prototype mockup leakage in production components', async () => {
    const files = [
      'src/components/HomePage.astro',
      'src/layouts/BaseLayout.astro',
      'src/components/booking/InlineBooking.tsx',
      'src/components/ContentPage.astro',
    ];

    for (const file of files) {
      const content = await fs.readFile(file, 'utf-8');
      expect(content).not.toContain('KA-01');
      expect(content).not.toContain('KA-03');
      expect(content).not.toContain('KA-51');
      expect(content).not.toContain('PESO LAB #941');
      expect(content).not.toContain('PESO #941');
      expect(content).not.toContain('Bengaluru');
      expect(content).not.toContain('Bangalore');
    }
  });

  it('verifies BaseLayout.astro includes SiteHeader mobile navigation toggle and SiteFooter staff login', async () => {
    const layout = await fs.readFile('src/layouts/BaseLayout.astro', 'utf-8');
    const header = await fs.readFile('src/components/SiteHeader.astro', 'utf-8');
    const footer = await fs.readFile('src/components/SiteFooter.astro', 'utf-8');
    expect(layout).toContain('<SiteHeader');
    expect(layout).toContain('<SiteFooter');
    expect(header).toContain('id="mobile-nav-toggle"');
    expect(header).toContain('id="mobile-nav-drawer"');
    expect(header).toContain('hamburger-bar');
    expect(footer).toContain('Staff / Partner Login');
    expect(footer).toContain('/login/?tab=staff');
  });

  it('verifies flat ₹500 advance formatting helper', () => {
    expect(inr(50000)).toBe('₹500');
    expect(inr(200000)).toBe('₹2,000');
  });

  it('verifies vehicle validation handles Haryana and BH series', () => {
    expect(VEHICLE_OPTIONS.length).toBeGreaterThan(0);
    expect(validateVehicleRegistration('HR36AB1234').valid).toBe(true);
    expect(validateVehicleRegistration('22BH1234AA').valid).toBe(true);
    expect(validateVehicleRegistration('INVALID').valid).toBe(false);
  });
});
