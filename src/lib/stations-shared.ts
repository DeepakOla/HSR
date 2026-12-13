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
  state?: string | null
): string {
  const area = (cityOrHub || '').trim();
  const dist = (district || '').trim();
  const st = (state || '').trim();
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
  pincode?: string | null
): string {
  const base = (addressLine || '').trim().replace(/[,\s]+$/, '');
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
