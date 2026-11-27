import type { APIRoute } from 'astro';
import { z } from 'zod';
import { requireRole } from '../../../lib/auth';
import { createHold } from '../../../lib/booking-engine';
import { getDb } from '../../../lib/db';
import { errorResponse, jsonResponse } from '../../../lib/utils';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { validateVehicleRegistration } from '../../../lib/vehicle-registration';

const schema = z.object({
  locale: z.enum(['en', 'hi']).default('en'),
  slotSnapshotId: z.number().int().positive(),
  categoryId: z.number().int().positive(),
  vehicleType: z.string().trim().min(2).max(100),
  customerName: z.string().trim().min(2).max(120),
  mobile: z.string().trim().min(10).max(20),
  vehicleRegistration: z.string().trim().min(4).max(20),
  source: z.enum(['PHONE', 'WHATSAPP', 'WALKIN']),
  paymentCollected: z.boolean().default(false),
  idempotencyKey: z.string().trim().min(8).max(120),
  ownerLegalName: z.string().trim().max(120).optional().nullable(),
  driverName: z.string().trim().max(120).optional().nullable(),
  driverMobile: z.string().trim().max(20).optional().nullable(),
  companyName: z.string().trim().max(160).optional().nullable(),
  gstin: z.string().trim().max(20).optional().nullable(),
  cylinderLengthMm: z.coerce.number().int().positive().max(10000).optional().nullable(),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const auth = await requireRole(request, getRuntimeEnv(locals), ['OWNER', 'RECEPTIONIST']);
  if (!auth.ok) return auth.response;

  const originError = validateOrigin(request);
  if (originError) return originError;

  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return errorResponse('Invalid manual booking details', 400);

  const regResult = validateVehicleRegistration(parsed.data.vehicleRegistration, parsed.data.locale);
  if (!regResult.valid) {
    return errorResponse(
      regResult.error || (parsed.data.locale === 'hi' ? 'अमान्य वाहन पंजीकरण संख्या' : 'Invalid vehicle registration number'),
      400,
      'INVALID_VEHICLE_REGISTRATION'
    );
  }

  try {
    const result = await createHold(getDb({ locals } as any), {
      ...parsed.data,
      vehicleRegistration: regResult.normalized,
      source: parsed.data.source,
      reservationState: 'CONFIRMED',
      paymentState: parsed.data.paymentCollected ? 'PAID_AT_COUNTER' : 'ADVANCE_PENDING',
      paymentCollected: parsed.data.paymentCollected,
    });

    return jsonResponse({
      bookingCode: result.bookingCode,
      serviceDate: result.slot.serviceDate,
      slotLabel: parsed.data.locale === 'hi' ? result.slot.slotLabelHi : result.slot.slotLabelEn,
      vehicleName: result.category.name,
      cylinderCount: result.category.cylinderCount,
      totalPricePaise: result.pricing.totalPricePaise,
      amountPaidPaise: result.pricing.amountPaidPaise,
      balancePaise: result.pricing.balancePaise,
      paymentState: result.paymentState,
      reservationState: result.reservationState,
    }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create manual booking';
    const isConflict = /capacity_exceeded|no longer has enough consecutive|already passed|not available|closed/i.test(message);
    return errorResponse(message, isConflict ? 409 : 400, isConflict ? 'BOOKING_CONFLICT' : 'BOOKING_FAILED');
  }
};
