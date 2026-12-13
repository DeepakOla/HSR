import type { APIRoute } from 'astro';
import { getDb } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse } from '../../../lib/utils';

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
    consentGiven?: boolean;
    locale?: string;
  } | null;

  if (!body) return errorResponse('Invalid request payload', 400);

  const areaTown = (body.areaTown || '').trim().slice(0, 120);
  const vehicleType = (body.vehicleType || 'CAR').trim().slice(0, 40);
  const rawDigits = (body.whatsappMobile || '').replace(/\D/g, '');
  const cleanPhone =
    rawDigits.length === 10
      ? rawDigits
      : rawDigits.length === 12 && rawDigits.startsWith('91')
        ? rawDigits.slice(2)
        : '';
  const hindi = body.locale === 'hi';

  if (areaTown.length < 2) {
    return errorResponse(
      hindi ? 'कृपया अपना शहर या क्षेत्र दर्ज करें।' : 'Please enter your town or area.',
      400,
      'MISSING_AREA'
    );
  }

  if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
    return errorResponse(
      hindi ? 'कृपया 10-अंकों का मान्य भारतीय मोबाइल / व्हाट्सएप नंबर दर्ज करें।' : 'Please enter a valid 10-digit Indian mobile / WhatsApp number.',
      400,
      'INVALID_PHONE'
    );
  }

  if (body.consentGiven === false) {
    return errorResponse(
      hindi
        ? 'आगे बढ़ने के लिए कृपया DPDP संपर्क सहमति चेकबॉक्स चुनें।'
        : 'Please tick the DPDP consent checkbox before submitting.',
      400,
      'CONSENT_REQUIRED'
    );
  }

  try {
    const db = getDb({ locals } as any);
    await db
      .prepare(
        `INSERT INTO booking_audit_events (booking_id, event_type, actor_type, actor_id, event_payload_json)
         VALUES (NULL, 'STATION_DEMAND', 'CUSTOMER', ?, ?)`
      )
      .bind(
        cleanPhone,
        JSON.stringify({
          areaTown,
          vehicleType,
          whatsappMobile: cleanPhone,
          consentGiven: body.consentGiven === true,
          locale: hindi ? 'hi' : 'en',
          submittedAt: new Date().toISOString(),
        })
      )
      .run();

    return jsonResponse(
      {
        saved: true,
        areaTown,
        vehicleType,
        message: hindi
          ? `धन्यवाद! हमने ${areaTown} के लिए आपकी मांग दर्ज कर ली है। जैसे ही वहां प्रमाणित केंद्र सक्रिय होगा, हम व्हाट्सएप पर सूचित करेंगे।`
          : `Recorded! We have logged your request for ${areaTown} and will notify you on WhatsApp once a verified centre is available.`,
      },
      201
    );
  } catch (err: any) {
    return errorResponse(err?.message || 'Could not record station demand', 500, 'SERVER_ERROR');
  }
};
