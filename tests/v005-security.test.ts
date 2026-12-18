import { it, expect, vi } from 'vitest';
import { createMockD1 } from './helpers/d1-mock';
import { createCustomerSessionToken, getCustomerSessionFromCookie, CUSTOMER_SESSION_COOKIE_NAME } from '../src/lib/customer-auth';
import { POST as logout } from '../src/pages/api/auth/logout';
import { POST as verify } from '../src/pages/api/auth/customer/verify-challenge';
import { POST as requestOtp } from '../src/pages/api/auth/customer/request-challenge';
import { createStaffSessionToken, SESSION_COOKIE_NAME } from '../src/lib/auth';
vi.mock('cloudflare:workers',()=>({env:{}}));
const origin='https://hsr.example';
function context(env:Env,cookie='',headers:Record<string,string>={origin}){
  return {request:new Request(origin+'/api/auth/logout/',{method:'POST',headers:{...headers,cookie}}),locals:{runtime:{env}}} as any;
}
it('revokes the exact customer session on logout even for concurrent devices',async()=>{
  const DB=createMockD1();
  const env={DB,SESSION_SECRET:crypto.randomUUID()} as unknown as Env;
  await DB.exec("INSERT INTO parties(id,full_name) VALUES ('test-1','Test')");
  const person={partyId:'test-1',fullName:'Test',phoneE164:'+919876543210'};
  const issue=async()=>CUSTOMER_SESSION_COOKIE_NAME+'='+await createCustomerSessionToken(person,env);
  const one=await issue(),two=await issue();
  const original=context(env,one);
  expect(await getCustomerSessionFromCookie(original.request,env)).toMatchObject(person);
  expect((await logout(original)).status).toBe(200);
  expect(await getCustomerSessionFromCookie(original.request,env)).toBeNull();
  expect(await getCustomerSessionFromCookie(context(env,two).request,env)).toMatchObject(person);
  expect((await logout(original)).status).toBe(200);
  await DB.prepare("UPDATE auth_sessions SET expires_at = datetime('now')").run();
  expect(await getCustomerSessionFromCookie(context(env,two).request,env)).toBeNull();
  DB.close();
});
it.each([verify,requestOtp])('requires origin for customer authentication writes',async handler=>{
  expect((await handler(context({} as Env,'',{}))).status).toBe(403);
});
it('invalidates staff token version once even when logout is replayed',async()=>{
  const DB=createMockD1();
  const env={DB,SESSION_SECRET:crypto.randomUUID()} as unknown as Env;
  await DB.exec("INSERT INTO staff_users(email,role,is_active) VALUES('security@example.test','OWNER',1)");
  const cookie=SESSION_COOKIE_NAME+'='+await createStaffSessionToken('security@example.test','OWNER',env);
  for(let i=0;i<2;i++) expect((await logout(context(env,cookie))).status).toBe(200);
  expect(await DB.prepare("SELECT token_version FROM staff_users WHERE email='security@example.test'").first()).toEqual({token_version:2});
  DB.close();
});

it('keeps partner contacts, provisional pins, notes and test stations out of the public directory',async()=>{
  const { GET }=await import('../src/pages/api/public/directory');
  const DB=createMockD1();
  await DB.exec(`INSERT INTO stations(id,name,district,city_or_hub,address_line,onboarding_status,contact_phone_e164,
    whatsapp_phone_e164,phone_secondary,registered_or_booking_office,operating_hours_notes,latitude,longitude)
    VALUES ('privacy','Privacy','Rewari','Rewari','Workshop','PARTNER_ACTIVE','private-one','private-two','private-three',
    'Internal: verify drop-off','Research: internal',28.123,76.123),
    ('e2e-hidden','E2E Hidden','Rewari','Rewari','Workshop','PARTNER_ACTIVE',NULL,NULL,NULL,NULL,NULL,NULL,NULL)`);
  const response=await GET({request:new Request(origin+'/api/public/directory/?includeTest=1'),locals:{runtime:{env:{DB}}}} as any);
  const rows=(await response.json() as any).data.stations;
  const row=rows.find((r:any)=>r.id==='privacy');
  expect(row).toBeDefined();
  expect(JSON.stringify(row)).not.toMatch(/private-|Internal:|Research:|28\.123|76\.123/);
  expect(rows.some((r:any)=>r.id==='e2e-hidden')).toBe(false);
  DB.close();
});

