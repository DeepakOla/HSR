import {expect,it,vi} from 'vitest';
import {createMockD1} from './helpers/d1-mock';
import {bookingFilters, bookingPage, bookingStatusLoad, stationDayLoad, weeklyActivity} from '../src/lib/network-dashboard';
vi.mock('cloudflare:workers',()=>({env:{}}));

it('reconciles seven IST days, status and station links with paged D1 results',async()=>{
 const db=createMockD1();
 const day='2027-01-01';
 try {
   await db.exec(`
    INSERT INTO stations(id,name,district,city_or_hub,address_line,onboarding_status)
    VALUES ('network-a','A','Rewari','Rewari','Workshop','PARTNER_ACTIVE'),
    ('network-b','B','Rewari','Rewari','Workshop','PARTNER_ACTIVE'),
    ('e2e-ignore','Test','Rewari','Rewari','Workshop','PARTNER_ACTIVE');
    WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<26)
    INSERT INTO station_bookings(id,station_id,slot_date,slot_code,vehicle_registration,vehicle_class,booked_cylinder_count,station_payable_inr,platform_fee_inr,uses_hsr_allocation,status,partner_status)
    SELECT 't'||n, CASE n WHEN 22 THEN 'network-b' WHEN 23 THEN 'hsr-primary' WHEN 24 THEN 'e2e-ignore' ELSE 'network-a' END,
    '2027-01-01','1000','HR26A'||n,'CAR',2,3000,99,0,
    CASE n WHEN 22 THEN 'CHECKED_IN' WHEN 25 THEN 'CANCELLED' WHEN 26 THEN 'EXPIRED' ELSE 'PENDING' END,
    'PENDING_PARTNER' FROM nums;
    INSERT INTO enquiries(id,ref_code,source,customer_mobile,created_at) VALUES
     ('a','a','WEB_CALLBACK','9123456789','2026-12-31 18:30:00'),
     ('b','b','WEB_CALLBACK','9123456789','2027-01-01T18:29:59Z'),
     ('c','c','PHONE_CALL','9123456789','2026-12-31T18:29:59Z'),
     ('d','d','PRELAUNCH_HUB','9123456789','2027-01-01T12:00:00Z'),
     ('e','e','WEB_CALLBACK','ERASED','2027-01-01T10:10:10Z');`);
   const trend=await weeklyActivity(db,day);
   expect(trend).toHaveLength(7);
   expect(trend[0]).toEqual({day:'2026-12-26',vehicles:0,cylinders:0,enquiries:0});
   expect(trend[5].enquiries).toBe(1);
   expect(trend[6]).toEqual({day,vehicles:22,cylinders:44,enquiries:2});
   const stations=(await stationDayLoad(db,day)).results;
   expect(stations.map(r=>[r.stationId,r.vehicles,r.pending])).toEqual([['network-a',21,21],['network-b',1,0]]);
   expect((await bookingStatusLoad(db,day)).results).toEqual([{status:'PENDING',vehicles:21},{status:'CHECKED_IN',vehicles:1}]);
   const queue=async(raw:string)=>{
     const filters=bookingFilters(new URLSearchParams(raw),day);
     if (!filters.success) throw filters.error;
     return (await bookingPage(db,filters.data)).results;
   };
   const first=await queue('pending=1&station=network-a');
   const next=await queue('pending=1&station=network-a&after='+first[19].id);
   expect(first.length).toBe(21);
   expect(next).toEqual(first.slice(20));
   expect((await queue('status=CHECKED_IN'))[0].station_id).toBe('network-b');
   expect(await queue('status=CHECKED_IN&station=network-a')).toEqual([]);
   expect(await queue('station=hsr-primary')).toEqual([]);
   expect(bookingFilters(new URLSearchParams('date=2027-02-29'),day).success).toBe(false);
   expect(bookingFilters(new URLSearchParams('status=invalid'),day).success).toBe(false);
 }finally{db.close();}
});
