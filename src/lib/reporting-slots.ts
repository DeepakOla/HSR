export interface MandatoryReportingHour {
  code: string;
  label: string;
  start24: string;
  end24: string;
  hour24: number;
  windowLabel: string;
}

export const MANDATORY_REPORTING_HOURS: MandatoryReportingHour[] = [
  { code: 'HR_0900', label: '09:00 AM', start24: '09:00', end24: '10:00', hour24: 9, windowLabel: '09:00 AM – 10:00 AM' },
  { code: 'HR_1000', label: '10:00 AM', start24: '10:00', end24: '11:00', hour24: 10, windowLabel: '10:00 AM – 11:00 AM' },
  { code: 'HR_1100', label: '11:00 AM', start24: '11:00', end24: '12:00', hour24: 11, windowLabel: '11:00 AM – 12:00 PM' },
  { code: 'HR_1200', label: '12:00 PM', start24: '12:00', end24: '13:00', hour24: 12, windowLabel: '12:00 PM – 01:00 PM' },
  { code: 'HR_1300', label: '01:00 PM', start24: '13:00', end24: '14:00', hour24: 13, windowLabel: '01:00 PM – 02:00 PM' },
  { code: 'HR_1400', label: '02:00 PM', start24: '14:00', end24: '15:00', hour24: 14, windowLabel: '02:00 PM – 03:00 PM' },
  { code: 'HR_1500', label: '03:00 PM', start24: '15:00', end24: '16:00', hour24: 15, windowLabel: '03:00 PM – 04:00 PM' },
];

export const VALID_REPORTING_TIMES = MANDATORY_REPORTING_HOURS.map((item) => item.label);

const BY_CODE = new Map(MANDATORY_REPORTING_HOURS.map((item) => [item.code, item]));
const BY_HOUR = new Map(MANDATORY_REPORTING_HOURS.map((item) => [item.hour24, item]));

function parseHour24(raw: string): number | null {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;

  const byCode = BY_CODE.get(cleaned);
  if (byCode) return byCode.hour24;

  const amPmMatch = cleaned.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/);
  if (amPmMatch) {
    const h = Number(amPmMatch[1]);
    const mins = Number(amPmMatch[2] || '0');
    if (mins !== 0 || h < 1 || h > 12) return null;
    const meridiem = amPmMatch[3];
    if (meridiem === 'AM') return h === 12 ? 0 : h;
    return h === 12 ? 12 : h + 12;
  }

  const h24Match = cleaned.match(/^(\d{1,2}):(\d{2})$/);
  if (h24Match) {
    const h = Number(h24Match[1]);
    const mins = Number(h24Match[2]);
    if (mins !== 0 || h < 0 || h > 23) return null;
    return h;
  }

  return null;
}

export function normalizeReportingSlotTime(input?: string | null): string | null {
  if (!input || !input.trim()) return null;
  const hour24 = parseHour24(input);
  if (hour24 === null) return null;
  return BY_HOUR.get(hour24)?.label ?? null;
}

export function deriveDefaultReportingSlotTime(
  slotCode?: string | null,
  slotStartTime?: string | null
): string {
  const codeUpper = String(slotCode || '').trim().toUpperCase();
  if (BY_CODE.has(codeUpper)) {
    return BY_CODE.get(codeUpper)!.label;
  }
  const timeMatch = String(slotStartTime || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (timeMatch) {
    const h = Number(timeMatch[1]);
    if (h <= 9) return '09:00 AM';
    if (h >= 15) return '03:00 PM';
    return BY_HOUR.get(h)?.label ?? '09:00 AM';
  }
  if (codeUpper.includes('1100')) return '11:00 AM';
  if (codeUpper.includes('1400')) return '02:00 PM';
  if (codeUpper.includes('1200')) return '12:00 PM';
  if (codeUpper.includes('1300')) return '01:00 PM';
  if (codeUpper.includes('1500')) return '03:00 PM';
  if (codeUpper.includes('1000')) return '10:00 AM';
  return '09:00 AM';
}

function parseMinutes(hhmm?: string | null): number | null {
  const match = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function getAllowedReportingHoursForQuota(
  slotStartTime?: string | null,
  slotEndTime?: string | null,
  slotCode?: string | null
): string[] {
  const codeUpper = String(slotCode || '').trim().toUpperCase();
  const exactCode = BY_CODE.get(codeUpper);
  if (exactCode) return [exactCode.label];

  const startMin = parseMinutes(slotStartTime);
  const endMin = parseMinutes(slotEndTime);
  if (startMin === null) {
    return [deriveDefaultReportingSlotTime(slotCode, slotStartTime)];
  }

  const effectiveEndMin = endMin != null && endMin > startMin ? endMin : startMin + 60;
  const matches = MANDATORY_REPORTING_HOURS.filter((item) => {
    const hourMin = item.hour24 * 60;
    return hourMin >= Math.max(9 * 60, startMin) && hourMin < Math.min(16 * 60, effectiveEndMin);
  }).map((item) => item.label);

  if (matches.length > 0) return matches;
  return [deriveDefaultReportingSlotTime(slotCode, slotStartTime)];
}

export function formatArrivalNote(slotTime: string, hindi = false): string {
  const cleanSlot = normalizeReportingSlotTime(slotTime) || deriveDefaultReportingSlotTime(null, slotTime);
  if (hindi) {
    return `${cleanSlot} par pahunchein (45-min grace; late hone par 3:30 PM se pehle daylight line mein number aayega).`;
  }
  return `Report at ${cleanSlot} (45-min grace; late arrivals join the daylight queue before 3:30 PM).`;
}

export interface HourlyQuotaSeedRow {
  dayOfWeek: number;
  slotCode: string;
  slotLabel: string;
  slotStartTime: string;
  slotEndTime: string;
  vehicleScope: 'CAR_ONLY' | 'ALL_VEHICLES' | 'TRUCK_BUS';
  maxVehicles: number;
  maxCylinders: number;
}

export function buildHourlyQuotaSeeds(supportsHeavyTrucksBuses: boolean): HourlyQuotaSeedRow[] {
  const rows: HourlyQuotaSeedRow[] = [];
  for (let dayOfWeek = 1; dayOfWeek <= 5; dayOfWeek += 1) {
    for (const hr of MANDATORY_REPORTING_HOURS) {
      rows.push({
        dayOfWeek,
        slotCode: hr.code,
        slotLabel: `${hr.label} Arrival Slot`,
        slotStartTime: hr.start24,
        slotEndTime: hr.end24,
        vehicleScope: supportsHeavyTrucksBuses ? 'ALL_VEHICLES' : 'CAR_ONLY',
        maxVehicles: 1,
        maxCylinders: supportsHeavyTrucksBuses ? 12 : 6,
      });
    }
  }
  return rows;
}
