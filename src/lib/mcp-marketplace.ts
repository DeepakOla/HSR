import { bookingFee, FEE_BASIS_SQL } from './booking-fee';
import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import { z } from 'zod';
import { ASSISTED_MAX, onlineCount } from './booking-policy';
import { isE2eFixtureStation } from './city-catalog';
import { isValidIsoDate, todayInIndia } from './expiry';
import { stationAvailability } from './slot-availability';
import { matchesLocation, stationSearchText } from './station-location';
import { SAFE_PUBLIC_STATION_COLUMNS, SCHEDULE_SQL, knownRefundPolicy } from './station-pricing';
import { stationSummary, projectStation, comparePublicStations, type StationRow } from './stations-public';
import { checkoutPrice } from './stations-shared';

const notice = 'HSR is a discovery and booking intermediary, not a licensed testing plant. No slot is held. Recheck terms at checkout.';
const site = 'https://hsrcng.app';
const selection = {
  vehicle: z.enum(['CAR', 'TRUCK', 'BUS']).default('CAR'),
  cylinders: z.number().int().positive().max(9999).default(1),
};
const station = { stationId: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,100}$/), ...selection };
const search = z.strictObject({
  ...selection, query: z.string().trim().max(100).default(''),
  district: z.string().trim().max(60).default(''), onlineOnly: z.boolean().default(false),
  limit: z.number().int().min(1).max(20).default(10),
});
const single = z.strictObject(station);
const availability = z.strictObject({ ...station, date: z.iso.date().refine(isValidIsoDate) });
type Selection = z.infer<typeof single>;
type Platform = { booking_enabled: number; fee_refund_policy: string | null };
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

async function readDirectory(db: D1Database, stationId?: string) {
  const fields = stationId ? SAFE_PUBLIC_STATION_COLUMNS : `id, name, district, city_or_hub, state, address_line,
    display_address, operating_hours_notes, pincode, trade_aliases, peso_license_no, peso_doc_no, peso_valid_until,
    supports_cars, supports_heavy_trucks_buses, is_sponsored, onboarding_status, booking_consent,
    ${FEE_BASIS_SQL}, fee_model, fee_refund_policy, default_car_platform_fee_inr, default_truck_flat_platform_fee_inr,
    review_count, avg_rating, ${SCHEDULE_SQL}`;
  const sql = `SELECT ${fields} FROM stations
    WHERE onboarding_status IN ('PARTNER_ACTIVE','LISTED_UNCLAIMED')
    AND id <> 'hsr-primary' AND lower(id) NOT LIKE 'e2e-%' AND lower(name) NOT LIKE 'e2e %'`;
  const rows = stationId ? db.prepare(sql + ' AND id = ?').bind(stationId) : db.prepare(sql + ' ORDER BY id LIMIT 101');
  const [directory, platform] = await Promise.all([
    rows.all<StationRow>(),
    db.prepare('SELECT booking_enabled, fee_refund_policy FROM platform_settings WHERE id = 1').first<Platform>(),
  ]);
  if (!platform) throw new Error('Platform unavailable');
  return { platform, rows: directory.results.slice(0,100).filter(row => !isE2eFixtureStation(row)), truncated: directory.results.length > 100 };
}

function eligibility(st: ReturnType<typeof stationSummary>, platform: Platform, { vehicle, cylinders }: Pick<Selection, 'vehicle' | 'cylinders'>) {
  const supports = vehicle === 'CAR' ? st.supportsCars : st.supportsHeavyTrucks;
  const policy = knownRefundPolicy(st.feeRefundPolicy, platform.fee_refund_policy);
  const fee = bookingFee(vehicle === 'CAR' ? st.carPlatformFeeInr : st.truckPlatformFeeInr, st.feeBasis, cylinders);
  const eligible = supports && st.canBookOnline && platform.booking_enabled === 1 && (!fee || policy !== null);
  const online = eligible && onlineCount(cylinders);
  return { supports, policy, fee, online };
}

function describe(st: ReturnType<typeof stationSummary>, platform: Platform, { vehicle, cylinders }: Pick<Selection, 'vehicle' | 'cylinders'>) {
  const { supports, policy, fee, online } = eligibility(st, platform, { vehicle, cylinders });
  const route = !supports ? 'UNSUPPORTED' : cylinders > ASSISTED_MAX ? 'DESK' :
    !onlineCount(cylinders) ? 'ASSISTED' : online ? 'ONLINE' : 'CONTACT';
  const id = encodeURIComponent(st.id);
  const page = site + '/stations/' + id + '/';
  const query = '?' + new URLSearchParams({ vehicle, cylinders: String(cylinders) });
  const bookingUrl = online ? site + '/book/' + id + '/' + query : null;
  const summary = {
    stationId: st.id, name: st.name, district: st.district, city: st.cityOrHub,
    closureReported: st.closureReported, sponsored: st.isSponsored, licenceCurrent: st.pesoValid, route, stationUrl: page,
    bookingUrl, handoffUrl: bookingUrl ?? (cylinders > ASSISTED_MAX ? site + '/contact/' + query + '&station=' + id : page + query),
  };
  return { summary, supports, policy, fee, online };
}

