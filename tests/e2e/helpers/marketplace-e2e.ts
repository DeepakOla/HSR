import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';

export const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4321';
export const OWNER_EMAIL = process.env.HSR_E2E_OWNER_EMAIL || 'e2e-owner@hsr.test';
export const STAFF_EMAIL = process.env.HSR_E2E_STAFF_EMAIL || 'e2e-staff@hsr.test';
export const EPHEMERAL_DEV_PIN = crypto.randomBytes(12).toString('hex');
export const OWNER_PIN = process.env.HSR_E2E_OWNER_PIN || EPHEMERAL_DEV_PIN;
export const STAFF_PIN = process.env.HSR_E2E_STAFF_PIN || EPHEMERAL_DEV_PIN;
export const DEV_OTP = process.env.HSR_E2E_DEV_OTP || '123456';

let staffAuthCounter = 1;
let customerAuthCounter = 1;

export const E2E_STATIONS = {
  ACTIVE: 'e2e-partner-active',
  ZERO_FEE: 'e2e-partner-zero-fee',
  EXPIRED_PESO: 'e2e-partner-expired-peso',
  PAUSED: 'e2e-partner-paused',
} as const;

export const E2E_PLATES = {
  VALID: 'HR99EA0001',
  OVERDUE: 'HR99EB0002',
  FIELD_P3: 'HR99EC0003',
  UNKNOWN: 'HR99UK9999',
  FIELD_P3_MOBILE: '9899001122',
} as const;

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function hashStaffPasswordNode(plain: string): string {
  const salt = crypto.randomBytes(16);
  const iterations = 100_000;
  const derived = crypto.pbkdf2Sync(plain, salt, iterations, 32, 'sha256');
  return `pbkdf2_sha256$${iterations}$${toBase64Url(salt)}$${toBase64Url(derived)}`;
}

