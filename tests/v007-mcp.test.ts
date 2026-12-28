import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { createMcpLimiter, mcpEndpoint } from '../src/lib/mcp-endpoint';

vi.mock('cloudflare:workers', () => ({ env: {} }));
const DB = createMockD1();
const env = { DB } as unknown as Env;
const origin = 'https://hsrcng.app';
const id = 'sample-mcp';
const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
const future = '2030-01-07';
beforeAll(async () => {
  await DB.exec(`INSERT INTO stations (id,name,district,state,city_or_hub,address_line,pincode,onboarding_status,
    booking_consent,peso_license_no,peso_valid_until,fee_model,default_car_platform_fee_inr,supports_cars,
    price_visibility,car_base_inr,car_gst_mode,car_exact_total_inr,contact_phone_e164)
    VALUES ('sample-mcp','Sample Workshop','Gurugram','Haryana','Manesar','Example Road','122051','PARTNER_ACTIVE',
    'BOOKING_ENABLED','A/G/NC/HN/GCT/888','2035-12-30','CUSTOMER_PLATFORM_FEE',100,1,'CONFIRMED',3000,'INCL_GST',3000,'+919876543211'),
    ('e2e-mcp','Sample Fixture','Rewari','Haryana','Rewari','Road','123401','LISTED_UNCLAIMED',
    'LISTED_ONLY','GCT/889','2035-12-30','CUSTOMER_PLATFORM_FEE',0,1,'ON_REQUEST',2000,'INCL_GST',2000,NULL);
    UPDATE platform_settings SET booking_enabled=1,fee_refund_policy='FREE_12H_CANCEL';
    INSERT INTO station_weekday_quotas(station_id,day_of_week,slot_code,slot_start_time,slot_end_time,vehicle_class,max_vehicles,max_cylinders,is_enabled)
    VALUES ('sample-mcp',1,'SLOT_10','10:00','11:00','CAR',2,8,1);`);
});
afterAll(() => DB.close());

function request(body: string, browser?: string, ip = '192.0.2.1') {
  const headers = new Headers({ host: 'hsrcng.app', 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'cf-connecting-ip': ip });
  if (browser !== undefined) headers.set('origin', browser);
  return mcpEndpoint(new Request(origin + '/mcp', { method: 'POST', headers, body }), env, ctx);
}
async function rpc(method: string, params: object = {}, browser?: string) {
  const r = await request(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), browser);
  const text = await r.text();
  expect(r.status, text.slice(0,220)).toBe(200);
  return JSON.parse(text.split('\n').find(line => line.startsWith('data:'))?.slice(5) ?? text);
}
async function call(name: string, args: object) {
  const result = (await rpc('tools/call', { name, arguments: args })).result;
  expect(result.structuredContent.notice).toContain('intermediary');
  return result.structuredContent;
}

it('permits absent or same-site Origin, rejects other origins and invalid JSON, lists only read tools', async () => {
  for (const bad of ['null', 'https://other.example', 'http://hsrcng.app', 'https://hsrcng.app:81', '']) {
    expect((await request('{}', bad)).status).toBe(403);
  }
  expect((await request('{')).status).toBe(400);
  expect((await request(' '.repeat(16385))).status).toBe(413);
  expect((await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}})).result.serverInfo.name).toBe('hsr-cng-network');
  const tools = (await rpc('tools/list', {}, origin)).result.tools;
  expect(tools.map((t: any) => t.name).sort()).toEqual(['check_availability','get_price_quote','get_station_details','search_stations']);
  expect(tools.every((t: any) => t.annotations.readOnlyHint && !t.annotations.destructiveHint)).toBe(true);
});
it('answers stateless 2026 discovery and a tool call without Origin, cookies or initialization', async () => {
  const version = '2026-07-28';
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientInfo': { name: 'qa', version: '1' },
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  for (const method of ['server/discover','tools/list','tools/call']) {
    const name = 'get_price_quote';
    const call = method === 'tools/call';
    const response = await mcpEndpoint(new Request(origin+'/mcp', {
      method: 'POST',
      headers: {
        host: 'hsrcng.app', 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': version, 'Mcp-Method': method, ...(call ? {'Mcp-Name': name} : {}),
      },
      body: JSON.stringify({jsonrpc:'2.0', id:1, method,
        params: { _meta, ...(call ? {name, arguments:{stationId:id,cylinders:8}} : {}) }}),
    }),env,ctx);
    expect(response.status).toBe(200);
    expect(response.headers.has('mcp-session-id')).toBe(false);
    const {result} = await response.json() as { result: { supportedVersions: string[]; tools: unknown[]; structuredContent: { bookingUrl: string } } };
    if (method === 'server/discover') expect(result.supportedVersions).toContain(version);
    else if (method === 'tools/list') expect(result.tools).toHaveLength(4);
    else expect(result.structuredContent.bookingUrl).toBe(origin+'/book/sample-mcp/?vehicle=CAR&cylinders=8');
  }
});

