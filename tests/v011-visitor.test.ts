import {it,expect,vi} from 'vitest';
import {nextReportingDate} from '../src/lib/next-reporting';
import {carryJourney} from '../src/lib/journey-context';
import {projectPublicStationPricing} from '../src/lib/station-pricing';
import {licenceCurrent} from '../src/lib/stations-shared';
import {todayInIndia} from '../src/lib/expiry';
import {spawnSync} from 'node:child_process';
it('checks actual dates across weekends and stops at expiry', async()=>{
  const signal=new AbortController().signal;
  const check=vi.fn(async (date:string)=>date==='2027-01-04');
  expect(await nextReportingDate('2027-01-01','2027-01-04',check,signal)).toBe('2027-01-04');
  expect(check.mock.calls.flat()).toEqual(['2027-01-02','2027-01-03','2027-01-04']);
  expect(await nextReportingDate('2027-01-01','2027-01-03',check,signal)).toBeNull();
  await expect(nextReportingDate('2027-01-01','2027-01-04',check,AbortSignal.abort())).rejects.toThrow();
});
it('expires licences at IST midnight and hides closed tariffs independently',()=>{
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-09-30T18:29:59Z'));
    const row={peso_license_no:'GCT/88',peso_valid_until:'2026-09-30',price_visibility:'CONFIRMED',car_exact_total_inr:2950};
    expect(licenceCurrent(row,todayInIndia())).toBe(true);
    expect(projectPublicStationPricing({...row,operating_hours_notes:'Temporary closure reported. Call before travel.'}).carTariffInr).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(licenceCurrent(row,todayInIndia())).toBe(false);
    expect(projectPublicStationPricing(row).carTariffInr).toBeNull();
    expect(licenceCurrent({...row,peso_license_no:'Pending'},'2026-09-28')).toBe(false);
  } finally {vi.useRealTimers();}
});
it('retains vehicle and station context without propagating personal query data',()=>{
  const from=new URL('https://hsrcng.app/stations/axn/?vehicle=BUS&cylinders=10&town=Rewari&q=private&lat=12&token=x');
  const dest=new URL('/pricing/?lang=hi',from);
  carryJourney(from,dest);
  expect(Object.fromEntries(dest.searchParams)).toEqual({vehicle:'BUS',station:'axn',town:'Rewari',cylinders:'10',lang:'hi'});
  const external=new URL('https://example.org/pricing/');
  carryJourney(from,external);
  expect(external.search).toBe('');
});
it('blocks unacknowledged non-local migrations',()=>{
  for(const target of ['preview','remote']) expect(spawnSync(process.execPath,['scripts/confirm-d1.mjs',target],{env:{}}).status).toBe(1);
});

import {validateLookupRegistration} from '../src/lib/vehicle-registration';
import {matchesLocation,stationSearchText} from '../src/lib/station-location';
it('checks common RC placeholders without rejecting real formats',()=>{
  for(const value of ['HR26AB0000','ZZ00ZZ1111','XX00XX1234','12345']) expect(validateLookupRegistration(value).valid).toBe(false);
  for(const value of ['HR26AB1234','22BH1234AA']) expect(validateLookupRegistration(value).valid).toBe(true);
});
it('matches common spelling mistakes without fuzzy licence numbers',()=>{
  const st={searchText:stationSearchText({name:'AXN',district:'Gurugram',peso_license_no:'GCT/48'})};
  for (const query of ['GCT','gurugarm','गुरुग्राम','AXN','']) expect(matchesLocation(st,{state:'',district:'',area:'',query})).toBe(true);
  expect(matchesLocation(st,{state:'',district:'',area:'',query:'GCT/4'})).toBe(false);
});

import {deskRedirect} from '../src/lib/booking-policy';
it('routes 13+ to the localised desk without forwarding private query parameters',()=>{
  const params = new URLSearchParams('vehicle=BUS&cylinders=12&savedVehicle=123');
  expect(deskRedirect(params,'en')).toBeNull();
  params.set('cylinders','13');
  expect(deskRedirect(params,'hi','centre')).toBe('/hi/contact/?vehicle=BUS&cylinders=13&station=centre');
});
