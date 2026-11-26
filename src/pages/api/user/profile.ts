import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getCustomerSessionFromCookie } from '../../../lib/customer-auth';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse } from '../../../lib/utils';

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.email().max(160).optional().or(z.literal('')).nullable(),
  gstin: z
    .string()
    .trim()
    .max(20)
    .refine(
      (val) => !val || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i.test(val),
      'Invalid 15-character GSTIN format'
    )
    .optional()
    .nullable(),
  businessAddress: z.string().trim().max(300).optional().nullable(),
});

export const GET: APIRoute = async ({ request, locals }) => {
  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const session = await getCustomerSessionFromCookie(request, env);
  if (!session) return errorResponse('Unauthorized customer session', 401, 'UNAUTHORIZED');

  const party = await env.DB.prepare(
    `SELECT id, full_name AS fullName, email, party_type AS partyType, gstin, business_address AS businessAddress
     FROM parties
     WHERE id = ?`
  )
    .bind(session.partyId)
    .first<Record<string, unknown>>();

  return jsonResponse({
    profile: {
      partyId: session.partyId,
      fullName: (party?.fullName as string) || session.fullName,
      email: (party?.email as string | null) || null,
      phoneE164: session.phoneE164,
      partyType: (party?.partyType as string) || 'INDIVIDUAL',
      gstin: (party?.gstin as string | null) || null,
      businessAddress: (party?.businessAddress as string | null) || null,
    },
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  const env = getRuntimeEnv(locals);
  if (!env?.DB) return errorResponse('DB unavailable', 500, 'DB_UNAVAILABLE');

  const session = await getCustomerSessionFromCookie(request, env);
  if (!session) return errorResponse('Unauthorized customer session', 401, 'UNAUTHORIZED');

  const rawBody = await request.json().catch(() => null);
  const parsed = updateProfileSchema.safeParse(rawBody);
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || 'Invalid profile update payload',
      400,
      'VALIDATION_ERROR'
    );
  }

  const cleanEmail = parsed.data.email ? parsed.data.email.trim().toLowerCase() : null;
  const cleanGstin = parsed.data.gstin ? parsed.data.gstin.trim().toUpperCase() : null;
  const cleanAddress = parsed.data.businessAddress ? parsed.data.businessAddress.trim() : null;

  await env.DB.prepare(
    `UPDATE parties
     SET full_name = ?,
         email = ?,
         gstin = ?,
         business_address = ?,
         party_type = CASE WHEN ? IS NOT NULL THEN 'AGENCY_FLEET' ELSE party_type END,
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = ?`
  )
    .bind(parsed.data.fullName.trim(), cleanEmail, cleanGstin, cleanAddress, cleanGstin, session.partyId)
    .run();

  return jsonResponse({
    updated: true,
    profile: {
      partyId: session.partyId,
      fullName: parsed.data.fullName.trim(),
      email: cleanEmail,
      phoneE164: session.phoneE164,
      gstin: cleanGstin,
      businessAddress: cleanAddress,
    },
  });
};
