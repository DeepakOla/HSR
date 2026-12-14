import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getCustomerSessionFromCookie } from '../../../lib/customer-auth';
import { jsonResponse, errorResponse } from '../../../lib/utils';
import {
  normalizeVehicleRegistration,
  validateVehicleRegistration,
  type VehicleRegistrationFormat,
} from '../../../lib/vehicle-registration';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';

const createVehicleSchema = z.object({
  registration: z.string().trim().min(1, 'Vehicle registration is required').max(32),
  category: z.enum(['CAR', 'TEMPO_LCV', 'TRUCK_BUS']).optional().default('CAR'),
  cylinderCount: z.coerce.number().int().min(1).max(24).optional().default(1),
  makeModel: z.string().trim().max(80).nullable().optional(),
});

function formatDisplayReg(reg: string, format?: VehicleRegistrationFormat): string {
  if (format === 'BH_SERIES' || /^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/.test(reg)) {
    return `${reg.slice(0, 2)}-BH-${reg.slice(4, 8)}-${reg.slice(8)}`;
  }
  const stateMatch = reg.match(/^([A-Z]{2})([0-9]{1,2})([A-Z]{0,3})([0-9]{4})$/);
  if (stateMatch) {
    return [stateMatch[1], stateMatch[2], stateMatch[3], stateMatch[4]].filter(Boolean).join('-');
  }
  if (reg.length >= 8) {
    return `${reg.slice(0, 2)}-${reg.slice(2, 4)}-${reg.slice(4, -4)}-${reg.slice(-4)}`;
  }
  return reg;
}

export const GET: APIRoute = async ({ request, locals }) => {
  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const session = await getCustomerSessionFromCookie(request, env);
  if (!session) return errorResponse('Unauthorized customer session', 401, 'UNAUTHORIZED');

  try {
    const vehicles = await env.DB.prepare(
      `SELECT CAST(v.id AS TEXT) AS id,
              COALESCE(v.normalized_reg_no, v.registration_normalized) as normalizedRegNo,
              COALESCE(v.display_reg_no, v.registration_display) as displayRegNo,
              COALESCE(v.vehicle_category, 'CAR') as vehicleCategory,
              v.make_model as makeModel,
              COALESCE(v.default_cylinder_count, 1) as cylinderCount,
              CASE WHEN pva.access_role = 'OWNER' AND COALESCE(pva.can_view_history, 1) = 1 THEN v.last_test_date ELSE NULL END as lastTestDate,
              CASE WHEN pva.access_role = 'OWNER' AND COALESCE(pva.can_view_history, 1) = 1 THEN v.next_test_due_date ELSE NULL END as nextTestDueDate,
              pva.access_role as accessRole
       FROM vehicles v
       JOIN party_vehicle_access pva ON pva.vehicle_id = CAST(v.id AS TEXT)
       WHERE pva.party_id = ? AND COALESCE(v.is_active, 1) = 1
       ORDER BY v.created_at DESC`
    )
      .bind(session.partyId)
      .all<any>();

    return jsonResponse(vehicles.results || [], 200);
  } catch (err: any) {
    return errorResponse(err?.message || 'Failed to list vehicles', 500, 'SERVER_ERROR');
  }
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const session = await getCustomerSessionFromCookie(request, env);
  if (!session) return errorResponse('Unauthorized customer session', 401, 'UNAUTHORIZED');

  try {
    const rawBody = await request.json().catch(() => null);
    const parsed = createVehicleSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse(
        parsed.error.issues[0]?.message || 'Invalid vehicle details provided',
        400,
        'VALIDATION_ERROR'
      );
    }

    const regCheck = validateVehicleRegistration(parsed.data.registration);
    if (!regCheck.valid) {
      return errorResponse(
        regCheck.error || 'Invalid Indian vehicle registration number',
        400,
        'INVALID_REGISTRATION'
      );
    }

    const normalized = regCheck.normalized || normalizeVehicleRegistration(parsed.data.registration);
    const display = formatDisplayReg(normalized, regCheck.format);
    const category = parsed.data.category;
    const cylinderCount = parsed.data.cylinderCount;
    const makeModel = parsed.data.makeModel || null;

    // Check if vehicle already exists and whether another verified owner holds it
    const vehicle = await env.DB.prepare(
      'SELECT id, owner_party_id FROM vehicles WHERE normalized_reg_no = ? OR registration_normalized = ? LIMIT 1'
    )
      .bind(normalized, normalized)
      .first<{ id: string | number; owner_party_id: string | null }>();

    let vehicleId: string;
    if (!vehicle) {
      await env.DB.prepare(
        `INSERT INTO vehicles (
          registration_normalized, registration_display, normalized_reg_no, display_reg_no,
          vehicle_type, vehicle_category, make_model, default_cylinder_count, owner_party_id, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
        .bind(
          normalized,
          display,
          normalized,
          display,
          category === 'TRUCK_BUS' ? 'Truck' : category === 'TEMPO_LCV' ? 'Van' : 'Car',
          category,
          makeModel,
          cylinderCount,
          session.partyId
        )
        .run();

      const inserted = await env.DB.prepare(
        'SELECT id FROM vehicles WHERE registration_normalized = ?'
      )
        .bind(normalized)
        .first<{ id: string | number }>();
      if (!inserted) {
        return errorResponse('Failed to resolve created vehicle id', 500, 'SERVER_ERROR');
      }
      vehicleId = String(inserted.id);
    } else {
      vehicleId = String(vehicle.id);

      const ownerConflict = await env.DB.prepare(
        `SELECT party_id FROM party_vehicle_access
         WHERE vehicle_id = ? AND access_role = 'OWNER' AND party_id != ?
         LIMIT 1`
      )
        .bind(vehicleId, session.partyId)
        .first<{ party_id: string }>();

      const hasDifferentVehicleOwner =
        Boolean(vehicle.owner_party_id) && String(vehicle.owner_party_id) !== session.partyId;

      if (hasDifferentVehicleOwner || ownerConflict) {
        return errorResponse(
          'This vehicle registration is already registered to another verified owner account.',
          409,
          'VEHICLE_ALREADY_OWNED'
        );
      }

      if (!vehicle.owner_party_id) {
        await env.DB.prepare(
          'UPDATE vehicles SET owner_party_id = ? WHERE id = ? AND owner_party_id IS NULL'
        )
          .bind(session.partyId, vehicle.id)
          .run();
      }
    }

    // Link vehicle strictly as verified owner for the claiming party
    await env.DB.prepare(
      `INSERT INTO party_vehicle_access (id, party_id, vehicle_id, access_role, can_view_history)
       VALUES (?, ?, ?, 'OWNER', 1)
       ON CONFLICT(party_id, vehicle_id) DO NOTHING`
    )
      .bind(`pva_${crypto.randomUUID()}`, session.partyId, vehicleId)
      .run();

    return jsonResponse({ success: true, vehicleId, displayRegNo: display }, 201);
  } catch (err: any) {
    return errorResponse(err?.message || 'Failed to add vehicle', 500, 'SERVER_ERROR');
  }
};
