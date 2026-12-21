import type { APIRoute } from 'astro';
import { networks, profileURL, VERIFIED_PROFILES } from '../../../lib/social-profiles';
import { z } from 'zod';
import { requireRole } from '../../../lib/auth';
import { getBusinessSettings, getDb } from '../../../lib/db';
import { errorResponse, jsonResponse, nowIso } from '../../../lib/utils';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';

const optionalHttpsOrBlank = (label: string) =>
  z
    .string()
    .trim()
    .max(500)
    .refine(
      (v) => !v || v === 'SETUP_REQUIRED' || /^https?:\/\//i.test(v) || v.startsWith('/'),
      `${label} must start with https:// or /`
    )
    .nullable()
    .optional();

const editableSchema = z.object({
  business_name_en: z.string().trim().min(2, 'Business Name (EN) too short').max(120).optional(),
  business_name_hi: z.string().trim().min(2, 'Business Name (HI) too short').max(120).optional(),
  city: z.string().trim().min(2, 'City is required').max(120).optional(),
  address_line: z.string().trim().min(3, 'Address is required').max(300).optional(),
  map_url: z.string().trim().max(500).refine((value) => !value || value === 'SETUP_REQUIRED' || /^https:\/\//i.test(value), 'Map URL must use HTTPS').optional(),
  contact_phone: z.string().trim().min(7, 'Contact phone too short').max(20).optional(),
  whatsapp_number: z.string().trim().min(7, 'WhatsApp number too short').max(20).optional(),
  contact_email: z.union([z.literal(''), z.literal('SETUP_REQUIRED'), z.email('Invalid contact email').max(160)]).optional(),
  vpa_id: z.string().trim().min(3, 'UPI VPA ID too short').max(120).optional(),
  vpa_payee_name: z.string().trim().min(2, 'UPI Payee Name too short').max(120).optional(),
  hold_minutes: z.coerce.number().int().min(5, 'Hold minutes must be 5–120').max(120, 'Hold minutes must be 5–120').optional(),
  flat_advance_paise: z.coerce.number().int().min(0).max(10_000_000).optional(),
  google_place_id: z.string().trim().max(120).nullable().optional(),
  google_maps_url: z.string().trim().max(500).refine((v) => !v || v === 'SETUP_REQUIRED' || /^https:\/\//i.test(v), 'Google Maps URL must use HTTPS').nullable().optional(),
  google_review_url: z.string().trim().max(500).refine((v) => !v || v === 'SETUP_REQUIRED' || /^https:\/\//i.test(v), 'Google Review URL must use HTTPS').nullable().optional(),
  facility_street: z.string().trim().max(240).nullable().optional(),
  facility_pincode: z.string().trim().refine((v) => !v || /^\d{6}$/.test(v), 'Pincode must be 6 digits').nullable().optional(),
  geo_latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  geo_longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  grievance_officer_name: z.string().trim().min(2, 'Grievance Officer Name is required').max(120).nullable().optional(),
  grievance_officer_email: z.union([z.literal(''), z.email('Invalid Grievance Officer email').max(160)]).nullable().optional(),
  grievance_officer_phone: z.string().trim().refine((v) => !v || v.length >= 7, 'Grievance Officer Phone too short').max(20).nullable().optional(),
  hide_pricing_until_vehicle_details: z.coerce.number().int().min(0).max(1).optional(),
  enable_public_reminders: z.coerce.number().int().min(0).max(1).optional(),
  r2_enabled: z.coerce.number().int().min(0).max(1).optional(),
  whatsapp_mode: z.enum(['STANDARD', 'CLOUD_API']).optional(),
  whatsapp_phone_number_id: z.string().trim().max(100).nullable().optional(),
  whatsapp_template_name: z.string().trim().max(100).nullable().optional(),
  promo_code: z.string().trim().max(50).nullable().optional(),
  promo_discount_type: z.enum(['FLAT', 'PERCENT']).optional(),
  promo_discount_value: z.coerce.number().int().min(0).max(100_000).optional(),
  promo_banner_text: z.string().trim().max(500).nullable().optional(),
  promo_banner_active: z.coerce.number().int().min(0).max(1).optional(),
  promo_auto_apply: z.coerce.number().int().min(0).max(1).optional(),
  show_floating_whatsapp: z.coerce.number().int().min(0).max(1).optional(),
  social_facebook: z.string().trim().max(300).nullable().optional(),
  social_instagram: z.string().trim().max(300).nullable().optional(),
  social_youtube: z.string().trim().max(300).nullable().optional(),
  social_twitter: z.string().trim().max(300).nullable().optional(),
  show_social_media: z.number().int().min(0).max(VERIFIED_PROFILES).optional(),
  voucher_amount_paise: z.coerce.number().int().min(0).max(10_000_000).optional(),
  voucher_enabled: z.coerce.number().int().min(0).max(1).optional(),
  brand_logo_url: optionalHttpsOrBlank('Brand Logo URL'),
  seo_title_en: z.string().trim().max(160).nullable().optional(),
  seo_title_hi: z.string().trim().max(160).nullable().optional(),
  seo_desc_en: z.string().trim().max(320).nullable().optional(),
  seo_desc_hi: z.string().trim().max(320).nullable().optional(),
}).strip();

export const GET: APIRoute = async ({ request, locals }) => {
  const auth = await requireRole(request, getRuntimeEnv(locals), ['OWNER']);
  if (!auth.ok) return auth.response;
  const settings = await getBusinessSettings(getDb({ locals } as any));
  const { whatsapp_api_key: _redactedSecret, ...safeSettings } = settings as any;
  return jsonResponse({ settings: safeSettings });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const auth = await requireRole(request, getRuntimeEnv(locals), ['OWNER']);
  if (!auth.ok) return auth.response;

  const originError = validateOrigin(request);
  if (originError) return originError;

  const body = await request.json().catch(() => null);
  if (
    body &&
    typeof body === 'object' &&
    typeof (body as Record<string, unknown>).whatsapp_api_key === 'string' &&
    ((body as Record<string, unknown>).whatsapp_api_key as string).trim().length > 0
  ) {
    return errorResponse(
      'WhatsApp access tokens must be stored as Cloudflare Worker secrets (WHATSAPP_ACCESS_TOKEN), not in D1.',
      400,
      'SECRET_STORAGE_FORBIDDEN'
    );
  }
  const parsed = editableSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'field'}: ${issue.message}`)
      .join('; ');
    return errorResponse(`Invalid business settings (${details}).`, 400, 'VALIDATION_ERROR');
  }
  const payload = parsed.data;
  if (payload.show_social_media === VERIFIED_PROFILES) {
    // Attest the exact four inputs in this write, never carry verification over to a partial edit.
    for (const network of networks) {
      const value = payload[`social_${network}`];
      if (value === undefined || (value && !profileURL(network, value))) {
        return errorResponse(`Confirm the official HTTPS ${network} profile or leave the field blank.`, 400, 'INVALID_PROFILE');
      }
    }
  } else if (payload.show_social_media === undefined && networks.some(key => 'social_' + key in payload)) {
    payload.show_social_media = 0;
  }
  const keys = Object.keys(payload) as (keyof typeof payload)[];
  if (keys.length === 0) return errorResponse('No settings were supplied', 400);

  const assignments = keys.map((key) => `${key} = ?`).join(', ');
  const values = keys.map((key) => payload[key]);
  const db = getDb({ locals } as any);
  const timestamp = nowIso();

  await db.batch([
    db.prepare(`UPDATE business_settings SET ${assignments}, updated_at = ? WHERE id = 1`).bind(...values, timestamp),
    db.prepare(
      `INSERT INTO booking_audit_events(booking_id, event_type, actor_type, actor_id, event_payload_json)
       VALUES(NULL, 'BUSINESS_SETTINGS_UPDATED', 'STAFF', ?, ?)`
    ).bind(auth.staff.email, JSON.stringify({ fields: keys })),
  ]);

  // Keep platform_settings grievance officer fields synchronized with Owner Console profile
  if (
    payload.grievance_officer_name !== undefined ||
    payload.grievance_officer_email !== undefined ||
    payload.grievance_officer_phone !== undefined
  ) {
    try {
      await db
        .prepare(
          `UPDATE platform_settings
           SET grievance_officer_name = COALESCE(?, grievance_officer_name),
               grievance_officer_email = COALESCE(?, grievance_officer_email),
               grievance_officer_phone = COALESCE(?, grievance_officer_phone),
               updated_at = ?
           WHERE id = 1`
        )
        .bind(
          payload.grievance_officer_name ?? null,
          payload.grievance_officer_email || null,
          payload.grievance_officer_phone || null,
          timestamp
        )
        .run();
    } catch {
      // Partial test schemas may omit platform_settings
    }
  }

  return jsonResponse({ updated: true, fields: keys });
};
