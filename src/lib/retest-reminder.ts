export function retestReminder(day: string, now = new Date()): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const date = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return;
  const compact = day.replaceAll('-', '');
  const calendar = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HSR//Retest//EN',
    'BEGIN:VEVENT',
    'UID:retest-' + compact + '@hsrcng.app',
    'DTSTAMP:' + now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''),
    'DTSTART;VALUE=DATE:' + compact,
    'SUMMARY:CNG cylinder retest due',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-P30D',
    'DESCRIPTION:Arrange CNG cylinder retest',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(calendar);
}
