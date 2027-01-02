import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createMockD1 } from './helpers/d1-mock';
import { createStaffSessionToken, hashStaffPassword, SESSION_COOKIE_NAME } from '../src/lib/auth';
import {
  resolveAdminWorkspace,
  getSidebarNavForRole,
  getMobileBottomTabs,
} from '../src/lib/admin-workspaces';
import { projectPublicStationPricing } from '../src/lib/station-pricing';
import { fetchPublicStations } from '../src/lib/stations-public';
import { GET as directoryGet } from '../src/pages/api/public/directory';
import { GET as searchCngGet } from '../src/pages/api/public/search-cng';
import { GET as reserveSlotGet, POST as reserveSlotPost } from '../src/pages/api/booking/reserve-slot';
import { POST as partnerSchedulePost } from '../src/pages/api/partner/schedule';
import { GET as adminEnquiriesGet } from '../src/pages/api/admin/enquiries';

function nextWeekdayIso(minDaysAhead = 2): string {
  const ist = new Date(Date.now() + 330 * 60_000 + minDaysAhead * 86_400_000);
  for (let i = 0; i < 10; i++) {
    const dow = ist.getUTCDay();
    if (dow >= 1 && dow <= 5) return ist.toISOString().slice(0, 10);
    ist.setUTCDate(ist.getUTCDate() + 1);
  }
  return ist.toISOString().slice(0, 10);
}

function makeEnv(db: ReturnType<typeof createMockD1>, extra: Record<string, unknown> = {}) {
  return {
    DB: db,
    SESSION_SECRET: 'phase-2b1-test-session-secret-64-chars-minimum-ok-2026',
    ACCESS_AUDIENCE: 'test-aud',
    ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
    APP_BASE_URL: 'https://hsrcng.app',
    PUBLIC_SITE_URL: 'https://hsrcng.app',
    ...extra,
  } as any;
}

async function seedStaffCookie(
  db: ReturnType<typeof createMockD1>,
  env: any,
  opts: { email: string; role: 'OWNER' | 'RECEPTIONIST'; accountScope: 'INTERNAL' | 'PARTNER'; stationId?: string }
): Promise<string> {
  const pwHash = await hashStaffPassword('StrongPass#2026');
  await db
    .prepare(
      `INSERT INTO staff_users (
        email, username_or_email, full_name, role, staff_role, account_scope,
        default_station_id, can_access_all_stations, can_verify_payments, is_active, password_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`
    )
    .bind(
      opts.email,
      opts.email,
      opts.email.split('@')[0],
      opts.role,
      opts.role === 'OWNER' ? 'ADMIN_OWNER' : 'RECEPTIONIST',
      opts.accountScope,
      opts.stationId ?? null,
      opts.accountScope === 'INTERNAL' ? 1 : 0,
      pwHash
    )
    .run();
  if (opts.stationId) {
    await db
      .prepare(
        `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
         VALUES (?, ?, ?, 1)`
      )
      .bind(opts.stationId, opts.email, opts.accountScope === 'INTERNAL' ? 'SUPER_ADMIN' : 'STATION_OWNER')
      .run();
  }
  const tok = await createStaffSessionToken(opts.email, opts.role, env);
  return `${SESSION_COOKIE_NAME}=${tok}`;
}

