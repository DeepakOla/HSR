import type { APIRoute } from 'astro';
import { z } from 'zod';
import { requireOwnerOnly } from '../../../lib/auth';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { getDb } from '../../../lib/db';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse } from '../../../lib/utils';
import { prepareAuditLogStatement } from '../../../lib/audit';
import { FEE_BASIS_SQL } from '../../../lib/booking-fee';

const feeUpdate = z
  .object({
    stationId: z.string().min(1).max(128),
    car: z.number().int().min(0).max(5000),
    heavy: z.number().int().min(0).max(10000),
    basis: z.enum(['BOOKING', 'CYLINDER']),
  })
  .strict();

export const POST: APIRoute = async ({ request, locals }) => {
  const origin = validateOrigin(request);
  if (origin) return origin;
  const auth = await requireOwnerOnly(request, getRuntimeEnv(locals));
  if (!auth.ok) return auth.response;
  const parsed = feeUpdate.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorResponse('Check fee amounts and station.', 400, 'INVALID_FEE');
  const { stationId, car, heavy, basis } = parsed.data;
  const db = getDb({ locals });
  const where =
    "id = ? AND id <> 'hsr-primary' AND onboarding_status = 'PARTNER_ACTIVE' AND fee_model = 'CUSTOMER_PLATFORM_FEE'";
  const before = await db
    .prepare(
      `SELECT default_car_platform_fee_inr AS car,
    default_truck_flat_platform_fee_inr AS heavy, ${FEE_BASIS_SQL} FROM stations WHERE ${where}`,
    )
    .bind(stationId)
    .first();
  if (!before) return errorResponse('Station not eligible for customer fees.', 409, 'INELIGIBLE');
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE stations SET default_car_platform_fee_inr=?,default_truck_flat_platform_fee_inr=?,
      updated_at=datetime('now') WHERE ${where}`,
      )
      .bind(car, heavy, stationId),
    db
      .prepare(
        `INSERT INTO station_settings(setting_key, setting_value_json)
      SELECT 'booking_fee_basis:' || id, ? FROM stations WHERE ${where}
      ON CONFLICT(setting_key) DO UPDATE SET setting_value_json=excluded.setting_value_json,
      updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')`,
      )
      .bind(JSON.stringify(basis), stationId),
    prepareAuditLogStatement(db, {
      actorType: 'ADMIN',
      actorId: String(auth.staff.id),
      actionName: 'BOOKING_FEES_UPDATED',
      entityTable: 'stations',
      entityId: stationId,
      before,
      after: { car, heavy, fee_basis: basis },
    }, true),
  ]);
  if (!updated.meta.changes) return errorResponse('Refresh station details.', 409, 'STATION_CHANGED');
  return jsonResponse({ updated: true });
};
