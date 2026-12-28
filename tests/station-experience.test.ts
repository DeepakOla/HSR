import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { fetchPublicStations } from '../src/lib/stations-public';
import StationFinder from '../src/components/stations/StationFinder';
import StationDetailsView, { stationRate } from '../src/components/stations/StationDetailsView';
import InlineBooking from '../src/components/booking/InlineBooking';

async function fixture() {
  const db = createMockD1();
  await db
    .prepare(
      `INSERT INTO stations
    (id,name,state,district,city_or_hub,address_line,contact_phone_e164,latitude,longitude,
     onboarding_status,booking_consent,peso_license_no,peso_valid_until,supports_cars,supports_heavy_trucks_buses,
     price_visibility,car_base_inr,car_exact_total_inr,car_gst_mode)
    VALUES ('dock-centre','Test Centre','Haryana','Rewari','Bawal','Sector 1','+919999900001',28.1,76.5,
    'PARTNER_ACTIVE','BOOKING_ENABLED','GCT/QA','2099-12-31',1,1,'CONFIRMED',2500,2950,'EXCL_GST')`,
    )
    .run();
  await db.prepare(`INSERT INTO station_weekday_quotas
        (station_id, day_of_week, slot_code, slot_start_time, slot_end_time, vehicle_class)
        VALUES (?, 1, 'AM_0900', '09:00', '10:00', 'ANY')`).bind('dock-centre').run();
  return (await fetchPublicStations(db)).find((st) => st.id === 'dock-centre')!;
}

it('renders one searchable dock, a bounded initial list and no open detail, map or checkout', async () => {
  const station = await fixture();
  const stations = Array.from({ length: 24 }, (_, i) => ({
    ...station,
    id: station.id + i,
  }));
  const html = renderToStaticMarkup(
    createElement(StationFinder, {
      stations,
      showSearch: true,
      enableInPageBooking: true,
    }),
  );
  expect(html.match(/role="search"/g)).toHaveLength(1);
  expect(html).toMatch(/Location.*Vehicle.*Cylinders.*Find centres/s);
  expect(html.match(/class="hsr-station-trigger"/g)).toHaveLength(10);
  expect(html.match(/aria-expanded="false"/g)?.length).toBeGreaterThanOrEqual(10);
  expect(html).toContain('/stations/dock-centre23/');
  expect(html).toContain('Book Slot');
  expect(html).not.toMatch(/<iframe|<dialog|class="station-pane"|\+919999900001|href="\/book\//);
});

it('shares exact GST totals, suppresses private rates and keeps active partners on HSR Desk', async () => {
  const station = await fixture();
  expect(stationRate(station, 'CAR', 2, false)).toContain('₹5,900');
  expect(stationRate({ ...station, priceVisibility: 'ON_REQUEST' }, 'CAR', 1, false)).toBe('Ask for price');
  expect(stationRate({ ...station, supportsHeavyTrucks: false }, 'BUS', 1, true)).toBe('सेवा नहीं है');
  const props = { station, hi: false, refCode: 'unit' };
  const view = renderToStaticMarkup(createElement(StationDetailsView, props));
  expect(view).toMatch(/Car \/ Auto.*₹2,950.*Truck.*Bus/s);
  expect(view).toContain('loading="lazy"');
  expect(view).toContain('Directions');
  expect(view).toContain('<details class="seller-details">');
  expect(view).not.toContain('tel:');
  const page = renderToStaticMarkup(
    createElement(StationDetailsView, {
      ...props,
      page: true,
    }),
  );
  expect(page).not.toContain('+919999900001');
  expect(page).toContain('₹2,950');
  const hi = renderToStaticMarkup(createElement(StationDetailsView, { ...props, hi: true }));
  expect(hi).toContain('प्रति सिलेंडर');
  expect(hi).toContain('रास्ता देखें');
});

it('wires both detail layouts and row booking to the same checkout and public projection', async () => {
  const src = (name: string) => readFile('src/' + name, 'utf8');
  const [finder, slug, sheet, css] = await Promise.all([
    src('components/stations/StationFinder.tsx'),
    src('pages/stations/[slug].astro'),
    src('components/stations/BookingBottomSheet.tsx'),
    src('components/stations/StationFinder.css'),
  ]);
  expect(slug).toContain('projectStation(station,');
  for (const source of [finder, slug]) expect(source.match(/<StationDetailsView\s/g)).toHaveLength(1);
  expect(finder.match(/renderDetails\(activeDetailRow.station\)/g)).toHaveLength(2);
  expect(finder.match(/primaryAction\(st\)/g)).toHaveLength(2);
  expect(finder).toContain('node.showModal()');
  expect(finder).toContain('initialStationId={bookingStation.id}');
  expect(sheet).toContain('<InlineBooking');
  expect(css).toMatch(/min-width:\s*1024px/);
  expect(css).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\) minmax\(0,\s*1fr\)/);
  const station = await fixture();
  const form = renderToStaticMarkup(
    createElement(InlineBooking, {
      stations: [station],
      locale: 'en',
      initialStationId: station.id,
    }),
  );
  expect(form.match(/<fieldset/g)).toHaveLength(4);
  expect(form).toContain('booking-terms-checkbox');
});

