const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const REF_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function randomSuffix(length = 3): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += REF_CHARS[bytes[i] % REF_CHARS.length];
  }
  return out;
}

export function generateEnquiryRefCode(now = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const mon = MONTHS_SHORT[ist.getUTCMonth()] || 'Jan';
  return `HSR-${dd}${mon}-${randomSuffix(3)}`;
}

export function normalizeIndianMobileDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length === 10) return digits;
  return '';
}

export async function hashMobileSha256(mobile: string): Promise<string> {
  const normalized = normalizeIndianMobileDigits(mobile) || String(mobile || '').trim();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildStationWhatsAppEnquiryMessage(params: {
  stationName: string;
  townOrArea: string;
  pesoLicenseNo?: string | null;
  vehicleLabel?: string | null;
  refCode: string;
  hindi?: boolean;
}): string {
  const pesoPart = params.pesoLicenseNo ? `, Form GCT ${params.pesoLicenseNo}` : '';
  const vehiclePart = params.vehicleLabel ? ` for ${params.vehicleLabel}` : '';
  const vehiclePartHi = params.vehicleLabel ? ` (${params.vehicleLabel} ke liye)` : '';

  if (params.hindi) {
    return [
      `Namaste, maine ${params.stationName} (${params.townOrArea}${pesoPart}) HSR CNG Network par dekha.`,
      `Kripya aaj ki slot availability aur CNG hydrotesting rate${vehiclePartHi} batayein.`,
      `— Ref: ${params.refCode}`,
      'HSR CNG Testing Network',
    ].join('\n');
  }

  return [
    `Hi, I found ${params.stationName} (${params.townOrArea}${pesoPart}) on HSR CNG Network.`,
    `Please share today's slot availability and CNG hydrotesting rate${vehiclePart}.`,
    `— Ref: ${params.refCode}`,
    'HSR CNG Testing Network',
  ].join('\n');
}
