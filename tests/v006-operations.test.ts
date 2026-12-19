import {expect,it,vi} from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {createMockD1} from './helpers/d1-mock';
import {createStaffSessionToken,SESSION_COOKIE_NAME} from '../src/lib/auth';
import {GET,POST} from '../src/pages/api/admin/enquiries';
import {plantOperationBlocked,plantPayment, marketplaceFee} from '../src/lib/operations-scope';
vi.mock('cloudflare:workers',()=>({env:{}}));

it('separates plant callbacks and counts all matching leads across pages and IST midnight',async()=>{
 const DB=createMockD1();
 try {
  const env={DB,SESSION_SECRET:crypto.randomUUID()} as unknown as Env;
  await DB.exec(`INSERT INTO staff_users(email,role,is_active) VALUES('ops@example.test','OWNER',1);
   WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<201)
   INSERT INTO enquiries(id,ref_code,source,customer_mobile,created_at)
   SELECT 'lead'||n,'ref'||n,'WEB_CALLBACK','9876500000','2026-12-18 18:30:00' FROM numbers;
   INSERT INTO enquiries(id,ref_code,source,customer_mobile,created_at) VALUES
    ('early','early','PHONE_CALL','9876500001','2026-12-18T18:29:59Z'),
    ('draft','draft','PRELAUNCH_HUB','9876500002','2026-12-18T20:00:00Z'),
    ('gone','gone','WEB_CALLBACK','ERASED','2026-12-18T20:00:00Z')`);
  const cookie=SESSION_COOKIE_NAME+'='+await createStaffSessionToken('ops@example.test','OWNER',env);
  const ctx=(query:string,post=false)=>{
   const url=new URL('https://hsr.example/api/admin/enquiries/?'+query);
   return {url,locals:{runtime:{env}},request:new Request(url,{headers:{cookie,origin:url.origin,'Content-Type':'application/json'},
    ...(post?{method:'POST',body:JSON.stringify({action:'UPDATE_STATUS',id:'draft',status:'CONTACTED'})}:{})})} as any;
  };
  const query=async(q:string)=>(await (await GET(ctx(q))).json() as any).data;
  const day=await query('date=2026-12-19');
  expect(day.counts.newCount).toBe(201);
  expect(day.enquiries).toHaveLength(200);
  expect((await query('date=2026-12-19&page=2')).enquiries).toHaveLength(1);
  expect((await query('date=2026-12-18')).counts.total).toBe(1);
  expect((await query('workspace=plant')).enquiries.map((e:any)=>e.id)).toEqual(['draft']);
  expect((await GET(ctx('date=2026-02-30'))).status).toBe(400);
  expect((await POST(ctx('',true))).status).toBe(404);
  expect((await POST(ctx('workspace=plant',true))).status).toBe(200);
 } finally {DB.close();}
});

it('excludes ambiguous groups, missing stations and conflicting fees from ledgers',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`CREATE TABLE bookings(id,booking_group_id,station_id);
   INSERT INTO bookings VALUES(1,'a','hsr-primary'),(2,'b','hsr-primary'),(3,'b','partner'),(4,'c',null);
   CREATE TABLE payments(id,booking_id,booking_group_id);
   INSERT INTO payments VALUES(1,1,'a'),(2,null,'a'),(3,2,'b'),(4,null,'c'),(5,3,'a'),(6,null,null);
   CREATE TABLE station_bookings(id,station_id);
   INSERT INTO station_bookings VALUES(1,'test'),(2,'hsr-primary'),(3,'e2e-test');
   CREATE TABLE fees(booking_id,station_id);
   INSERT INTO fees VALUES(1,'test'),(1,'wrong'),(2,'hsr-primary'),(3,'e2e-test'),(4,'missing');`);
  expect(db.prepare('SELECT id FROM payments p WHERE '+plantPayment).all()).toEqual([{id:1},{id:2}]);
  expect(db.prepare('SELECT booking_id FROM fees f WHERE '+marketplaceFee).all()).toEqual([{booking_id:1}]);
 }finally{db.close();}
});
it('blocks live testing for draft and unknown sites even for owners',()=>{
 expect(plantOperationBlocked('hsr-primary',{} as Env)).toBe(true);
 expect(plantOperationBlocked(null,{} as Env)).toBe(true);
 expect(plantOperationBlocked('partner',{} as Env)).toBe(false);
});