it('uses public discovery, canonical aliases and no contact, draft or test records', async () => {
  for (const query of ['122051', 'मानेसर', 'GCT/888', 'Gurgaon']) {
    const { stations } = await call('search_stations', {query,onlineOnly:true});
    expect(stations.some((s: any) => s.stationId === id), query).toBe(true);
  }
  const details = await call('get_station_details', {stationId:id});
  expect(details.licence).toBe('A/G/NC/HN/GCT/888');
  expect(JSON.stringify(details)).not.toMatch(/9876543211|contactPhone|whatsappPhone/);
  for (const stationId of ['hsr-primary','e2e-mcp']) {
    expect((await call('get_station_details',{stationId})).error).toBe('Station unavailable');
  }
});
it('matches GST-inclusive checkout once and sends only eligible vehicles to booking', async () => {
  for (const [cylinders,route] of [[8,'ONLINE'],[9,'ASSISTED'],[12,'ASSISTED'],[13,'DESK']] as const) {
    const quote = await call('get_price_quote',{stationId:id,cylinders});
    expect(quote.route).toBe(route);
    if (route === 'DESK') expect(quote.handoffUrl).toBe(origin+'/contact/?vehicle=CAR&cylinders=13&station=sample-mcp');
    expect(quote.stationTotalIncludingGst).toBe(cylinders*3000);
    expect(quote.onlineHsrFee).toBe(cylinders===8?100:null);
    expect(quote.bookingUrl).toBe(cylinders===8?origin+'/book/sample-mcp/?vehicle=CAR&cylinders=8':null);
  }
  await DB.exec("UPDATE stations SET price_visibility='ON_REQUEST' WHERE id='ganika-service-station-qutubpur-mola-rewari'");
  const listed = await call('get_price_quote',{stationId:'ganika-service-station-qutubpur-mola-rewari'});
  expect(listed.route).toBe('CONTACT');
  expect(listed.bookingUrl).toBeNull();
  expect(listed.stationTotalIncludingGst).toBeNull();
});
it('rejects unknown methods, extra private fields and invalid dates', async () => {
  expect((await rpc('tools/call', {name:'reserve_slot',arguments:{}})).error).toBeDefined();
  for (const args of [{stationId:id,customerName:'not accepted'}, {stationId:id,cylinders:0}, {stationId:id,date:'2030-02-30'}]) {
    const response = await rpc('tools/call',{name:'check_availability',arguments:{date:future,...args}});
    expect(response.result?.isError || !!response.error).toBe(true);
  }
});

it('uses checkout allocation, day closure and requested capacity without reserving', async () => {
  const args = {stationId:id, date:future, cylinders:8};
  expect((await call('check_availability',args)).slots).toHaveLength(1);
  await DB.exec(`INSERT INTO station_date_overrides(station_id,slot_date,slot_code,is_closed,override_max_cylinders)
    VALUES ('sample-mcp','2030-01-07','__ALL__',0,7)`);
  expect((await call('check_availability',args)).slots).toEqual([]);
  await DB.exec("UPDATE station_date_overrides SET is_closed=1 WHERE station_id='sample-mcp'");
  expect((await call('check_availability',{...args,cylinders:1})).slots).toEqual([]);
  expect(await DB.prepare("SELECT id FROM station_bookings WHERE station_id='sample-mcp'").first()).toBeNull();
});
it('enforces local limits when binding fails or is missing, honors binding denials', async () => {
  const allow = createMcpLimiter();
  const unavailable = { limit: async () => { throw new Error('offline'); } };
  for (const binding of [undefined, unavailable]) {
    const key = binding ? 'a' : 'b';
    for (let i=0;i<30;i++) expect(await allow(key,binding)).toBe(true);
    expect(await allow(key,binding)).toBe(false);
  }
  expect(await allow('c',{limit: async()=>({success:false})})).toBe(false);
  for(let i=0;i<30;i++) await request('{',undefined,'192.0.2.2');
  expect((await request('{',undefined,'192.0.2.2')).status).toBe(429);
});
