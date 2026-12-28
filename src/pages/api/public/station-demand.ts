import { alertOps } from '../../../lib/telegram-ops';
import { ONLINE_MAX } from '../../../lib/booking-policy';
import { isValidIsoDate, todayInIndia } from '../../../lib/expiry';
import type { APIRoute } from 'astro';
import {
  generateEnquiryRefCode,
  hashMobileSha256,
  normalizeIndianMobileDigits,
  validLeadMobile,
} from '../../../lib/crm-refs';
import { getDb } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { getRuntimeEnv } from '../../../lib/runtime-env';
import { validateOrigin } from '../../../lib/security';
import { verifyTurnstileRequest } from '../../../lib/turnstile';
import { errorResponse, jsonResponse, sha256 } from '../../../lib/utils';
import { sendTransactionalEmail } from '../../../lib/zero-cost-messaging';

const VALID_SOURCES = new Set(['WEB_CALLBACK', 'PRELAUNCH_HUB', 'STATION_SUGGESTION']);

function mapEnquiryVehicleClass(
  raw?: string | null,
): 'CAR' | 'TRUCK_BUS' | 'AUTO' | 'LCV' | 'TRUCK' | 'BUS' | 'FLEET' {
  const upper = String(raw || 'CAR')
    .trim()
    .toUpperCase();
  if (upper === 'BUS') return 'BUS';
  if (upper === 'TRUCK') return 'TRUCK';
  if (upper === 'TRUCK_BUS') return 'TRUCK_BUS';
  if (upper === 'LCV') return 'LCV';
  if (upper === 'AUTO') return 'AUTO';
  if (upper === 'FLEET') return 'FLEET';
  return 'CAR';
}

