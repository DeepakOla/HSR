import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { alertOps, telegramWebhook } from '../src/lib/telegram-ops';
import { todayInIndia } from '../src/lib/expiry';

vi.mock('cloudflare:workers', () => ({ env: {} }));
const DB = createMockD1();
const ref = 'sb_0123456789abcdef';
const secret = 's'.repeat(32);
const config = {
  DB, HSR_ENVIRONMENT:'production', HSR_TELEGRAM_ENABLED:'1', TELEGRAM_BOT_TOKEN: '1:' + 'x'.repeat(32),
  TELEGRAM_ALLOWED_CHAT_IDS: '71,72', TELEGRAM_WEBHOOK_SECRET: secret,
} as unknown as Env;
const jobs: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => { jobs.push(p); } };
const outbound = vi.fn(async (_url: string, _opts: RequestInit) => new Response('{}'));
beforeAll(async () => {
  vi.stubGlobal('fetch', outbound);
  await DB.exec(`INSERT INTO enquiries(id,ref_code,source,customer_mobile) VALUES
   ('one','1','WEB_CALLBACK','+919000000001'), ('two','2','PRELAUNCH_HUB','+919000000002');
   INSERT INTO station_bookings(id,station_id,slot_date,slot_code,booking_source,customer_mobile,
    vehicle_registration,vehicle_class,booked_cylinder_count,uses_hsr_allocation,
    station_payable_inr,platform_fee_inr,status,partner_commitment_state,payment_state)
   VALUES ('${ref}','axn-motors-garhi-alawalpur-dharuhera','${todayInIndia()}','AM_1100_CAR','DIRECT_WEB','+919000000003',
    'HR26AU1111','CAR',1,0,1600,99,'PENDING','PREALLOCATED','PENDING')`);
});
beforeEach(() => { jobs.length = 0; outbound.mockClear(); });
afterAll(() => { DB.close(); vi.unstubAllGlobals(); });
function hook(id: number, text: string, env = config, token = secret, chat = 71, from = 71, type = 'private') {
  return telegramWebhook(new Request('https://hsrcng.app/api/webhooks/telegram', {
    method:'POST', headers:{'X-Telegram-Bot-Api-Secret-Token':token},
    body:JSON.stringify({update_id:id, message:{text, chat:{id:chat,type}, from:{id:from}}}),
  }),env,ctx);
}
it('fails closed and schedules nothing without every production setting',async () => {
  for (const patch of [{HSR_TELEGRAM_ENABLED:'0'},{TEST_MODE:'1'},{HSR_ENVIRONMENT:'preview'},{TELEGRAM_BOT_TOKEN:''},{TELEGRAM_WEBHOOK_SECRET:''},
    {TELEGRAM_ALLOWED_CHAT_IDS:''},{TELEGRAM_ALLOWED_CHAT_IDS:'71,-1'}]) {
    const env = {...config,...patch} as Env;
    expect((await hook(1,'/today',env)).status).toBe(403);
    alertOps(env,ctx,'booking');
  }
  expect(jobs).toHaveLength(0);
  expect(outbound).not.toHaveBeenCalled();
});
it('rejects a wrong secret, group, unknown chat and mismatched private sender',async () => {
  for (const req of [hook(2,'/today',config,'x'.repeat(secret.length)),hook(2,'/today',config,secret,71,71,'group'),
    hook(2,'/today',config,secret,73,73),hook(2,'/today',config,secret,72,71)]) expect((await req).status).toBe(403);
  expect(jobs).toHaveLength(0);
});
it.each([
  [3,'/today','1 scheduled, 1 pending'],[4,'/enquiries','Open enquiries: 1'],
  [5,'/status '+ref,'Booking: PENDING · Payment: PENDING'],[6,'/admin','Sign in'],
] as const)('acknowledges %i once per isolate and only sends Network summaries',async (id,command,expected) => {
  expect((await hook(id,command)).status).toBe(200);
  expect((await hook(id,command)).status).toBe(200);
  expect(jobs).toHaveLength(1);
  await Promise.all(jobs);
  expect(outbound).toHaveBeenCalledTimes(1);
  const body = String(outbound.mock.calls[0][1].body);
  expect(body).not.toMatch(/919000|HR26|sb_|sssss/);
  expect(JSON.parse(body)).toMatchObject({chat_id:'71',text:expect.stringContaining(expected),protect_content:true,
    reply_markup:{inline_keyboard:[[{web_app:{url:'https://hsrcng.app/admin/'}}]]}});
});
it('skips plant and fixture alerts and keeps delivery errors out of the write path',async () => {
  alertOps(config,ctx,'booking','hsr-primary');
  alertOps(config,ctx,'booking','e2e-fixture');
  expect(jobs).toHaveLength(0);
  const warn = vi.spyOn(console,'warn').mockImplementation(()=>{});
  outbound.mockRejectedValueOnce(new Error('sensitive detail'));
  alertOps(config,ctx,'evidence',null,ref);
  await Promise.all(jobs);
  expect(outbound.mock.calls.map(c=>JSON.parse(String(c[1].body)).chat_id)).toEqual(['71','72']);
  expect(warn.mock.calls).toEqual([['Ops delivery unavailable']]);
  warn.mockRestore();
});

it('ignores unrequested update types and private media without a command', async () => {
  for (const event of [{edited_message:{text:'/today'}},{callback_query:{data:'/admin'}},
    {message:{chat:{type:'private',id:71},from:{id:71},photo:[]}}]) {
    const res=await telegramWebhook(new Request('https://hsrcng.app/api/webhooks/telegram',{
      method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':secret},
      body:JSON.stringify({update_id:50,...event}),
    }),config,ctx);
    expect(res.status).toBe(200);
  }
  expect(jobs).toHaveLength(0);
  expect(outbound).not.toHaveBeenCalled();
});
