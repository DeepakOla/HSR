export const ONLINE_MAX = 8;
export const ASSISTED_MAX = 12;
export const onlineCount = (n: number) => Number.isInteger(n) && n >= 1 && n <= ONLINE_MAX;
export const exactCount = (n: number) => Number.isInteger(n) && n >= 1 && n <= ASSISTED_MAX;
// Zero is an incomplete selection. It must never be quoted or submitted.
export function readCount(raw: string | null, fallback: number) {
  if (!raw) return fallback;
  return exactCount(Number(raw)) ? Number(raw) : 0;
}
export function bookingContext(params: URLSearchParams) {
  const v = params.get('vehicle')?.toUpperCase();
  const initialVehicleClass: 'CAR' | 'TRUCK' | 'BUS' = v === 'BUS' || v === 'TRUCK' ? v : 'CAR';
  return {
    initialVehicleClass,
    initialCylinders: readCount(params.get('cylinders'), initialVehicleClass === 'CAR' ? 1 : 4),
  };
}

export function cylinderLabel(count: number, locale: 'en' | 'hi' = 'en') {
  return `${count} ${locale === 'hi' ? 'सिलेंडर' : count === 1 ? 'Cylinder' : 'Cylinders'}`;
}

// Large single-vehicle deep links must not fall back to an empty online picker.
export function deskRedirect(params: URLSearchParams, locale: 'hi' | 'en', station = params.get('station')) {
  const raw = params.get('cylinders') || '';
  if (!/^[1-9]\d{0,3}$/.test(raw) || Number(raw) <= ASSISTED_MAX) return null;
  const query = new URLSearchParams({ vehicle: bookingContext(params).initialVehicleClass, cylinders: raw });
  if (station && /^[\w-]{1,100}$/.test(station)) query.set('station', station);
  return (locale === 'hi' ? '/hi/contact/?' : '/contact/?') + query;
}

// A Desk quantity is message context only. Never pass it to reservations or D1 enquiries.
export const deskCount = (n: number) => Number.isInteger(n) && n > ASSISTED_MAX && n <= 9999;
export function discoveryCount(raw: string | null, fallback: number) {
  return raw && /^[1-9]\d{0,3}$/.test(raw) && deskCount(Number(raw)) ? Number(raw) : readCount(raw, fallback);
}
