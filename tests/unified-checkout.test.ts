import { expect, it } from 'vitest';
import { checkoutPrice, mapEmbed, stationRank, formatDeduplicatedAddress } from '../src/lib/stations-shared';

it('charges each cylinder using the exact unit rate, with a separate base breakdown', () => {
  for (const count of [1, 2, 6, 12]) {
    expect(checkoutPrice({ exactTotalInr: 2950, baseInr: 2500, gstMode: 'EXCL_GST' }, count).total).toBe(
      count * 2950,
    );
  }
  expect(checkoutPrice({ exactTotalInr: 2950, baseInr: 2500, gstMode: 'EXCL_GST' }, 2).label).toBe(
    '₹5,900 (₹5,000+GST)',
  );
  expect(checkoutPrice({ exactTotalInr: 2200, baseInr: 2200, gstMode: 'INCL_GST' }, 1).label).toBe('₹2,200');
  expect(checkoutPrice(null, 3).total).toBeNull();
});

it('accepts only embedded Google maps and cleans public addresses', () => {
  expect(mapEmbed('https://www.google.com/maps/embed?pb=!1m18')).toBeTruthy();
  for (const url of [
    'javascript:alert(1)',
    'https://www.google.com.evil/maps/embed?pb=x',
    'https://www.google.com/maps/embed?pb=',
  ])
    expect(mapEmbed(url)).toBeNull();
  expect(
    formatDeduplicatedAddress(
      'Khewat 123, Kila 4, Kapriwas, Rewari, Haryana 123106, Rewari',
      'Rewari',
      'Haryana',
      '123106',
    ),
  ).toBe('Kapriwas, Rewari, Haryana 123106');
  expect(['Delhi', 'Gurugram', 'Dharuhera', 'Rewari'].sort((a, b) => stationRank(a) - stationRank(b))).toEqual([
    'Rewari',
    'Dharuhera',
    'Gurugram',
    'Delhi',
  ]);
});
