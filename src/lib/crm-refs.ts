const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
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
  const input = String(raw || '')
    .trim()
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406));
  if (!/^\+?[0-9 ()-]+$/.test(input)) return '';
  const digits = input.replace(/\D/g, '');
  if (input.startsWith('+') && !(digits.length === 12 && digits.startsWith('91'))) return '';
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
  townOrArea?: string;
  pesoLicenseNo?: string | null;
  vehicleLabel?: string | null;
  cylinderCount?: number;
  includeVehicleContext?: boolean;
  mode?: 'PARTNER' | 'LISTED_ONLY';
  customerName?: string;
  preferredDate?: string;
  refCode: string;
  hindi?: boolean;
}): string {
  const {
    hindi: hi,
    stationName,
    vehicleLabel,
    cylinderCount = 1,
    includeVehicleContext = true,
    mode = 'LISTED_ONLY',
    customerName,
    preferredDate,
  } = params;
  const hasVehicle = includeVehicleContext && Boolean(vehicleLabel && cylinderCount > 0);
  const vehicle =
    vehicleLabel === 'TRUCK'
      ? hi
        ? 'ट्रक'
        : 'Truck'
      : vehicleLabel === 'BUS'
        ? hi
          ? 'बस'
          : 'Bus'
        : hi
          ? 'कार'
          : 'Car';
  const count = cylinderCount + (hi ? ' सिलेंडर' : cylinderCount === 1 ? ' cylinder' : ' cylinders');
  const who = customerName ? (hi ? ' मेरा नाम ' : ' My name is ') + customerName + '.' : '';
  const when = preferredDate ? (hi ? ' पसंदीदा तारीख: ' : ' Preferred date: ') + preferredDate + '.' : '';

  const leadLine =
    mode === 'PARTNER'
      ? hi
        ? `नमस्ते HSR डेस्क, मुझे ${stationName} में${hasVehicle ? ` ${vehicle} (${count}) की` : ''} सीएनजी जाँच स्लॉट बुकिंग सहायता चाहिए। कृपया अगला उपलब्ध समय बताएँ।`
        : `Hi HSR Desk, I need help booking ${stationName}${hasVehicle ? ` for ${vehicle} (${count})` : ''}. Please share the next available slot.`
      : hi
        ? `नमस्ते, HSR पर ${stationName} देखा।${who}${hasVehicle ? ` ${vehicle} (${count}) की` : ''} सीएनजी जाँच करानी है।${when} कृपया आज का शुल्क और उपलब्ध समय बताएँ।`
        : `Hi, I found ${stationName} on HSR.${who} Need CNG hydrotesting${hasVehicle ? ` for ${vehicle} (${count})` : ''}.${when} Please share today's rate and available time.`;

  return [leadLine, `— Ref: ${params.refCode}`, 'HSR CNG Testing Network'].join('\n');
}

export function buildPublicWhatsAppUrl(phoneDigits: string, message: string): string {
  const clean = String(phoneDigits || '').replace(/\D/g, '') || '919910055355';
  const normalized = clean.length === 10 ? `91${clean}` : clean;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function validLeadMobile(raw: string) {
  const digits = normalizeIndianMobileDigits(raw);
  return /^[6-9]\d{9}$/.test(digits) && !/^(\d)\1{9}$/.test(digits);
}
