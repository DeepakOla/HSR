import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import { validateVehicleRegistration } from '../src/lib/vehicle-registration';
import { VEHICLE_OPTIONS, inr } from '../src/lib/booking-wizard-helpers';

describe('Website Redesign & Inline Booking Verification', () => {
  it('verifies InlineBooking component file exists and implements 3 tiers and calendar', async () => {
    const inlineContent = await fs.readFile('src/components/booking/InlineBooking.tsx', 'utf-8');
    expect(inlineContent).toContain('export default function InlineBooking');
    expect(inlineContent).toContain('One Vehicle');
    expect(inlineContent).toContain('Multiple Vehicles / Fleets');
    expect(inlineContent).toContain('VEHICLE_TIERS');
    expect(inlineContent).toContain('Passenger Cars & Taxis');
    expect(inlineContent).toContain('Commercial Vans, Tempos & LCVs');
    expect(inlineContent).toContain('Heavy Commercial Trucks & Buses');
    expect(inlineContent).toContain('Book Testing Slot');
    expect(inlineContent).not.toContain('Reserve Testing Bay');
  });

  it('verifies HomePage.astro implements the simplified trust architecture with DueDateChecker', async () => {
    const homeContent = await fs.readFile('src/components/HomePage.astro', 'utf-8');
    expect(homeContent).toContain('id="hero"');
    expect(homeContent).toContain('Authorized Testing Station Network');
    expect(homeContent).toContain('id="check-due-date"');
    expect(homeContent).toContain('DueDateChecker');
    expect(homeContent).toContain('id="process"');
    expect(homeContent).toContain('id="standards"');
    expect(homeContent).toContain('id="location"');

    // Dedicated booking page embeds InlineBooking
    const bookContent = await fs.readFile('src/pages/en/book.astro', 'utf-8');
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
    expect(footer).toContain('/login/?role=staff');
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
