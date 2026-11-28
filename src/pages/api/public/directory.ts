import type { APIRoute } from 'astro';
import { getDb } from '../../../lib/db';

export const GET: APIRoute = async ({ request, locals }) => {
  const url = new URL(request.url);
  const corridor = url.searchParams.get('corridor') || 'gurugram-rewari';
  const db = getDb({ locals } as any);

  const stations = await db.prepare(`
    SELECT * FROM directory_stations
    WHERE corridor_slug = ?
    ORDER BY is_hsr_flagship DESC, rating DESC
  `).bind(corridor).all().catch(() => ({ results: [] as any[] }));

  return new Response(JSON.stringify({ data: { stations: stations.results, corridor } }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, s-maxage=300, max-age=60'
    }
  });
};
