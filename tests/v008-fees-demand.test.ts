import { afterEach, expect, it, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { bookingFee, FEE_BASIS_SQL } from '../src/lib/booking-fee';
import { GET } from '../src/pages/api/admin/enquiries';
import { POST as track } from '../src/pages/api/public/track-outbound';
import { POST as save } from '../src/pages/api/admin/booking-fees';
vi.mock('cloudflare:workers', () => ({ env: {} }));
const staff = { ok: true, staff: { role: 'OWNER', accountScope: 'INTERNAL', id: 'fixture' } };
vi.mock('../src/lib/auth', () => ({
  SESSION_COOKIE_NAME: 'hsr_staff_session',
  requireRole: async () => staff,
  requireOwnerOnly: async () => staff,
}));
const stationId = 'axn-motors-garhi-alawalpur-dharuhera';
const origin = 'https://hsr.test';
let DB: ReturnType<typeof createMockD1>;
afterEach(() => {
  DB?.close();
  vi.useRealTimers();
});
function context(path: string, data?: unknown, cookie = '') {
  const url = new URL(path, origin);
  return {
    url,
    request: new Request(url, {
      method: data ? 'POST' : 'GET',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    }),
    locals: { runtime: { env: { DB } } },
  } as any;
}

it('uses a flat legacy fee until explicitly configured, honours zero, and rejects unsafe rates', async () => {
  DB = createMockD1();
  const basis = () => DB.prepare(`SELECT ${FEE_BASIS_SQL} FROM stations WHERE id=?`).bind(stationId).first();
  expect(await basis()).toMatchObject({ fee_basis: 'BOOKING' });
  const update = (car: number, id = stationId) =>
    save(context('/api/admin/booking-fees/', { stationId: id, car, heavy: 99, basis: 'CYLINDER' }));
  expect((await update(-1)).status).toBe(400);
  expect((await update(49, 'hsr-primary')).status).toBe(409);
  expect((await update(49)).status).toBe(200);
  expect(await basis()).toMatchObject({ fee_basis: 'CYLINDER' });
  for (const rate of [0, 1, 49, 99, 100])
    for (let n = 1; n <= 8; n++) {
      expect(bookingFee(rate, 'CYLINDER', n)).toBe(rate * n);
      expect(bookingFee(rate, 'BOOKING', n)).toBe(rate);
    }
  expect(() => bookingFee(49, 'CYLINDER', 0)).toThrow();
  expect((await update(0)).status).toBe(200);
  expect(
    await DB.prepare('SELECT default_car_platform_fee_inr AS fee FROM stations WHERE id=?')
      .bind(stationId)
      .first(),
  ).toMatchObject({ fee: 0 });
});

it('skips staff and expired session clicks, counts anonymous taps and cuts off at IST midnight', async () => {
  DB = createMockD1();
  const click = (cookie: string) =>
    track(context('/api/public/track-outbound/', { stationId, refCode: 'test-click', channel: 'CALL' }, cookie));
  expect((await click('other=a; hsr_staff_session=expired')).status).toBe(200);
  expect((await click('')).status).toBe(201);
  expect(await DB.prepare('SELECT COUNT(*) AS n FROM station_outbound_events').first()).toMatchObject({ n: 1 });
  await DB.exec(`UPDATE station_outbound_events SET created_at='2026-12-31T18:29:59Z';
    INSERT INTO station_outbound_events(id,ref_code,station_id,channel,created_at)
    VALUES ('click','click','${stationId}','BOOK_NOW','2026-12-31T18:30:00Z')`);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  const query = (range: string) => GET(context('/api/admin/enquiries/?window=' + range));
  expect((await query('invalid')).status).toBe(400);
  for (const range of ['today', '7d', '30d', 'all']) {
    const json: any = await (await query(range)).json();
    expect(json.data.leaderboard[0]).toMatchObject({
      station_id: stationId,
      book_clicks: 1,
      taps: range === 'today' ? 1 : 2,
      last_click: '2026-12-31T18:30:00Z',
    });
  }
});
