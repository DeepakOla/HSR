import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMockD1 } from './helpers/d1-mock';
import { buildStationSchemas } from '../src/lib/seo';
import {
  compareRates,
  licenceCurrent,
  contactRates,
} from '../src/lib/stations-shared';
import {
  projectPublicStationPricing,
  SCHEDULE_SQL,
} from '../src/lib/station-pricing';

const row = {
  peso_license_no: 'GCT/QA',
  peso_valid_until: '2026-12-28',
  supports_cars: 1,
  supports_heavy_trucks_buses: 0,
  price_visibility: 'CONFIRMED',
  car_exact_total_inr: 3000,
  truck_exact_total_inr: 4000,
  bus_exact_total_inr: 5000,
};
const day = '2026-12-28';

describe('public trust boundaries', () => {
  it('sorts confirmed prices before estimates and unknowns in either direction', () => {
    for (const descending of [true, false]) {
      expect(compareRates(3000, 2000, true, false, descending)).toBeLessThan(0);
      expect(
        compareRates(null, 2000, false, false, descending),
      ).toBeGreaterThan(0);
      expect(compareRates(3000, 2000, true, true, descending)).toBe(
        descending ? -1000 : 1000,
      );
    }
  });
  it.each(['CONFIRMED', 'INDICATIVE', 'ON_REQUEST'])(
    'suppresses unsupported rates including %s fallback estimates',
    (visibility) => {
      const projection = projectPublicStationPricing(
        { ...row, price_visibility: visibility },
        false,
        day,
      );
      for (const kind of ['BUS', 'TRUCK'] as const) {
        expect(projection.pricingSummary.classes[kind]).toMatchObject({
          shownInr: null,
          exactTotalInr: null,
          hasConfirmedRate: false,
          primaryLabel: 'Not offered',
        });
        expect(contactRates(projection)[kind]).toBeNull();
      }
      expect(projection.truckTariffPerCylInr).toBeNull();
      expect(projection.busTariffPerCylInr).toBeNull();
    },
  );
  it('honours the final licensed IST date and rejects visits beyond renewal', () => {
    expect(licenceCurrent(row, day)).toBe(true);
    expect(projectPublicStationPricing(row, false, day).carTariffInr).toBe(
      3000,
    );
    for (const invalid of [
      { peso_valid_until: '2026-12-27' },
      { peso_valid_until: 'Pending' },
      { peso_valid_until: '2027-02-29' },
      { peso_license_no: 'PENDING_VERIFICATION' },
      { peso_license_no: ' ' },
    ]) {
      const station = { ...row, ...invalid };
      expect(licenceCurrent(station, day)).toBe(false);
      expect(projectPublicStationPricing(station, false, day)).toMatchObject({
        priceVisibility: 'ON_REQUEST',
        carTariffInr: null,
      });
    }
  });
  it('requires a usable weekly quota for a supported class', async () => {
    const db = createMockD1();
    try {
      const id = 'axn-motors-garhi-alawalpur-dharuhera';
      const state = () =>
        db
          .prepare(`SELECT ${SCHEDULE_SQL} FROM stations WHERE id=?`)
          .bind(id)
          .first();
      await db
        .prepare('UPDATE stations SET supports_heavy_trucks_buses=0 WHERE id=?')
        .bind(id)
        .run();
      await db
        .prepare('DELETE FROM station_weekday_quotas WHERE station_id=?')
        .bind(id)
        .run();
      expect(await state()).toEqual({ has_schedule: 0 });
      await db
        .prepare(
          `INSERT INTO station_weekday_quotas
        (station_id,day_of_week,slot_code,slot_start_time,slot_end_time,vehicle_class)
        VALUES (?,1,'QA','09:00','10:00','TRUCK_BUS')`,
        )
        .bind(id)
        .run();
      expect(await state()).toEqual({ has_schedule: 0 });
      await db
        .prepare(
          "UPDATE station_weekday_quotas SET vehicle_class='CAR' WHERE station_id=?",
        )
        .bind(id)
        .run();
      expect(await state()).toEqual({ has_schedule: 1 });
      await db
        .prepare(
          'UPDATE station_weekday_quotas SET is_enabled=0 WHERE station_id=?',
        )
        .bind(id)
        .run();
      expect(await state()).toEqual({ has_schedule: 0 });
    } finally {
      db.close();
    }
  });
  it('never infers a locality, region, pincode or GPS from absent fields', () => {
    const schemas = JSON.stringify(
      buildStationSchemas({
        siteOrigin: 'https://hsrcng.app',
        station: { name: 'QA', id: 'qa' },
      }),
    );
    expect(schemas).not.toMatch(
      /Gurugram|Rewari|123401|Haryana|addressLocality|addressRegion|GeoCoordinates/,
    );
  });
  it('omits guessed freshness, legacy facility and contact signals', () => {
    const src = (path: string) => readFileSync('src/' + path, 'utf8');
    expect(src('lib/seo.ts')).not.toContain('buildLocalBusinessSchema');
    expect(src('pages/sitemap.xml.ts')).not.toMatch(
      /STATIC_ENTRY_LASTMOD|<priority>|<changefreq>/,
    );
    expect(src('components/ContentPage.astro')).not.toMatch(
      /express turnaround|contact\.mapUrl|contact\.address|Certified Testing Standard/,
    );
    expect(src('layouts/BaseLayout.astro')).toContain(
      'prefers-color-scheme: dark',
    );
  });
});