it('only returns direct numbers for listed public stations and supports a desk fallback', async () => {
  const { GET } = await import('../src/pages/api/public/station-contact');
  const db = createMockD1();
  const contact = (id: string) =>
    GET({
      locals: { runtime: { env: { DB: db } } },
      url: new URL('https://test.invalid/?id=' + id),
    } as unknown as Parameters<typeof GET>[0]);
  await db
    .prepare(
      `INSERT INTO stations (id,name,state,district,city_or_hub,address_line,
    onboarding_status,booking_consent,contact_phone_e164)
    VALUES ('contact-centre','Contact Centre','Haryana','Rewari','Bawal','Sector 1',
    'LISTED_UNCLAIMED','LISTED_ONLY','9999900001')`,
    )
    .run();
  const result = await contact('contact-centre');
  expect(await result.json()).toEqual({
    phone: '+919999900001',
    whatsapp: '919999900001',
  });
  expect(result.headers.get('cache-control')).toBe('no-store');
  const item = (await fetchPublicStations(db)).find((s) => s.id === 'contact-centre')!;
  expect(item.contactPhone).toBeNull();
  expect(
    renderToStaticMarkup(
      createElement(StationDetailsView, {
        station: item,
        hi: false,
        refCode: 'qa',
        page: true,
      }),
    ),
  ).not.toContain('tel:');
  await db.prepare("UPDATE stations SET contact_phone_e164=NULL WHERE id='contact-centre'").run();
  expect(await (await contact('contact-centre')).json()).toEqual({
    phone: '',
    whatsapp: '',
  });
  for (const status of ['DRAFT', 'PARTNER_ACTIVE']) {
    await db
      .prepare(
        "UPDATE stations SET contact_phone_e164='9999900001', onboarding_status=? WHERE id='contact-centre'",
      )
      .bind(status)
      .run();
    expect((await contact('contact-centre')).status).toBe(404);
  }
  expect((await contact('hsr-primary')).status).toBe(404);
});

it('keeps hidden links clipped, GST inputs named and GPS within the location field', async () => {
  const css = await readFile('src/styles/design-tokens.css', 'utf8');
  expect(css).toMatch(/\.sr-only\s*\{[^}]*clip-path:\s*inset\(50%\)/);
  const portal = await readFile('src/pages/partner/index.astro', 'utf8');
  for (const vehicle of ['car', 'truck', 'bus']) {
    expect(portal).toMatch(new RegExp('<select(?=[^>]*id="pp-' + vehicle + '-gst")[^>]*aria-label="[^"]+"'));
  }
  const html = renderToStaticMarkup(
    createElement(StationFinder, {
      stations: [await fixture()],
      showSearch: true,
    }),
  );
  expect(html).toMatch(/class="location-field".*Near me<\/button><\/div>/s);
});

it('pairs directions with the address and retains the PESO caveat in seller details', async () => {
  const station = { ...await fixture(), operatingHoursNotes: 'Mon-Sat 09:00-18:00 (PESO daylight testing applies).' };
  const html = renderToStaticMarkup(createElement(StationDetailsView, { station, hi: false, refCode: 'test' }));
  expect(html).toMatch(/Address.*Directions.*station-address.*Hours · Mon-Sat 09:00-18:00<\/p>/s);
  expect(html).toMatch(/<details class="seller-details">.*PESO daylight testing applies.*<\/details>/s);
});