it('retains the licensing gate even for direct D1 writes', async()=>{
  const DB=createMockD1();
  await expect(DB.prepare("UPDATE stations SET onboarding_status='LISTED_UNCLAIMED' WHERE id='hsr-primary'").run()).rejects.toThrow(/HSR_PRIMARY/);
  DB.close();
});

it('allows only one concurrent OTP request per identifier', async()=>{
  const DB=createMockD1();
  const attempt=()=>requestOtp({request:new Request(origin+'/api/auth/customer/request-challenge/',{
    method:'POST',headers:{origin},body:JSON.stringify({identifier:'otp@example.test'})}),locals:{runtime:{env:{DB}}}} as any);
  expect((await Promise.all([attempt(),attempt()])).map(r=>r.status).sort()).toEqual([200,429]);
  DB.close();
});

it('denies partner cookies at internal staff APIs even for an assigned station',async()=>{
  const DB=createMockD1();
  const env={DB,SESSION_SECRET:crypto.randomUUID()} as unknown as Env;
  await DB.exec("INSERT INTO staff_users(email,role,account_scope,is_active,default_station_id) VALUES('portal@example.test','RECEPTIONIST','PARTNER',1,'axn-motors-garhi-alawalpur-dharuhera')");
  const cookie=SESSION_COOKIE_NAME+'='+await createStaffSessionToken('portal@example.test','RECEPTIONIST',env);
  const payments=await import('../src/pages/api/staff/payments');
  const search=await import('../src/pages/api/staff/search');
  const cert=await import('../src/pages/api/staff/certificates/upload');
  const readings=await import('../src/pages/api/staff/testing/readings');
  for (const handler of [payments.GET,payments.POST,search.GET,cert.POST,readings.POST]) {
    const ctx=context(env,cookie);
    ctx.request=new Request(origin+'/api/staff/payments/',{method:'POST',headers:{origin,cookie},body:'{}'});
    expect((await handler(ctx)).status).toBe(403);
  }
  DB.close();
});

it('does not authorize anonymous fixture reset by hostname',async()=>{
  const { POST }=await import('../src/pages/api/admin/reset-test-data');
  const DB=createMockD1();
  const env={DB,HSR_ENVIRONMENT:'preview'} as unknown as Env;
  const host='https://preview.example.workers.dev';
  const res=await POST({request:new Request(host+'/api/admin/reset-test-data/',{method:'POST',headers:{origin:host}}),locals:{runtime:{env}}} as any);
  expect(res.status).toBe(401);
  DB.close();
});

it('uses equivalent password work and responses for unknown and locked staff',async()=>{
  const { POST }=await import('../src/pages/api/admin/auth/session');
  const DB=createMockD1();
  const env={DB,SESSION_SECRET:crypto.randomUUID()} as unknown as Env;
  await DB.exec("INSERT INTO staff_users(email,role,locked_until,is_active) VALUES('locked@example.test','OWNER','2099-01-01T00:00:00Z',1)");
  const derive=vi.spyOn(crypto.subtle,'deriveBits');
  try {
    for(const email of ['unknown@example.test','locked@example.test']){
      const response=await POST({request:new Request(origin+'/api/admin/auth/session/',{method:'POST',headers:{origin},
        body:JSON.stringify({email,password:'invalid-password'})}),locals:{runtime:{env}}} as any);
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({error:{code:'INVALID_CREDENTIALS'}});
    }
    expect(derive).toHaveBeenCalledTimes(2);
  } finally {
    derive.mockRestore();
    DB.close();
  }
});

it('never reports a successful customer logout when revocation cannot persist',async()=>{
  const DB=createMockD1();
  const env={DB,SESSION_SECRET:crypto.randomUUID()} as unknown as Env;
  await DB.exec("INSERT INTO parties(id,full_name) VALUES ('test-2','Test')");
  const cookie=await createCustomerSessionToken({partyId:'test-2',fullName:'Test',phoneE164:'+919876543210'},env);
  const ctx=context(env,CUSTOMER_SESSION_COOKIE_NAME+'='+cookie);
  await DB.exec('DROP TABLE auth_sessions');
  const response=await logout(ctx);
  expect(response.status).toBe(503);
  expect(response.headers.has('Set-Cookie')).toBe(false);
  expect(await getCustomerSessionFromCookie(ctx.request,env)).toBeNull();
  DB.close();
});