export const POST: APIRoute = async ({ request, locals }) => {
  const originError = validateOrigin(request);
  if (originError) return originError;

  if (!checkRateLimit(limitKey(request, 'station-demand'), 15, 60_000)) {
    return errorResponse('Too many requests, try again shortly', 429, 'RATE_LIMITED');
  }

  const body = (await request.json().catch(() => null)) as {
    areaTown?: string;
    vehicleType?: string;
    whatsappMobile?: string;
    customerName?: string;
    preferredDate?: string;
    contactRequest?: boolean;
    requestKey?: string;
    stationId?: string;
    cylinderCount?: number;
    source?: string;
    sourcePath?: string;
    consentGiven?: boolean;
    consentText?: string;
    turnstileToken?: string;
    locale?: string;
  } | null;

  if (!body) return errorResponse('Invalid request payload', 400);

  if (
    [
      body.areaTown,
      body.vehicleType,
      body.whatsappMobile,
      body.customerName,
      body.stationId,
      body.consentText,
      body.sourcePath,
      body.source,
    ].some((field) => field != null && typeof field !== 'string')
  )
    return errorResponse('Invalid contact details', 400);
  const areaTown = (body.areaTown || '').trim().slice(0, 120);
  const rawVehicleType = (body.vehicleType || 'CAR').trim().slice(0, 40);
  const vehicleClass = mapEnquiryVehicleClass(rawVehicleType);
  const cleanPhone = normalizeIndianMobileDigits(body.whatsappMobile || '');
  const hindi = body.locale === 'hi';

  if (areaTown.length < 2) {
    return errorResponse(
      hindi ? 'कृपया अपना शहर या क्षेत्र दर्ज करें।' : 'Please enter your town or area.',
      400,
      'MISSING_AREA',
    );
  }

  if (typeof body.whatsappMobile !== 'string' || !validLeadMobile(body.whatsappMobile)) {
    return errorResponse(
      hindi
        ? 'कृपया 10-अंकों का मान्य भारतीय मोबाइल / व्हाट्सएप नंबर दर्ज करें।'
        : 'Please enter a valid 10-digit Indian mobile / WhatsApp number.',
      400,
      'INVALID_PHONE',
    );
  }

  if (body.consentGiven !== true) {
    return errorResponse(
      hindi
        ? 'आगे बढ़ने के लिए कृपया DPDP संपर्क सहमति चेकबॉक्स चुनें।'
        : 'Please tick the DPDP consent checkbox before submitting.',
      400,
      'CONSENT_REQUIRED',
    );
  }

  const env = getRuntimeEnv(locals);
  const turnstile = await verifyTurnstileRequest({
    request,
    env,
    token: body.turnstileToken,
    expectedAction: 'station_demand',
  });
  if (!turnstile.ok) {
    return errorResponse(
      turnstile.error || 'Verification check failed',
      turnstile.status || 403,
      'TURNSTILE_FAILED',
    );
  }

  const source =
    body.source && VALID_SOURCES.has(body.source.trim().toUpperCase())
      ? body.source.trim().toUpperCase()
      : body.sourcePath?.includes('hsr-plant')
        ? 'PRELAUNCH_HUB'
        : 'WEB_CALLBACK';

  const stationIdRaw = (body.stationId || '').trim();
  const cylinderCount =
    typeof body.cylinderCount === 'number' &&
    Number.isInteger(body.cylinderCount) &&
    body.cylinderCount >= 1 &&
    body.cylinderCount <= 12
      ? body.cylinderCount
      : null;
  const customerName = (body.customerName || '').trim().slice(0, 120) || null;
  const date = body.preferredDate;
  if (date && (typeof date !== 'string' || !isValidIsoDate(date) || date < todayInIndia()))
    return errorResponse('Invalid preferred date', 400);
  if (
    body.contactRequest &&
    (!stationIdRaw || !customerName || !cylinderCount || !['CAR', 'TRUCK', 'BUS'].includes(rawVehicleType))
  )
    return errorResponse('Incomplete station enquiry', 400);
  const consentText =
    (body.consentText || '').trim().slice(0, 300) ||
    'Mobile used only by HSR CNG Network to call/WhatsApp back with station availability; withdraw/erase via contact@hsrcng.app';
  const sourcePath = (body.sourcePath || '/').trim().slice(0, 160);
  const ip = request.headers.get('cf-connecting-ip') || 'local';

  try {
    const db = getDb({ locals } as any);
    let validStationId: string | null = null;
    if (stationIdRaw) {
      const st = await db
        .prepare(
          body.contactRequest && cylinderCount && cylinderCount > ONLINE_MAX
            ? "SELECT id FROM stations WHERE id=? AND id!='hsr-primary' AND onboarding_status IN ('LISTED_UNCLAIMED','PARTNER_ACTIVE')"
            : body.contactRequest
              ? "SELECT id FROM stations WHERE id = ? AND id != 'hsr-primary' AND onboarding_status='LISTED_UNCLAIMED' AND booking_consent='LISTED_ONLY'"
              : 'SELECT id FROM stations WHERE id = ?',
        )
        .bind(stationIdRaw)
        .first<{ id: string }>()
        .catch(() => null);
      if (st?.id) validStationId = st.id;
    }

    if (body.contactRequest && !validStationId) return errorResponse('Invalid station', 400);
    const retryKey =
      body.contactRequest && typeof body.requestKey === 'string' && /^[a-f0-9-]{36}$/i.test(body.requestKey)
        ? sha256(
            JSON.stringify([
              body.requestKey,
              validStationId,
              cleanPhone,
              customerName,
              date,
              vehicleClass,
              cylinderCount,
            ]),
          ).slice(0, 32)
        : null;
    const key = retryKey || crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    const enquiryId = 'enq_' + key;
    const consentId = 'cns_' + key;
    const refCode = generateEnquiryRefCode();
    const mobileHash = await hashMobileSha256(cleanPhone);

    const writes = await db.batch([
      db
        .prepare(
          `INSERT INTO enquiries (
            id, ref_code, source, station_id, area_town, customer_name, customer_mobile,
            vehicle_class, cylinder_count, status, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?) ON CONFLICT(id) DO NOTHING`,
        )
        .bind(
          enquiryId,
          refCode,
          source,
          validStationId,
          areaTown,
          customerName,
          `+91${cleanPhone}`,
          vehicleClass,
          cylinderCount,
          `Locale: ${hindi ? 'hi' : 'en'} | Raw vehicle: ${rawVehicleType}${date ? ' | Preferred date: ' + date : ''}`,
        ),
      db
        .prepare(
          `INSERT INTO consent_records (
            id, subject_mobile_hash, enquiry_id, purpose_code, consent_version, consent_text, source_path, ip_hash
          ) VALUES (?, ?, ?, 'CALLBACK_STATION_AVAILABILITY', 'v1.0', ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
        )
        .bind(consentId, mobileHash, enquiryId, consentText, sourcePath, sha256(ip)),
    ]);

    if (retryKey && writes[0].meta.changes === 0) {
      const existing = await db
        .prepare('SELECT ref_code FROM enquiries WHERE id=?')
        .bind(enquiryId)
        .first<{ ref_code: string }>();
      return jsonResponse({ saved: true, enquiryId, refCode: existing?.ref_code }, 201);
    }
    if (source !== 'PRELAUNCH_HUB') alertOps(env, locals.cfContext, 'enquiry', validStationId);
    try {
      const alertEmail = env?.ADMIN_ALERT_EMAIL?.trim() || 'contact@hsrcng.app';
      const siteBase = (env?.PUBLIC_SITE_URL || env?.APP_BASE_URL || 'https://hsrcng.app').replace(/\/$/, '');
      await sendTransactionalEmail(env, {
        to: alertEmail,
        subject: `[HSR CRM] New ${source} Enquiry ${refCode} (${areaTown})`,
        text: [
          `Ref Code: ${refCode}`,
          `Source: ${source}`,
          `Area / Town: ${areaTown}`,
          `Vehicle Class: ${vehicleClass}`,
          ...(validStationId ? [`Station ID: ${validStationId}`] : []),
          `Mobile Suffix: ****${cleanPhone.slice(-4)}`,
          `Review in CRM: ${siteBase}/admin/enquiries/${source === 'PRELAUNCH_HUB' ? '?workspace=plant' : ''}`,
        ].join('\n'),
        idempotencyKey: `crm-alert-${enquiryId}`,
      });
    } catch {
      // Fail-soft alert delivery so user callback submission always succeeds
    }

    return jsonResponse(
      {
        saved: true,
        enquiryId,
        refCode,
        areaTown,
        vehicleType: rawVehicleType,
        message: hindi
          ? `धन्यवाद! Ref ${refCode} के साथ हमने ${areaTown} के लिए आपकी मांग दर्ज कर ली है। हम जल्द ही व्हाट्सएप / कॉल पर सूचित करेंगे।`
          : `Recorded (${refCode})! We have logged your request for ${areaTown} and will contact you on WhatsApp/call with station availability.`,
      },
      201,
    );
  } catch {
    return errorResponse('Could not record station demand', 500, 'SERVER_ERROR');
  }
};
