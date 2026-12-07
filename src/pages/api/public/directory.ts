import type { APIRoute } from 'astro';
import { getDb, queryAll } from '../../../lib/db';
import { errorResponse } from '../../../lib/utils';

export const GET: APIRoute = async ({ request, locals }) => {
  const url = new URL(request.url);
  const corridor = (url.searchParams.get('corridor') || '').trim().toLowerCase();

  let db: D1Database;
  try {
    db = getDb({ locals } as any);
  } catch (err) {
    console.error('[directory] D1 binding unavailable:', err);
    return errorResponse('Station directory database unavailable', 503, 'DB_UNAVAILABLE');
  }

  const hasCorridorFilter = Boolean(corridor && corridor !== 'all' && corridor !== 'all-ncr');
  const like = `%${corridor}%`;

  let stations: any[] = [];
  try {
    stations = await queryAll<any>(
      db,
      `SELECT *
       FROM stations
       WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
         ${
           hasCorridorFilter
             ? `AND (LOWER(COALESCE(corridor_zone, '')) LIKE ? OR LOWER(city_or_hub) LIKE ? OR LOWER(district) LIKE ?)`
             : ''
         }
       ORDER BY CASE WHEN onboarding_status = 'PARTNER_ACTIVE' THEN 0 ELSE 1 END ASC,
                is_sponsored DESC,
                avg_rating DESC,
                name ASC`,
      hasCorridorFilter ? [like, like, like] : []
    );
  } catch (err) {
    console.error('[directory] D1 query failed:', err);
    return errorResponse('Unable to load station directory right now', 500, 'DB_ERROR');
  }

  return new Response(JSON.stringify({ data: { stations, corridor: corridor || 'all' } }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300',
    },
  });
};
