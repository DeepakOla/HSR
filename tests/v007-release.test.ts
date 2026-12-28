import {expect, it, vi} from 'vitest';
import {createMockD1} from './helpers/d1-mock';
import {deskHandoff} from '../src/lib/desk-handoff';
import {directoryData} from '../src/lib/stations-public';
import {GET, POST} from '../src/pages/api/admin/enquiries';

vi.mock('cloudflare:workers',()=>({env:{}}));
vi.mock('../src/lib/auth',()=>({requireRole:async()=>({ok:true,staff:{role:'OWNER',accountScope:'INTERNAL'}})}));
const axn = 'axn-motors-garhi-alawalpur-dharuhera';
const origin='https://hsr.test';
const url=new URL('/api/admin/enquiries/?date=2027-01-01',origin);

it('returns one latest approved price per public station and only in-window capacity',async()=>{
  const db=createMockD1();
  try {
    await db.exec(`INSERT INTO station_price_reports(id,station_id,vehicle_class,reported_price_inr,status,created_at)
      VALUES ('old','${axn}','CAR',1600,'APPROVED','2026-12-07'),
             ('latest','${axn}','BUS',2400,'APPROVED','2026-12-19'),
             ('pending','${axn}','TRUCK',2300,'PENDING','2026-12-21'),
             ('private','hsr-primary','CAR',2000,'APPROVED','2026-12-19');
      INSERT INTO station_date_overrides(station_id,slot_date,slot_code,is_closed)
      VALUES ('${axn}','2026-12-01','__ALL__',1),('${axn}','2027-01-01','__ALL__',1)`);
    const [,overrides,,reports]=await directoryData(db,'2027-01-01','2027-01-14',false);
    expect(overrides.map(row=>row.slot_date)).toEqual(['2027-01-01']);
    expect(reports).toMatchObject([{station_id:axn,vehicle_class:'BUS',reported_price_inr:2400}]);
  } finally {db.close();}
});

it('keeps IST day boundaries and channel counts when aggregating the CRM leaderboard',async()=>{
  const DB=createMockD1();
  try {
    await DB.exec(`INSERT INTO enquiries(id,ref_code,station_id,customer_mobile,created_at)
      VALUES ('a','a','${axn}','9000000001','2026-12-31T18:29:59Z'),
             ('b','b','${axn}','9000000002','2026-12-31 18:30:00'),
             ('c','c','${axn}','9000000003','2027-01-01T18:29:59Z'),
             ('d','d','${axn}','9000000004','2027-01-01 18:30:00');
      INSERT INTO station_outbound_events(id,ref_code,station_id,channel)
      VALUES ('1','1','${axn}','WHATSAPP'),('2','2','${axn}','CALL'),('3','3','${axn}','CALL'),('4','4','${axn}','BOOK_NOW')`);
    const res=await GET({url,request:new Request(url),locals:{runtime:{env:{DB}}}} as any);
    expect(res.status).toBe(200);
    const {data}=await res.json() as any;
    expect(data.enquiries.map((x:{id:string})=>x.id).sort()).toEqual(['b','c']);
    expect(data.counts.total).toBe(2);
    expect(data.leaderboard[0]).toMatchObject({station_id:axn,whatsapp_clicks:1,call_clicks:2,directions_clicks:0,enquiries_count:4});
  } finally { DB.close(); }
});

it('refuses manual contact creation when erasure preferences cannot be read',async()=>{
  const DB=createMockD1();
  try {
    await DB.exec('ALTER TABLE erasure_suppressions RENAME TO unavailable');
    const request=new Request(url,{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({action:'CREATE_MANUAL',customerMobile:'9876543210'})});
    const res=await POST({request,locals:{runtime:{env:{DB}}}} as any);
    expect(res.status).toBe(503);
    expect(await DB.prepare('SELECT id FROM enquiries').first()).toBeNull();
  } finally {DB.close();}
});

it('validates desk quantities and resolves only real public names from D1',async()=>{
  const db=createMockD1();
  try {
    const params=new URLSearchParams({station:axn,vehicle:'TRUCK',cylinders:'17',name:'untrusted'});
    const desk=await deskHandoff(db,params);
    expect(desk?.message).toContain('AXN Motors');
    expect(desk?.message).toContain('Truck (17 cylinders)');
    expect(desk?.message).not.toContain('untrusted');
    for(const [key,value] of [['station','hsr-primary'],['station','e2e-fixture'],['vehicle','UNKNOWN'],['cylinders','12'],['cylinders','13.2']]){
      const bad=new URLSearchParams(params);
      bad.set(key,value);
      expect(await deskHandoff(db,bad)).toBeNull();
    }
  } finally {db.close();}
});
