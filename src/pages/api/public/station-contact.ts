import type { APIRoute } from 'astro';
import { getDb } from '../../../lib/db';
import { isE2eFixtureStation } from '../../../lib/city-catalog';
import { getRuntimeEnv, isIsolatedTestMode } from '../../../lib/runtime-env';
import { listedContact } from '../../../lib/stations-shared';

export const GET: APIRoute = async ({ locals, url }) => {
  const row = await getDb({ locals })
    .prepare(
      `SELECT id, name, onboarding_status, booking_consent, contact_phone_e164,
      whatsapp_phone_e164, phone_secondary FROM stations
      WHERE id = ? AND onboarding_status = 'LISTED_UNCLAIMED' AND booking_consent = 'LISTED_ONLY'`,
    )
    .bind(url.searchParams.get('id') || '')
    .first<{ id: string; name: string }>();
  const contact =
    row &&
    (!isE2eFixtureStation(row) || isIsolatedTestMode(getRuntimeEnv(locals)))
      ? listedContact(row)
      : null;
  return Response.json(contact, {
    status: contact ? 200 : 404,
    headers: { 'Cache-Control': 'no-store' },
  });
};
