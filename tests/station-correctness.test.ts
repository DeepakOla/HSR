import { expect, it } from 'vitest';
import { locationKey, districts } from '../src/lib/station-location';
import { checkoutTerms } from '../src/components/booking/checkout-terms';
import {
  resolveAdminWorkspace,
  getSidebarNavForRole,
} from '../src/lib/admin-workspaces';

it('matches bilingual location aliases without merging districts', () => {
  for (const alias of ['Gurgaon', 'gurgoan', 'गुरुग्राम', 'गुड़गांव'])
    expect(locationKey(alias)).toBe('gurugram');
  expect(districts.Delhi).not.toContain('Rewari');
  expect(districts.Haryana).toContain('Rewari');
});

it('requires a known paid refund policy and honors station precedence', () => {
  const data = { slots: [], platform: { feeRefundPolicy: null } };
  expect(checkoutTerms(100, null, data, false)).toBeNull();
  expect(checkoutTerms(0, null, data, false)).toBe('');
  expect(checkoutTerms(100, 'NON_REFUNDABLE_NO_SHOW', data, false)).toContain(
    'non-refundable',
  );
});

it('limits internal enquiries navigation to permitted routes', () => {
  const workspace = resolveAdminWorkspace(
    '/admin/enquiries/',
    '',
    'RECEPTIONIST',
  );
  expect(
    getSidebarNavForRole(workspace, 'RECEPTIONIST').map((item) => item.key),
  ).toEqual(['reception', 'payments', 'enquiries', 'fleet-intake']);
});
