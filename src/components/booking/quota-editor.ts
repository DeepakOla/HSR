import { REPORTING_HOURS } from '../../lib/reporting-slots';
import type { WeeklyQuota } from '../../lib/station-quotas';

export function mountQuotaEditor(root: HTMLElement, existing: WeeklyQuota[]) {
  const dirty = new Set<WeeklyQuota>();
  const rows = existing.map((row) => ({
    ...row,
    isEnabled: Boolean(row.isEnabled),
  }));
  const days = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
  ];
  const controls = new Map<string, (from: WeeklyQuota) => void>();
  root.replaceChildren();
  for (const day of [1, 2, 3, 4, 5, 6, 0]) {
    const group = document.createElement('details');
    const summary = document.createElement('summary');
    group.appendChild(summary);
    const slots = rows.filter((q) => q.dayOfWeek === day);
    for (const h of REPORTING_HOURS) {
      if (!slots.some((q) => q.slotCode === h.code))
        slots.push({
          dayOfWeek: day,
          slotCode: h.code,
          slotStartTime: h.start24,
          slotEndTime: h.end24,
          vehicleClass: 'CAR',
          maxVehicles: 1,
          maxCylinders: 6,
          isEnabled: false,
        });
    }
    if (day >= 1 && day <= 5) {
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = 'Apply enabled hourly slots to all weekdays…';
      copy.addEventListener('click', () => {
        const active = slots.filter(
          (q) =>
            q.isEnabled && REPORTING_HOURS.some((h) => h.code === q.slotCode),
        );
        if (!active.length)
          return window.alert('Enable at least one hourly slot first.');
        const preview = active
          .map(
            (q) =>
              q.slotStartTime +
              ' ' +
              q.vehicleClass +
              ' · ' +
              q.maxVehicles +
              ' vehicles / ' +
              q.maxCylinders +
              ' cylinders',
          )
          .join('\n');
        if (
          !window.confirm(
            'Enable or replace these slots on Monday–Friday? Other slots and weekends stay unchanged.\n' +
              preview,
          )
        )
          return;
        for (const q of active) {
          for (let target = 1; target <= 5; target++) {
            if (target !== day) controls.get(target + ':' + q.slotCode)?.(q);
          }
        }
      });
      group.appendChild(copy);
    }
    const update = () => {
      const active = slots.filter((q) => q.isEnabled);
      summary.textContent =
        days[day] +
        ' · ' +
        (active.length
          ? active.length +
            ' slots · ' +
            active.reduce((sum, q) => sum + q.maxCylinders, 0) +
            ' cylinders'
          : 'Closed');
    };
    slots.sort((a, b) => a.slotStartTime.localeCompare(b.slotStartTime));
    for (const q of slots) {
      const line = document.createElement('div');
      line.className = 'quota-line';
      // Only static markup is parsed. Existing station values are assigned via DOM properties.
      line.innerHTML =
        '<label><input type="checkbox"> <span></span></label><select aria-label="Vehicle class"><option value="CAR">Car</option><option value="TRUCK_BUS">Truck / bus</option><option value="ANY">All</option></select><label>Vehicles <input type="number" min="1" max="100" required></label><label>Cylinders <input type="number" min="1" max="500" required></label>';
      const [enabled, vehicles, cylinders] = Array.from(
        line.querySelectorAll('input'),
      );
      const scope = line.querySelector('select')!;
      line.querySelector('span')!.textContent =
        q.slotStartTime + '–' + q.slotEndTime;
      enabled.checked = q.isEnabled;
      vehicles.value = String(q.maxVehicles);
      cylinders.value = String(q.maxCylinders);
      scope.value = q.vehicleClass;
      const sync = () => {
        scope.disabled =
          vehicles.disabled =
          cylinders.disabled =
            !enabled.checked;
        q.isEnabled = enabled.checked;
        q.vehicleClass = scope.value;
        q.maxVehicles = Number(vehicles.value);
        q.maxCylinders = Number(cylinders.value);
        update();
      };
      sync();
      controls.set(day + ':' + q.slotCode, (from) => {
        enabled.checked = true;
        scope.value = from.vehicleClass;
        vehicles.value = String(from.maxVehicles);
        cylinders.value = String(from.maxCylinders);
        sync();
        dirty.add(q);
      });
      line.addEventListener('input', () => {
        sync();
        if (!q.isEnabled && !rows.includes(q)) dirty.delete(q);
        else dirty.add(q);
      });
      line.addEventListener(
        'invalid',
        () => {
          group.open = true;
        },
        true,
      );
      group.appendChild(line);
    }
    root.appendChild(group);
  }
  return () => Array.from(dirty);
}
