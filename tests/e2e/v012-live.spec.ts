import { expect, test } from '@playwright/test';
import { checkout } from './helpers/checkout';
import { openLocalD1 } from './helpers/marketplace-e2e';
import { todayInIndia } from '../../src/lib/expiry';

const id = 'axn-motors-garhi-alawalpur-dharuhera';
const url = '/book/'+id+'/';
test('v012 AXN Sunday recovery and actual Monday to Wednesday selections',async({page})=>{
  const day=new Date(todayInIndia()+'T00:00:00Z');
  day.setUTCDate(day.getUTCDate()+(7-day.getUTCDay())%7);
  await page.goto(url);
  const c=checkout(page);
  await expect(page.locator('astro-island[ssr] .hsr-checkout')).toHaveCount(0);
  await c.date.fill(day.toISOString().slice(0,10));
  await c.form.getByText('Find next available date').click();
  for(let i=0;i<3;i++){
    day.setUTCDate(day.getUTCDate()+1);
    const date=day.toISOString().slice(0,10);
    if(i) await c.date.fill(date);
    await expect(c.date).toHaveValue(date);
    await expect(c.time).toBeEnabled();
    await expect(c.time.locator('option:enabled:not([value=""])')).toHaveCount(7);
    await c.time.selectOption('09:00 AM');
    await expect(c.consent).toBeEnabled();
    await c.time.selectOption('03:00 PM');
    await expect(c.time).toHaveValue('03:00 PM');
  }
});
test('v012 disabled and absent platform settings never offer a time',async({page})=>{
  const db=openLocalD1();
  try{
    db.exec('CREATE TEMP TABLE original12 AS SELECT * FROM platform_settings WHERE id=1');
    await page.goto(url);
    const c=checkout(page);
    await expect(c.time).toBeEnabled();
    for(const sql of ['UPDATE platform_settings SET booking_enabled=0 WHERE id=1','DELETE FROM platform_settings WHERE id=1']){
      db.exec(sql);
      await page.goto(url);
      await expect(page.getByText('Online booking is currently unavailable.')).toBeVisible();
      await expect(page.getByRole('link',{name:'Contact HSR Desk'}).first()).toBeVisible();
      const res=await page.request.get('/api/booking/reserve-slot/?stationId='+id+'&date='+todayInIndia()+'&vehicleClass=CAR&cylinderCount=1');
      expect((await res.json()).data).toMatchObject({platform:{bookingEnabled:false},slots:[]});
    }
  } finally {
    db.exec('DELETE FROM platform_settings WHERE id=1; INSERT INTO platform_settings SELECT * FROM original12');
    db.close();
  }
});
for(const hi of [false,true])test('v012 exact assisted and desk counts '+(hi?'HI':'EN'),async({page})=>{
  await page.goto(url+'?vehicle=TRUCK'+(hi?'&lang=hi':''));
  const c=checkout(page);
  await expect(page.locator('astro-island[ssr] .hsr-checkout')).toHaveCount(0);
  await c.count.selectOption('more');
  const exact=c.form.locator('.cylinder-picker select').nth(1);
  for(const n of [9,13,27]){
    if(n===27) await c.form.locator('.cylinder-picker input').fill('27');
    else await exact.selectOption(String(n));
    await expect(c.submit).toHaveCount(0);
    await expect(c.form.locator('a[href^="tel:"]')).toBeVisible();
    const links=c.form.locator('a[href^="https://wa.me/"]');
    await expect(links).toHaveCount(2);
    const msg=new URL((await links.last().getAttribute('href'))!).searchParams.get('text')!;
    expect(msg).toContain('AXN Motors');
    expect(msg).toContain(hi?'ट्रक':'Truck');
    expect(msg).toContain(n+(hi?' सिलेंडर':' cylinders'));
    expect(msg).toContain(hi?'कॉल करें':'call me back');
  }
});
test('v012 public renewal and D1 licence parity',async({page})=>{
  for(const path of ['/','/stations/','/pricing/','/cng/cylinder-test/','/hi/','/cng-hydrotesting/rewari/']){
    await page.goto(path);
    for(const name of ['ganika','sugam']){
      const row=path.includes('hydrotesting') ? page.locator('article.card').filter({has:page.locator('a[href*="/stations/'+name+'"]')}) : page.locator('[data-station-id^="'+name+'"]').first();
      await expect(row).toContainText(/Verify renewal|नवीनीकरण/);
      await expect(row).not.toContainText(/₹\s*(2,?000|1,?888)/);
    }
  }
  for(const path of ['/pricing/','/stations/new-tech-fuels-rathiwas-manesar/','/cng-hydrotesting/gurugram/']){
    await page.goto(path);
    const where=path.includes('pricing')?page.locator('tr[data-station-id^="new-tech-fuels-rathiwas"]'):path.includes('hydrotesting')?page.locator('article.card').filter({hasText:'GCT/42'}):page.locator('main');
    await expect(where).toContainText('GCT/42');
    await expect(where).toContainText(/Sep(t)? 2028|2028-09-30/);
  }
});
