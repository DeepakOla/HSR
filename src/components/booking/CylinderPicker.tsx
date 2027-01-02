import React from 'react';
import { ONLINE_MAX, ASSISTED_MAX, onlineCount } from '../../lib/booking-policy';
export function CylinderPicker({
  value,
  onChange,
  hi,
}: {
  value: number;
  onChange: (n: number) => void;
  hi: boolean;
}) {
  return (
    <div className="cylinder-picker">
      <label>
        {hi ? 'सिलेंडर' : 'Cylinders'}
        <select
          value={onlineCount(value) ? value : 'more'}
          onChange={(e) => onChange(e.target.value === 'more' ? 0 : Number(e.target.value))}
        >
          {Array.from({ length: ONLINE_MAX }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              {i + 1}
            </option>
          ))}
          <option value="more">{hi ? '9–12 सहायता · 13+ एचएसआर डेस्क' : '9–12 assisted · 13+ HSR Desk'}</option>
        </select>
      </label>
      {!onlineCount(value) && (
        <label>
          {hi ? 'सही संख्या (9–12)' : 'Exact count (9–12)'}
          <select required value={value || ''} onChange={(e) => onChange(Number(e.target.value))}>
            <option value="">{hi ? 'चुनें' : 'Choose'}</option>
            {Array.from({ length: ASSISTED_MAX - ONLINE_MAX }, (_, i) => (
              <option key={i} value={ONLINE_MAX + i + 1}>
                {ONLINE_MAX + i + 1}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
