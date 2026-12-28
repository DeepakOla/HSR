import { alertOps } from '../../../lib/telegram-ops';
import { z } from 'zod';
import { ASSISTED_MAX } from '../../../lib/booking-policy';
import { generateEnquiryRefCode, hashMobileSha256, normalizeIndianMobileDigits, validLeadMobile } from '../../../lib/crm-refs';
import { isValidIsoDate } from '../../../lib/expiry';
import { verifyTurnstileRequest } from '../../../lib/turnstile';
import type { APIRoute } from 'astro';
import { getRuntimeEnv, isIsolatedTestMode } from '../../../lib/runtime-env';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse } from '../../../lib/utils';
import { syncToZohoCrm, buildZohoDescription } from '../../../lib/zoho-crm';

const fleetRequest = z.object({
  contactName: z.string().trim().min(1).max(100),
  contactPhone: z.string().max(20).refine(validLeadMobile).transform(normalizeIndianMobileDigits),
  fleetDate: z.string().refine(isValidIsoDate).nullish(),
  vehicles: z.array(z.object({
    registration: z.string().trim().max(24).regex(/^[A-Za-z0-9 -]*$/).default('').transform(value => value.toUpperCase()),
    vehicleType: z.string().trim().min(1).max(50),
    cylinderCount: z.number().int().min(1).max(ASSISTED_MAX),
  })).min(2).max(6),
  consentGiven: z.literal(true),
  turnstileToken: z.string().max(2048).optional(),
  locale: z.enum(['en', 'hi']).default('en'),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const env = getRuntimeEnv(locals);
  const originError = validateOrigin(request);
  if (originError) return originError;

  if (!checkRateLimit(limitKey(request, 'fleet-enquiry'), 10, 60_000)) {
    return errorResponse('Too many requests, try again shortly', 429, 'RATE_LIMITED');
  }

  const parsed = fleetRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorResponse('Check contact details, consent and 2–6 fleet vehicles.', 400);
  const { contactName, contactPhone, fleetDate, vehicles, locale, turnstileToken } = parsed.data;
  const db = env?.DB;
  if (!db) return errorResponse('Fleet enquiries temporarily unavailable', 503);
  const check = await verifyTurnstileRequest({ request, env, token: turnstileToken, expectedAction: 'fleet_enquiry' });
  if (!check.ok) return errorResponse(check.error || 'Verification required', check.status || 403);

  const id = 'enq_' + crypto.randomUUID();
  const phone = '+91' + contactPhone;
  try {
    const mobileHash = await hashMobileSha256(contactPhone);
    const suppressed = await db.prepare('SELECT 1 FROM erasure_suppressions WHERE mobile_sha256 = ?').bind(mobileHash).first();
    if (suppressed) return errorResponse('Please contact HSR Desk directly.', 409);
    // Keep contact details in the erasable CRM record. The audit trail only needs an opaque reference.
    await db.batch([
      db.prepare(`INSERT INTO enquiries
        (id, ref_code, source, customer_name, customer_mobile, vehicle_class, notes)
        VALUES (?, ?, 'WEB_CALLBACK', ?, ?, 'FLEET', ?)`)
        .bind(id, generateEnquiryRefCode(), contactName, phone, JSON.stringify({ fleetDate, vehicles, locale })),
      db.prepare(`INSERT INTO consent_records
        (id, subject_mobile_hash, enquiry_id, purpose_code, consent_text, source_path)
        VALUES (?, ?, ?, 'FLEET_CALLBACK', 'Contact me about this fleet enquiry.', '/api/public/fleet-enquiry/')`)
        .bind('cns_' + crypto.randomUUID(), mobileHash, id),
      db.prepare(`INSERT INTO booking_audit_events (booking_id, event_type, actor_type, actor_id, event_payload_json)
        VALUES (NULL, 'FLEET_ENQUIRY', 'CUSTOMER', ?, ?)`)
        .bind(id, JSON.stringify({ enquiryId: id, vehicleCount: vehicles.length })),
    ]);
  } catch {
    return errorResponse('Could not record fleet enquiry', 503);
  }

  alertOps(env, locals.cfContext, 'enquiry');
  // D1 is authoritative. An optional production export must never turn a saved lead into a failed submission.
  const { HSR_ENVIRONMENT, ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN } = env;
  if (HSR_ENVIRONMENT === 'production' && !isIsolatedTestMode(env) && ZOHO_CLIENT_ID && ZOHO_CLIENT_SECRET && ZOHO_REFRESH_TOKEN) {
    try {
      locals.cfContext?.waitUntil(syncToZohoCrm(
        { DB: db, HSR_ENVIRONMENT, ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN },
        'FLEET_ENQUIRY', id, null, {
          Company: `Fleet - ${vehicles.length} vehicles`, Last_Name: contactName, Phone: phone,
          Industry: 'Fleet Operator', Lead_Source: 'HSR Website',
          Description: buildZohoDescription({ HSR_D1_ID: id, Requested_Date: fleetDate || 'flexible', Vehicle_Count: vehicles.length }),
        }
      ).catch(() => console.error('Fleet export unavailable')));
    } catch {
      console.error('Fleet export could not be scheduled');
    }
  }
  return jsonResponse({
    message: locale === 'hi' ? 'फ्लीट अनुरोध दर्ज कर लिया गया है।' : 'Fleet enquiry recorded.',
    vehicleCount: vehicles.length,
  });
};
