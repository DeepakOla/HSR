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
  return (await fetchPublicStations(db)).find((st) => st.id === 'dock-centre')!;
}

it('renders one searchable dock, a bounded initial list and no open detail, map or checkout', async () => {
  const station = await fixture();
  const stations = Array.from({ length: 24 }, (_, i) => ({ ...station, id: station.id + i }));
  const html = renderToStaticMarkup(
    createElement(StationFinder, { stations, showSearch: true, enableInPageBooking: true }),
  );
  expect(html.match(/role="search"/g)).toHaveLength(1);
  expect(html).toMatch(/Location.*Vehicle.*Cylinders.*Find centres/s);
  expect(html.match(/class="hsr-station-trigger"/g)).toHaveLength(10);
  expect(html.match(/aria-expanded="false"/g)?.length).toBeGreaterThanOrEqual(10);
  expect(html).toContain('/stations/dock-centre23/');
  expect(html).toContain('Book Slot');
  expect(html).not.toMatch(/<iframe|<dialog|class="station-pane"|\+919999900001|href="\/book\//);
});

it('shares exact GST totals, suppresses private rates and reserves phone disclosure for the dedicated page', async () => {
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
    createElement(StationDetailsView, { ...props, page: true, phone: '+919999900001' }),
  );
  expect(page).toContain('tel:+919999900001');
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
    createElement(InlineBooking, { stations: [station], locale: 'en', initialStationId: station.id }),
  );
  expect(form.match(/<fieldset/g)).toHaveLength(4);
  expect(form).toContain('booking-terms-checkbox');
});
