export interface MandatoryReportingHour {
  code: string;
  label: string;
  start24: string;
  end24: string;
  hour24: number;
  windowLabel: string;
}

function hourLabel(h: number) {
  return String(h % 12 || 12).padStart(2, '0') + ':00 ' + (h < 12 ? 'AM' : 'PM');
}

export const REPORTING_HOURS: MandatoryReportingHour[] = Array.from({ length: 12 }, (_, i) => {
  const hour24 = i + 6;
  const start24 = String(hour24).padStart(2, '0') + ':00';
  const end24 = String(hour24 + 1).padStart(2, '0') + ':00';
  const label = hourLabel(hour24);
  return { code: 'HR_' + start24.replace(':', ''), label, start24, end24, hour24,
    windowLabel: label + ' – ' + hourLabel(hour24 + 1) };
});

export const VALID_REPORTING_TIMES = REPORTING_HOURS.map((item) => item.label);

const BY_CODE = new Map(REPORTING_HOURS.map((item) => [item.code, item]));
const BY_HOUR = new Map(REPORTING_HOURS.map((item) => [item.hour24, item]));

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
  if (exactCode && !slotStartTime) return [exactCode.label];

  const startMin = parseMinutes(slotStartTime);
  const endMin = parseMinutes(slotEndTime);
  if (startMin === null) {
    return [deriveDefaultReportingSlotTime(slotCode, slotStartTime)];
  }

  const effectiveEndMin = endMin ?? startMin + 60;
  if (effectiveEndMin <= startMin) return [];
  const matches = REPORTING_HOURS.filter((item) => {
    const hourMin = item.hour24 * 60;
    return (!exactCode || item.code === exactCode.code) && hourMin >= startMin && hourMin < effectiveEndMin;
  }).map((item) => item.label);

  return matches;
}

export function formatArrivalNote(slotTime: string, hindi = false): string {
  const cleanSlot = normalizeReportingSlotTime(slotTime) || deriveDefaultReportingSlotTime(null, slotTime);
  if (hindi) {
    return `${cleanSlot} पर पहुँचें। 45 मिनट की छूट है। इसके बाद सेवा स्टेशन के कार्य समय पर निर्भर करेगी।`;
  }
  return `Report at ${cleanSlot} (45-min grace; late arrivals depend on station hours).`;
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
    for (const hr of REPORTING_HOURS.filter(h => h.hour24 >= 9 && h.hour24 <= 15)) {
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
