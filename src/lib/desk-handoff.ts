import { ASSISTED_MAX } from './booking-policy';
import { isE2eFixtureStation } from './city-catalog';
import { buildStationWhatsAppEnquiryMessage } from './crm-refs';

export async function deskHandoff(db: D1Database, params: URLSearchParams, locale: 'hi'|'en' = 'en') {
  const id = params.get('station') || '';
  const vehicle = params.get('vehicle');
  const raw = params.get('cylinders') || '';
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id) || !vehicle || !['CAR','TRUCK','BUS'].includes(vehicle) ||
      !/^[1-9]\d{0,3}$/.test(raw) || Number(raw) <= ASSISTED_MAX) return null;

  // Resolve the display name from the public directory, never from arbitrary message text.
  const row = await db.prepare(`SELECT id, name FROM stations WHERE id = ? AND id <> 'hsr-primary'
    AND onboarding_status IN ('PARTNER_ACTIVE','LISTED_UNCLAIMED')`)
    .bind(id).first<{id:string;name:string}>();
  if (!row || isE2eFixtureStation(row)) return null;
  return {
    label: row.name + ' · ' + vehicle + ' · ' + raw + (locale === 'hi' ? ' सिलेंडर' : ' cylinders'),
    message: buildStationWhatsAppEnquiryMessage({
      stationName: row.name, vehicleLabel: vehicle, cylinderCount: Number(raw),
      mode: 'PARTNER', hindi: locale === 'hi', refCode: 'MCP-DESK',
    }),
  };
}
