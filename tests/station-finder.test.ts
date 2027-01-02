import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import { fetchPublicStations } from '../src/lib/stations-public';
import { createMockD1 } from './helpers/d1-mock';

describe('StationFinder & fetchPublicStations', () => {
  it('filters visibility, enforces PESO & consent booking gates, and hides unverified ratings', async () => {
    const db = createMockD1();
    await db.exec(`DELETE FROM stations WHERE directory_ref_code IS NOT NULL`);

    await db
      .prepare(
        `INSERT INTO stations (
          id, name, legal_entity_name, peso_license_no, peso_valid_until,
          district, city_or_hub, address_line, car_station_tariff_inr,
          truck_station_tariff_per_cyl_inr, pricing_display_mode, price_visibility,
          supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm,
          is_sponsored, onboarding_status, booking_consent, avg_rating, review_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?, ?)`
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

    const listedOnly = list.find(s => s.id === 'st-listed-only')!;
    expect(listedOnly.canBookOnline).toBe(false);
    expect(listedOnly.carTariffInr).toBeNull();
    expect(listedOnly.pricingDisplayMode).toBe('CALL_FOR_PRICE');
    expect(listedOnly.avgRating).toBeNull();
    expect(listedOnly.reviewCount).toBe(0);
    // Station without its own verified phone/WhatsApp must NOT spoof HSR desk (+919910055355) as own station contact
    expect(listedOnly.contactPhone).toBeNull();
    expect(listedOnly.whatsappPhone).toBeNull();

    const expired = list.find(s => s.id === 'st-expired-peso')!;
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

    expect(css).toContain('var(--hsr-brand-navy');
    expect(css).toContain('var(--hsr-cta-primary');
    expect(css).toContain('var(--font-mono)');
    expect(css).toContain('html.dark');
  });

  function wrapDbWithFault(
    baseDb: D1Database,
    shouldFailSql: (sql: string) => Error | null
  ): D1Database {
    const wrapStmt = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement =>
      ({
        bind: (...values: unknown[]) => wrapStmt(stmt.bind(...values), sql),
        first: <T = unknown>(colName?: string) => {
          const err = shouldFailSql(sql);
          if (err) return Promise.reject(err);
          return colName !== undefined ? stmt.first<T>(colName) : stmt.first<T>();
        },
        all: <T = Record<string, unknown>>() => {
          const err = shouldFailSql(sql);
          if (err) return Promise.reject(err);
          return stmt.all<T>();
        },
        run: <T = Record<string, unknown>>() => {
          const err = shouldFailSql(sql);
          if (err) return Promise.reject(err);
          return stmt.run<T>();
        },
        raw: <T = unknown[]>(options?: { columnNames?: boolean }) => {
          const err = shouldFailSql(sql);
          if (err) return Promise.reject(err);
          return options ? stmt.raw<T>(options as any) : stmt.raw<T>();
        },
      }) as unknown as D1PreparedStatement;

    return {
      prepare: (sql: string) => wrapStmt(baseDb.prepare(sql), sql),
    } as unknown as D1Database;
  }

  async function seedActivePartnerWithQuota(db: ReturnType<typeof createMockD1>) {
    await db.exec(`DELETE FROM stations WHERE directory_ref_code IS NOT NULL`);
    await db
      .prepare(
        `INSERT INTO stations (
          id, name, legal_entity_name, peso_license_no, peso_valid_until,
          district, city_or_hub, address_line, car_station_tariff_inr,
          pricing_display_mode, onboarding_status, booking_consent
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'st-probe-active',
        'Probe Active Station',
        'Probe Energy Pvt Ltd',
        'A/G/NC/HN/GCT/201',
        '2029-12-31',
        'Rewari',
        'Rewari Corridor',
        'NH-48 Rewari',
        1800,
        'FIXED',
        'PARTNER_ACTIVE',
        'BOOKING_ENABLED'
      )
      .run();

    for (let dow = 0; dow < 7; dow++) {
      await db
        .prepare(
          `INSERT INTO station_weekday_quotas (
            station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
            vehicle_class, max_vehicles, max_cylinders, is_enabled
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .bind('st-probe-active', dow, 'AM_1100_CAR', '11:00', '13:00', 'CAR', 4, 12)
        .run();
    }
  }

  it('rejects fetchPublicStations when D1 throws D1_ERROR on all queries instead of masking into []', async () => {
    const baseDb = createMockD1();
    const faultDb = wrapDbWithFault(
      baseDb as unknown as D1Database,
      () => new Error('D1_ERROR: database connection failed')
    );

    await expect(fetchPublicStations(faultDb)).rejects.toThrow(/D1_ERROR: database connection failed/);
  });

  it('rejects fetchPublicStations when override/allocation queries throw D1_ERROR instead of returning fabricated nextSlotLabel', async () => {
    const baseDb = createMockD1();
    await seedActivePartnerWithQuota(baseDb);

    const faultDb = wrapDbWithFault(baseDb as unknown as D1Database, (sql) => {
      if (/station_date_overrides|station_slot_allocations/i.test(sql)) {
        return new Error('D1_ERROR: transient D1 internal error');
      }
      return null;
    });

    await expect(fetchPublicStations(faultDb)).rejects.toThrow(/D1_ERROR: transient D1 internal error/);
  });

  it('keeps GPS queries private and quotes online booking only for exact eligible counts', async () => {
    const db = createMockD1();
    try {
      await seedActivePartnerWithQuota(db);
      const {GET} = await import('../src/pages/api/public/search-cng');
      const get = (count:string) => GET({url:new URL('https://hsr.example/api/public/search-cng/?lat=28&lng=77&cylinders='+count),
        locals:{runtime:{env:{DB:db}}}} as any);
      expect((await get('0')).status).toBe(400);
      for (const count of [8,9,12,13]) {
        const response = await get(String(count));
        expect(response.headers.get('cache-control')).toBe('no-store');
        const station = (await response.json() as any).data.stations[0];
        expect(station.can_book_online).toBe(count === 8);
        if (count > 8) expect(station).toMatchObject({platform_fee_inr:null, next_slot_label:null,
          booking_mode_summary:count > 12 ? 'Contact HSR Desk' : 'Assisted enquiry'});
      }
    } finally { db.close(); }
  });

  it('applies platform pause and filters internal aliases in both directory projections', async () => {
    const db = createMockD1();
    try {
      await seedActivePartnerWithQuota(db);
      await db.exec(`UPDATE platform_settings SET booking_enabled=0;
        UPDATE stations SET trade_aliases='Internal: private workshop research' WHERE id='st-probe-active';`);
      const list = await fetchPublicStations(db as unknown as D1Database, {contact_phone:'', whatsapp_number:''});
      expect(list[0]).toMatchObject({canBookOnline:false, nextSlotLabel:null, tradeAliases:null});
      const {GET} = await import('../src/pages/api/public/search-cng');
      const response = await GET({url:new URL('https://hsr.example/api/public/search-cng/'),
        locals:{runtime:{env:{DB:db}}}} as any);
      const payload = await response.json() as any;
      expect(payload.data.stations[0]).toMatchObject({can_book_online:false, trade_aliases:null});
      expect(JSON.stringify(payload)).not.toContain('private workshop');
    } finally {db.close();}
  });

  it('resolves fetchPublicStations cleanly when optional override/allocation tables throw no such table', async () => {
    const baseDb = createMockD1();
    await seedActivePartnerWithQuota(baseDb);

    const missingTableDb = wrapDbWithFault(baseDb as unknown as D1Database, (sql) => {
      if (/station_date_overrides/i.test(sql)) {
        return new Error('SQLITE_ERROR: no such table: station_date_overrides');
      }
      if (/station_slot_allocations/i.test(sql)) {
        return new Error('SQLITE_ERROR: no such table: station_slot_allocations');
      }
      return null;
    });

    const stations = await fetchPublicStations(missingTableDb);
    expect(stations).toHaveLength(1);
    expect(stations[0].id).toBe('st-probe-active');
    expect(stations[0].canBookOnline).toBe(true);
    expect(stations[0].nextSlotLabel).toBeTruthy();
  });

  it('returns HTTP 500 DB_ERROR from GET /api/public/search-cng/ on D1_ERROR and HTTP 200 on missing optional tables', async () => {
    const { GET: searchCngGet } = await import('../src/pages/api/public/search-cng');
    const baseDb = createMockD1();
    await seedActivePartnerWithQuota(baseDb);

    const faultDb = wrapDbWithFault(baseDb as unknown as D1Database, (sql) => {
      if (/station_date_overrides|station_slot_allocations/i.test(sql)) {
        return new Error('D1_ERROR: transient D1 internal error');
      }
      return null;
    });

    const errRes = await searchCngGet({
      url: new URL('https://hsr.example/api/public/search-cng/?hub=rewari&vehicle=ALL'),
      locals: { runtime: { env: { DB: faultDb } } },
    } as any);
    expect(errRes.status).toBe(500);
    expect(errRes.headers.get('cache-control')).toBe('no-store');
    const errJson = (await errRes.json()) as any;
    expect(errJson.success).toBe(false);
    expect(errJson.error?.code).toBe('DB_ERROR');

    const missingDbRes = await searchCngGet({
      request: new Request('https://hsr.example/api/public/search-cng/?hub=rewari&vehicle=ALL'),
      url: new URL('https://hsr.example/api/public/search-cng/?hub=rewari&vehicle=ALL'),
      locals: { runtime: { env: {} } },
    } as any);
    expect(missingDbRes.status).toBe(503);
    expect(missingDbRes.headers.get('cache-control')).toBe('no-store');
    const missingDbJson = (await missingDbRes.json()) as any;
    expect(missingDbJson.error?.code).toBe('DB_UNAVAILABLE');

    const missingTableDb = wrapDbWithFault(baseDb as unknown as D1Database, (sql) => {
      if (/station_date_overrides/i.test(sql)) {
        return new Error('SQLITE_ERROR: no such table: station_date_overrides');
      }
      if (/station_slot_allocations/i.test(sql)) {
        return new Error('SQLITE_ERROR: no such table: station_slot_allocations');
      }
      return null;
    });

    const okRes = await searchCngGet({
      request: new Request('https://hsr.example/api/public/search-cng/?hub=rewari&vehicle=ALL'),
      url: new URL('https://hsr.example/api/public/search-cng/?hub=rewari&vehicle=ALL'),
      locals: { runtime: { env: { DB: missingTableDb } } },
    } as any);
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('cache-control')).toBe('public, s-maxage=120, stale-while-revalidate=300');
    const okJson = (await okRes.json()) as any;
    expect(okJson.success).toBe(true);
    expect(okJson.data.stations).toHaveLength(1);
    expect(okJson.data.stations[0].id).toBe('st-probe-active');
    expect(okJson.data.stations[0].next_slot_label).toBeTruthy();
  });
});
