import { validateLookupRegistration } from '../../../lib/vehicle-registration';
import { calculateNextRetestDate, isValidIsoDate, todayInIndia } from '../../../lib/expiry';
import { normalizeIndianMobileDigits } from '../../../lib/crm-refs';
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getDb, getBusinessSettings } from '../../../lib/db';
import { checkRateLimit, limitKey } from '../../../lib/rate-limit';
import { validateOrigin } from '../../../lib/security';
import { errorResponse, jsonResponse } from '../../../lib/utils';
import { generateDirectWaMeLink } from '../../../lib/zero-cost-messaging';

const calcSchema = z.object({
  vehicleReg: z.string().trim().min(4).max(20),
  mobile: z.string().trim().min(10).max(15),
  lastTestDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date format must be YYYY-MM-DD'),
  vehicleCategory: z.enum(['CAR', 'TEMPO_LCV', 'TRUCK_BUS']).default('CAR'),
  corridor: z.string().trim().max(100).default('Gurugram-Rewari'),
});

function generateVoucherSuffix(): string {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export const POST: APIRoute = async ({ request, locals }) => {
  const originErr = validateOrigin(request);
  if (originErr) return originErr;

  if (!checkRateLimit(limitKey(request, 'expiry-calculator'), 20, 60_000)) {
    return errorResponse('Too many calculation requests. Please wait a minute and try again.', 429, 'RATE_LIMITED');
  }

  const body = await request.json().catch(() => null);
  const parsed = calcSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse('Invalid vehicle registration or test date provided.', 400);
  }

  const { vehicleReg, mobile, lastTestDate, vehicleCategory, corridor } = parsed.data;
  const db = getDb({ locals } as any);
  const settings = await getBusinessSettings(db);

  const registration = validateLookupRegistration(vehicleReg);
  const cleanPhone = normalizeIndianMobileDigits(mobile);
  const today = todayInIndia();
  if (!registration.valid || !/^[6-9]\d{9}$/.test(cleanPhone) || /^(\d)\1+$/.test(cleanPhone) ||
      !isValidIsoDate(lastTestDate) || lastTestDate > today) {
    return errorResponse('Check the vehicle number, mobile and past test date.', 400, 'INVALID_INPUT');
  }
  const cleanReg = registration.normalized;
  const phoneE164 = '+91' + cleanPhone;
  const calculatedExpiryDateStr = calculateNextRetestDate(lastTestDate);
  const daysUntilExpiry = (Date.parse(calculatedExpiryDateStr) - Date.parse(today)) / 86400000;

  // Generate unique 8-character voucher code e.g. HSR200-7B3A
  const voucherSuffix = generateVoucherSuffix();
  const voucherCode = `HSR200-${voucherSuffix}`;

  const leadId = crypto.randomUUID().replace(/-/g, '');

  try {
    await db.prepare(`
      INSERT INTO prelaunch_waitlist_leads (
        id, vehicle_registration, display_reg_no, phone_e164, contact_phone,
        vehicle_category, last_tested_date, calculated_expiry_date, days_until_expiry,
        voucher_code, voucher_discount_paise, corridor, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 20000, ?, 'EXPIRY_CALCULATOR')
    `).bind(
      leadId,
      cleanReg,
      vehicleReg.toUpperCase(),
      phoneE164,
      cleanPhone,
      vehicleCategory,
      lastTestDate,
      calculatedExpiryDateStr,
      daysUntilExpiry,
      voucherCode,
      corridor
    ).run();
  } catch {
    console.warn('Waitlist lead insert non-fatal');
  }

  // Generate WhatsApp reminder link
  const waMessage = `Hello HSR Desk, please help confirm my CNG cylinder test date and voucher eligibility.`;
  const waLink = generateDirectWaMeLink(settings.whatsapp_number || '+919910055355', waMessage);

  return jsonResponse({
    vehicleRegistration: cleanReg,
    calculatedExpiryDate: calculatedExpiryDateStr,
    daysUntilExpiry,
    isOverdue: daysUntilExpiry < 0,
    voucherCode,
    voucherDiscountInr: 200,
    whatsappBookLink: waLink
  });
};
