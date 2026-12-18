import { expect, type Page } from '@playwright/test';

export function checkout(page: Page) {
  const form = page.locator('.hsr-checkout');
  const vehicle = form.locator('fieldset').first();
  return {
    form,
    count: vehicle.locator('.cylinder-picker select').first(),
    registration: vehicle.locator('input'),
    truck: vehicle.getByRole('button', { name: 'Truck', exact: true }),
    owner: form.locator('input[autocomplete="name"]'),
    mobile: form.locator('input[autocomplete="tel-national"]'),
    station: form.locator('fieldset').last().locator('select'),
    date: form.locator('.when input'),
    time: form.locator('.when select'),
    consent: form.locator('#booking-terms-checkbox'),
    submit: form.locator('button.confirm'),
    seller: form.locator('.seller-details'),
    fee: form.locator('.totals strong').first(),
    price: form.locator('.totals strong').last(),
  };
}

export async function assertFourSteps(page: Page) {
  const { form, consent } = checkout(page);
  await expect(form).toBeVisible();
  await expect(page.locator('astro-island[ssr] .hsr-checkout')).toHaveCount(0);
  await expect(form.locator('legend')).toHaveText([
    '1 · Vehicle & Cylinders', '2 · Contact Details',
    '3 · Date & Time', '4 · Choose Testing Station & Confirm',
  ]);
  await expect(form.locator('input[type=email]')).toHaveCount(0);
  const { station, time } = checkout(page);
  if (await station.inputValue() === '') {
    await expect(consent).toHaveCount(0);
    await expect(time).toBeDisabled();
    await expect(form.getByRole('status')).toContainText('Please choose a testing station');
    return;
  }
  await expect(consent).not.toBeChecked();
  await expect(consent).toHaveAttribute('required', '');
}

export async function assertFleet(page: Page) {
  const { form, count, submit } = checkout(page);
  await expect(count.locator('option')).toHaveCount(9);
  for (let n = 1; n <= 8; n++) {
    await count.selectOption(String(n));
    await expect(submit).toBeVisible();
  }
  await count.selectOption('more');
  const exact=form.getByLabel('Exact count',{exact:false});
  await expect(exact).toHaveValue('');
  for (let n=9;n<=12;n++) {
    await exact.selectOption(String(n));
    await expect(submit).toHaveCount(0);
    await expect(form.getByRole('link', { name: /Call HSR Desk/ })).toHaveAttribute('href', /^tel:\+?\d+/);
  }
  await count.selectOption('1');
  await expect(submit).toBeVisible();
}

export async function selectTruck(page: Page) {
  const { truck, count } = checkout(page);
  await truck.click();
  await expect(truck).toHaveAttribute('aria-pressed', 'true');
  await expect(count).toHaveValue('4');
}

export async function chooseTime(page: Page, day: string, truck = false) {
  const { date, time, submit } = checkout(page);
  await date.fill(day);
  await time.selectOption(truck ? '12:00 PM' : '09:00 AM');
  await expect(submit).toBeEnabled({ timeout: 10_000 });
}

export async function fillOwner(page: Page, plate: string, name: string, phone: string) {
  const { registration, owner, mobile, consent } = checkout(page);
  await registration.fill(plate);
  await owner.fill(name);
  await mobile.fill(phone);
  await consent.check();
}
