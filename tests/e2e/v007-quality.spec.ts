import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { OWNER_EMAIL, cleanupMarketplaceFixtures, loginStaff, seedMarketplaceFixtures } from './helpers/marketplace-e2e';

test.beforeAll(() => { seedMarketplaceFixtures(); });
test.afterAll(() => { cleanupMarketplaceFixtures(); });

const checkout = '/book/axn-motors-garhi-alawalpur-dharuhera/?vehicle=TRUCK&cylinders=8';
for (const width of [320,360,390,768,1024,1440]) {
  for (const theme of ['light','dark']) test('Marketplace handoff and serious WCAG checks at ' + width + ' ' + theme, async ({page}) => {
    await page.setViewportSize({width,height:({320:568,360:800,390:844,768:1024,1024:768,1440:900} as Record<number,number>)[width]});
    await page.addInitScript(value => localStorage.setItem('hsr_theme', value), theme);
    for (const path of ['/', '/pricing/', checkout, '/hi/', '/pricing/?lang=hi', checkout+'&lang=hi', '/admin/', '/admin/enquiries/', '/admin/controls/']) {
      if (path === '/admin/') await loginStaff(page, { email: OWNER_EMAIL, role: 'OWNER' });
      const res = await page.goto(path, {waitUntil:'networkidle'});
      expect(res?.ok(),path).toBe(true);
      expect(new URL(page.url()).pathname).toBe(path.split('?')[0]);
      const hi = path === '/hi/' || path.includes('lang=hi');
      await expect(page.locator('html.dark')).toHaveCount(theme === 'dark' ? 1 : 0);
      if (!path.startsWith('/admin')) await expect(page.locator('html')).toHaveAttribute('lang',hi ? /^hi/ : /^en/);
      if (path.startsWith(checkout)) {
        await expect.soft(page.locator('.vehicle-choice [aria-pressed=true]')).toHaveText(hi ? 'ट्रक' : 'Truck',{timeout:3000});
        await expect.soft(page.locator('.hsr-checkout select').first()).toHaveValue('8',{timeout:3000});
      }
      const audit = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
      const failures = audit.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
        .map(v => ({rule:v.id, nodes:v.nodes.map(n=>n.target.join(' '))}));
      expect.soft(failures,path).toEqual([]);
    }
  });
}

test('desk context reaches the public WhatsApp link without sending a message',async ({page})=>{
  await page.goto('/contact/?vehicle=BUS&cylinders=19&station=axn-motors-garhi-alawalpur-dharuhera');
  const link=page.locator('.contact-details .whatsapp-link');
  await expect(link).toBeVisible();
  const target=new URL((await link.getAttribute('href'))!);
  expect(target.origin).toBe('https://wa.me');
  expect(target.searchParams.get('text')).toContain('AXN Motors');
  expect(target.searchParams.get('text')).toContain('Bus (19 cylinders)');
});
