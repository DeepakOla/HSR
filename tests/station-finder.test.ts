import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import { fetchPublicStations } from '../src/lib/stations-public';
import { createMockD1 } from './helpers/d1-mock';

describe('StationFinder & fetchPublicStations', () => {
  it('filters visibility, enforces PESO & consent booking gates, and hides unverified ratings', async () => {
    const db = createMockD1();

    await db
      .prepare(
        `INSERT INTO stations (
          id, name, legal_entity_name, peso_license_no, peso_valid_until,
          district, city_or_hub, address_line, car_station_tariff_inr,
          truck_station_tariff_per_cyl_inr, pricing_display_mode,
          supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm,
          is_sponsored, onboarding_status, booking_consent, avg_rating, review_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'st-active-bookable',
        'Active Partner Station',
        'Active Energy Pvt Ltd',
        'A/G/NC/HN/GCT/101',
        '2029-12-31',
        'Rewari',
        'Rewari Corridor',
        'NH-48 Rewari',
        1800,
        1500,
        'FIXED',
        1,
        1,
        1950,
        1,
        'PARTNER_ACTIVE',
        'BOOKING_ENABLED',
        4.8,
        12
      )
      .run();

    await db
      .prepare(
        `INSERT INTO stations (
          id, name, peso_license_no, peso_valid_until,
          district, city_or_hub, address_line, car_station_tariff_inr,
          pricing_display_mode, is_sponsored, onboarding_status, booking_consent,
          avg_rating, review_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'st-listed-only',
        'Listed Only Station',
        'A/G/NC/HN/GCT/102',
        '2029-12-31',
        'Gurugram',
        'Manesar Hub',
        'IMT Manesar',
        0,
        'CALL_FOR_PRICE',
        0,
        'PARTNER_ACTIVE',
        'LISTED_ONLY',
        0,
        0
      )
      .run();

    await db
      .prepare(
        `INSERT INTO stations (
          id, name, peso_license_no, peso_valid_until,
          district, city_or_hub, address_line, car_station_tariff_inr,
          onboarding_status, booking_consent
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'st-expired-peso',
        'Expired PESO Station',
        'A/G/NC/HN/GCT/103',
        '2023-01-01',
        'Rewari',
        'Bawal',
        'Sector 3, Bawal',
        1700,
        'PARTNER_ACTIVE',
        'BOOKING_ENABLED'
      )
      .run();

    await db
      .prepare(
        `INSERT INTO stations (
          id, name, peso_license_no, peso_valid_until,
          district, city_or_hub, address_line, onboarding_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'st-paused-hidden',
        'Paused Hidden Station',
        'A/G/NC/HN/GCT/104',
        '2029-12-31',
        'Rewari',
        'Dharuhera',
        'NH-48',
        'PAUSED'
      )
      .run();

    await db
      .prepare(
        `INSERT INTO station_weekday_quotas (
          station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
          vehicle_class, max_vehicles, max_cylinders, is_enabled
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .bind('st-active-bookable', 1, 'AM_0900_CAR', '09:00', '11:30', 'CAR', 4, 12)
      .run();

    const list = await fetchPublicStations(db as unknown as D1Database, {
      contact_phone: '+919910055355',
      whatsapp_number: '+919910055355',
    });

    // DRAFT ('hsr-primary') and PAUSED ('st-paused-hidden') are excluded
    const ids = list.map((s) => s.id);
    expect(ids).toEqual(['st-active-bookable', 'st-listed-only', 'st-expired-peso']);

    const active = list[0];
    expect(active.canBookOnline).toBe(true);
    expect(active.isSponsored).toBe(true);
    expect(active.carTariffInr).toBe(1800);
    expect(active.truckTariffPerCylInr).toBe(1500);
    expect(active.avgRating).toBe(4.8);
    expect(active.reviewCount).toBe(12);
    expect(active.nextSlotLabel).toBeTruthy();

    const listedOnly = list[1];
    expect(listedOnly.canBookOnline).toBe(false);
    expect(listedOnly.carTariffInr).toBeNull();
    expect(listedOnly.pricingDisplayMode).toBe('CALL_FOR_PRICE');
    expect(listedOnly.avgRating).toBeNull();
    expect(listedOnly.reviewCount).toBe(0);

    const expired = list[2];
    expect(expired.pesoValid).toBe(false);
    expect(expired.canBookOnline).toBe(false);
  }, 15000);

  it('keeps StationFinder.tsx & CSS free of mockup leakage, bay jargon, and broken trailing slashes', async () => {
    const tsx = await fs.readFile('src/components/stations/StationFinder.tsx', 'utf-8');
    const css = await fs.readFile('src/components/stations/StationFinder.css', 'utf-8');

    expect(tsx).toContain('/book/${st.id}/');
    expect(tsx).toContain('/stations/${st.id}/');
    expect(tsx).toContain('lucide-react');
    expect(tsx).toContain('Sponsored');
    expect(tsx).not.toMatch(/\btesting bay\b/i);
    expect(tsx).not.toContain('GCT-HR-2026-084');
    expect(tsx).not.toContain('KA-01');
    expect(tsx).not.toContain('Bengaluru');

    expect(css).toContain('var(--color-navy-800');
    expect(css).toContain('var(--color-action');
    expect(css).toContain('var(--font-mono)');
    expect(css).toContain('html.dark');
  });
});
