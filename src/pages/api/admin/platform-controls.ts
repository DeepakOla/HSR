import type { APIRoute } from 'astro';
import { z } from 'zod';
import { marketplaceFee } from '../../../lib/operations-scope';
import { requireRole } from '../../../lib/auth';
import { csvCell } from '../../../lib/csv';
import { extractAuditIp, prepareAuditLogStatement } from '../../../lib/audit';
import { getDb, queryAll } from '../../../lib/db';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse } from '../../../lib/utils';

const platformUpdateSchema = z
  .object({
    booking_enabled: z.number().int().min(0).max(1).optional(),
    car_platform_fee_min_inr: z.number().int().min(0).max(5000).optional(),
    car_platform_fee_max_inr: z.number().int().min(0).max(5000).optional(),
    truck_flat_fee_inr: z.number().int().min(0).max(10000).optional(),
    truck_noshow_station_share_inr: z.number().int().min(0).max(5000).optional(),
    pending_slot_expiry_minutes: z.number().int().min(5).max(120).optional(),
    partner_approval_timeout_minutes: z.number().int().min(0).max(10080).optional(),
    gst_enabled: z.number().int().min(0).max(1).optional(),
    grievance_officer_name: z.string().trim().min(2).max(120).optional(),
    grievance_officer_email: z.email().max(160).optional(),
    grievance_officer_phone: z.string().trim().min(7).max(20).optional(),
    nch_partner_status: z.string().trim().min(3).max(160).optional(),
    car_fee_label_en: z.string().trim().min(2).max(120).optional(),
    car_fee_label_hi: z.string().trim().min(2).max(160).optional(),
    truck_fee_label_en: z.string().trim().min(2).max(160).optional(),
    truck_fee_label_hi: z.string().trim().min(2).max(200).optional(),
    tile_show_price: z.number().int().min(0).max(1).optional(),
    tile_show_vehicle_tag: z.number().int().min(0).max(1).optional(),
    tile_show_licence_code: z.number().int().min(0).max(1).optional(),
    tile_show_landmark: z.number().int().min(0).max(1).optional(),
    fee_refund_policy: z.enum(['FREE_12H_CANCEL', 'NON_REFUNDABLE_NO_SHOW']).optional(),
  })
  .strict();

const FORBIDDEN_CONTROLS = new Set([
  'enforce_price_floor',
  'global_min_tariff',
  'min_station_tariff',
  'price_parity',
  'station_price_floor',
]);

