export interface WeeklyQuota {
  dayOfWeek: number;
  slotCode: string;
  slotStartTime: string;
  slotEndTime: string;
  vehicleClass: string;
  maxVehicles: number;
  maxCylinders: number;
  isEnabled: boolean | number;
}

export function quotaProblem(
  existing: WeeklyQuota[],
  changes: WeeklyQuota[],
): string | null {
  const key = (q: WeeklyQuota) => q.dayOfWeek + ':' + q.slotCode;
  const merged = new Map(existing.map((q) => [key(q), q]));
  const seen = new Set<string>();
  for (const q of changes) {
    if (seen.has(key(q)) || q.slotCode === '__ALL__')
      return 'Duplicate or reserved slot ID';
    seen.add(key(q));
    const time = /^(?:0[6-9]|1[0-7]):[0-5]\d$/;
    if (
      !time.test(q.slotStartTime) ||
      (!time.test(q.slotEndTime) && q.slotEndTime !== '18:00') ||
      q.slotStartTime >= q.slotEndTime
    )
      return 'Choose a time window within 06:00–18:00 IST';
    const old = merged.get(key(q));
    const legacyWindow =
      old &&
      old.slotStartTime === q.slotStartTime &&
      old.slotEndTime === q.slotEndTime;
    if (
      !legacyWindow &&
      (!q.slotStartTime.endsWith(':00') ||
        Number(q.slotEndTime.slice(0, 2)) <=
          Number(q.slotStartTime.slice(0, 2)))
    )
      return 'Provide at least one full reporting hour';
    if (q.isEnabled && (!q.maxVehicles || !q.maxCylinders))
      return 'Enabled slots need vehicle and cylinder quotas';
    if (
      /^HR_\d{4}$/.test(q.slotCode) &&
      (q.slotCode !== 'HR_' + q.slotStartTime.replace(':', '') ||
        q.slotStartTime.slice(3) !== '00' ||
        q.slotEndTime !==
          String(Number(q.slotStartTime.slice(0, 2)) + 1).padStart(2, '0') +
            ':00')
    )
      return 'Hourly slot ID must match its full hour';
    merged.set(key(q), q);
  }
  for (const q of changes) {
    if (!q.isEnabled) continue;
    for (const other of merged.values()) {
      if (!other.isEnabled || other === q || other.dayOfWeek !== q.dayOfWeek)
        continue;
      if (
        q.vehicleClass !== 'ANY' &&
        other.vehicleClass !== 'ANY' &&
        q.vehicleClass !== other.vehicleClass
      )
        continue;
      if (
        q.slotStartTime < other.slotEndTime &&
        other.slotStartTime < q.slotEndTime
      )
        return 'Overlapping slots for the same vehicle class';
    }
  }
  return null;
}

interface Limits {
  override_max_vehicles?: number | null;
  override_max_cylinders?: number | null;
  is_closed?: number;
}
export function effectiveLimits(
  q: { max_vehicles: number; max_cylinders: number },
  slot?: Limits,
  day?: Limits,
) {
  const closed = !!(Number(day?.is_closed) || Number(slot?.is_closed));
  return {
    maxVehicles: closed
      ? 0
      : Number(
          slot?.override_max_vehicles ??
            day?.override_max_vehicles ??
            q.max_vehicles,
        ),
    maxCylinders: closed
      ? 0
      : Number(
          slot?.override_max_cylinders ??
            day?.override_max_cylinders ??
            q.max_cylinders,
        ),
    closed,
  };
}

export function supportsQuotaClass(
  station: { supports_cars: number; supports_heavy_trucks_buses: number },
  quotaClass: string,
) {
  return (
    ((quotaClass === 'ANY' || quotaClass === 'CAR') && station.supports_cars === 1) ||
    ((quotaClass === 'ANY' || quotaClass === 'TRUCK_BUS') && station.supports_heavy_trucks_buses === 1)
  );
}
