import { expect, it } from 'vitest';
import { buildStationWhatsAppEnquiryMessage, normalizeIndianMobileDigits, validLeadMobile } from '../src/lib/crm-refs';
import { readFileSync } from 'node:fs';

it('accepts common Indian paste formats without silently discarding letters', () => {
  for (const raw of ['+91 98765 43210', '919876543210', '09876543210', '९८७६५४३२१०', '98765-43210']) {
    expect(normalizeIndianMobileDigits(raw)).toBe('9876543210');
    expect(validLeadMobile(raw)).toBe(true);
  }
  for (const raw of ['98765a43210', '+449876543210', '0000000000', '1234567890', '9999999999', '+19876543210']) {
    expect(validLeadMobile(raw)).toBe(false);
  }
});

it('scopes saved registration lookups to the signed-in owner and keeps personalised checkout private', () => {
  const page = readFileSync('src/pages/book.astro', 'utf8');
  expect(page).toContain('private, no-store');
  expect(page).toContain('a.party_id=? AND a.vehicle_id=?');
  expect(page).toContain("a.access_role='OWNER'");
  expect(page).toContain('.bind(session.partyId, savedId)');
  expect(readFileSync('src/pages/user/vehicles.astro', 'utf8')).not.toContain('/book/?reg=');
});

it('routes row contact, split details, and pricing through the shared zero-scroll contact dialog', () => {
  const finder = readFileSync('src/components/stations/StationFinder.tsx', 'utf8');
  expect(finder).toContain('renderContact(st, true)');
  expect(finder).toContain('{renderContact(st)}');
  expect(finder.match(/<StationContact/g)).toHaveLength(1);
  expect(finder).toContain('hsr-station-name-link');
});

it('consolidates WhatsApp enquiries into two templates and omits unselected vehicle context', () => {
  const listedNoCtx = buildStationWhatsAppEnquiryMessage({
    stationName: 'Ganika',
    refCode: 'HSR-1',
    vehicleLabel: 'CAR',
    cylinderCount: 1,
    includeVehicleContext: false,
    mode: 'LISTED_ONLY',
  });
  expect(listedNoCtx).toContain('Ganika');
  expect(listedNoCtx).not.toContain('Car (1 cylinder)');

  const partnerWithCtx = buildStationWhatsAppEnquiryMessage({
    stationName: 'Bawal Partner',
    refCode: 'HSR-2',
    vehicleLabel: 'TRUCK',
    cylinderCount: 4,
    includeVehicleContext: true,
    mode: 'PARTNER',
  });
  expect(partnerWithCtx).toContain('Hi HSR Desk');
  expect(partnerWithCtx).toContain('Truck (4 cylinders)');
});