export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER']);
  if (!auth.ok) return auth.response;

  const db = getDb({ locals } as any);
  const exportMode = url.searchParams.get('export');

  if (exportMode === 'ledger_csv') {
    const ledger = await queryAll<any>(
      db,
      `SELECT f.booking_id, f.station_id, s.name AS station_name, f.fee_type, f.gross_fee_inr,
              f.taxable_value_paise, f.cgst_paise, f.sgst_paise, f.gst_rate_bps, f.payment_status,
              f.created_at, f.paid_at, f.refunded_at
       FROM booking_platform_fees f
       LEFT JOIN stations s ON s.id = f.station_id
       WHERE ${marketplaceFee}
       ORDER BY f.created_at DESC
       LIMIT 1000`
    );

    const headers = [
      'booking_id',
      'station_id',
      'station_name',
      'fee_type',
      'gross_fee_inr',
      'taxable_value_paise',
      'cgst_paise',
      'sgst_paise',
      'gst_rate_bps',
      'payment_status',
      'created_at',
      'paid_at',
      'refunded_at',
    ];
    const csv = [
      headers.join(','),
      ...ledger.map((row) => headers.map((h) => csvCell(row[h])).join(',')),
    ].join('\n');

    return new Response(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="hsr-platform-fee-ledger.csv"',
        'cache-control': 'no-store',
      },
    });
  }

  const [platformSettings, recentFees, recentBookings] = await Promise.all([
    db.prepare('SELECT * FROM platform_settings WHERE id = 1').first(),
    queryAll(
      db,
      `SELECT f.*, s.name AS station_name
       FROM booking_platform_fees f
       LEFT JOIN stations s ON s.id = f.station_id
       WHERE ${marketplaceFee}
       ORDER BY f.created_at DESC LIMIT 50`
    ),
    queryAll(
      db,
      `SELECT sb.id, sb.station_id, sb.slot_date, sb.slot_code, sb.status, sb.booked_cylinder_count, sb.payment_state, s.name AS station_name
       FROM station_bookings sb
       LEFT JOIN stations s ON s.id = sb.station_id
       WHERE sb.station_id <> 'hsr-primary' AND lower(sb.station_id) NOT LIKE 'e2e-%'
       ORDER BY sb.created_at DESC LIMIT 50`
    ),
  ]);

  return jsonResponse({ platformSettings, recentFees, recentBookings });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  const auth = await requireRole(request, env, ['OWNER']);
  if (!auth.ok) return auth.response;

  const rawBody = await request.json().catch(() => null);
  if (
    rawBody &&
    typeof rawBody === 'object' &&
    Object.keys(rawBody as Record<string, unknown>).some((k) => FORBIDDEN_CONTROLS.has(k))
  ) {
    return errorResponse(
      'Illegal price floor rejected: Competition Act Sec 3 bars global minimum station price floors or price parity.',
      400,
      'PRICE_FLOOR_PROHIBITED'
    );
  }

  const parsed = platformUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return errorResponse('Invalid platform governance settings', 400, 'VALIDATION_ERROR');
  }

  const p = parsed.data;
  const feeLabels = [
    p.car_fee_label_en,
    p.car_fee_label_hi,
    p.truck_fee_label_en,
    p.truck_fee_label_hi,
  ];
  if (feeLabels.some((lbl) => lbl && /advance\s+booking\s+fee/i.test(lbl))) {
    return errorResponse(
      'Fee labels must not refer to "Advance Booking Fee" — use Express Slot Pass or VAHAN Coordination Fee framing.',
      400,
      'INVALID_FEE_LABEL'
    );
  }

  const db = getDb({ locals } as any);
  const current = await db.prepare('SELECT * FROM platform_settings WHERE id = 1').first<any>();
  if (!current) return errorResponse('Booking settings unavailable', 503, 'SETTINGS_UNAVAILABLE');

  const nextMin = p.car_platform_fee_min_inr ?? current?.car_platform_fee_min_inr ?? 0;
  const nextMax = p.car_platform_fee_max_inr ?? current?.car_platform_fee_max_inr ?? 0;
  if (nextMax < nextMin) {
    return errorResponse('Max car platform fee must be >= min car platform fee', 400, 'INVALID_FEE_RANGE');
  }

  const nextGstEnabled = p.gst_enabled ?? current?.gst_enabled ?? 0;
  const nextGstBps = nextGstEnabled === 1 ? 1800 : 0;

  await db.batch([
    db
      .prepare(
        `UPDATE platform_settings
         SET booking_enabled = COALESCE(?, booking_enabled),
             car_platform_fee_min_inr = ?,
             car_platform_fee_max_inr = ?,
             truck_flat_fee_inr = COALESCE(?, truck_flat_fee_inr),
             truck_noshow_station_share_inr = COALESCE(?, truck_noshow_station_share_inr),
             pending_slot_expiry_minutes = COALESCE(?, pending_slot_expiry_minutes),
             partner_approval_timeout_minutes = COALESCE(?, partner_approval_timeout_minutes),
             gst_enabled = ?,
             gst_rate_bps = ?,
             grievance_officer_name = COALESCE(?, grievance_officer_name),
             grievance_officer_email = COALESCE(?, grievance_officer_email),
             grievance_officer_phone = COALESCE(?, grievance_officer_phone),
             nch_partner_status = COALESCE(?, nch_partner_status),
             car_fee_label_en = COALESCE(?, car_fee_label_en),
             car_fee_label_hi = COALESCE(?, car_fee_label_hi),
             truck_fee_label_en = COALESCE(?, truck_fee_label_en),
             truck_fee_label_hi = COALESCE(?, truck_fee_label_hi),
             tile_show_price = COALESCE(?, tile_show_price),
             tile_show_vehicle_tag = COALESCE(?, tile_show_vehicle_tag),
             tile_show_licence_code = COALESCE(?, tile_show_licence_code),
             tile_show_landmark = COALESCE(?, tile_show_landmark),
             fee_refund_policy = COALESCE(?, fee_refund_policy),
             updated_at = datetime('now')
         WHERE id = 1`
      )
      .bind(
        p.booking_enabled ?? null,
        nextMin,
        nextMax,
        p.truck_flat_fee_inr ?? null,
        p.truck_noshow_station_share_inr ?? null,
        p.pending_slot_expiry_minutes ?? null,
        p.partner_approval_timeout_minutes ?? null,
        nextGstEnabled,
        nextGstBps,
        p.grievance_officer_name ?? null,
        p.grievance_officer_email ?? null,
        p.grievance_officer_phone ?? null,
        p.nch_partner_status ?? null,
        p.car_fee_label_en ?? null,
        p.car_fee_label_hi ?? null,
        p.truck_fee_label_en ?? null,
        p.truck_fee_label_hi ?? null,
        p.tile_show_price ?? null,
        p.tile_show_vehicle_tag ?? null,
        p.tile_show_licence_code ?? null,
        p.tile_show_landmark ?? null,
        p.fee_refund_policy ?? null
      ),
    prepareAuditLogStatement(db, {
      actorType: 'ADMIN',
      actorId: String(auth.staff.id),
      actionName: 'PLATFORM_CONTROLS_UPDATED',
      entityTable: 'platform_settings',
      entityId: '1',
      before: current
        ? {
            bookingEnabled: current.booking_enabled,
            carFeeMinInr: current.car_platform_fee_min_inr,
            carFeeMaxInr: current.car_platform_fee_max_inr,
            truckFlatFeeInr: current.truck_flat_fee_inr,
            gstEnabled: current.gst_enabled,
            partnerApprovalTimeoutMinutes: current.partner_approval_timeout_minutes,
            feeRefundPolicy: current.fee_refund_policy ?? 'FREE_12H_CANCEL',
          }
        : null,
      after: {
        bookingEnabled: p.booking_enabled ?? current?.booking_enabled ?? null,
        carFeeMinInr: nextMin,
        carFeeMaxInr: nextMax,
        truckFlatFeeInr: p.truck_flat_fee_inr ?? current?.truck_flat_fee_inr ?? null,
        gstEnabled: nextGstEnabled,
        gstRateBps: nextGstBps,
        tileShowPrice: p.tile_show_price ?? current?.tile_show_price ?? null,
        tileShowVehicleTag: p.tile_show_vehicle_tag ?? current?.tile_show_vehicle_tag ?? null,
        tileShowLicenceCode: p.tile_show_licence_code ?? current?.tile_show_licence_code ?? null,
        tileShowLandmark: p.tile_show_landmark ?? current?.tile_show_landmark ?? null,
        feeRefundPolicy: p.fee_refund_policy ?? current?.fee_refund_policy ?? 'FREE_12H_CANCEL',
      },
      ipAddress: extractAuditIp(request),
    }),
  ]);

  return jsonResponse({ updated: true, gstEnabled: nextGstEnabled, gstRateBps: nextGstBps });
};
