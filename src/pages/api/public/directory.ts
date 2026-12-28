import { licenceCurrent, publicVerificationBadge } from '../../../lib/stations-shared';
import { todayInIndia } from '../../../lib/expiry';
import { stationRank, workshopAddress, publicCopy, verifiedPin } from '../../../lib/stations-shared';
import type { APIRoute } from 'astro';
import { isE2eFixtureStation } from '../../../lib/city-catalog';
import { getDb, queryAll } from '../../../lib/db';
import { getRuntimeEnv, isIsolatedTestMode } from '../../../lib/runtime-env';
import { projectPublicStationPricing, SAFE_PUBLIC_STATION_COLUMNS } from '../../../lib/station-pricing';
import { safeQueryAll } from '../../../lib/stations-public';
import { errorResponse } from '../../../lib/utils';

export const GET: APIRoute = async ({ request, locals }) => {
  const url = new URL(request.url);
  const corridor = (url.searchParams.get('corridor') || '').trim().toLowerCase();
  const includeTest = isIsolatedTestMode(getRuntimeEnv(locals));

  let db: D1Database;
  try {
    db = getDb({ locals } as any);
  } catch {
    console.error('[directory] D1 binding unavailable');
    return errorResponse('Station directory database unavailable', 503, 'DB_UNAVAILABLE');
  }

  const hasCorridorFilter = Boolean(corridor && corridor !== 'all' && corridor !== 'all-ncr');
  const like = `%${corridor}%`;
  const e2eExclusionSql = includeTest
    ? ''
    : `AND LOWER(id) NOT LIKE 'e2e-%' AND LOWER(name) NOT LIKE 'e2e %'`;

  let rawStations: any[] = [];
  let reviewAggRows: Array<{ station_id: string; review_count: number; avg_rating: number | null }> = [];
  try {
    [rawStations, reviewAggRows] = await Promise.all([
      queryAll<any>(
        db,
        `SELECT ${SAFE_PUBLIC_STATION_COLUMNS}
         FROM stations
         WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
           ${e2eExclusionSql}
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
      ),
      safeQueryAll<{ station_id: string; review_count: number; avg_rating: number | null }>(
        db,
        `SELECT station_id, COUNT(*) AS review_count, ROUND(AVG(rating), 2) AS avg_rating
         FROM station_reviews
         WHERE is_published = 1
         GROUP BY station_id`
      ),
    ]);
  } catch {
    console.error('[directory] D1 query failed');
    return errorResponse('Unable to load station directory right now', 500, 'DB_ERROR');
  }

  const reviewAggMap = new Map<string, { reviewCount: number; avgRating: number | null }>();
  for (const rev of reviewAggRows) {
    const cnt = Number(rev.review_count ?? 0);
    reviewAggMap.set(rev.station_id, {
      reviewCount: cnt,
      avgRating: cnt > 0 && rev.avg_rating != null ? Number(rev.avg_rating) : null,
    });
  }

  const today = todayInIndia();
  const stations = rawStations
    .filter((row) => includeTest || !isE2eFixtureStation(row))
    .sort((a,b) => stationRank(a.district) - stationRank(b.district))
    .map((row) => {
      const p = projectPublicStationPricing(row, false, today);
      const revAgg = reviewAggMap.get(row.id);
      const reviewCount = revAgg ? revAgg.reviewCount : Number(row.review_count ?? 0);
      const avgRating =
        reviewCount > 0 ? (revAgg ? revAgg.avgRating : row.avg_rating != null ? Number(row.avg_rating) : null) : null;
      return {
        ...row,
        verification_badge: publicVerificationBadge(row.verification_badge, licenceCurrent(row, today)),
        address_line: workshopAddress(row),
        display_address: publicCopy(row.display_address),
        registered_or_booking_office: null,
        operating_hours_notes: publicCopy(row.operating_hours_notes),
        highway_landmark: publicCopy(row.highway_landmark),
        latitude: verifiedPin(row)?.lat ?? null,
        longitude: verifiedPin(row)?.lng ?? null,
        avg_rating: avgRating,
        review_count: reviewCount,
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
