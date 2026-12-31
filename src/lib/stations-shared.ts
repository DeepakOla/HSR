import { isValidIsoDate } from './expiry';
// Migration 0037 records an operator warning, independent of licence validity.
export function closureReported(row: { operating_hours_notes?: string | null }) {
  return /^(temporary closure reported|temporarily closed)\b/i.test(row.operating_hours_notes?.trim() ?? '');
}

export interface StationTileConfig {
  showPrice: boolean;
  showVehicleTag: boolean;
  showLicenceCode: boolean;
  showLandmark: boolean;
}

export const DEFAULT_TILE_CONFIG: StationTileConfig = {
  showPrice: true,
  showVehicleTag: true,
  showLicenceCode: false,
  showLandmark: false,
};

export function formatAreaDistrictLabel(
  cityOrHub?: string | null,
  district?: string | null,
  state?: string | null,
): string {
  const area = (cityOrHub || '').trim();
  const dist = (district || '').trim();
  const st = (state || '').trim();
  if (area && dist && area.toLowerCase().includes(dist.toLowerCase()) && area.length > dist.length)
    return area;
  if (area && dist && area.toLowerCase() !== dist.toLowerCase()) {
    return `${area}, ${dist}`;
  }
  if (dist && st && dist.toLowerCase() !== st.toLowerCase()) {
    return `${dist}, ${st}`;
  }
  return area || dist || st;
}

export function formatDeduplicatedAddress(
  addressLine?: string | null,
  district?: string | null,
  state?: string | null,
  pincode?: string | null,
): string {
  const base = [
    ...new Map(
      (addressLine || '')
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part && !/\b(khewat|khatauni|khata|khasra|kila|killa|mustil|hadbast)\b/i.test(part))
        .map((part) => [part.toLowerCase(), part]),
    ).values(),
  ].join(', ');
  const lower = base.toLowerCase();
  const parts: string[] = [];
  if (base) parts.push(base);

  const dist = (district || '').trim();
  if (dist && !lower.includes(dist.toLowerCase())) {
    parts.push(dist);
  }
  const st = (state || '').trim();
  const pin = (pincode || '').trim();
  const stateMissing = Boolean(st && !lower.includes(st.toLowerCase()));
  const pinMissing = Boolean(pin && !lower.includes(pin.toLowerCase()));

  if (stateMissing && pinMissing) {
    parts.push(`${st} ${pin}`);
  } else if (stateMissing) {
    parts.push(st);
  } else if (pinMissing) {
    if (parts.length > 0) {
      parts[parts.length - 1] = `${parts[parts.length - 1]} ${pin}`;
    } else {
      parts.push(pin);
    }
  }

  return parts.join(', ');
}

export function mapEmbed(value?: string | null) {
  return value && /^https:\/\/www\.google\.com\/maps\/embed\?pb=[A-Za-z0-9!%_.:+~-]+$/.test(value)
    ? value
    : null;
}

export function stationRank(place: string) {
  if (/dharuhera|nh[- ]?48/i.test(place)) return 1;
  if (/rewari/i.test(place)) return 0;
  if (/gurugram|gurgaon/i.test(place)) return 2;
  if (/delhi/i.test(place)) return 3;
  return 4;
}

export function checkoutPrice(
  rate: { exactTotalInr: number | null; baseInr: number | null; gstMode: string } | null,
  count: number,
) {
  if (rate?.exactTotalInr == null) return { total: null, label: 'Confirm directly with station' };
  const total = rate.exactTotalInr * count;
  const base =
    rate.gstMode === 'EXCL_GST' && rate.baseInr != null
      ? ' (₹' + (rate.baseInr * count).toLocaleString('en-IN') + '+GST)'
      : '';
  return {
    total,
    compactLabel: '₹' + total.toLocaleString('en-IN'),
    label: '₹' + total.toLocaleString('en-IN') + base,
  };
}

export function isListedContact(id: string, status: unknown, consent: unknown) {
  return id !== 'hsr-primary' && status === 'LISTED_UNCLAIMED' && consent === 'LISTED_ONLY';
}

export function listedContact(row: {
  id: string;
  onboarding_status?: unknown;
  booking_consent?: unknown;
  contact_phone_e164?: unknown;
  phone_secondary?: unknown;
  whatsapp_phone_e164?: unknown;
}) {
  if (!isListedContact(row.id, row.onboarding_status, row.booking_consent)) return null;
  function digits(value: unknown) {
    const match = String(value ?? '')
      .replace(/[\s()-]/g, '')
      .match(/^(?:\+?91|0)?([1-9]\d{9})$/);
    return match ? '91' + match[1] : '';
  }
  const wa = digits(row.whatsapp_phone_e164);
  const call = digits(row.contact_phone_e164) || digits(row.phone_secondary) || wa;
  return { phone: call ? '+' + call : '', whatsapp: wa || call };
}

// Internal fields (in particular operational_alert) are never public copy.
export function publicCopy(value?: string | null) {
  const text = value?.trim();
  return text &&
    !/\b(?:verify|verification needed|confirm whether|research|internal|audit|unverified|admin|pending verification|check renewal|to be confirmed)\b|सत्यापन आवश्यक/i.test(
      text,
    )
    ? text
    : null;
}