export function getLocalD1Path(): string {
  const dir = path.resolve(process.cwd(), '.cloudflare/state/v3/d1/miniflare-D1DatabaseObject');
  if (!fs.existsSync(dir)) {
    throw new Error(
      `Local D1 directory not found at ${dir}. Run "npm run db:migrate:local" before running E2E tests.`
    );
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sqlite') && !f.includes('metadata'));
  if (files.length === 0) {
    throw new Error(
      `No D1 SQLite database file found in ${dir}. Run "npm run db:migrate:local" first.`
    );
  }
  return path.join(dir, files[0]);
}

export function openLocalD1(): DatabaseSync {
  return new DatabaseSync(getLocalD1Path());
}

export function getTableColumns(db: DatabaseSync, tableName: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

export function todayIst(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function addDaysIst(isoDate: string, deltaDays: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export function getPastDateIst(daysAgo = 7): string {
  return addDaysIst(todayIst(), -Math.abs(daysAgo));
}

export function getNextWeekdayIst(minDaysAhead = 1): string {
  let candidate = addDaysIst(todayIst(), minDaysAhead);
  for (let i = 0; i < 14; i++) {
    const dow = new Date(`${candidate}T00:00:00Z`).getUTCDay();
    if (dow >= 1 && dow <= 5) return candidate;
    candidate = addDaysIst(candidate, 1);
  }
  return candidate;
}

export function getNextSpecificWeekdayIst(targetDow: number, minDaysAhead = 1): string {
  let candidate = addDaysIst(todayIst(), minDaysAhead);
  for (let i = 0; i < 14; i++) {
    const dow = new Date(`${candidate}T00:00:00Z`).getUTCDay();
    if (dow === targetDow) return candidate;
    candidate = addDaysIst(candidate, 1);
  }
  return candidate;
}

export function getNextWeekendIst(minDaysAhead = 1): string {
  let candidate = addDaysIst(todayIst(), minDaysAhead);
  for (let i = 0; i < 14; i++) {
    const dow = new Date(`${candidate}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) return candidate;
    candidate = addDaysIst(candidate, 1);
  }
  return candidate;
}

export function ensureDailySlotSnapshots(db: DatabaseSync, serviceDate: string): void {
  const existing = db
    .prepare(
      'SELECT COUNT(*) AS cnt FROM daily_slot_snapshots WHERE service_date = ? AND is_closed = 0'
    )
    .get(serviceDate) as { cnt: number };
  if ((existing?.cnt ?? 0) > 0) return;

  const snapCols = getTableColumns(db, 'daily_slot_snapshots');
  const tmplCols = getTableColumns(db, 'slot_templates');
  const maxVerRow = db
    .prepare('SELECT MAX(config_version) AS maxVer FROM slot_templates')
    .get() as { maxVer: number | null };
  const configVer = maxVerRow?.maxVer ?? 1;

  const templates = db
    .prepare('SELECT * FROM slot_templates WHERE config_version = ? ORDER BY sort_order ASC')
    .all(configVer) as Array<Record<string, any>>;
  if (templates.length === 0) return;

  const dow = new Date(`${serviceDate}T00:00:00Z`).getUTCDay();

  for (const t of templates) {
    const cols = [
      'service_date',
      'weekday',
      'slot_template_id',
      'config_version',
      'slot_label_en',
      'slot_label_hi',
      'start_time',
      'end_time',
      'slot_capacity',
      'daily_capacity',
      'is_closed',
    ];
    const vals: unknown[] = [
      serviceDate,
      dow,
      t.id,
      configVer,
      t.slot_label_en,
      t.slot_label_hi,
      t.start_time,
      t.end_time,
      t.slot_capacity ?? 1,
      25,
      0,
    ];
    if (snapCols.has('interval_minutes')) {
      cols.push('interval_minutes');
      vals.push(tmplCols.has('interval_minutes') ? (t.interval_minutes ?? 20) : 20);
    }
    if (snapCols.has('is_public')) {
      cols.push('is_public');
      vals.push(1);
    }
    const placeholders = cols.map(() => '?').join(', ');
    db.prepare(
      `INSERT OR IGNORE INTO daily_slot_snapshots (${cols.join(', ')}) VALUES (${placeholders})`
    ).run(...(vals as Array<string | number | null>));
  }
}

export function seedMarketplaceFixtures(): void {
  const db = openLocalD1();
  try {
    db.exec('PRAGMA foreign_keys = ON;');

    // Ensure business_settings has usable dev UPI & reminder settings
    const bs = db
      .prepare('SELECT vpa_id, vpa_payee_name, city, enable_public_reminders FROM business_settings WHERE id = 1')
      .get() as Record<string, any> | undefined;
    if (bs) {
      const nextVpa = !bs.vpa_id || bs.vpa_id === 'SETUP_REQUIRED' ? 'hsrgreenenergy@okhdfcbank' : bs.vpa_id;
      const nextPayee =
        !bs.vpa_payee_name || bs.vpa_payee_name === 'SETUP_REQUIRED'
          ? 'HSR Green Energy'
          : bs.vpa_payee_name;
      const nextCity = !bs.city || bs.city === 'SETUP_REQUIRED' ? 'Rewari' : bs.city;
      db.prepare(
        `UPDATE business_settings
         SET vpa_id = ?, vpa_payee_name = ?, city = ?, enable_public_reminders = 1
         WHERE id = 1`
      ).run(nextVpa, nextPayee, nextCity);
    }

    // Schema-adaptive platform_settings defaults (0018 fee labels if columns exist)
    const psCols = getTableColumns(db, 'platform_settings');
    db.prepare('UPDATE platform_settings SET booking_enabled = 1 WHERE id = 1').run();
    if (psCols.has('car_fee_label_en')) {
      db.prepare(
        `UPDATE platform_settings
         SET car_fee_label_en = COALESCE(car_fee_label_en, 'Express Slot Pass'),
             car_fee_label_hi = COALESCE(car_fee_label_hi, 'एक्सप्रेस स्लॉट पास'),
             truck_fee_label_en = COALESCE(truck_fee_label_en, 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee'),
             truck_fee_label_hi = COALESCE(truck_fee_label_hi, 'सेम-डे ट्रक बे आरक्षण एवं वाहन समन्वय शुल्क')
         WHERE id = 1`
      ).run();
    }

    // Schema-adaptive staff_users defaults + isolated E2E staff accounts with ephemeral PBKDF2 hashes
    const suCols = getTableColumns(db, 'staff_users');
    if (suCols.has('default_station_id') && suCols.has('can_access_all_stations')) {
      db.prepare(
        `UPDATE staff_users
         SET default_station_id = COALESCE(default_station_id, 'hsr-primary'),
             can_access_all_stations = CASE WHEN role = 'OWNER' THEN 1 ELSE 0 END`
      ).run();
    }

    const ownerHash = hashStaffPasswordNode(OWNER_PIN);
    const staffHash = hashStaffPasswordNode(STAFF_PIN);

    const upsertStaffUser = (
      email: string,
      role: 'OWNER' | 'RECEPTIONIST',
      staffRole: 'ADMIN_OWNER' | 'RECEPTIONIST',
      pwHash: string,
      canAll: number,
      defaultStn: string
    ) => {
      if (suCols.has('default_station_id') && suCols.has('can_access_all_stations')) {
        db.prepare(
          `INSERT INTO staff_users (
            email, username_or_email, full_name, role, staff_role, password_hash,
            can_verify_payments, default_station_id, can_access_all_stations, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 1)
          ON CONFLICT(email) DO UPDATE SET
            role = excluded.role,
            staff_role = excluded.staff_role,
            password_hash = excluded.password_hash,
            default_station_id = excluded.default_station_id,
            can_access_all_stations = excluded.can_access_all_stations,
            is_active = 1`
        ).run(email, email, `E2E ${staffRole}`, role, staffRole, pwHash, defaultStn, canAll);
      } else {
        db.prepare(
          `INSERT INTO staff_users (
            email, username_or_email, full_name, role, staff_role, password_hash,
            can_verify_payments, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, 1, 1)
          ON CONFLICT(email) DO UPDATE SET
            role = excluded.role,
            staff_role = excluded.staff_role,
            password_hash = excluded.password_hash,
            is_active = 1`
        ).run(email, email, `E2E ${staffRole}`, role, staffRole, pwHash);
      }
    };

    upsertStaffUser(OWNER_EMAIL, 'OWNER', 'ADMIN_OWNER', ownerHash, 1, 'hsr-primary');

    // Seed 4 isolated E2E stations
    const upsertStation = db.prepare(`
      INSERT INTO stations (
        id, name, legal_entity_name, peso_license_no, peso_station_code, peso_valid_until,
        gstin, state, district, city_or_hub, address_line, pincode,
        contact_name, contact_phone_e164, whatsapp_phone_e164,
        supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm, daily_peso_cap_cylinders,
        car_station_tariff_inr, truck_station_tariff_per_cyl_inr, fee_model,
        default_car_platform_fee_inr, default_truck_platform_fee_per_cyl_inr, default_truck_flat_platform_fee_inr,
        price_visibility, price_display_mode,
        car_base_inr, car_gst_mode, car_exact_total_inr,
        truck_base_inr, truck_gst_mode, truck_exact_total_inr,
        is_sponsored, embed_allowed_origins, onboarding_status, booking_consent, is_owned_by_hsr, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Haryana', ?, ?, ?, '123401', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CUSTOMER_PLATFORM_FEE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        legal_entity_name = excluded.legal_entity_name,
        peso_license_no = excluded.peso_license_no,
        peso_valid_until = excluded.peso_valid_until,
        gstin = excluded.gstin,
        supports_cars = excluded.supports_cars,
        supports_heavy_trucks_buses = excluded.supports_heavy_trucks_buses,
        max_cylinder_length_mm = excluded.max_cylinder_length_mm,
        car_station_tariff_inr = excluded.car_station_tariff_inr,
        truck_station_tariff_per_cyl_inr = excluded.truck_station_tariff_per_cyl_inr,
        default_car_platform_fee_inr = excluded.default_car_platform_fee_inr,
        default_truck_flat_platform_fee_inr = excluded.default_truck_flat_platform_fee_inr,
        price_visibility = excluded.price_visibility,
        price_display_mode = excluded.price_display_mode,
        car_base_inr = excluded.car_base_inr,
        car_gst_mode = excluded.car_gst_mode,
        car_exact_total_inr = excluded.car_exact_total_inr,
        truck_base_inr = excluded.truck_base_inr,
        truck_gst_mode = excluded.truck_gst_mode,
        truck_exact_total_inr = excluded.truck_exact_total_inr,
        is_sponsored = excluded.is_sponsored,
        embed_allowed_origins = excluded.embed_allowed_origins,
        onboarding_status = excluded.onboarding_status,
        booking_consent = excluded.booking_consent,
        updated_at = datetime('now')
    `);

    upsertStation.run(
      E2E_STATIONS.ACTIVE,
      'E2E Active PESO Partner Plant',
      'E2E Energy Testing Pvt Ltd',
      'A/G/NC/HN/E2E/01',
      'E2E001',
      '2028-12-31',
      '06AAACE1234F1Z5',
      'Rewari',
      'Dharuhera Corridor',
      'NH-48 Plot 10, Dharuhera, Rewari',
      'Ramesh Ops',
      '+919910055355',
      '+919910055355',
      1,
      1,
      1950,
      30,
      1800,
      1500,
      199,
      150,
      499,
      'CONFIRMED',
      'EXACT',
      1800,
      'INCL_GST',
      1800,
      1500,
      'INCL_GST',
      1500,
      1,
      BASE_URL,
      'PARTNER_ACTIVE',
      'BOOKING_ENABLED'
    );

    upsertStation.run(
      E2E_STATIONS.ZERO_FEE,
      'E2E Zero-Fee Community Station',
      'E2E Zero Fee Hydro LLP',
      'A/G/NC/HN/E2E/02',
      'E2E002',
      '2028-12-31',
      '06AAACE2234F1Z9',
      'Gurugram',
      'Manesar Hub',
      'IMT Sector 7, Manesar',
      'Suresh Ops',
      '+919910055355',
      '+919910055355',
      1,
      1,
      1950,
      25,
      0,
      0,
      0,
      0,
      0,
      'ON_REQUEST',
      'EXACT',
      null,
      'UNCONFIRMED',
      null,
      null,
      'UNCONFIRMED',
      null,
      0,
      BASE_URL,
      'PARTNER_ACTIVE',
      'BOOKING_ENABLED'
    );

    upsertStation.run(
      E2E_STATIONS.EXPIRED_PESO,
      'E2E Expired PESO Station',
      'E2E Expired Testing Co',
      'A/G/NC/HN/E2E/EXP',
      'E2EEXP',
      '2024-01-01',
      null,
      'Rewari',
      'Bawal Industrial',
      'Sector 3, Bawal',
      'Expired Ops',
      '+919910055355',
      '+919910055355',
      1,
      0,
      1400,
      20,
      1800,
      null,
      199,
      150,
      499,
      'CONFIRMED',
      'EXACT',
      1800,
      'INCL_GST',
      1800,
      null,
      'UNCONFIRMED',
      null,
      0,
      BASE_URL,
      'PARTNER_ACTIVE',
      'LISTED_ONLY'
    );

    upsertStation.run(
      E2E_STATIONS.PAUSED,
      'E2E Paused Partner Station',
      'E2E Paused Testing Co',
      'A/G/NC/HN/E2E/PSD',
      'E2EPSD',
      '2028-12-31',
      null,
      'Rewari',
      'Khol Sector',
      'Khol Road, Rewari',
      'Paused Ops',
      '+919910055355',
      '+919910055355',
      1,
      0,
      1400,
      20,
      1800,
      null,
      199,
      150,
      499,
      'CONFIRMED',
      'EXACT',
      1800,
      'INCL_GST',
      1800,
      null,
      'UNCONFIRMED',
      null,
      0,
      BASE_URL,
      'PAUSED',
      'LISTED_ONLY'
    );

    upsertStaffUser(STAFF_EMAIL, 'RECEPTIONIST', 'RECEPTIONIST', staffHash, 0, E2E_STATIONS.ACTIVE);
    db.prepare(
      `INSERT INTO station_staff_access (station_id, user_identifier, role, is_active)
       VALUES (?, ?, 'STATION_OPERATOR', 1)
       ON CONFLICT(station_id, user_identifier) DO UPDATE SET is_active = 1`
    ).run(E2E_STATIONS.ACTIVE, STAFF_EMAIL.toLowerCase());

    // Clear stale E2E station allocations, overrides, and bookings for clean runs
    for (const sid of Object.values(E2E_STATIONS)) {
      db.prepare('DELETE FROM station_slot_allocations WHERE station_id = ?').run(sid);
      db.prepare('DELETE FROM station_date_overrides WHERE station_id = ?').run(sid);
      db.prepare('DELETE FROM booking_platform_fees WHERE station_id = ?').run(sid);
      db.prepare('DELETE FROM station_bookings WHERE station_id = ?').run(sid);
    }

    // Seed Mon-Fri weekday quotas for ACTIVE & ZERO_FEE
    const upsertQuota = db.prepare(`
      INSERT INTO station_weekday_quotas (
        station_id, day_of_week, slot_code, slot_start_time, slot_end_time,
        vehicle_class, max_vehicles, max_cylinders, is_enabled, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
      ON CONFLICT(station_id, day_of_week, slot_code) DO UPDATE SET
        slot_start_time = excluded.slot_start_time,
        slot_end_time = excluded.slot_end_time,
        vehicle_class = excluded.vehicle_class,
        max_vehicles = excluded.max_vehicles,
        max_cylinders = excluded.max_cylinders,
        is_enabled = 1,
        updated_at = datetime('now')
    `);

    for (const sid of [E2E_STATIONS.ACTIVE, E2E_STATIONS.ZERO_FEE]) {
      for (const dow of [1, 2, 3, 4, 5]) {
        upsertQuota.run(sid, dow, 'AM_0900_CAR', '09:00', '11:30', 'CAR', 5, 15);
        upsertQuota.run(sid, dow, 'AM_1100_TRUCK', '11:30', '14:30', 'TRUCK_BUS', 3, 18);
      }
    }

    // Ensure daily_slot_snapshots exist for the next 7 IST days
    const today = todayIst();
    for (let offset = 1; offset <= 7; offset++) {
      ensureDailySlotSnapshots(db, addDaysIst(today, offset));
    }

    // Restore standard vehicle_categories 1-8 = 50000, 9-12 = null
    db.prepare('UPDATE vehicle_categories SET advance_paise = 50000 WHERE cylinder_count <= 8 AND is_active = 1').run();
    db.prepare('UPDATE vehicle_categories SET advance_paise = NULL WHERE cylinder_count > 8 AND is_active = 1').run();

    // Seed F2 lookup vehicles + cylinder_register + Priority-3 field vehicle
    const upsertVehicle = (
      reg: string,
      displayReg: string,
      category: string,
      cylCount: number,
      partyId: string | null,
      lastDate: string | null,
      dueDate: string | null
    ): number => {
      db.prepare(
        `INSERT INTO vehicles (
          registration_normalized, registration_display, normalized_reg_no, display_reg_no,
          vehicle_type, vehicle_category, default_cylinder_count, owner_party_id,
          last_test_date, next_test_due_date, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(registration_normalized) DO UPDATE SET
          registration_display = excluded.registration_display,
          normalized_reg_no = excluded.normalized_reg_no,
          display_reg_no = excluded.display_reg_no,
          vehicle_category = excluded.vehicle_category,
          default_cylinder_count = excluded.default_cylinder_count,
          owner_party_id = excluded.owner_party_id,
          last_test_date = excluded.last_test_date,
          next_test_due_date = excluded.next_test_due_date,
          is_active = 1`
      ).run(
        reg,
        displayReg,
        reg,
        displayReg,
        category === 'TRUCK_BUS' ? 'Truck' : 'Car',
        category,
        cylCount,
        partyId,
        lastDate,
        dueDate
      );
      const row = db
        .prepare('SELECT id FROM vehicles WHERE registration_normalized = ?')
        .get(reg) as { id: number };
      return row.id;
    };

    const validLastDate = addDaysIst(today, -365);
    const validDueDate = addDaysIst(today, 730);
    const validVehId = upsertVehicle(
      E2E_PLATES.VALID,
      'HR-99-EA-0001',
      'CAR',
      1,
      null,
      validLastDate,
      validDueDate
    );
    db.prepare('DELETE FROM cylinder_register WHERE vehicle_id = ?').run(validVehId);
    db.prepare(
      `INSERT INTO cylinder_register (
        vehicle_id, cylinder_serial, manufacturer, actual_periodic_test_date,
        test_pressure_bar, test_result, certificate_reference, next_retest_due_date
      ) VALUES (?, 'E2E-REG-001', 'EKC', ?, '300', 'PASS', 'PESO-E2E-001', ?)`
    ).run(validVehId, validLastDate, validDueDate);

    const overdueLastDate = addDaysIst(today, -1125);
    const overdueDueDate = addDaysIst(today, -30);
    const overdueVehId = upsertVehicle(
      E2E_PLATES.OVERDUE,
      'HR-99-EB-0002',
      'CAR',
      1,
      null,
      overdueLastDate,
      overdueDueDate
    );
    db.prepare('DELETE FROM cylinder_register WHERE vehicle_id = ?').run(overdueVehId);
    db.prepare(
      `INSERT INTO cylinder_register (
        vehicle_id, cylinder_serial, manufacturer, actual_periodic_test_date,
        test_pressure_bar, test_result, certificate_reference, next_retest_due_date
      ) VALUES (?, 'E2E-REG-002', 'EKC', ?, '300', 'PASS', 'PESO-E2E-002', ?)`
    ).run(overdueVehId, overdueLastDate, overdueDueDate);

    // Priority-3 field-imported asset (vehicles + cylinders + parties + contact_phones, NO bookings)
    db.prepare(
      `INSERT INTO parties (id, party_type, full_name, email)
       VALUES ('e2e-party-003', 'AGENCY_FLEET', 'E2E Fleet Privacy Holder', 'e2e-privacy@example.test')
       ON CONFLICT(id) DO UPDATE SET full_name = excluded.full_name`
    ).run();
    db.prepare(
      `INSERT INTO contact_phones (id, phone_e164, display_phone)
       VALUES ('e2e-phone-003', '+919899001122', '9899001122')
       ON CONFLICT(phone_e164) DO UPDATE SET display_phone = excluded.display_phone`
    ).run();
    const actualPhoneRow = db
      .prepare('SELECT id FROM contact_phones WHERE phone_e164 = ?')
      .get('+919899001122') as { id: string };
    db.prepare(
      `INSERT OR IGNORE INTO party_phones (id, party_id, phone_id, relationship_label, is_primary)
       VALUES ('e2e-pp-003', 'e2e-party-003', ?, 'FLEET_SUPERVISOR', 1)`
    ).run(actualPhoneRow.id);

    const p3DueDate = addDaysIst(today, 35);
    const p3VehId = upsertVehicle(
      E2E_PLATES.FIELD_P3,
      'HR-99-EC-0003',
      'TRUCK_BUS',
      4,
      'e2e-party-003',
      '2023-05-01',
      p3DueDate
    );
    db.prepare(
      `INSERT OR IGNORE INTO party_vehicle_access (id, party_id, vehicle_id, access_role)
       VALUES ('e2e-pva-003', 'e2e-party-003', ?, 'OWNER')`
    ).run(String(p3VehId));
    db.prepare(
      `INSERT INTO cylinders (
        id, vehicle_id, serial_number, manufacturer, manufacturing_date,
        current_status, next_retest_due_date, cylinder_length_mm
      ) VALUES ('e2e-cyl-field-003', ?, 'E2ESER003', 'EKC', '2023-05', 'ACTIVE', ?, 1850)
      ON CONFLICT(manufacturer, serial_number) DO UPDATE SET
        vehicle_id = excluded.vehicle_id,
        manufacturing_date = excluded.manufacturing_date,
        current_status = 'ACTIVE',
        next_retest_due_date = excluded.next_retest_due_date`
    ).run(String(p3VehId), p3DueDate);
  } finally {
    db.close();
  }
}

export function seedCheckedInBayBooking(plate = 'HR99BA5001'): {
  bookingId: number;
  bookingCode: string;
  plate: string;
} {
  const db = openLocalD1();
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    const tomorrow = getNextWeekdayIst(1);
    ensureDailySlotSnapshots(db, tomorrow);

    const slot = db
      .prepare(
        `SELECT dss.id, dss.start_time, dss.end_time, dss.slot_label_en, dss.slot_label_hi,
                dss.slot_capacity, dss.daily_capacity, dss.config_version
         FROM daily_slot_snapshots dss
         WHERE dss.service_date = ? AND dss.is_closed = 0
           AND NOT EXISTS (SELECT 1 FROM booking_slot_allocations bsa WHERE bsa.slot_snapshot_id = dss.id)
         ORDER BY dss.config_version DESC, dss.id ASC
         LIMIT 1`
      )
      .get(tomorrow) as Record<string, any>;

    const cat = db
      .prepare('SELECT id, name_en, name_hi, base_price_paise, gst_rate_bps FROM vehicle_categories WHERE is_active = 1 LIMIT 1')
      .get() as Record<string, any>;

    db.prepare(
      `INSERT INTO customers (name, mobile_e164) VALUES ('E2E Bay Customer', '+919899004455')
       ON CONFLICT(mobile_e164) DO UPDATE SET name = excluded.name`
    ).run();
    const cust = db
      .prepare("SELECT id FROM customers WHERE mobile_e164 = '+919899004455'")
      .get() as { id: number };

    db.prepare(
      `INSERT INTO vehicles (
        registration_normalized, registration_display, normalized_reg_no, display_reg_no,
        vehicle_type, vehicle_category, default_cylinder_count, is_active
      ) VALUES (?, ?, ?, ?, 'Car', 'CAR', 1, 1)
      ON CONFLICT(registration_normalized) DO UPDATE SET is_active = 1`
    ).run(plate, plate, plate, plate);
    const veh = db
      .prepare('SELECT id FROM vehicles WHERE registration_normalized = ?')
      .get(plate) as { id: number };

    const uniqueSuffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
    const bookingCode = `HSR-E2E-${uniqueSuffix}`;
    const tokenHash = crypto.createHash('sha256').update(`tok-${uniqueSuffix}`).digest('hex');

    const total = Math.round(cat.base_price_paise * 1.18);
    const info = db
      .prepare(
        `INSERT INTO bookings (
          booking_code, booking_token, status_token_hash, source, reservation_state, payment_state,
          service_date, slot_date, slot_start_time, slot_snapshot_id, customer_id, vehicle_id, category_id,
          category_name_en_snapshot, category_name_hi_snapshot, cylinder_count_snapshot, booked_cylinder_count,
          base_price_paise_snapshot, gst_rate_bps_snapshot, gst_amount_paise_snapshot, total_price_paise_snapshot,
          advance_paise_snapshot, balance_paise_snapshot, slot_label_en_snapshot, slot_label_hi_snapshot,
          slot_start_snapshot, slot_end_snapshot, slot_capacity_snapshot, daily_capacity_snapshot,
          config_version_snapshot, booking_status, testing_status, rc_owner_name_snapshot, station_id
        ) VALUES (?, ?, ?, 'WALKIN', 'CHECKED_IN', 'PAID_AT_COUNTER', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'CHECKED_IN', 'IN_BAY_INTAKE', 'E2E Bay Customer', 'hsr-primary')`
      )
      .run(
        bookingCode,
        bookingCode,
        tokenHash,
        tomorrow,
        tomorrow,
        slot.start_time,
        slot.id,
        cust.id,
        veh.id,
        cat.id,
        cat.name_en,
        cat.name_hi,
        cat.base_price_paise,
        cat.gst_rate_bps,
        total - cat.base_price_paise,
        total,
        total,
        slot.slot_label_en,
        slot.slot_label_hi,
        slot.start_time,
        slot.end_time,
        slot.slot_capacity,
        slot.daily_capacity,
        slot.config_version
      );

    db.prepare(
      'INSERT OR IGNORE INTO booking_slot_allocations (booking_id, slot_snapshot_id, ordinal) VALUES (?, ?, 1)'
    ).run(Number(info.lastInsertRowid), slot.id);

    return { bookingId: Number(info.lastInsertRowid), bookingCode, plate };
  } finally {
    db.close();
  }
}

export async function withCategoryAdvance<T>(
  cylinderCount: number,
  advancePaise: number | null,
  fn: () => Promise<T>
): Promise<T> {
  const db = openLocalD1();
  const prev = db
    .prepare('SELECT advance_paise FROM vehicle_categories WHERE cylinder_count = ? AND is_active = 1')
    .get(cylinderCount) as { advance_paise: number | null } | undefined;
  db.prepare('UPDATE vehicle_categories SET advance_paise = ? WHERE cylinder_count = ? AND is_active = 1').run(
    advancePaise,
    cylinderCount
  );
  db.close();
  try {
    return await fn();
  } finally {
    const restoreDb = openLocalD1();
    restoreDb
      .prepare('UPDATE vehicle_categories SET advance_paise = ? WHERE cylinder_count = ? AND is_active = 1')
      .run(prev?.advance_paise ?? 50000, cylinderCount);
    restoreDb.close();
  }
}

export function cleanupMarketplaceFixtures(): void {
  const db = openLocalD1();
  try {
    db.exec('PRAGMA foreign_keys = OFF;');
    for (const sid of Object.values(E2E_STATIONS)) {
      db.prepare('DELETE FROM station_slot_allocations WHERE station_id = ?').run(sid);
      db.prepare('DELETE FROM station_date_overrides WHERE station_id = ?').run(sid);
      db.prepare('DELETE FROM station_staff_access WHERE station_id = ?').run(sid);
      db.prepare('DELETE FROM station_weekday_quotas WHERE station_id = ?').run(sid);
      db.prepare('DELETE FROM booking_platform_fees WHERE station_id = ?').run(sid);
      db.prepare('DELETE FROM station_bookings WHERE station_id = ?').run(sid);
      db.prepare('DELETE FROM stations WHERE id = ?').run(sid);
    }
    db.prepare("DELETE FROM station_staff_access WHERE user_identifier IN ('e2e-owner@hsr.test', 'e2e-staff@hsr.test')").run();
    db.prepare("DELETE FROM staff_users WHERE email IN ('e2e-owner@hsr.test', 'e2e-staff@hsr.test')").run();
    db.prepare("DELETE FROM station_bookings WHERE vehicle_registration LIKE 'HR99%'").run();
    db.prepare("DELETE FROM retest_reminders WHERE vehicle_registration LIKE 'HR99%'").run();
    db.prepare("DELETE FROM due_date_assistance_requests WHERE vehicle_registration LIKE 'HR99%'").run();
    db.prepare("DELETE FROM cylinder_test_records WHERE booking_id IN (SELECT CAST(id AS TEXT) FROM bookings WHERE booking_code LIKE 'HSR-E2E-%' OR vehicle_id IN (SELECT id FROM vehicles WHERE registration_normalized LIKE 'HR99%'))").run();
    db.prepare("DELETE FROM documents WHERE booking_id IN (SELECT CAST(id AS TEXT) FROM bookings WHERE booking_code LIKE 'HSR-E2E-%' OR vehicle_id IN (SELECT id FROM vehicles WHERE registration_normalized LIKE 'HR99%'))").run();
    db.prepare("DELETE FROM booking_slot_allocations WHERE booking_id NOT IN (SELECT id FROM bookings) OR booking_id IN (SELECT id FROM bookings WHERE booking_code LIKE 'HSR-E2E-%' OR vehicle_id IN (SELECT id FROM vehicles WHERE registration_normalized LIKE 'HR99%'))").run();
    db.prepare("DELETE FROM bookings WHERE booking_code LIKE 'HSR-E2E-%' OR vehicle_id IN (SELECT id FROM vehicles WHERE registration_normalized LIKE 'HR99%')").run();
    db.prepare("DELETE FROM cylinders WHERE id LIKE 'e2e-%' OR serial_number LIKE 'E2E%'").run();
    db.prepare("DELETE FROM cylinder_register WHERE cylinder_serial LIKE 'E2E-%'").run();
    db.prepare("DELETE FROM party_vehicle_access WHERE id LIKE 'e2e-%'").run();
    db.prepare("DELETE FROM party_phones WHERE id LIKE 'e2e-%'").run();
    db.prepare("DELETE FROM parties WHERE id LIKE 'e2e-%'").run();
    db.prepare("DELETE FROM contact_phones WHERE id LIKE 'e2e-%' OR display_phone = '9899001122'").run();
    db.prepare("DELETE FROM vehicles WHERE registration_normalized LIKE 'HR99%'").run();
    db.prepare('UPDATE vehicle_categories SET advance_paise = 50000 WHERE cylinder_count <= 8 AND is_active = 1').run();
    db.prepare('UPDATE vehicle_categories SET advance_paise = NULL WHERE cylinder_count > 8 AND is_active = 1').run();
    db.prepare('UPDATE platform_settings SET booking_enabled = 1 WHERE id = 1').run();
  } finally {
    db.close();
  }
}

export async function loginCustomer(
  page: Page,
  identifier: string,
  otp: string = DEV_OTP
): Promise<{ challengeId: string; partyId?: string }> {
  const e2eClientId = `cust-${crypto.randomUUID()}`;
  const headers: Record<string, string> = {
    Origin: BASE_URL,
    'Content-Type': 'application/json',
    'x-hsr-e2e-client': e2eClientId,
  };
  const clientIp = nextLocalE2EClientIp();
  if (clientIp) headers['cf-connecting-ip'] = clientIp;

  const reqRes = await page.request.post(`${BASE_URL}/api/auth/customer/request-challenge/`, {
    headers,
    data: { identifier },
  });
  if (!reqRes.ok()) {
    throw new Error(`request-challenge failed (${reqRes.status()}): ${await reqRes.text()}`);
  }
  const reqJson = (await reqRes.json()) as any;
  const challengeId = reqJson?.data?.challengeId ?? reqJson?.challengeId;
  if (!challengeId) throw new Error('Missing challengeId in request-challenge response');

  const verRes = await page.request.post(`${BASE_URL}/api/auth/customer/verify-challenge/`, {
    headers: { Origin: BASE_URL, 'Content-Type': 'application/json', 'x-hsr-e2e-client': e2eClientId },
    data: { challengeId, codeOrToken: otp },
  });
  if (!verRes.ok()) {
    throw new Error(`verify-challenge failed (${verRes.status()}): ${await verRes.text()}`);
  }
  const verJson = (await verRes.json()) as any;
  return {
    challengeId,
    partyId: verJson?.data?.session?.partyId,
  };
}

export async function loginCustomerViaUi(
  page: Page,
  identifier: string,
  otp: string = DEV_OTP
): Promise<void> {
  const clientIp = nextLocalE2EClientIp();
  const e2eClientId = `cust-ui-${crypto.randomUUID()}`;
  const authApiGlob = `${BASE_URL}/api/auth/customer/*`;
  await page.route(authApiGlob, async (route) => {
    const nextHeaders: Record<string, string> = {
      ...route.request().headers(),
      'x-hsr-e2e-client': e2eClientId,
    };
    if (clientIp) nextHeaders['cf-connecting-ip'] = clientIp;
    await route.continue({ headers: nextHeaders });
  });

  try {
    await page.goto('/login/?role=customer');
    await page.locator('#customer-identifier').fill(identifier);
    await page.locator('#customer-submit-btn').click();
    await page.locator('#customer-otp').waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('#customer-otp').fill(otp);
    await page.locator('#customer-submit-btn').click();
    await page.waitForURL(/\/user\//, { timeout: 15_000 });
  } finally {
    await page.unroute(authApiGlob);
  }
}

export async function loginStaff(
  page: Page,
  opts: { email?: string; pin?: string; role?: 'OWNER' | 'RECEPTIONIST' } = {}
): Promise<void> {
  const email = opts.email ?? (opts.role === 'RECEPTIONIST' ? STAFF_EMAIL : OWNER_EMAIL);
  const pin = opts.pin ?? (opts.role === 'RECEPTIONIST' ? STAFF_PIN : OWNER_PIN);
  const ipOctet = (staffAuthCounter++ % 200) + 10;

  const res = await page.request.post(`${BASE_URL}/api/admin/auth/session/`, {
    headers: {
      Origin: BASE_URL,
      'Content-Type': 'application/json',
      'cf-connecting-ip': `10.99.1.${ipOctet}`,
      'x-hsr-e2e-client': `staff-${crypto.randomUUID()}`,
    },
    data: { email, pin, password: pin },
  });
  if (!res.ok()) {
    throw new Error(`Staff login failed for ${email} (${res.status()}): ${await res.text()}`);
  }
}

function nextLocalE2EClientIp(): string | null {
  const hostname = new URL(BASE_URL).hostname;
  if (hostname !== 'localhost' && hostname !== '127.0.0.1') return null;
  const ipOctet = (customerAuthCounter++ % 200) + 10;
  return `10.99.2.${ipOctet}`;
}

export async function safeResetAndLogout(page: Page): Promise<void> {
  await page.request
    .post(`${BASE_URL}/api/auth/logout/`, {
      headers: { Origin: BASE_URL },
    })
    .catch(() => null);
  await page.context().clearCookies();
}

export async function getNextAvailableStationSlot(
  page: Page,
  stationId: string,
  slotDate: string,
  vehicleClass: 'CAR' | 'TRUCK_BUS' = 'CAR'
): Promise<{ slotCode: string; slotStartTime: string; slotEndTime: string } | null> {
  const res = await page.request.get(
    `${BASE_URL}/api/booking/reserve-slot/?stationId=${encodeURIComponent(stationId)}&date=${encodeURIComponent(slotDate)}`
  );
  if (!res.ok()) return null;
  const json = (await res.json()) as any;
  const slots: Array<any> = json?.data?.slots ?? [];
  return (
    slots.find(
      (s) => s.isAvailable && (s.vehicleClass === 'ANY' || s.vehicleClass === vehicleClass)
    ) ?? null
  );
}

export async function waitForIslandHydration(page: Page, containerSelector: string): Promise<void> {
  const container = page.locator(containerSelector).first();
  await container.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    (sel) => {
      const root = document.querySelector(sel);
      if (!root) return false;
      const island = root.querySelector('astro-island');
      return !island || !island.hasAttribute('ssr');
    },
    containerSelector,
    { timeout: 10_000 }
  );
  await page.waitForLoadState('networkidle');
}

export function attachErrorListeners(page: Page): {
  pageErrors: string[];
  consoleErrors: string[];
} {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  return { pageErrors, consoleErrors };
}
