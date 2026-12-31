import { test, expect } from '@playwright/test';
import { todayInIndia } from '../../src/lib/expiry';
import { checkout } from './helpers/checkout';

const axn = 'axn-motors-garhi-alawalpur-dharuhera';
test('AXN weekend recovery checks real reporting hours and offers desk help', async ({page}) => {
  const day = new Date(todayInIndia()+'T00:00:00Z');
  day.setUTCDate(day.getUTCDate()+7-day.getUTCDay());
  const sunday = day.toISOString().slice(0,10);
  day.setUTCDate(day.getUTCDate()+1);
  const monday = day.toISOString().slice(0,10);
  await page.goto('/book/'+axn+'/?vehicle=CAR&cylinders=1');
  const c=checkout(page);
  await expect(page.locator('astro-island[ssr] .hsr-checkout')).toHaveCount(0);
  await c.date.fill(sunday);
  await expect(c.time).toBeDisabled();
  await expect(c.form.getByText('Call HSR Desk for help')).toBeVisible();
  await c.form.getByText('Find next available date').click();
  await expect(c.date).toHaveValue(monday);
  await expect(c.time.locator('option:not([value=""])')).toHaveCount(7);
});
test('Hindi station directory, closure and supported tariff evidence',async ({page})=>{
  await page.setViewportSize({width:360,height:800});
  await page.goto('/hi/stations/?vehicle=CAR&cylinders=2');
  await expect(page.locator('html')).toHaveAttribute('lang','hi');
  await expect(page.getByRole('heading',{level:1})).toContainText('जाँच');
  await page.goto('/pricing/?lang=hi');
  await expect(page.locator('[data-station-id^="sai-cylinder"]')).toContainText('अस्थायी बंद');
  expect(await page.locator('[data-station-id^="sai-cylinder"] .rate-val').allTextContents()).toEqual(['दर पूछें','सेवा नहीं है','सेवा नहीं है']);
  for (const [prefix,rate] of [['axn-motors','2,950'],['new-tech-fuels-rathiwas','2,500']]) {
    await expect(page.locator('[data-station-id^="'+prefix+'"] [data-col-veh="CAR"]')).toContainText(rate);
  }
  await page.goto('/stations/sai-cylinder-testing-station-jakhoda-bahadurgarh/');
  await expect(page.locator('#reviews')).toHaveCount(0);
  await expect(page.locator('#station-review-form')).toBeHidden();
  await page.locator('.rate-visit-box summary').click();
  await expect(page.locator('#station-review-form')).toBeVisible();
  await expect(page.getByText('Contact the centre to confirm testing hours before travelling.')).toBeVisible();
  await expect(page.locator('meta[name="description"]')).not.toHaveAttribute('content',/customer reviews/i);
});

test('failed record lookup never submits a lead or fabricates a voucher',async({page})=>{
  let posts=0;
  await page.route('**/api/public/due-date-lookup/**',route=>route.fulfill({status:503,json:{error:'Unavailable'}}));
  await page.route('**/api/public/due-date-assistance/**',route=>{posts++;return route.abort();});
  await page.goto('/cng/cylinder-test/?action=check-due-date');
  await page.getByRole('button',{name:'Help me find it',exact:true}).click();
  const rc=page.getByPlaceholder('e.g. HR26 DK 1234 or DL01 AB 5555');
  await rc.fill('HR26AB0000');
  await page.getByPlaceholder('e.g. 9812345678 or owner@example.com').fill('owner@example.com');
  const submit=page.getByRole('button',{name:'Check records and request help'});
  await submit.click();
  await expect(page.getByText(/Please enter a valid vehicle registration/)).toBeVisible();
  await rc.fill('HR26AB1234');
  await submit.click();
  await expect(page.getByText(/No request was sent/)).toBeVisible();
  await expect(page.getByText(/HSR200-/)).toHaveCount(0);
  expect(posts).toBe(0);
});

test('large Hindi booking links reach the desk with exact station and quantity', async ({ page }) => {
  await page.goto('/book/' + axn + '/?lang=hi&vehicle=BUS&cylinders=13');
  await expect(page).toHaveURL(/\/hi\/contact\/\?/);
  await expect(page.locator('.contact-details')).toContainText('AXN Motors · BUS · 13 सिलेंडर');
  await expect(page.locator('.hsr-checkout')).toHaveCount(0);
});
