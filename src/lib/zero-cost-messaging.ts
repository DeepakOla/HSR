import type { BusinessSettings } from './types';

export interface WhatsAppMessagePayload {
  toPhoneE164: string;    // e.g. '+919876543210'
  customerName?: string;
  vehicleReg?: string;
  bookingRef?: string;
  appointmentTime?: string;
  messageText: string;
}

export function generateDirectWaMeLink(phoneE164: string, message: string): string {
  const cleanPhone = phoneE164.replace(/[^0-9]/g, '');
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

export function generateDirectTelLink(phone: string): string {
  const cleanPhone = phone.replace(/[^0-9+]/g, '');
  return `tel:${cleanPhone}`;
}

export async function dispatchWhatsAppNotification(
  settings: BusinessSettings,
  payload: WhatsAppMessagePayload
): Promise<{ success: boolean; mode: 'STANDARD' | 'CLOUD_API'; link?: string; messageId?: string; error?: string }> {
  const cleanTo = payload.toPhoneE164.replace(/[^0-9]/g, '');

  // 1. If configured for Official Meta WhatsApp Cloud API
  if (
    settings.whatsapp_mode === 'CLOUD_API' &&
    settings.whatsapp_api_key &&
    settings.whatsapp_phone_number_id
  ) {
    try {
      const endpoint = `https://graph.facebook.com/v19.0/${settings.whatsapp_phone_number_id}/messages`;
      
      const body = settings.whatsapp_template_name ? {
        messaging_product: 'whatsapp',
        to: cleanTo,
        type: 'template',
        template: {
          name: settings.whatsapp_template_name,
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: payload.customerName || 'Customer' },
                { type: 'text', text: payload.vehicleReg || 'Vehicle' },
                { type: 'text', text: payload.appointmentTime || 'Today' },
                { type: 'text', text: payload.bookingRef || 'HSR-BK' }
              ]
            }
          ]
        }
      } : {
        messaging_product: 'whatsapp',
        to: cleanTo,
        type: 'text',
        text: { body: payload.messageText }
      };

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${settings.whatsapp_api_key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });

      if (response.ok) {
        const data: any = await response.json();
        const messageId = data?.messages?.[0]?.id;
        return { success: true, mode: 'CLOUD_API', messageId };
      } else {
        const errData = await response.text();
        console.warn('Meta WhatsApp Cloud API failed, falling back to Standard link:', errData);
      }
    } catch (err) {
      console.error('Meta WhatsApp Cloud API error:', err);
    }
  }

  // 2. Default Zero-Cost Mode: Generate wa.me deep-link
  const link = generateDirectWaMeLink(payload.toPhoneE164, payload.messageText);
  return {
    success: true,
    mode: 'STANDARD',
    link
  };
}

export function buildWhatsAppDeepLinks(params: {
  stationWaDigits: string;
  customerPhoneE164: string;
  groupReference: string;
  displayRegNo: string;
  slotDate: string;
  slotTime: string;
  statusTrackerUrl: string;
}) {
  const cleanDigits = params.stationWaDigits.replace(/\D/g, '');
  const message = `Hello HSR Green Energy, I would like to track my booking ${params.groupReference} for vehicle ${params.displayRegNo} on ${params.slotDate}.`;
  return {
    customerClickToChatUrl: `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message)}`,
    message
  };
}

export async function sendMetaFreeServiceReply(env: any, toDigits: string, text: string): Promise<boolean> {
  const token = env?.META_WA_ACCESS_TOKEN;
  const phoneId = env?.META_WA_PHONE_NUMBER_ID;
  if (!token || !phoneId) return false;
  try {
    const res = await fetch(`https://graph.facebook.com/v19.0/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toDigits.replace(/\D/g, ''),
        type: 'text',
        text: { body: text }
      })
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface OtpDispatchOptions {
  identifier: string;
  channel: 'SMS_OTP' | 'WHATSAPP_OTP' | 'EMAIL_MAGIC_LINK';
  code: string;
  magicToken?: string | null;
}

export interface OtpDispatchResult {
  dispatched: boolean;
  provider: 'META_CLOUD_API' | 'SMS_GATEWAY' | 'WA_ME_FALLBACK' | 'NONE';
  fallbackLink?: string;
}

export async function dispatchOtpChallenge(
  env: Partial<Env> | undefined,
  options: OtpDispatchOptions
): Promise<OtpDispatchResult> {
  const { identifier, channel, code } = options;

  if (channel === 'EMAIL_MAGIC_LINK') {
    if (env?.SMS_GATEWAY_URL) {
      try {
        const res = await fetch(env.SMS_GATEWAY_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(env.SMS_API_KEY ? { Authorization: `Bearer ${env.SMS_API_KEY}` } : {}),
          },
          body: JSON.stringify({
            channel: 'EMAIL',
            to: identifier,
            message: `Your HSR verification code is ${code}. Valid for 10 minutes.`,
          }),
        });
        if (res.ok) return { dispatched: true, provider: 'SMS_GATEWAY' };
      } catch {
        // Fall through
      }
    }
    return { dispatched: false, provider: 'NONE' };
  }

  const digits = identifier.replace(/\D/g, '');
  const messageText = `Your HSR CNG Hydrotesting verification OTP is ${code}. Valid for 10 minutes. Do not share with anyone.`;

  // 1. WhatsApp via Meta Cloud API when configured
  if (channel === 'WHATSAPP_OTP' && env?.META_WA_ACCESS_TOKEN && env?.META_WA_PHONE_NUMBER_ID) {
    const sent = await sendMetaFreeServiceReply(env, digits, messageText);
    if (sent) {
      return { dispatched: true, provider: 'META_CLOUD_API' };
    }
  }

  // 2. SMS Gateway when configured
  if (env?.SMS_GATEWAY_URL) {
    try {
      const res = await fetch(env.SMS_GATEWAY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.SMS_API_KEY ? { Authorization: `Bearer ${env.SMS_API_KEY}` } : {}),
        },
        body: JSON.stringify({
          to: identifier,
          channel,
          message: messageText,
        }),
      });
      if (res.ok) {
        return { dispatched: true, provider: 'SMS_GATEWAY' };
      }
    } catch {
      // Fall through to WhatsApp/wa.me fallback
    }
  }

  // 3. Fallback to Meta Cloud API even if SMS_OTP was requested, if Meta WA is configured
  if (env?.META_WA_ACCESS_TOKEN && env?.META_WA_PHONE_NUMBER_ID) {
    const sent = await sendMetaFreeServiceReply(env, digits, messageText);
    if (sent) {
      return { dispatched: true, provider: 'META_CLOUD_API' };
    }
  }

  // 4. Zero-cost wa.me fallback link (never returned to client in production)
  const fallbackLink = generateDirectWaMeLink(identifier, messageText);
  return { dispatched: false, provider: 'WA_ME_FALLBACK', fallbackLink };
}