describe('Prompt 2B-1: Workspaces, Stacked CRM, Pricing Privacy & Booking Flow', () => {
  describe('Step 2 — HSR Network vs HSR Plant Workspaces & Mobile Docks', () => {
    it('resolves direct route URLs cleanly and keeps PARTNER users strictly isolated to /partner/', async () => {
      // Owner default on /admin/ and network routes -> network
      expect(resolveAdminWorkspace('/admin/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/admin/enquiries/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/admin/fleet-intake/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/admin/stations/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/partner/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/admin/finance/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/admin/cms/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/admin/seo/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/admin/controls/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/admin/owner/', '', 'OWNER', 'INTERNAL')).toBe('network');

      // Owner on plant routes or explicit ?workspace=plant -> plant
      expect(resolveAdminWorkspace('/admin/', '?workspace=plant', 'OWNER', 'INTERNAL')).toBe('plant');
      expect(resolveAdminWorkspace('/admin/finance/', '?workspace=plant', 'OWNER', 'INTERNAL')).toBe('plant');
      expect(resolveAdminWorkspace('/admin/reception/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/staff/testing/', '', 'OWNER', 'INTERNAL')).toBe('plant');
      expect(resolveAdminWorkspace('/staff/certificates/', '', 'OWNER', 'INTERNAL')).toBe('plant');
      expect(resolveAdminWorkspace('/staff/payments/', '', 'OWNER', 'INTERNAL')).toBe('network');
      expect(resolveAdminWorkspace('/staff/search/', '', 'OWNER', 'INTERNAL')).toBe('plant');
      expect(resolveAdminWorkspace('/admin/bays-equipment/', '', 'OWNER', 'INTERNAL')).toBe('plant');
      expect(resolveAdminWorkspace('/admin/cylinder-register/', '', 'OWNER', 'INTERNAL')).toBe('plant');
      expect(resolveAdminWorkspace('/admin/records/', '', 'OWNER', 'INTERNAL')).toBe('plant');
      expect(resolveAdminWorkspace('/admin/reminders/', '', 'OWNER', 'INTERNAL')).toBe('plant');
      expect(resolveAdminWorkspace('/admin/vouchers/', '', 'OWNER', 'INTERNAL')).toBe('plant');

      // Internal non-owner RECEPTIONIST is strictly scoped to plant ops
      expect(resolveAdminWorkspace('/admin/', '', 'RECEPTIONIST', 'INTERNAL')).toBe('plant');
      const recepNav = getSidebarNavForRole('plant', 'RECEPTIONIST', 'INTERNAL');
      const recepHrefs = recepNav.map((i) => i.href);
      expect(recepHrefs).not.toContain('/admin/controls/');
      expect(recepHrefs).not.toContain('/admin/owner/');
      expect(recepHrefs).not.toContain('/admin/stations/');

      // PARTNER user strictly sees partner workspace and ONLY /partner/ links (never Network CRM or HSR Plant)
      expect(resolveAdminWorkspace('/partner/', '', 'RECEPTIONIST', 'PARTNER')).toBe('partner');
      expect(resolveAdminWorkspace('/admin/enquiries/', '', 'RECEPTIONIST', 'PARTNER')).toBe('partner');
      const partnerNav = getSidebarNavForRole('partner', 'RECEPTIONIST', 'PARTNER');
      expect(partnerNav.length).toBeGreaterThan(0);
      for (const item of partnerNav) {
        expect(item.href.startsWith('/partner/')).toBe(true);
      }

      const partnerTabs = getMobileBottomTabs('partner', 'PARTNER', false);
      for (const tab of partnerTabs) {
        if (tab.href) expect(tab.href.startsWith('/partner/')).toBe(true);
      }

      // Owner Network vs Owner Plant menus use only real existing routes and expected labels
      const ownerNetworkHrefs = getSidebarNavForRole('network', 'OWNER', 'INTERNAL').map((i) => i.href);
      expect(ownerNetworkHrefs).toEqual([
        '/admin/',
        '/admin/bookings/',
        '/admin/reception/',
        '/staff/payments/',
        '/admin/enquiries/',
        '/admin/fleet-intake/',
        '/admin/stations/',
        '/partner/',
        '/admin/finance/',
        '/admin/cms/',
        '/admin/seo/',
        '/admin/controls/',
        '/admin/owner/',
      ]);
      const ownerPlantHrefs = getSidebarNavForRole('plant', 'OWNER', 'INTERNAL').map((i) => i.href);
      expect(ownerPlantHrefs).toEqual([
        '/admin/?workspace=plant',
        '/staff/testing/',
        '/staff/certificates/',
        '/staff/search/',
        '/admin/bays-equipment/',
        '/admin/cylinder-register/',
        '/admin/records/',
        '/admin/reminders/',
        '/admin/vouchers/',
        '/admin/enquiries/?workspace=plant',
        '/admin/finance/?workspace=plant',
      ]);
    });

    it('removes fake 300 BAR telemetry & clipped topbar links, keeps collapsible rail, and separates Network vs Plant pages', async () => {
      const [adminLayout, customerLayout, adminIndex, adminFinance] = await Promise.all([
        fs.readFile(path.resolve(process.cwd(), 'src/layouts/AdminLayout.astro'), 'utf8'),
        fs.readFile(path.resolve(process.cwd(), 'src/layouts/CustomerLayout.astro'), 'utf8'),
        fs.readFile(path.resolve(process.cwd(), 'src/pages/admin/index.astro'), 'utf8'),
        fs.readFile(path.resolve(process.cwd(), 'src/pages/admin/finance.astro'), 'utf8'),
      ]);

      expect(adminLayout).not.toContain('300 BAR READY');
      expect(adminLayout).not.toContain('Testing Station Lab');
      expect(adminLayout).toContain('--sidebar-w: 240px');
      expect(adminLayout).toContain('--sidebar-collapsed-w: 64px');
      expect(adminLayout).toContain('--topbar-h: 56px');
      expect(adminLayout).toContain('hsr_admin_sidebar_collapsed');
      expect(adminLayout).toContain('HSR Network');
      expect(adminLayout).toContain('HSR Plant');
      expect(adminLayout).toContain('env(safe-area-inset-bottom)');
      // Duplicated topbar shortcut links must NOT appear in top-command-bar
      const topbarSection = adminLayout.slice(
        adminLayout.indexOf('<header class="top-command-bar">'),
        adminLayout.indexOf('</header>')
      );
      expect(topbarSection).not.toContain('Reception Queue');
      expect(topbarSection).not.toContain('quick-nav-btn"');

      // Customer mobile dock includes Home / Bookings / Vehicles / Payments / More at <1024px with safe-area padding
      expect(customerLayout).toContain('env(safe-area-inset-bottom)');
      expect(customerLayout).toContain('max-width: 1023px');
      expect(customerLayout).toContain('/user/profile/');

      // Admin overview & finance isolate station_bookings/booking_platform_fees (network) from bookings/payments (plant)
      expect(adminIndex).toContain('station_bookings');
      expect(adminIndex).toContain("workspace === 'network'");
      expect(adminFinance).toContain('booking_platform_fees');
    });
  });

  describe('Step 3 — Full-Width Vertical Enquiries CRM & Leaderboard E2E Exclusion', () => {
    it('excludes e2e test stations from Enquiries leaderboard unless test mode is enabled', async () => {
      const db = createMockD1();
      const env = makeEnv(db);
      const ownerCookie = await seedStaffCookie(db, env, {
        email: 'owner-crm@hsr.test',
        role: 'OWNER',
        accountScope: 'INTERNAL',
      });

      await db
        .prepare(
          `INSERT INTO stations (
            id, name, peso_license_no, peso_valid_until, state, district, city_or_hub, address_line,
            onboarding_status, booking_consent, price_visibility
          ) VALUES
            ('real-partner-stn', 'Real Gurugram Testing', 'A/G/NC/HN/111', '2029-12-31', 'Haryana', 'Gurugram', 'Manesar', 'NH-48', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'ON_REQUEST'),
            ('e2e-partner-active', 'E2E Active PESO Partner Plant', 'A/G/NC/HN/E2E/01', '2029-12-31', 'Haryana', 'Rewari', 'Dharuhera', 'NH-48', 'PARTNER_ACTIVE', 'BOOKING_ENABLED', 'CONFIRMED')`
        )
        .run();

      // Default production mode excludes e2e-* stations
      const prodRes = await adminEnquiriesGet({
        request: new Request('https://hsrcng.app/api/admin/enquiries/', { headers: { cookie: ownerCookie } }),
        url: new URL('https://hsrcng.app/api/admin/enquiries/'),
        locals: { runtime: { env } },
      } as any);
      expect(prodRes.status).toBe(200);
      const prodJson: any = await prodRes.json();
      const prodLbIds = prodJson.data.leaderboard.map((r: any) => r.station_id);
      expect(prodLbIds).toContain('real-partner-stn');
      expect(prodLbIds).not.toContain('e2e-partner-active');

      // Unconditional E2E leaderboard exclusion keeps e2e-* stations out even in TEST_MODE=1
      const testRes = await adminEnquiriesGet({
        request: new Request('https://hsrcng.app/api/admin/enquiries/', { headers: { cookie: ownerCookie } }),
        url: new URL('https://hsrcng.app/api/admin/enquiries/'),
        locals: { runtime: { env: makeEnv(db, { TEST_MODE: '1' }) } },
      } as any);
      const testJson: any = await testRes.json();
      expect(testJson.data.leaderboard.map((r: any) => r.station_id)).not.toContain('e2e-partner-active');

      const enqSrc = await fs.readFile(path.resolve(process.cwd(), 'src/pages/admin/enquiries.astro'), 'utf8');
      expect(enqSrc).toContain('id="leaderboard-search"');
      expect(enqSrc).toContain('tabular-nums');
      expect(enqSrc).toContain('crm-stacked');
    });
  });

  describe('Step 4 — Central Pricing Privacy Policy (Zero ON_REQUEST Leakage)', () => {
    it('never leaks private ON_REQUEST tariffs or raw car_station_tariff_inr across projection, public APIs, and SSR templates', async () => {
      // 1. Unit check: ON_REQUEST with populated private/legacy columns MUST suppress all numeric prices
      const privateProj = projectPublicStationPricing({
        price_visibility: 'ON_REQUEST',
        price_display_mode: 'EXACT',
        pricing_display_mode: 'FIXED',
        car_station_tariff_inr: 1650,
        truck_station_tariff_per_cyl_inr: 1450,
        car_base_inr: 1650,
        car_gst_mode: 'EXCL_GST',
        car_exact_total_inr: 1947,
        truck_exact_total_inr: 1450,
        bus_exact_total_inr: 2600,
        car_price_inr_min: 1650,
        car_price_inr_max: 1947,
        commercial_price_note: 'Private ₹1450/cyl note',
      });
      expect(privateProj.priceVisibility).toBe('ON_REQUEST');
      expect(privateProj.legacyPricingDisplayMode).toBe('CALL_FOR_PRICE');
      expect(privateProj.carTariffInr).toBeNull();
      expect(privateProj.truckTariffPerCylInr).toBeNull();
      expect(privateProj.busTariffPerCylInr).toBeNull();
      expect(privateProj.carExactTotalInr).toBeNull();
      expect(privateProj.truckExactTotalInr).toBeNull();
      expect(privateProj.busExactTotalInr).toBeNull();
      expect(privateProj.carPriceInrMin).toBeNull();
      expect(privateProj.carPriceInrMax).toBeNull();
      expect(privateProj.commercialPriceNote).toBeNull();
      expect(privateProj.bookingChargeLabel).toContain('Confirm directly with station');

      // 2. GST accuracy check preserved
      const exclProj = projectPublicStationPricing({
        peso_license_no: 'GCT/TEST',
        peso_valid_until: '2099-12-31',
        price_visibility: 'CONFIRMED',
        price_display_mode: 'ROUNDED_100',
        car_base_inr: 1600,
        car_gst_mode: 'EXCL_GST',
        truck_base_inr: 2200,
        truck_gst_mode: 'INCL_GST',
      });
      expect(exclProj.carExactTotalInr).toBe(1888);
      expect(exclProj.pricingSummary.classes.CAR.detailLabel).toBe('₹1,888/cyl (₹1,600 + 18% GST)');
      expect(exclProj.truckExactTotalInr).toBe(2200);

      // 3. End-to-end API zero-leak verification against D1 fixture with secret internal tariff = 1675
      const db = createMockD1();
      const env = makeEnv(db);
      await db.exec(`DELETE FROM stations WHERE directory_ref_code IS NOT NULL`);
      await db
        .prepare(
          `INSERT INTO stations (
            id, name, legal_entity_name, peso_license_no, peso_valid_until,
            state, district, city_or_hub, address_line, pincode,
            supports_cars, supports_heavy_trucks_buses,
            car_station_tariff_inr, truck_station_tariff_per_cyl_inr,
            default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
            pricing_display_mode, price_visibility, price_display_mode,
            car_base_inr, car_gst_mode, car_exact_total_inr,
            car_price_inr_min, car_price_inr_max,
            verification_notes, vehicle_scope_json,
            onboarding_status, booking_consent
          ) VALUES (
            'axn-private-stn', 'AXN Test Private Tariff', 'AXN Testing Labs',
            'A/G/NC/HN/998', '2029-12-31', 'Haryana', 'Rewari', 'Dharuhera', 'NH-48 Sector 6', '123106',
            1, 1, 1675, 1425, 0, 0, 'FIXED', 'ON_REQUEST', 'EXACT',
            1675, 'INCL_GST', 1675, 1675, 1875,
            'INTERNAL ONLY DO NOT EXPOSE', '{"secret":true}',
            'PARTNER_ACTIVE', 'BOOKING_ENABLED'
          )`
        )
        .run();

      const slotDate = nextWeekdayIso(2);
      const dow = new Date(`${slotDate}T00:00:00Z`).getUTCDay();
      await db
        .prepare(
          `INSERT INTO station_weekday_quotas (
            station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
            vehicle_class, max_vehicles, max_cylinders, is_enabled
          ) VALUES ('axn-private-stn', ?, 'HR_0900', '09:00', '10:00', 'ANY', 3, 12, 1)`
        )
        .bind(dow)
        .run();

      const [dirRes, searchRes, reserveGetRes, publicList] = await Promise.all([
        directoryGet({
          request: new Request('https://hsrcng.app/api/public/directory/'),
          locals: { runtime: { env } },
        } as any),
        searchCngGet({
          request: new Request('https://hsrcng.app/api/public/search-cng/?q=AXN'),
          url: new URL('https://hsrcng.app/api/public/search-cng/?q=AXN'),
          locals: { runtime: { env } },
        } as any),
        reserveSlotGet({
          request: new Request(`https://hsrcng.app/api/booking/reserve-slot/?stationId=axn-private-stn&date=${slotDate}`),
          url: new URL(`https://hsrcng.app/api/booking/reserve-slot/?stationId=axn-private-stn&date=${slotDate}`),
          locals: { runtime: { env } },
        } as any),
        fetchPublicStations(db as unknown as D1Database),
      ]);

      const dirText = await dirRes.text();
      const searchText = await searchRes.text();
      const reserveGetText = await reserveGetRes.text();
      const publicText = JSON.stringify(publicList);

      for (const blob of [dirText, searchText, reserveGetText, publicText]) {
        expect(blob).not.toContain('1675');
        expect(blob).not.toContain('1425');
        expect(blob).not.toContain('1875');
        expect(blob).not.toContain('INTERNAL ONLY DO NOT EXPOSE');
      }
      expect(dirText).not.toContain('verification_notes');
      expect(dirText).not.toContain('vehicle_scope_json');

      // reserve-slot POST on ON_REQUEST station must NOT return 1675 or imply 0₹ station charges
      const bookRes = await reserveSlotPost({
        request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
          body: JSON.stringify({
            stationId: 'axn-private-stn',
            slotDate,
            slotCode: 'HR_0900',
            reportingSlotTime: '09:00 AM',
            vehicleRegistration: 'HR47AX0001',
            vehicleClass: 'CAR',
            bookedCylinderCount: 1,
            customerName: 'Privacy Test',
            customerMobile: '9811223344',
            acceptedDisclosures: true,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(bookRes.status).toBe(201);
      const bookJson: any = await bookRes.json();
      expect(bookJson.data.bookingId).toMatch(/^sb_/);
      expect(bookJson.data.stationPayableInr).toBeNull();
      expect(bookJson.data.stationPayableDisplay).toContain('Confirm directly with station');
      expect(JSON.stringify(bookJson)).not.toContain('1675');

      // 4. SSR pages remove raw SELECT * / raw car_station_tariff_inr interpolation
      const [slugSrc, bookStnSrc, citySrc, dirSrc] = await Promise.all([
        fs.readFile(path.resolve(process.cwd(), 'src/pages/stations/[slug].astro'), 'utf8'),
        fs.readFile(path.resolve(process.cwd(), 'src/pages/book/[station].astro'), 'utf8'),
        fs.readFile(path.resolve(process.cwd(), 'src/pages/cng-hydrotesting/[city].astro'), 'utf8'),
        fs.readFile(path.resolve(process.cwd(), 'src/pages/api/public/directory.ts'), 'utf8'),
      ]);
      expect(dirSrc).not.toContain('SELECT *');
      expect(slugSrc).not.toContain('station.car_station_tariff_inr');
      expect(bookStnSrc).not.toContain('station.car_station_tariff_inr}');
      expect(citySrc).not.toContain('s.car_station_tariff_inr');
    });
  });

  describe('Step 5 — Marketplace Booking Step Order, Car/Truck/Bus Separation & sb_... Isolation', () => {
    it('enforces sb_...-only path in InlineBooking, contact before date and station, 1-hr reporting slot, and Truck and Bus default to 4 cylinders', async () => {
      const inlineSrc = await fs.readFile(path.resolve(process.cwd(), 'src/components/booking/InlineBooking.tsx'), 'utf8');

      // Never fall back to legacy create-hold / 20-minute bookings on /book/
      expect(inlineSrc).not.toContain('/api/booking/create-hold/');
      expect(inlineSrc).not.toContain('/api/public/availability/');

      expect(inlineSrc).toContain("kind === 'CAR' ? 1 : 4");
      expect(inlineSrc).toContain('reportingSlotTime');
      expect(inlineSrc).toContain('!onlineCount(cylinders)');
      expect(inlineSrc).not.toContain('type="email"');
      const formStartIdx = inlineSrc.indexOf('className="hsr-checkout"');
      const step1Idx = inlineSrc.indexOf('Vehicle & Cylinders', formStartIdx);
      const step2Idx = inlineSrc.indexOf('Contact Details', formStartIdx);
      const step3Idx = inlineSrc.indexOf('Date & Time', formStartIdx);
      const step4Idx = inlineSrc.indexOf('Choose Testing Station & Confirm', formStartIdx);
      expect(formStartIdx).toBeGreaterThan(-1);
      expect(step1Idx).toBeGreaterThan(formStartIdx);
      expect(step2Idx).toBeGreaterThan(step1Idx);
      expect(step3Idx).toBeGreaterThan(step2Idx);
      expect(step4Idx).toBeGreaterThan(step3Idx);
    });

    it('filters active booking stations cleanly across 0, 1, and multi-partner fixtures while keeping hsr-primary DRAFT', async () => {
      const db = createMockD1();
      const env = makeEnv(db);
      await db.exec(`DELETE FROM stations WHERE id != 'hsr-primary'`);

      // 0-partner state: hsr-primary remains DRAFT/LISTED_ONLY -> 0 bookable stations returned
      const zeroRes = await searchCngGet({
        request: new Request('https://hsrcng.app/api/public/search-cng/?bookableOnly=1'),
        url: new URL('https://hsrcng.app/api/public/search-cng/?bookableOnly=1'),
        locals: { runtime: { env } },
      } as any);
      expect(zeroRes.status).toBe(200);
      const zeroJson: any = await zeroRes.json();
      expect(zeroJson.data.stations).toHaveLength(0);

      // 1-partner state: exactly 1 PARTNER_ACTIVE/BOOKING_ENABLED station -> client auto-preselects it
      await db
        .prepare(
          `INSERT INTO stations (
            id, name, legal_entity_name, peso_license_no, peso_valid_until,
            state, district, city_or_hub, address_line, pincode,
            supports_cars, supports_heavy_trucks_buses,
            price_visibility, price_display_mode,
            car_base_inr, car_gst_mode, car_exact_total_inr,
            onboarding_status, booking_consent
          ) VALUES (
            'stn-solo-active', 'Solo Active Hydro', 'Solo Hydro LLP',
            'A/G/NC/HN/801', '2029-12-31', 'Haryana', 'Rewari', 'Bawal', 'NH-48 Sector 2', '123501',
            1, 0, 'CONFIRMED', 'EXACT', 1750, 'INCL_GST', 1750,
            'PARTNER_ACTIVE', 'BOOKING_ENABLED'
          )`
        )
        .run();

      await db.prepare(`INSERT INTO station_weekday_quotas
        (station_id, day_of_week, slot_code, slot_start_time, slot_end_time, vehicle_class)
        VALUES (?, 1, 'AM_0900', '09:00', '10:00', 'ANY')`).bind('stn-solo-active').run();
      const oneRes = await searchCngGet({
        request: new Request('https://hsrcng.app/api/public/search-cng/?bookableOnly=1'),
        url: new URL('https://hsrcng.app/api/public/search-cng/?bookableOnly=1'),
        locals: { runtime: { env } },
      } as any);
      expect(oneRes.status).toBe(200);
      const oneJson: any = await oneRes.json();
      expect(oneJson.data.stations).toHaveLength(1);
      expect(oneJson.data.stations[0].id).toBe('stn-solo-active');
      expect(oneJson.data.stations[0].station_name).toBe('Solo Active Hydro');

      // Multi-partner state: second PARTNER_ACTIVE/BOOKING_ENABLED station appears in directory search
      await db
        .prepare(
          `INSERT INTO stations (
            id, name, legal_entity_name, peso_license_no, peso_valid_until,
            state, district, city_or_hub, address_line, pincode,
            supports_cars, supports_heavy_trucks_buses,
            price_visibility, price_display_mode,
            car_base_inr, car_gst_mode, car_exact_total_inr,
            onboarding_status, booking_consent
          ) VALUES (
            'stn-second-active', 'Second Active Hydro', 'Second Hydro LLP',
            'A/G/NC/HN/802', '2029-12-31', 'Haryana', 'Gurugram', 'Manesar', 'Sector 8 IMT', '122051',
            1, 1, 'ON_REQUEST', 'EXACT', 1925, 'INCL_GST', 1925,
            'PARTNER_ACTIVE', 'BOOKING_ENABLED'
          )`
        )
        .run();

      await db.prepare(`INSERT INTO station_weekday_quotas
        (station_id, day_of_week, slot_code, slot_start_time, slot_end_time, vehicle_class)
        VALUES (?, 1, 'AM_0900', '09:00', '10:00', 'ANY')`).bind('stn-second-active').run();
      const multiRes = await searchCngGet({
        request: new Request('https://hsrcng.app/api/public/search-cng/?bookableOnly=1'),
        url: new URL('https://hsrcng.app/api/public/search-cng/?bookableOnly=1'),
        locals: { runtime: { env } },
      } as any);
      expect(multiRes.status).toBe(200);
      const multiJson: any = await multiRes.json();
      expect(multiJson.data.stations).toHaveLength(2);
      expect(JSON.stringify(multiJson)).not.toContain('1925');
      expect(multiJson.data.stations.some((s: any) => s.id === 'hsr-primary')).toBe(false);
    });

    it('creates sb_... bookings exclusively (0 legacy bookings), differentiates Car/Truck/Bus pricing, and supports ₹0 ARRIVED/NO_SHOW', async () => {
      const db = createMockD1();
      const env = makeEnv(db);

      await db
        .prepare(
          `INSERT INTO stations (
            id, name, legal_entity_name, peso_license_no, peso_valid_until,
            state, district, city_or_hub, address_line, pincode,
            supports_cars, supports_heavy_trucks_buses,
            price_visibility, price_display_mode,
            car_base_inr, car_gst_mode, car_exact_total_inr,
            truck_base_inr, truck_gst_mode, truck_exact_total_inr,
            bus_base_inr, bus_gst_mode, bus_exact_total_inr,
            default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
            onboarding_status, booking_consent
          ) VALUES (
            'stn-multi-class', 'Multi-Class Hydro Station', 'Multi Hydro LLP',
            'A/G/NC/HN/777', '2029-12-31', 'Haryana', 'Rewari', 'Dharuhera', 'NH-48 KM 72', '123106',
            1, 1, 'CONFIRMED', 'EXACT',
            1600, 'INCL_GST', 1600,
            2100, 'INCL_GST', 2100,
            2600, 'INCL_GST', 2600,
            0, 0,
            'PARTNER_ACTIVE', 'BOOKING_ENABLED'
          )`
        )
        .run();

      const partnerCookie = await seedStaffCookie(db, env, {
        email: 'ops-bus@station.in',
        role: 'RECEPTIONIST',
        accountScope: 'PARTNER',
        stationId: 'stn-multi-class',
      });

      const slotDate = nextWeekdayIso(3);
      const dow = new Date(`${slotDate}T00:00:00Z`).getUTCDay();
      await db
        .prepare(
          `INSERT INTO station_weekday_quotas (
            station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
            vehicle_class, max_vehicles, max_cylinders, is_enabled
          ) VALUES ('stn-multi-class', ?, 'HR_1000', '10:00', '11:00', 'ANY', 4, 24, 1)`
        )
        .bind(dow)
        .run();

      // Reserve Bus slot (2 cylinders * 2600 = 5200, NOT conflated with Truck 2100*2 = 4200)
      const busRes = await reserveSlotPost({
        request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
          body: JSON.stringify({
            stationId: 'stn-multi-class',
            slotDate,
            slotCode: 'HR_1000',
            reportingSlotTime: '10:00 AM',
            vehicleRegistration: 'HR47BS1001',
            vehicleClass: 'BUS',
            bookedCylinderCount: 2,
            customerName: 'Coach Travels',
            customerMobile: '9877665544',
            acceptedDisclosures: true,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(busRes.status).toBe(201);
      const busJson: any = await busRes.json();
      expect(busJson.data.bookingId).toMatch(/^sb_/);
      expect(busJson.data.stationPayableInr).toBe(5200);
      expect(busJson.data.platformFeeInr).toBe(0);
      expect(busJson.data.status).toBe('CONFIRMED');

      // Zero rows touched in legacy 20-min `bookings` table
      const legacyCount = await db.prepare('SELECT COUNT(*) AS c FROM bookings').first<{ c: number }>();
      expect(legacyCount?.c).toBe(0);

      // Reserve a second Truck booking on ₹0 fee & test ARRIVED / NO_SHOW check-in
      const truckRes = await reserveSlotPost({
        request: new Request('https://hsrcng.app/api/booking/reserve-slot/', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app' },
          body: JSON.stringify({
            stationId: 'stn-multi-class',
            slotDate,
            slotCode: 'HR_1000',
            reportingSlotTime: '10:00 AM',
            vehicleRegistration: 'HR47TR2002',
            vehicleClass: 'TRUCK',
            bookedCylinderCount: 4,
            customerName: 'Cargo Carrier',
            customerMobile: '9877665500',
            acceptedDisclosures: true,
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(truckRes.status).toBe(201);
      const truckJson: any = await truckRes.json();
      expect(truckJson.data.stationPayableInr).toBe(8400);

      const arriveRes = await partnerSchedulePost({
        request: new Request('https://hsrcng.app/api/partner/schedule/', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app', cookie: partnerCookie },
          body: JSON.stringify({
            action: 'UPDATE_BOOKING_STATUS',
            stationId: 'stn-multi-class',
            bookingId: busJson.data.bookingId,
            status: 'ARRIVED',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(arriveRes.status).toBe(200);
      expect(((await arriveRes.json()) as any).data.status).toBe('CHECKED_IN');

      const noShowRes = await partnerSchedulePost({
        request: new Request('https://hsrcng.app/api/partner/schedule/', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'https://hsrcng.app', cookie: partnerCookie },
          body: JSON.stringify({
            action: 'UPDATE_BOOKING_STATUS',
            stationId: 'stn-multi-class',
            bookingId: truckJson.data.bookingId,
            status: 'NO_SHOW',
          }),
        }),
        locals: { runtime: { env } },
      } as any);
      expect(noShowRes.status).toBe(200);
      expect(((await noShowRes.json()) as any).data.status).toBe('NO_SHOW');
    });
  });
});
