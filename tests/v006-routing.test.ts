import {expect,it,vi} from 'vitest';
import {onRequest} from '../src/middleware';
import {createMockD1} from './helpers/d1-mock';
import {GET as sitemap} from '../src/pages/sitemap.xml';
vi.mock('cloudflare:workers',()=>({env:{}}));
vi.mock('astro:content',()=>({getCollection:async()=>[]}));
const run=(path:string,origin='https://hsrcng.app')=>onRequest({
  url:new URL(path,origin),request:new Request(origin+path),cookies:{set:vi.fn()},
  locals:{runtime:{env:{APP_BASE_URL:'https://hsrcng.app'}}},redirect:(location:string,status:number)=>Response.redirect(new URL(location,origin),status)
} as any,async()=>new Response('html',{headers:{'content-type':'text/html'}})) as Promise<Response>;
it('routes legacy admin and Hindi pricing in one hop, preserving selection',async()=>{
  expect((await run('/admin/login/')).headers.get('location')).toBe('https://hsrcng.app/login/?role=admin');
  expect((await run('/hi/pricing/?q=Rewari&lang=en')).headers.get('location')).toBe('https://hsrcng.app/pricing/?q=Rewari&lang=hi');
  expect(new URL((await run('/en//example.org')).headers.get('location')!).host).toBe('hsrcng.app');
});
it('prevents shared HTML caching and keeps preview out of search',async()=>{
  for(const path of ['/','/pricing/','/stations/']){
    const res=await run(path);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(res.headers.has('X-Robots-Tag')).toBe(false);
    expect((await run(path,'https://hsr.workers.dev')).headers.get('X-Robots-Tag')).toContain('noindex');
  }
  expect((await run('/_astro/chunk.js')).headers.get('Cache-Control')).toContain('immutable');
});
it('never publishes draft or test stations in the production sitemap',async()=>{
  const DB=createMockD1();
  try {
    await DB.exec("INSERT INTO stations(id,name,district,city_or_hub,address_line,onboarding_status) VALUES ('e2e-hidden','E2E Hidden','Rewari','Rewari','Workshop','PARTNER_ACTIVE'),('public-example','Public','Rewari','Rewari','Workshop','PARTNER_ACTIVE')");
    const body=await (await sitemap({url:new URL('https://hsrcng.app/sitemap.xml?includeTest=1'),locals:{runtime:{env:{DB,E2E_TEST_MODE:'1',TEST_MODE:'1'}}}} as any)).text();
    expect(body).toContain('/stations/public-example/');
    expect(body).not.toMatch(/e2e-hidden|hsr-primary/);
  } finally {DB.close();}
});
it('preserves Hindi selection and query strings for stations and www',async()=>{
  expect((await run('/hi/stations/?vehicle=BUS')).headers.get('location')).toBe('https://hsrcng.app/stations/?vehicle=BUS&lang=hi');
  expect((await run('/pricing/?lang=hi','https://www.hsrcng.app')).headers.get('location')).toBe('https://hsrcng.app/pricing/?lang=hi');
});