type LocationRow = Partial<
  Record<
    | 'display_address'
    | 'address_line'
    | 'registered_or_booking_office'
    | 'highway_landmark'
    | 'city_or_hub'
    | 'district'
    | 'state'
    | 'pincode',
    string | null
  >
> & {
  geocode_status?: string | null;
  google_maps_url?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
};
export function workshopAddress(row: LocationRow) {
  const workshop = publicCopy(row.registered_or_booking_office)?.match(
    /^Workshop(?:\/Fitment)? Listing:\s*(.+)$/i,
  )?.[1];
  const street = publicCopy(row.address_line);
  const clean =
    street && !/\b(khewat|khatauni|khata|khasra|kila|killa|mustil|hadbast)\b/i.test(street) ? street : null;
  const address =
    publicCopy(row.display_address) ||
    workshop ||
    clean ||
    publicCopy(row.highway_landmark) ||
    row.city_or_hub;
  // A registered-office PIN is not a workshop PIN.
  return formatDeduplicatedAddress(address, row.district, row.state, address === clean ? row.pincode : null);
}

export function verifiedPin(row: LocationRow) {
  if (!['VERIFIED_IGL_GPS', 'VERIFIED_STATION_GPS'].includes(row.geocode_status || '')) return null;
  const lat = Number(row.latitude),
    lng = Number(row.longitude);
  if (!lat || !lng || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

// Accept only a standard Google Maps directions link. Rebuild it without user origin or tracking.
export function mapsPlaceId(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const id = url.searchParams.get('destination_place_id');
    return url.origin === 'https://www.google.com' &&
      url.pathname === '/maps/dir/' &&
      url.searchParams.get('api') === '1' &&
      url.searchParams.get('destination') &&
      id &&
      /^[A-Za-z0-9_-]{10,255}$/.test(id)
      ? id
      : null;
  } catch {
    return null;
  }
}
export function workshopDirections(row: LocationRow) {
  const pin = verifiedPin(row);
  const address = workshopAddress(row);
  const place = row.geocode_status === 'VERIFIED_PLACE' ? mapsPlaceId(row.google_maps_url) : null;
  const destination = pin ? pin.lat + ',' + pin.lng : encodeURIComponent(address);
  if (!destination) return null;
  return (
    'https://www.google.com/maps/dir/?api=1&destination=' +
    destination +
    (place ? '&destination_place_id=' + place : '')
  );
}

/** Compare complete, real calendar dates inclusively against the IST visit day. */
export function licenceCurrent(row: { peso_license_no?: string | null; peso_valid_until?: string | null }, day: string) {
  const code = row.peso_license_no?.trim();
  const expiry = row.peso_valid_until;
  if (!code || /pending|unverified|unknown|setup_required|^n\/?a$|^-+$/i.test(code) ||
      !expiry) return false;
  return isValidIsoDate(expiry) && expiry >= day;
}

export function publicVerificationBadge<T extends string>(badge: T | null | undefined, current: boolean) {
  if (!current && badge !== 'AUDIT_ALERT_UNLISTED_SEP2026') return 'RENEWAL_CHECK_REQUIRED' as const;
  return badge ?? null;
}

export function licenceLabel(
  st: { pesoLicense: string | null; pesoValid: boolean; pesoValidUntil: string | null },
  hi: boolean,
  compact = false,
) {
  const code = st.pesoLicense || (hi ? 'लाइसेंस उपलब्ध नहीं' : 'Licence unavailable');
  const expiry = st.pesoValidUntil?.slice(0, 10);
  const date = new Date((expiry || '') + 'T00:00:00Z');
  const valid =
    st.pesoValid &&
    st.pesoLicense &&
    !/pending|unverified/i.test(code) &&
    expiry &&
    Number.isFinite(date.getTime());
  return {
    code: compact ? code.split('/').slice(-2).join('/') : code,
    status: valid
      ? compact
        ? (hi ? 'वैध ' : 'Valid ') + expiry.slice(0, 4)
        : (hi ? 'वैधता ' : 'Valid till ') +
          date.toLocaleDateString(hi ? 'hi-IN' : 'en-GB', {
            month: 'short',
            year: 'numeric',
            timeZone: 'UTC',
          })
      : hi
        ? 'नवीनीकरण जाँचें'
        : 'Verify renewal',
  };
}

// Only confirmed public totals may cross the contact island boundary.
export function contactRates(st: {
  priceVisibility: string;
  pricingSummary: { classes: Record<'CAR' | 'BUS' | 'TRUCK', { exactTotalInr: number | null }> };
}) {
  return Object.fromEntries(
    (['CAR', 'TRUCK', 'BUS'] as const).map((k) => [
      k,
      st.priceVisibility === 'CONFIRMED' ? st.pricingSummary.classes[k].exactTotalInr : null,
    ]),
  );
}

// Unknown prices sort last in either direction. Estimated prices stay below confirmed quotes.
export function compareRates(a: number | null, b: number | null, aConfirmed: boolean, bConfirmed: boolean, descending = false) {
  if (!a || !b) return Number(!a) - Number(!b);
  return Number(bConfirmed) - Number(aConfirmed) || (descending ? b - a : a - b);
}
