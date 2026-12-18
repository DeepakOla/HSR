import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { StationContact } from '../src/components/stations/StationContact';
import { licenceLabel, workshopAddress, workshopDirections, publicCopy } from '../src/lib/stations-shared';
import { buildStationWhatsAppEnquiryMessage, validLeadMobile } from '../src/lib/crm-refs';
import { POST } from '../src/pages/api/public/station-demand';

it('keeps internal research and plot numbers off workshop directions', () => {
  const row = {
    address_line: 'Khasra No. 21//14/4, 15/2, Village Qutubpur Mola',
    district: 'Rewari',
    state: 'Haryana',
    highway_landmark:
      'Verify post-30-Sep-2026 Form GCT renewal; confirm whether vehicle intake is at the plant',
    registered_or_booking_office: 'Workshop/Fitment Listing: Near New Railway Bridge, Mahendergarh Road',
  };
  expect(publicCopy(row.highway_landmark)).toBeNull();
  expect(workshopAddress(row)).toBe('Near New Railway Bridge, Mahendergarh Road, Rewari, Haryana');
  const url = new URL(workshopDirections(row)!);
  expect(url.searchParams.has('origin')).toBe(false);
  expect(url.searchParams.get('destination')).toBe(workshopAddress(row));
  expect(
    workshopDirections({ ...row, latitude: 28.2, longitude: 76.6, geocode_status: 'PENDING_VERIFICATION' }),
  ).not.toContain('28.2');
  const place =
    'https://www.google.com/maps/dir/?api=1&destination=Workshop&destination_place_id=ChIJexample1234&origin=private';
  expect(workshopDirections({ ...row, google_maps_url: place })).not.toContain('place_id');
  const directions = workshopDirections({ ...row, google_maps_url: place, geocode_status: 'VERIFIED_PLACE' });
  expect(directions).toContain('&destination_place_id=ChIJexample1234');
  expect(directions).not.toContain('origin');
  expect(
    workshopDirections({ ...row, geocode_status: 'VERIFIED_IGL_GPS', latitude: 28.2, longitude: 76.6 }),
  ).toMatch(/destination=28.2,76.6$/);
  expect(workshopAddress({ ...row, display_address: 'Gate 3' })).toBe('Gate 3, Rewari, Haryana');
});
it('rejects fake leads before persistence on both sides', async () => {
  for (const phone of [
    '0000000000',
    '1234567890',
    '5551234567',
    '9999999999',
    '8888888888',
    'abc9811776655',
  ]) {
    expect(validLeadMobile(phone)).toBe(false);
    const request = new Request('https://hsrcng.app/api/public/station-demand/', {
      method: 'POST',
      headers: { origin: 'https://hsrcng.app', 'content-type': 'application/json' },
      body: JSON.stringify({ areaTown: 'Bawal', whatsappMobile: phone, consentGiven: true }),
    });
    expect((await POST({ request } as Parameters<typeof POST>[0])).status).toBe(400);
  }
  expect(validLeadMobile('+91 9811776655')).toBe(true);
});
it('carries class, count, date and name without registry or address spam', () => {
  const text = buildStationWhatsAppEnquiryMessage({
    stationName: 'Ganika',
    refCode: 'test',
    customerName: 'Ravi',
    preferredDate: '2099-01-03',
    vehicleLabel: 'BUS',
    cylinderCount: 4,
    pesoLicenseNo: 'GCT/44',
    townOrArea: 'Qutubpur',
  });
  expect(text).toMatch(/Ganika.*Ravi.*Bus \(4 cylinders\).*2099-01-03.*available time\./);
  expect(text).not.toMatch(/GCT|Qutubpur/);
});
it('uses compact licence labels only in narrow rows', () => {
  const st = { pesoLicense: 'A/G/NC/HN/GCT/48', pesoValidUntil: '2028-09-30', pesoValid: true };
  expect(licenceLabel(st, false, true)).toEqual({ code: 'GCT/48', status: 'Valid 2028' });
  expect(licenceLabel(st, false).code).toBe(st.pesoLicense);
  expect(licenceLabel({ ...st, pesoValid: false }, false, true).status).toBe('Verify renewal');
  const css = readFileSync('src/components/stations/StationFinder.css', 'utf8');
  expect(css).toContain('@container station-list');
  expect(css).toContain("'name licence price action'");
  expect(css).toContain("'licence action'");
});
it('renders a shared zero-scroll contact button without leaking phone numbers in SSR and protects partner privacy', () => {
  const props = {
    id: 'centre',
    name: 'Centre',
    desk: '919910055355',
    vehicle: 'TRUCK',
    count: 3,
    hi: false,
    refCode: 'test',
  };
  const listed = renderToStaticMarkup(createElement(StationContact, { ...props, listed: true }));
  expect(listed).toContain('Contact');
  expect(listed).toContain('aria-haspopup="dialog"');
  expect(listed).not.toMatch(/tel:|<form|checked=|wa\.me/);

  const partner = renderToStaticMarkup(createElement(StationContact, { ...props, listed: false, canBook: true }));
  expect(partner).toContain('Contact');
  expect(partner).not.toMatch(/tel:|<form|checked=|wa\.me/);

  const modal = readFileSync('src/components/stations/StationContact.tsx', 'utf8');
  expect(modal).toContain('Verified booking partner');
  expect(modal).toContain('Listed centre · Direct contact');
  expect(modal).toContain('Ask station directly');
  expect(modal).toContain('HSR booking support');
  expect(modal).toContain('if (!listed)');
  expect(modal).not.toMatch(/LeadForm|Skip & show number|consentText/);
  expect(modal.indexOf('sheet?.close()')).toBeLessThan(modal.indexOf('node.showModal()'));
  expect(modal).toContain('trigger?.focus');
});
