import {it,expect,vi} from 'vitest';
import {createMockD1} from './helpers/d1-mock';
import {stationAvailability} from '../src/lib/slot-availability';
import type {StationRow} from '../src/lib/stations-public';
import {selectableSlots} from '../src/components/booking/checkout-terms';
import {discoveryCount,onlineCount,exactCount} from '../src/lib/booking-policy';
import {licenceCurrent,licenceLabel} from '../src/lib/stations-shared';
import {projectPublicStationPricing} from '../src/lib/station-pricing';

vi.mock('cloudflare:workers',()=>({env:{}}));
it('AXN live quota shape Jan 3–6 IST uses the same eligible slots for discovery and selection',async()=>{
  const db=createMockD1();
  vi.useFakeTimers();
  try{
    vi.setSystemTime(new Date('2027-01-02T09:00:00Z'));
    const row=await db.prepare("SELECT * FROM stations WHERE id='axn-motors-garhi-alawalpur-dharuhera'").first<StationRow>();
    for(const day of [3,4,5,6]){
      const date='2027-01-0'+day;
      const {slots}=await stationAvailability(db,row!,true,date,'CAR',1);
      expect(slots).toHaveLength(day===3?0:7);
      for(const slot of slots) expect(slot).toMatchObject({maxVehicles:1,maxCylinders:12,remainingVehicles:1,remainingCylinders:12});
      const data={platform:{bookingEnabled:true,feeRefundPolicy:null},slots};
      expect(selectableSlots(data,'CAR',1)).toHaveLength(slots.length);
      expect(selectableSlots({...data,station:{...row!,feeModel:'CUSTOMER_PLATFORM_FEE',defaultCarPlatformFeeInr:99,defaultTruckFlatPlatformFeeInr:0,pricingSummary:projectPublicStationPricing(row!).pricingSummary}},'CAR',1)).toHaveLength(0);
      expect(selectableSlots({...data,slots:slots.map(s=>({...s,remainingCylinders:0}))},'CAR',1)).toHaveLength(0);
      expect(selectableSlots({...data,platform:{bookingEnabled:false,feeRefundPolicy:null}},'CAR',1)).toHaveLength(0);
      expect(selectableSlots({...data,slots:slots.map(s=>({...s,vehicleClass:'TRUCK_BUS'}))},'CAR',1)).toHaveLength(0);
      expect((await stationAvailability(db,row!,false,date,'CAR',1)).slots).toHaveLength(0);
    }
  }finally{db.close();vi.useRealTimers();}
});
it('keeps desk message quantities outside booking and assisted writes',()=>{
  for (const n of [13,24,9999]){
    expect(discoveryCount(String(n),1)).toBe(n);
    expect(onlineCount(n)||exactCount(n)).toBe(false);
  }
  expect(discoveryCount('10000',1)).toBe(0);
});
it('distinguishes both New Tech licences and suppresses unsupported confirmed gate prices',async()=>{
  const db=createMockD1();
  try{
    for(const [slug,code,expiry] of [['rathiwas-manesar','42','2028-09-30'],['kherki-daula-gurugram','25','2027-09-30']]){
      const row=await db.prepare('SELECT * FROM stations WHERE id=?').bind('new-tech-fuels-'+slug).first<StationRow>();
      expect(row?.peso_license_no).toBe('A/G/NC/HN/GCT/'+code);
      expect(row?.peso_valid_until).toBe(expiry);
      expect(licenceLabel({pesoLicense:row!.peso_license_no,pesoValid:true,pesoValidUntil:row!.peso_valid_until},false).status).toContain(expiry.slice(0,4));
    }
    expect(projectPublicStationPricing({price_visibility:'CONFIRMED',car_exact_total_inr:1888}).carTariffInr).toBeNull();
    for(const [expiry,amount] of [['2026-09-30',2000],[null,1888]] as const){
      const row={peso_license_no:'GCT/44',peso_valid_until:expiry,price_visibility:'CONFIRMED',car_exact_total_inr:amount};
      expect(licenceCurrent(row,'2027-01-02')).toBe(false);
      for(const hi of [false,true])expect(projectPublicStationPricing(row,hi,'2027-01-02')).toMatchObject({priceVisibility:'ON_REQUEST',carTariffInr:null});
    }
  }finally{db.close();}
});
