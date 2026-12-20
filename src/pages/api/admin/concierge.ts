import { formatDeduplicatedAddress } from '../../../lib/stations-shared';
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { assertStationAccess, getStaffContext } from '../../../lib/auth';
import { extractAuditIp, prepareAuditLogStatement } from '../../../lib/audit';
import { getBusinessSettings, getDb, queryAll } from '../../../lib/db';
import { calculateNextRetestDate, isValidIsoDate, todayInIndia } from '../../../lib/expiry';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse, normalizePhoneIndian } from '../../../lib/utils';
import { validateVehicleRegistration } from '../../../lib/vehicle-registration';
import { generateDirectWaMeLink } from '../../../lib/zero-cost-messaging';

const quickAddSchema = z.object({
  action: z.literal('QUICK_ADD_VEHICLE'),
  vehicleRegistration: z.string().trim().min(4).max(20),
  ownerName: z.string().trim().min(2).max(120),
  mobile: z.string().trim().min(10).max(20),
  vehicleClass: z.enum(['CAR', 'TEMPO_LCV', 'TRUCK_BUS']).default('TRUCK_BUS'),
  cylinderCount: z.number().int().min(1).max(12).default(4),
  lastTestedDate: z.string().trim().optional().nullable(),
  dueDate: z.string().trim().optional().nullable(),
  makeModel: z.string().trim().max(80).optional().nullable(),
});

const buildWhatsappSchema = z.object({
  action: z.literal('BUILD_WHATSAPP'),
  stationId: z.string().trim().min(2).max(64),
  bookingId: z.string().trim().optional().nullable(),
  vehicleRegistration: z.string().trim().min(4).max(20),
  vehicleClass: z.enum(['CAR', 'TRUCK_BUS']).default('CAR'),
  bookedCylinderCount: z.number().int().min(1).max(12).default(1),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotTimeWindow: z.string().trim().default('09:00 - 11:30'),
  customerName: z.string().trim().optional().nullable(),
  customerMobile: z.string().trim().optional().nullable(),
  stationPayableInr: z.number().int().min(0).default(0),
  platformFeeInr: z.number().int().min(0).default(0),
  platformFeeLabel: z.string().trim().optional().nullable(),
  upiUri: z.string().trim().optional().nullable(),
});

const updateBookingStatusSchema = z.object({
  action: z.literal('UPDATE_BOOKING_STATUS'),
  bookingId: z.string().trim().min(3).max(80),
  status: z.enum(['ARRIVED', 'CHECKED_IN', 'NO_SHOW', 'STATION_FAULT_REFUND']),
  reason: z.string().trim().max(240).optional().nullable(),
});

function buildConciergeWhatsappPack(params: {
  bookingId?: string | null;
  stationName: string;
  stationAddress: string;
  stationMapsUrl?: string | null;
  stationPhone?: string | null;
  stationWhatsapp?: string | null;
  pesoLicenseNo?: string | null;
  vehicleRegistration: string;
  bookedCylinderCount: number;
  slotDate: string;
  slotTimeWindow: string;
  customerName?: string | null;
  customerMobile?: string | null;
  stationPayableInr: number;
  platformFeeInr: number;
  platformFeeLabel: string;
  upiUri?: string | null;
}) {
  const driverMsgLines = [
    `Namaste ${params.customerName || 'Sir/Driver'}, HSR CNG Testing Slot Confirmed.`,
    `Booking Ref: ${params.bookingId || 'PENDING'} | Vehicle: ${params.vehicleRegistration} (${params.bookedCylinderCount} cyl)`,
    `Date & Slot: ${params.slotDate} (${params.slotTimeWindow})`,
    `Station: ${params.stationName} (${params.stationAddress})`,
    ...(params.stationMapsUrl ? [`Location: ${params.stationMapsUrl}`] : []),
    `Gate Testing Tariff: ₹${params.stationPayableInr} (Pay directly at Station)`,
    `HSR ${params.platformFeeLabel}: ₹${params.platformFeeInr}${params.upiUri ? ` | UPI: ${params.upiUri}` : ''}`,
    `Checklist: Arrive with <10% CNG gas in tank, original RC, and cylinder age <20 years.`,
  ];
  const driverMessage = driverMsgLines.join('\n');
  const driverWhatsappUrl = params.customerMobile
    ? generateDirectWaMeLink(params.customerMobile, driverMessage)
    : null;

  const ownerMessage = [
    `HSR Dispatch Notice — ${params.stationName}`,
    `Booking: ${params.bookingId || 'NEW'} | ${params.vehicleRegistration} (${params.bookedCylinderCount} cyl)`,
    `Slot: ${params.slotDate} @ ${params.slotTimeWindow}`,
    `Driver/Contact: ${params.customerName || 'Fleet Driver'} (${params.customerMobile || 'N/A'})`,
    `Gate Collection: ₹${params.stationPayableInr} (100% Station Tariff) | PESO: ${params.pesoLicenseNo || 'Active'}`,
  ].join('\n');
  const stationContact = params.stationWhatsapp || params.stationPhone || '+919910055355';
  const ownerWhatsappUrl = generateDirectWaMeLink(stationContact, ownerMessage);

  return { driverMessage, driverWhatsappUrl, ownerMessage, ownerWhatsappUrl };
}

