import { it, expect } from 'vitest';
import { bookingContext, onlineCount, exactCount } from '../src/lib/booking-policy';
import { checkoutPrice } from '../src/lib/stations-shared';
it('preserves single vehicle counts and never turns an incomplete or large enquiry into checkout', () => {
  for (const n of [1, 4, 6, 7, 8, 9, 10, 11, 12]) {
    const context = bookingContext(new URLSearchParams('vehicle=TRUCK&cylinders=' + n));
    expect(context).toEqual({ initialVehicleClass: 'TRUCK', initialCylinders: n });
    expect(onlineCount(n)).toBe(n <= 8);
    expect(exactCount(n)).toBe(true);
  }
  for (const raw of ['8+', 'more', '0', '7.5', '13']) {
    expect(bookingContext(new URLSearchParams({ cylinders: raw })).initialCylinders).toBe(0);
  }
  expect(bookingContext(new URLSearchParams('vehicle=TRUCK')).initialCylinders).toBe(4);
});
it('never adds tax to a confirmed inclusive tariff', () => {
  for (const count of [1, 7, 8])
    expect(checkoutPrice({ baseInr: 3000, exactTotalInr: 3000, gstMode: 'INCL_GST' }, count).total).toBe(
      3000 * count,
    );
});
