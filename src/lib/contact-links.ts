import { exactCount } from './booking-policy';

export type ContactStation = {
  id: string;
  name: string;
  listed: boolean;
  canBook?: boolean;
  bookHref?: string | null;
  rates: Record<string, number | null>;
  directions?: string | null;
};

export function isVehicle(value: unknown): value is 'CAR' | 'TRUCK' | 'BUS' {
  return value === 'CAR' || value === 'TRUCK' || value === 'BUS';
}

export function stationDetailsHref(id: string, vehicle: string, count: number, hi: boolean) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || !isVehicle(vehicle) || !exactCount(count)) return null;
  const query = new URLSearchParams({ vehicle, cylinders: String(count) });
  if (hi) query.set('lang', 'hi');
  return '/stations/' + encodeURIComponent(id) + '/?' + query;
}

export function directionsHref(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const destination = url.searchParams.get('destination');
    const place = url.searchParams.get('destination_place_id');
    if (url.origin !== 'https://www.google.com' || url.pathname !== '/maps/dir/' ||
        !destination?.trim() || url.searchParams.get('api') !== '1') return null;
    const query = new URLSearchParams({ api: '1', destination });
    if (place && /^[A-Za-z0-9_-]{10,255}$/.test(place)) query.set('destination_place_id', place);
    return 'https://www.google.com/maps/dir/?' + query;
  } catch {
    return null;
  }
}

// The browser selects a row. Only the server projection supplies contact data.
export function pricingSelection(stations: ContactStation[], id: string | undefined, vehicle: unknown, count: unknown) {
  const station = stations.find(row => row.id === id);
  if (!station || !isVehicle(vehicle) || typeof count !== 'number' || !(count === 0 || exactCount(count))) return null;
  return { ...station, vehicle, count };
}
