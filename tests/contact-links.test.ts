import { expect, it } from 'vitest';
import { directionsHref, pricingSelection, stationDetailsHref } from '../src/lib/contact-links';

it('uses projected rates and names and validates station, vehicle and quantity', () => {
  const station = {id:'st-one', name:'Station', listed:true, rates:{CAR:2000}};
  expect(pricingSelection([station], station.id, 'CAR', 8)).toEqual({...station, vehicle:'CAR', count:8});
  expect(pricingSelection([station], 'missing', 'CAR', 8)).toBeNull();
  expect(pricingSelection([station], station.id, 'ALL', 1)).toBeNull();
  expect(pricingSelection([station], station.id, 'BUS', 13)).toBeNull();
  expect(stationDetailsHref(station.id, 'TRUCK', 9, true)).toBe('/stations/st-one/?vehicle=TRUCK&cylinders=9&lang=hi');
  expect(stationDetailsHref(station.id, 'BUS', 0, false)).toBeNull();
  for (const bad of ['../admin', 'x?redirect=', 'a/b', '<tag>'])
    expect(stationDetailsHref(bad, 'CAR', 1, false)).toBeNull();
});

it('allows only Google directions with trusted parameters', () => {
  const route = 'https://www.google.com/maps/dir/?api=1&destination=Rewari';
  expect(directionsHref(route + '&origin=other')).toBe(route);
  expect(directionsHref(route.replace('google.com', 'google.com.example.org'))).toBeNull();
  expect(directionsHref('data:text/html,unexpected')).toBeNull();
});