async function lookup(db: D1Database, input: Selection, tool: 'details' | 'quote' | 'slots', date?: string) {
  const { rows, platform } = await readDirectory(db, input.stationId);
  if (!rows.length) return { error: 'Station unavailable' };
  const row = rows[0];
  const st = projectStation(row, todayInIndia());
  const { summary, supports, policy, fee, online } = describe(st, platform, input);
  const { vehicle, cylinders } = input;
  const common = { ...summary, vehicle, cylinders };
  if (tool === 'details') return {
    ...common, workshop: st.addressLine, locationStatus: st.geocodeStatus, directions: st.directionsUrl,
    licence: st.pesoLicense, validUntil: st.pesoValidUntil, cars: st.supportsCars, heavy: st.supportsHeavyTrucks,
  };
  if (tool === 'quote') {
    const confirmed = supports && st.priceVisibility === 'CONFIRMED';
    const rate = confirmed ? st.pricingSummary.classes[vehicle] : null;
    return { ...common, currency: 'INR', priceVisibility: st.priceVisibility,
      stationTotalIncludingGst: checkoutPrice(rate, cylinders).total,
      stationPerCylinderIncludingGst: rate?.exactTotalInr ?? null,
      onlineHsrFee: online ? fee : null, refundPolicy: online && fee > 0 ? policy : null };
  }
  if (!date) throw new Error('Missing date');
  const slots = online ? (await stationAvailability(db, row, true, date, vehicle, cylinders)).slots : [];
  return { ...common, date, timeZone: 'Asia/Kolkata', slots: slots.filter(s => s.isAvailable)
    .map(s => ({ start: s.slotStartTime, end: s.slotEndTime, reportingHours: s.reportingHours })) };
}

async function result(work: () => Promise<Record<string, unknown>>) {
  let data: Record<string, unknown>;
  try { data = await work(); }
  catch { data = { error: 'Marketplace temporarily unavailable. Try again later.' }; }
  const structuredContent = { notice, asOf: new Date().toISOString(), ...data };
  return { structuredContent, isError: !!data.error, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }] };
}

export function marketplaceServer(db: D1Database) {
  const server = new McpServer({ name: 'hsr-cng-network', version: '0.0.7' }, { instructions: notice });
  server.registerTool('search_stations', {
    description: 'Find HSR directory stations by town, area, PIN, licence or name. Hindi and Hinglish supported.',
    annotations, inputSchema: search,
  }, input => result(async () => {
    const { rows, platform, truncated } = await readDirectory(db);
    const today = todayInIndia();
    const location = { state: '', area: '', district: input.district, query: input.query };
    const matches = rows
      .filter(row => (!input.query && !input.district) ||
        matchesLocation({ district: row.district, searchText: stationSearchText(row) }, location))
      .map(row => stationSummary(row, today))
      .filter(st => {
        const { supports, online } = eligibility(st, platform, input);
        return supports && (!input.onlineOnly || online);
      })
      .sort(comparePublicStations);
    return { vehicle: input.vehicle, cylinders: input.cylinders, truncated: truncated || matches.length > input.limit,
      stations: matches.slice(0, input.limit).map(st => describe(st, platform, input).summary) };
  }));
  server.registerTool('get_station_details', {
    description: 'Check public workshop address, location evidence and licence dates.', annotations, inputSchema: single,
  }, input => result(() => lookup(db, input, 'details')));
  server.registerTool('get_price_quote', {
    description: 'Check separate GST-inclusive testing and HSR charges. Null means unavailable or inapplicable, never zero.',
    annotations, inputSchema: single,
  }, input => result(() => lookup(db, input, 'quote')));
  server.registerTool('check_availability', {
    description: 'Check open reporting windows for one vehicle on a YYYY-MM-DD date in India. Does not reserve.',
    annotations, inputSchema: availability,
  }, input => result(() => lookup(db, input, 'slots', input.date)));
  return server;
}

export function serveMarketplace(request: Request, env: Env, ctx: ExecutionContext) {
  const { hostname, origin } = new URL(request.url);
  return createMcpHandler(() => marketplaceServer(env.DB), {
    route: '/mcp', allowedHostnames: [hostname], allowedOriginHostnames: [hostname],
    corsOptions: { origin }, legacy: 'stateless',
  })(request, env, ctx);
}
