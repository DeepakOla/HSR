import { describe, expect, it } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { createStaffSessionToken, SESSION_COOKIE_NAME } from '../src/lib/auth';
import { fetchPublicStations, fetchStationTileConfig, formatDeduplicatedAddress } from '../src/lib/stations-public';
import { GET as searchCngGet } from '../src/pages/api/public/search-cng';
import { GET as directoryGet } from '../src/pages/api/public/directory';
import { GET as adminStationsGet, POST as adminStationsPost, PATCH as adminStationsPatch } from '../src/pages/api/admin/stations';
import { POST as adminControlsPost } from '../src/pages/api/admin/platform-controls';

function makeOwnerLocals(db: ReturnType<typeof createMockD1>) {
  return {
    runtime: {
      env: {
        DB: db,
        E2E_AUTH_BYPASS: 'true',
        E2E_DEV_USER_EMAIL: 'owner@hsr.test',
        SESSION_SECRET: 'test-session-secret-32-chars-minimum',
      },
    },
  };
}

describe('Milestone A3-B2: Directory, Search, Admin 0023, Moderation & Tile Toggles', () => {
  it('deduplicates district, state, and pincode suffixes in addresses', () => {
    expect(
      formatDeduplicatedAddress(
        'Plot 14, IMT Manesar, Gurugram, Haryana 122052',
        'Gurugram',
        'Haryana',
        '122052'
      )
    ).toBe('Plot 14, IMT Manesar, Gurugram, Haryana 122052');

    expect(
      formatDeduplicatedAddress(
        'NH-48 Sector 3, Bawal',
        'Rewari',
        'Haryana',
        '123501'
      )
    ).toBe('NH-48 Sector 3, Bawal, Rewari, Haryana 123501');
  });

  it('supports combined text + area search in /api/public/search-cng and reads directory from stations', async () => {
    const db = createMockD1();
    await db
      .prepare(
        `INSERT INTO stations (
          id, name, peso_license_no, peso_valid_until,
          state, district, city_or_hub, address_line, pincode,
          car_station_tariff_inr, pricing_display_mode,
          supports_cars, onboarding_status, booking_consent
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'new-tech-manesar-test',
        'New Tech Hydrotesting Point',
        'A/G/NC/HN/GCT/991',
        '2028-12-31',
        'Haryana',
        'Gurugram',
        'Manesar',
        'Plot 22, Sector 7, IMT Manesar',
        '122052',
        1500,
        'FIXED',
        1,
        'LISTED_UNCLAIMED',
        'LISTED_ONLY'
      )
      .run();

    const searchRes = await searchCngGet({
      url: new URL('https://hsrcng.app/api/public/search-cng/?q=New+Tech&area=Manesar'),
      request: new Request('https://hsrcng.app/api/public/search-cng/?q=New+Tech&area=Manesar'),
      locals: { runtime: { env: { DB: db } } },
    } as any);
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as any;
    expect(searchJson.data.stations.some((s: any) => s.id === 'new-tech-manesar-test')).toBe(true);

    for (const district of ['Gurgaon', 'गुरुग्राम', 'गुड़गांव']) {
      const url = new URL('https://hsrcng.app/api/public/search-cng/?vehicle=CAR&state=Haryana');
      url.searchParams.set('district', district);
      const search = async () => {
        const response = await searchCngGet({ url, request: new Request(url), locals: {runtime:{env:{DB:db}}} } as any);
        expect(response.status).toBe(200);
        return ((await response.json()) as any).data.stations.map((st: any) => st.id);
      };
      expect(await search()).toContain('new-tech-manesar-test');
      url.searchParams.set('bookableOnly','1');
      expect(await search()).not.toContain('new-tech-manesar-test');
    }

    const dirRes = await directoryGet({
      request: new Request('https://hsrcng.app/api/public/directory/'),
      locals: { runtime: { env: { DB: db } } },
    } as any);
    expect(dirRes.status).toBe(200);
    const dirJson = (await dirRes.json()) as any;
    expect(dirJson.data.stations.some((s: any) => s.id === 'new-tech-manesar-test')).toBe(true);
  });

  it('persists 0023 fields, moderates station_price_reports, and toggles closed tile display settings', async () => {
    const db = createMockD1();
    const locals = makeOwnerLocals(db);
    await db
      .prepare(
        `INSERT OR IGNORE INTO staff_users (email, full_name, role, is_active)
         VALUES ('owner@hsr.test', 'Test Owner', 'OWNER', 1)`
      )
      .run();
    const ownerToken = await createStaffSessionToken('owner@hsr.test', 'OWNER', locals.runtime.env as any);
    const ownerCookie = `${SESSION_COOKIE_NAME}=${ownerToken}`;

    for (const state of [undefined, '', 'Delhi', 'Rajasthan']) {
      const invalid = await adminStationsPost({
        request: new Request('https://hsrcng.app/api/admin/stations/', {
          method: 'POST', headers: { 'content-type':'application/json', origin:'https://hsrcng.app', cookie:ownerCookie },
          body: JSON.stringify({id:'bad-pair', name:'Invalid pairing', district:'Rewari', state,
            cityOrHub:'Dharuhera', addressLine:'Sector 1', onboardingStatus:'DRAFT'}),
        }), locals,
      } as any);
      expect(invalid.status).toBe(400);
      if (state) expect((await invalid.json() as any).error.code).toBe('INVALID_DISTRICT');
    }

    // 1. Save station with 0023 fields
    const saveRes = await adminStationsPost({
      request: new Request('https://hsrcng.app/api/admin/stations/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          id: 'a3b2-admin-test-st',
          name: 'A3B2 Test Station',
          pesoLicenseNo: 'A/G/NC/HN/GCT/888',
          pesoValidUntil: '2028-12-31',
          state: 'Haryana',
          district: 'Rewari',
          cityOrHub: 'Dharuhera',
          addressLine: 'NH-48 Near Hero Chowk',
          onboardingStatus: 'LISTED_UNCLAIMED',
          pesoDocNo: 'DOC-888',
          corridorZone: 'NH-48 / Manesar-Rewari',
          highwayLandmark: 'Hero Chowk',
          verificationBadge: 'VERIFIED_ACTIVE_2027_2028',
          partnerBookingMode: 'NONE',
          officePlantSeparated: true,
          registeredOrBookingOffice: 'Sector 4 Office, Rewari',
          operationalAlert: 'Open 9 AM to 6 PM',
          carPriceInrMin: 1300,
          carPriceInrMax: 1500,
          lastVerifiedDate: '2026-12-01',
        }),
      }),
      locals,
    } as any);
    expect(saveRes.status).toBe(201);

    // 2. Insert a pending price report and moderate it
    await db
      .prepare(
        `INSERT INTO station_price_reports (id, station_id, vehicle_class, reported_price_inr, includes_plate_cert, reporter_note, status)
         VALUES ('rep-a3b2-1', 'a3b2-admin-test-st', 'CAR', 1350, 1, 'Paid 1350 with plate', 'PENDING')`
      )
      .run();

    const getRes = await adminStationsGet({
      request: new Request('https://hsrcng.app/api/admin/stations/', {
        headers: { cookie: ownerCookie },
      }),
      locals,
    } as any);
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as any;
    expect(getJson.data.priceReports.some((r: any) => r.id === 'rep-a3b2-1')).toBe(true);

    const modRes = await adminStationsPatch({
      request: new Request('https://hsrcng.app/api/admin/stations/', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          action: 'MODERATE_PRICE_REPORT',
          reportId: 'rep-a3b2-1',
          decision: 'APPROVED',
        }),
      }),
      locals,
    } as any);
    expect(modRes.status).toBe(200);

    const publicStations = await fetchPublicStations(db, {
      business_name_en: 'HSR',
      business_name_hi: 'HSR',
    } as any);
    const target = publicStations.find((s) => s.id === 'a3b2-admin-test-st');
    expect(target?.approvedPriceReport?.reportedPriceInr).toBe(1350);
    expect(target?.highwayLandmark).toBe('Hero Chowk');
    expect(target?.officePlantSeparated).toBe(true);

    // 3. Toggle tile display settings
    const toggleRes = await adminControlsPost({
      request: new Request('https://hsrcng.app/api/admin/platform-controls/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          tile_show_price: 0,
          tile_show_vehicle_tag: 1,
          tile_show_licence_code: 1,
          tile_show_landmark: 1,
        }),
      }),
      locals,
    } as any);
    expect(toggleRes.status).toBe(200);

    const tileCfg = await fetchStationTileConfig(db);
    expect(tileCfg).toEqual({
      showPrice: false,
      showVehicleTag: true,
      showLicenceCode: true,
      showLandmark: true,
    });
  });
});

it('canonicalizes Gurgaon and preserves active pricing on partial edits and legacy district saves', async () => {
  const db = createMockD1();
  const locals = makeOwnerLocals(db);
  await db
    .prepare(
      "INSERT OR IGNORE INTO staff_users (email, full_name, role, is_active) VALUES ('owner@hsr.test','Test Owner','OWNER',1)",
    )
    .run();
  const token = await createStaffSessionToken('owner@hsr.test', 'OWNER', locals.runtime.env as any);
  const station = {
    id: 'town-site',
    name: 'Town Site',
    state: 'Haryana',
    district: 'Gurgaon',
    cityOrHub: 'Manesar',
    addressLine: 'Test Road',
  };
  const save = (extra: Record<string, unknown>) =>
    adminStationsPost({
      locals,
      request: new Request('https://hsrcng.app/api/admin/stations/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://hsrcng.app',
          cookie: SESSION_COOKIE_NAME + '=' + token,
        },
        body: JSON.stringify({ ...station, ...extra }),
      }),
    } as any);
  const created = await save({
    onboardingStatus: 'PARTNER_ACTIVE',
    bookingConsent: 'BOOKING_ENABLED',
    pesoLicenseNo: 'TEST/01',
    pesoValidUntil: '2099-12-31',
    carBaseInr: 2500,
    carGstMode: 'EXCL_GST',
    priceVisibility: 'CONFIRMED',
    defaultCarPlatformFeeInr: 99,
    supportsCars: true,
  });
  expect(created.ok, await created.text()).toBe(true);
  const edit = await save({ name: 'Updated Site' });
  expect(edit.ok, await edit.text()).toBe(true);
  expect(await db.prepare("SELECT * FROM stations WHERE id='town-site'").first()).toMatchObject({
    district: 'Gurugram',
    name: 'Updated Site',
    onboarding_status: 'PARTNER_ACTIVE',
    booking_consent: 'BOOKING_ENABLED',
    car_base_inr: 2500,
    car_gst_mode: 'EXCL_GST',
    price_visibility: 'CONFIRMED',
    default_car_platform_fee_inr: 99,
  });
  await db.prepare("UPDATE stations SET district='Old District' WHERE id='town-site'").run();
  expect((await save({ district: 'Old District' })).ok).toBe(true);
  expect((await save({ district: 'Old District', id: 'new-site' })).status).toBe(400);
});

it('matches town filters and multilingual queries identically without highway-only hits', async () => {
  const { matchesLocation } = await import('../src/lib/station-location');
  const db = createMockD1();
  for (const [town, district] of [
    ['Manesar', 'Gurugram'],
    ['Dharuhera', 'Rewari'],
    ['Palwal', 'Palwal'],
  ]) {
    await db
      .prepare(
        `INSERT INTO stations (id,name,state,district,city_or_hub,address_line,highway_landmark,onboarding_status,booking_consent)
      VALUES (?, 'Town Site','Haryana',?,?,'Test Road','Delhi Highway','LISTED_UNCLAIMED','LISTED_ONLY')`,
      )
      .bind(town, district, town)
      .run();
  }
  const stations = await fetchPublicStations(db);
  for (const [district, query, expected] of [
    ['Manesar', '', 'Manesar'],
    ['Dharuhera', '', 'Dharuhera'],
    ['', 'Gurgaon', 'Manesar'],
    ['', 'गुरुग्राम', 'Manesar'],
    ['', 'Delhi', ''],
  ]) {
    const url = new URL('https://hsrcng.app/api/public/search-cng/');
    url.search = new URLSearchParams({ district, q: query, limit: '100' }).toString();
    const response = await searchCngGet({
      url,
      request: new Request(url),
      locals: makeOwnerLocals(db),
    } as any);
    const ids = ((await response.json()) as any).data.stations.map((s: any) => s.id).sort();
    expect(ids).toEqual(
      stations
        .filter((s) => matchesLocation(s, { district, query, state: '', area: '' }))
        .map((s) => s.id)
        .sort(),
    );
    if (expected) expect(ids).toContain(expected);
    else expect(ids).not.toContain('Palwal');
  }
});
