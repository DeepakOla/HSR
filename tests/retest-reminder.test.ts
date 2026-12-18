import { expect, it } from 'vitest';
import { retestReminder } from '../src/lib/retest-reminder';

it('exports only the due date and local reminder without customer identifiers', () => {
  const text = decodeURIComponent(retestReminder('2028-02-29', new Date('2027-12-30T14:12Z'))!);
  expect(text).toContain('DTSTAMP:20271230T141200Z\r\nDTSTART;VALUE=DATE:20280229');
  expect(text).toContain('TRIGGER:-P30D');
  expect(text).not.toMatch(/ATTENDEE|LOCATION|ORGANIZER|https:/);
});

it.each(['2027-02-29', '2027-01-31\r\nATTENDEE:x', '', '2027-15-01'])('rejects invalid calendar input %s', (value) => {
  expect(retestReminder(value)).toBeUndefined();
});