function buildMapsUrl(lat?: number | null, lng?: number | null): string | null {
  if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
    return `https://www.google.com/maps?q=${lat},${lng}`;
  }
  return null;
}

export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('Database unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await getStaffContext(request, env);
  if (!staff) return errorResponse('Staff authentication required', 401, 'UNAUTHORIZED');
  if (staff.accountScope === 'PARTNER') {
    return errorResponse('Forbidden: HSR internal access only', 403, 'FORBIDDEN');
  }

  const db = getDb({ locals } as any);
  const q = (url.searchParams.get('q') || '').trim();
  const windowDays = Math.min(90, Math.max(7, Number(url.searchParams.get('windowDays') || 45)));
  const today = todayInIndia();
  const horizonDate = new Date(`${today}T00:00:00Z`);
  horizonDate.setUTCDate(horizonDate.getUTCDate() + windowDays);
  const horizonIso = horizonDate.toISOString().slice(0, 10);

  const allStations = await queryAll<any>(
    db,
    `SELECT id, name, district, city_or_hub, address_line, pincode,
            peso_license_no, peso_valid_until, onboarding_status, booking_consent, is_owned_by_hsr,
            supports_cars, supports_heavy_trucks_buses,
            car_station_tariff_inr, truck_station_tariff_per_cyl_inr,
            default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
            contact_phone_e164, whatsapp_phone_e164, latitude, longitude
     FROM stations
     WHERE id <> 'hsr-primary'
     ORDER BY is_owned_by_hsr DESC, name ASC`
  );

  const accessibleStations = allStations.filter((s) => assertStationAccess(staff, s.id));
  const platform = await db.prepare('SELECT * FROM platform_settings WHERE id = 1').first<any>().catch(() => null);
  const biz = await getBusinessSettings(db).catch(() => null);

  // Query vehicles + cylinders + reminders due in 0..45 days (or recently overdue)
  const qNorm = q ? q.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
  const qLike = q ? `%${q}%` : '';

  const [vehicleRows, reminderRows, leadRows] = await Promise.all([
    queryAll<any>(
      db,
      `SELECT DISTINCT
         v.registration_normalized AS registration,
         v.registration_display AS displayRegNo,
         COALESCE(v.vehicle_category, 'CAR') AS vehicleClass,
         COALESCE(v.default_cylinder_count, 1) AS cylinderCount,
         COALESCE(
           (SELECT MIN(c.next_retest_due_date) FROM cylinders c WHERE c.vehicle_id = CAST(v.id AS TEXT) AND c.current_status = 'ACTIVE' AND c.next_retest_due_date IS NOT NULL),
           v.next_test_due_date
         ) AS dueDate,
         p.id AS partyId,
         p.full_name AS ownerName,
         (SELECT cp.phone_e164
          FROM party_phones pp
          JOIN contact_phones cp ON cp.id = pp.phone_id
          WHERE pp.party_id = p.id
          ORDER BY pp.is_primary DESC LIMIT 1) AS mobile
       FROM vehicles v
       LEFT JOIN parties p ON p.id = v.owner_party_id
       WHERE COALESCE(v.is_active, 1) = 1
         AND (
           (? != '' AND (
             v.registration_normalized LIKE ?
             OR COALESCE(p.full_name, '') LIKE ?
           ))
           OR (
             ? = '' AND COALESCE(
               (SELECT MIN(c.next_retest_due_date) FROM cylinders c WHERE c.vehicle_id = CAST(v.id AS TEXT) AND c.current_status = 'ACTIVE' AND c.next_retest_due_date IS NOT NULL),
               v.next_test_due_date
             ) <= ?
           )
         )
       ORDER BY dueDate ASC
       LIMIT 60`,
      [q, `%${qNorm || q}%`, qLike, q, horizonIso]
    ).catch(() => []),
    queryAll<any>(
      db,
      `SELECT vehicle_registration AS registration, mobile, due_date AS dueDate,
              preferred_station_id AS preferredStationId
       FROM retest_reminders
       WHERE status = 'PENDING' AND preferred_station_id IS NOT 'hsr-primary'
         AND ((? != '' AND (vehicle_registration LIKE ? OR mobile LIKE ?)) OR (? = '' AND due_date <= ?))
       ORDER BY due_date ASC
       LIMIT 40`,
      [q, `%${qNorm || q}%`, qLike, q, horizonIso]
    ).catch(() => []),
    q
      ? queryAll<any>(
          db,
          `SELECT lead_id AS leadId, company_name AS ownerName, verified_phone AS mobile,
                  cng_vehicles_count AS cngVehiclesCount, party_id AS partyId
           FROM pilot_fleet_leads
           WHERE company_name LIKE ? OR lead_id LIKE ? OR COALESCE(verified_phone, '') LIKE ?
           LIMIT 20`,
          [qLike, qLike, qLike]
        ).catch(() => [])
      : Promise.resolve([]),
  ]);

  const queueMap = new Map<string, any>();
  for (const row of vehicleRows) {
    if (!row.registration) continue;
    const due = row.dueDate || null;
    const daysRemaining =
      due && isValidIsoDate(due)
        ? Math.round((new Date(`${due}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000)
        : null;
    queueMap.set(row.registration, {
      registration: row.registration,
      displayRegNo: row.displayRegNo || row.registration,
      vehicleClass: row.vehicleClass === 'TRUCK_BUS' ? 'TRUCK_BUS' : 'CAR',
      cylinderCount: Number(row.cylinderCount || 1),
      dueDate: due,
      daysRemaining,
      ownerName: row.ownerName || 'Registered Vehicle',
      mobile: row.mobile || null,
      partyId: row.partyId || null,
      source: 'VEHICLE_REGISTER',
    });
  }

  for (const rem of reminderRows) {
    if (!rem.registration || queueMap.has(rem.registration)) continue;
    const due = rem.dueDate || null;
    const daysRemaining =
      due && isValidIsoDate(due)
        ? Math.round((new Date(`${due}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000)
        : null;
    queueMap.set(rem.registration, {
      registration: rem.registration,
      displayRegNo: rem.registration,
      vehicleClass: 'CAR',
      cylinderCount: 1,
      dueDate: due,
      daysRemaining,
      ownerName: 'Retest Reminder Lead',
      mobile: rem.mobile || null,
      partyId: null,
      source: 'RETEST_REMINDER',
    });
  }

  const accessibleIds = accessibleStations.map((s) => s.id);
  let recentStationBookings: any[] = [];
  if (accessibleIds.length > 0) {
    const ph = accessibleIds.map(() => '?').join(', ');
    recentStationBookings = await queryAll<any>(
      db,
      `SELECT sb.*, s.name AS station_name, COALESCE(s.display_address, s.address_line) AS station_address,
              s.latitude AS station_latitude, s.longitude AS station_longitude,
              s.contact_phone_e164 AS station_phone,
              s.whatsapp_phone_e164 AS station_whatsapp, s.peso_license_no AS station_peso
       FROM station_bookings sb
       JOIN stations s ON s.id = sb.station_id
       WHERE sb.station_id IN (${ph})
       ORDER BY sb.created_at DESC
       LIMIT 40`,
      accessibleIds
    ).catch(() => []);
  }

  const vpa = biz?.vpa_id && biz.vpa_id !== 'SETUP_REQUIRED' ? biz.vpa_id : null;
  const payee = biz?.vpa_payee_name && biz.vpa_payee_name !== 'SETUP_REQUIRED' ? biz.vpa_payee_name : null;

  const bookingsWithWhatsapp = recentStationBookings.map((sb) => {
    const label =
      sb.platform_fee_label_snapshot ||
      (sb.vehicle_class === 'TRUCK_BUS'
        ? platform?.truck_fee_label_en || 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee'
        : platform?.car_fee_label_en || 'Express Slot Pass');
    const upiUri =
      sb.platform_fee_inr > 0 && vpa && payee
        ? `upi://pay?${new URLSearchParams({
            pa: vpa,
            pn: payee,
            cu: 'INR',
            tn: `${sb.id} ${sb.vehicle_registration}`.slice(0, 60),
            am: Number(sb.platform_fee_inr).toFixed(2),
          }).toString()}`
        : null;
    const wa = buildConciergeWhatsappPack({
      bookingId: sb.id,
      stationName: sb.station_name || sb.station_id,
      stationAddress: formatDeduplicatedAddress(sb.station_address),
      stationMapsUrl: buildMapsUrl(sb.station_latitude, sb.station_longitude),
      stationPhone: sb.station_phone,
      stationWhatsapp: sb.station_whatsapp,
      pesoLicenseNo: sb.station_peso,
      vehicleRegistration: sb.vehicle_registration,
      bookedCylinderCount: Number(sb.booked_cylinder_count || 1),
      slotDate: sb.slot_date,
      slotTimeWindow: sb.reporting_slot_time?.replace(/^0/, '') || sb.slot_code,
      customerName: sb.customer_name,
      customerMobile: sb.customer_mobile,
      stationPayableInr: Number(sb.station_payable_inr || 0),
      platformFeeInr: Number(sb.platform_fee_inr || 0),
      platformFeeLabel: label,
      upiUri,
    });
    return {
      ...sb,
      platformFeeLabel: label,
      upiUri,
      ...wa,
    };
  });

  return jsonResponse({
    staff: {
      email: staff.email,
      role: staff.role,
      defaultStationId: accessibleIds.includes(staff.defaultStationId) ? staff.defaultStationId : null,
      canAccessAllStations: staff.canAccessAllStations,
    },
    stations: accessibleStations.filter(s => s.onboarding_status === 'PARTNER_ACTIVE'
      && s.booking_consent === 'BOOKING_ENABLED' && s.peso_license_no && s.peso_valid_until >= today),
    platformLabels: {
      carEn: platform?.car_fee_label_en || 'Express Slot Pass',
      truckEn:
        platform?.truck_fee_label_en ||
        'Same-Day Truck Bay Reservation & VAHAN Coordination Fee',
    },
    dueSoonQueue: Array.from(queueMap.values()),
    fleetLeads: leadRows,
    recentBookings: bookingsWithWhatsapp,
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('Database unavailable', 500, 'DB_UNAVAILABLE');

  const staff = await getStaffContext(request, env);
  if (!staff) return errorResponse('Staff authentication required', 401, 'UNAUTHORIZED');
  if (staff.accountScope === 'PARTNER') {
    return errorResponse('Forbidden: HSR internal access only', 403, 'FORBIDDEN');
  }

  const rawBody = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const db = getDb({ locals } as any);

  if (rawBody?.action === 'BUILD_WHATSAPP') {
    const parsedWa = buildWhatsappSchema.safeParse(rawBody);
    if (!parsedWa.success) {
      return errorResponse('Invalid WhatsApp generator payload', 400, 'VALIDATION_ERROR');
    }
    const d = parsedWa.data;
    if (d.stationId === 'hsr-primary' || !assertStationAccess(staff, d.stationId)) {
      return errorResponse('Forbidden: station access denied', 403, 'STATION_FORBIDDEN');
    }
    const station = await db.prepare('SELECT * FROM stations WHERE id = ?').bind(d.stationId).first<any>();
    if (!station) return errorResponse('Station not found', 404, 'STATION_NOT_FOUND');

    const platform = await db.prepare('SELECT * FROM platform_settings WHERE id = 1').first<any>().catch(() => null);
    const label =
      d.platformFeeLabel ||
      (d.vehicleClass === 'TRUCK_BUS'
        ? platform?.truck_fee_label_en || 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee'
        : platform?.car_fee_label_en || 'Express Slot Pass');

    const pack = buildConciergeWhatsappPack({
      bookingId: d.bookingId,
      stationName: station.name,
      stationAddress: formatDeduplicatedAddress(station.display_address || station.address_line),
      stationMapsUrl: buildMapsUrl(station.latitude, station.longitude),
      stationPhone: station.contact_phone_e164,
      stationWhatsapp: station.whatsapp_phone_e164,
      pesoLicenseNo: station.peso_license_no,
      vehicleRegistration: d.vehicleRegistration.toUpperCase(),
      bookedCylinderCount: d.bookedCylinderCount,
      slotDate: d.slotDate,
      slotTimeWindow: d.slotTimeWindow,
      customerName: d.customerName,
      customerMobile: d.customerMobile,
      stationPayableInr: d.stationPayableInr,
      platformFeeInr: d.platformFeeInr,
      platformFeeLabel: label,
      upiUri: d.upiUri,
    });
    return jsonResponse(pack);
  }

  if (rawBody?.action === 'UPDATE_BOOKING_STATUS') {
    const parsedStatus = updateBookingStatusSchema.safeParse(rawBody);
    if (!parsedStatus.success) {
      return errorResponse('Invalid booking status update payload', 400, 'VALIDATION_ERROR');
    }
    const { bookingId, status, reason } = parsedStatus.data;
    const existing = await db
      .prepare('SELECT id, station_id, status, payment_state, cancellation_fault_type FROM station_bookings WHERE id = ?')
      .bind(bookingId)
      .first<{
        id: string;
        station_id: string;
        status: string;
        payment_state: string;
        cancellation_fault_type: string | null;
      }>();
    if (!existing) {
      return errorResponse('Booking not found', 404, 'NOT_FOUND');
    }
    if (existing.station_id === 'hsr-primary' || !assertStationAccess(staff, existing.station_id)) {
      return errorResponse('Forbidden: station access denied', 403, 'STATION_FORBIDDEN');
    }

    const ipAddress = extractAuditIp(request);

    if (status === 'STATION_FAULT_REFUND') {
      if (staff.role !== 'OWNER') {
        return errorResponse(
          'Only Owner/Admin can execute a Station-Fault Refund override.',
          403,
          'OWNER_REQUIRED'
        );
      }
      if (existing.status === 'COMPLETED' || (existing.status === 'CANCELLED' && existing.cancellation_fault_type === 'STATION_FAULT_REFUND')) {
        return errorResponse(`Booking ${bookingId} cannot be refunded in state ${existing.status}.`, 409, 'ALREADY_FINALIZED');
      }

      await db.batch([
        db
          .prepare(
            `UPDATE station_bookings
             SET status = 'CANCELLED',
                 cancellation_fault_type = 'STATION_FAULT_REFUND',
                 cancellation_reason = ?,
                 payment_state = CASE
                   WHEN payment_state = 'VERIFIED' THEN 'REFUND_PENDING'
                   WHEN payment_state = 'PENDING' THEN 'FAILED'
                   ELSE payment_state
                 END,
                 updated_at = datetime('now')
             WHERE id = ? AND status != 'COMPLETED'`
          )
          .bind(reason?.trim() || 'Admin override: Station-side fault refund', bookingId),
        db
          .prepare(
            `UPDATE booking_platform_fees
             SET payment_status = CASE
                   WHEN payment_status = 'PAID' THEN 'REFUND_PENDING'
                   WHEN payment_status = 'PENDING' THEN 'FAILED'
                   WHEN payment_status = 'WAIVED' AND gross_fee_inr > 0 THEN 'FAILED'
                   ELSE payment_status
                 END,
                 updated_at = datetime('now')
             WHERE booking_id = ? AND payment_status IN ('PENDING', 'PAID', 'WAIVED')`
          )
          .bind(bookingId),
        prepareAuditLogStatement(db, {
          actorType: 'ADMIN',
          actorId: String(staff.id),
          actionName: 'ADMIN_STATION_FAULT_REFUND',
          entityTable: 'station_bookings',
          entityId: bookingId,
          before: { status: existing.status, paymentState: existing.payment_state },
          after: {
            stationId: existing.station_id,
            status: 'CANCELLED',
            cancellationFaultType: 'STATION_FAULT_REFUND',
            refundInitiated: true,
          },
          ipAddress,
        }),
      ]);

      return jsonResponse({
        updated: true,
        bookingId,
        status: 'CANCELLED',
        cancellationFaultType: 'STATION_FAULT_REFUND',
        refundPending: true,
      });
    }

    const mappedStatus = status === 'ARRIVED' ? 'CHECKED_IN' : status;
    if (['CANCELLED', 'COMPLETED', 'NO_SHOW', 'EXPIRED'].includes(existing.status)) {
      return errorResponse(`Booking is already ${existing.status}.`, 409, 'ALREADY_FINALIZED');
    }

    const updateRes = await db.batch([
      db
        .prepare(
          `UPDATE station_bookings
           SET status = ?,
               checked_in_at = CASE
                 WHEN ? = 'CHECKED_IN' THEN COALESCE(checked_in_at, datetime('now'))
                 ELSE checked_in_at
               END,
               cancellation_fault_type = CASE
                 WHEN ? = 'NO_SHOW' THEN 'NO_SHOW'
                 ELSE cancellation_fault_type
               END,
               updated_at = datetime('now')
           WHERE id = ? AND status NOT IN ('CANCELLED', 'COMPLETED', 'NO_SHOW', 'EXPIRED')`
        )
        .bind(mappedStatus, mappedStatus, mappedStatus, bookingId),
      prepareAuditLogStatement(db, {
        actorType: 'ADMIN',
        actorId: String(staff.id),
        actionName: `ADMIN_BOOKING_${mappedStatus}`,
        entityTable: 'station_bookings',
        entityId: bookingId,
        before: { status: existing.status },
        after: { stationId: existing.station_id, status: mappedStatus },
        ipAddress,
      }),
    ]);

    if ((updateRes[0]?.meta?.changes ?? 0) < 1) {
      return errorResponse('Booking was concurrently finalized.', 409, 'ALREADY_FINALIZED');
    }

    return jsonResponse({ updated: true, bookingId, status: mappedStatus });
  }

  const parsedAdd = quickAddSchema.safeParse(rawBody);
  if (!parsedAdd.success) {
    return errorResponse(parsedAdd.error.issues[0]?.message || 'Invalid quick-add vehicle payload', 400, 'VALIDATION_ERROR');
  }

  const input = parsedAdd.data;
  const regVal = validateVehicleRegistration(input.vehicleRegistration, 'en');
  if (!regVal.valid) {
    return errorResponse(regVal.error || 'Invalid vehicle registration', 400, 'INVALID_REGISTRATION');
  }

  let phoneE164: string;
  try {
    phoneE164 = normalizePhoneIndian(input.mobile);
  } catch {
    return errorResponse('Please provide a valid 10-digit Indian mobile number', 400, 'INVALID_PHONE');
  }
  const clean10 = phoneE164.replace(/^\+91/, '');

  const existingPhone = await db
    .prepare('SELECT id FROM contact_phones WHERE phone_e164 = ?')
    .bind(phoneE164)
    .first<{ id: string }>()
    .catch(() => null);
  const phoneId = existingPhone?.id || `ph_${crypto.randomUUID()}`;
  if (!existingPhone) {
    await db
      .prepare('INSERT INTO contact_phones (id, phone_e164, display_phone) VALUES (?, ?, ?)')
      .bind(phoneId, phoneE164, clean10)
      .run();
  }

  const existingPartyLink = await db
    .prepare('SELECT party_id FROM party_phones WHERE phone_id = ? LIMIT 1')
    .bind(phoneId)
    .first<{ party_id: string }>()
    .catch(() => null);
  const partyId = existingPartyLink?.party_id || `pty_${crypto.randomUUID()}`;
  if (!existingPartyLink) {
    await db.batch([
      db
        .prepare('INSERT INTO parties (id, full_name, party_type) VALUES (?, ?, ?)')
        .bind(partyId, input.ownerName.trim(), input.vehicleClass === 'TRUCK_BUS' ? 'AGENCY_FLEET' : 'INDIVIDUAL'),
      db
        .prepare(
          `INSERT OR IGNORE INTO party_phones (id, party_id, phone_id, relationship_label, is_primary)
           VALUES (?, ?, ?, 'SELF', 1)`
        )
        .bind(`pp_${crypto.randomUUID()}`, partyId, phoneId),
    ]);
  }

  const lastDate = input.lastTestedDate && isValidIsoDate(input.lastTestedDate) ? input.lastTestedDate : null;
  const dueDate =
    input.dueDate && isValidIsoDate(input.dueDate)
      ? input.dueDate
      : lastDate
        ? calculateNextRetestDate(lastDate)
        : null;

  const displayReg = regVal.normalized;
  await db
    .prepare(
      `INSERT INTO vehicles (
        registration_normalized, registration_display, normalized_reg_no, display_reg_no,
        vehicle_type, vehicle_category, make_model, default_cylinder_count, owner_party_id,
        last_test_date, next_test_due_date, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(registration_normalized) DO UPDATE SET
        vehicle_category = excluded.vehicle_category,
        default_cylinder_count = excluded.default_cylinder_count,
        owner_party_id = COALESCE(vehicles.owner_party_id, excluded.owner_party_id),
        last_test_date = COALESCE(excluded.last_test_date, vehicles.last_test_date),
        next_test_due_date = COALESCE(excluded.next_test_due_date, vehicles.next_test_due_date),
        is_active = 1`
    )
    .bind(
      regVal.normalized,
      displayReg,
      regVal.normalized,
      displayReg,
      input.vehicleClass === 'TRUCK_BUS' ? 'Truck' : input.vehicleClass === 'TEMPO_LCV' ? 'Van' : 'Car',
      input.vehicleClass,
      input.makeModel ?? null,
      input.cylinderCount,
      partyId,
      lastDate,
      dueDate
    )
    .run();

  const veh = await db
    .prepare('SELECT id FROM vehicles WHERE registration_normalized = ?')
    .bind(regVal.normalized)
    .first<{ id: number }>();
  if (veh) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO party_vehicle_access (id, party_id, vehicle_id, access_role)
         VALUES (?, ?, ?, 'OWNER')`
      )
      .bind(`pva_${crypto.randomUUID()}`, partyId, String(veh.id))
      .run();
  }

  return jsonResponse(
    {
      created: true,
      partyId,
      vehicleId: veh?.id ?? null,
      vehicleRegistration: regVal.normalized,
      ownerName: input.ownerName.trim(),
      mobile: phoneE164,
      cylinderCount: input.cylinderCount,
      dueDate,
    },
    201
  );
};
