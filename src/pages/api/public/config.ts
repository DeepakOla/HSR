import {ONLINE_MAX} from '../../../lib/booking-policy';
import type { APIRoute } from 'astro';
import { getDb, getBusinessSettings } from '../../../lib/db';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { resolveEffectiveFeeRefundPolicy } from '../../../lib/station-pricing';
import { jsonResponse } from '../../../lib/utils';

export const GET: APIRoute = async ({ locals }) => {
  const env = getRuntimeEnv(locals);
  const db = getDb({ locals } as any);
  const settings = await getBusinessSettings(db);

  const address =
    settings.address_line && settings.address_line !== 'SETUP_REQUIRED'
      ? settings.address_line
      : 'Rewari Industrial Corridor (NH-48), Rewari, Haryana 123401';

  const mapUrl =
    settings.map_url && settings.map_url !== 'SETUP_REQUIRED'
      ? settings.map_url
      : 'https://maps.google.com/?q=Rewari+Haryana+CNG+Testing';

  const rawVpaId = settings.vpa_id?.trim() || '';
  const rawPayeeName = settings.vpa_payee_name?.trim() || '';
  const paymentConfigured =
    Boolean(rawVpaId) &&
    rawVpaId !== 'SETUP_REQUIRED' &&
    Boolean(rawPayeeName) &&
    rawPayeeName !== 'SETUP_REQUIRED';

  const vpaId = paymentConfigured ? rawVpaId : null;
  const vpaPayeeName = paymentConfigured ? rawPayeeName : null;

  const publicCategoryRows = await db
    .prepare(
      `SELECT code, cylinder_count AS cylinderCount, advance_paise AS advancePaise
       FROM vehicle_categories
       WHERE is_active = 1 AND cylinder_count <= ${ONLINE_MAX}
       ORDER BY sort_order ASC`
    )
    .all<{ code: string; cylinderCount: number; advancePaise: number | null }>()
    .then((r) => r.results || [])
    .catch(() => []);

  const configuredAdvances = publicCategoryRows
    .map((c) => c.advancePaise)
    .filter((a): a is number => typeof a === 'number' && Number.isFinite(a) && a >= 0);

  const onlineBookingEnabled = configuredAdvances.length > 0;
  const minCategoryAdvancePaise = onlineBookingEnabled ? Math.min(...configuredAdvances) : null;
  const categoryAdvances = Object.fromEntries(publicCategoryRows.map((c) => [c.code, c.advancePaise]));

  const platformRow = await db
    .prepare(
      `SELECT car_fee_label_en, car_fee_label_hi, truck_fee_label_en, truck_fee_label_hi,
              tile_show_price, tile_show_vehicle_tag, tile_show_licence_code, tile_show_landmark,
              fee_refund_policy
       FROM platform_settings WHERE id = 1`
    )
    .first<{
      car_fee_label_en?: string | null;
      car_fee_label_hi?: string | null;
      truck_fee_label_en?: string | null;
      truck_fee_label_hi?: string | null;
      tile_show_price?: number;
      tile_show_vehicle_tag?: number;
      tile_show_licence_code?: number;
      tile_show_landmark?: number;
      fee_refund_policy?: string | null;
    }>()
    .catch(() => null);

  const tileConfig = {
    showPrice: platformRow?.tile_show_price !== 0,
    showVehicleTag: platformRow?.tile_show_vehicle_tag !== 0,
    showLicenceCode: platformRow?.tile_show_licence_code === 1,
    showLandmark: platformRow?.tile_show_landmark === 1,
  };

  const feeLabels = {
    carEn: platformRow?.car_fee_label_en?.trim() || 'Express Slot Pass',
    carHi: platformRow?.car_fee_label_hi?.trim() || 'एक्सप्रेस स्लॉट पास',
    truckEn:
      platformRow?.truck_fee_label_en?.trim() ||
      'Same-Day Truck Bay Reservation & VAHAN Coordination Fee',
    truckHi:
      platformRow?.truck_fee_label_hi?.trim() ||
      'सेम-डे ट्रक बे आरक्षण एवं वाहन समन्वय शुल्क',
  };

  return jsonResponse({
    businessNameEn: settings.business_name_en || 'HSR Green Energy',
    businessNameHi: settings.business_name_hi || 'एचएसआर ग्रीन एनर्जी',
    city: settings.city || 'Rewari',
    address,
    phone: settings.contact_phone || '+919910055355',
    whatsappNumber: settings.whatsapp_number || '+919910055355',
    mapUrl,
    vpaId,
    vpaPayeeName,
    timezone: settings.timezone || 'Asia/Kolkata',
    holdMinutes: settings.hold_minutes || 15,
    flatAdvancePaise: minCategoryAdvancePaise,
    onlineBookingEnabled,
    categoryAdvances,
    googlePlaceId: settings.google_place_id ?? null,
    googleMapsUrl: settings.google_maps_url ?? null,
    googleReviewUrl: settings.google_review_url ?? null,
    facilityStreet: settings.facility_street ?? null,
    facilityPincode: settings.facility_pincode ?? '123401',
    geoLatitude: settings.geo_latitude ?? null,
    geoLongitude: settings.geo_longitude ?? null,
    grievanceOfficerName: settings.grievance_officer_name ?? 'Deepak Ola',
    grievanceOfficerEmail: settings.grievance_officer_email ?? 'contact@hsrcng.app',
    grievanceOfficerPhone: settings.grievance_officer_phone ?? (settings.contact_phone || '+919910055355'),
    hidePricingUntilVehicleDetails: (settings as any).hide_pricing_until_vehicle_details === 1,
    enablePublicReminders: settings.enable_public_reminders !== 0,
    paymentConfigured,
    r2UploadEnabled: settings.r2_enabled === 1,
    promoCode: settings.promo_code || null,
    promoDiscountType: settings.promo_discount_type || 'FLAT',
    promoDiscountValue: settings.promo_discount_value || 0,
    promoBannerText: settings.promo_banner_text || null,
    promoBannerActive: settings.promo_banner_active !== 0,
    promoAutoApply: settings.promo_auto_apply !== 0,
    whatsappMode: settings.whatsapp_mode || 'STANDARD',
    socialLinks: {
      facebook: settings.social_facebook || 'https://facebook.com/hsrgreenenergy',
      instagram: settings.social_instagram || 'https://instagram.com/hsrgreenenergy',
      youtube: settings.social_youtube || 'https://youtube.com/@hsrgreenenergy',
      twitter: settings.social_twitter || 'https://twitter.com/hsrgreenenergy',
      whatsapp: settings.social_whatsapp || (settings.whatsapp_number ? `https://wa.me/${settings.whatsapp_number.replace(/\D/g, '')}` : 'https://wa.me/919910055355'),
    },
    showSocialMedia: settings.show_social_media !== 0,
    voucherAmountPaise: settings.voucher_amount_paise ?? 20000,
    voucherEnabled: settings.voucher_enabled !== 0,
    feeLabels,
    tileConfig,
    feeRefundPolicy: resolveEffectiveFeeRefundPolicy(null, platformRow?.fee_refund_policy),
    publicTurnstileSiteKey: env?.PUBLIC_TURNSTILE_SITE_KEY?.trim() || null,
  });
};
