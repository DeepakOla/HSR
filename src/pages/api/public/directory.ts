import type { APIRoute } from 'astro';
import { getDb, queryAll } from '../../../lib/db';
import { projectPublicStationPricing, SAFE_PUBLIC_STATION_COLUMNS } from '../../../lib/station-pricing';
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

  let rawStations: any[] = [];
  try {
    rawStations = await queryAll<any>(
      db,
      `SELECT ${SAFE_PUBLIC_STATION_COLUMNS}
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

  const stations = rawStations.map((row) => {
    const p = projectPublicStationPricing(row);
    return {
      ...row,
      car_station_tariff_inr: p.carTariffInr,
      truck_station_tariff_per_cyl_inr: p.truckTariffPerCylInr,
      bus_station_tariff_per_cyl_inr: p.busTariffPerCylInr,
      pricing_display_mode: p.legacyPricingDisplayMode,
      price_visibility: p.priceVisibility,
      price_display_mode: p.priceDisplayMode,
      car_base_inr: p.carBaseInr,
      car_gst_mode: p.carGstMode,
      car_exact_total_inr: p.carExactTotalInr,
      truck_base_inr: p.truckBaseInr,
      truck_gst_mode: p.truckGstMode,
      truck_exact_total_inr: p.truckExactTotalInr,
      bus_base_inr: p.busBaseInr,
      bus_gst_mode: p.busGstMode,
      bus_exact_total_inr: p.busExactTotalInr,
      car_price_inr_min: p.carPriceInrMin,
      car_price_inr_max: p.carPriceInrMax,
      car_price_basis: p.carPriceBasis,
      commercial_price_note: p.commercialPriceNote,
      pricing_summary: p.pricingSummary,
    };
  });

  return new Response(JSON.stringify({ data: { stations, corridor: corridor || 'all' } }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300',
    },
  });
};
