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
  const [large,setLarge] = React.useState(value > ASSISTED_MAX);
  const desk = value > ASSISTED_MAX || (large && value === 0);
  return (
    <div className="cylinder-picker">
      <label>
        {hi ? 'सिलेंडर' : 'Cylinders'}
        <select
          value={onlineCount(value) ? value : 'more'}
          onChange={(e) => { setLarge(false); onChange(e.target.value === 'more' ? 0 : Number(e.target.value)); }}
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
          {hi ? 'सही संख्या (9 या अधिक)' : 'Exact count (9 or more)'}
          <select required value={desk ? '13' : value || ''} onChange={(e) => {
            setLarge(e.target.value === '13');
            onChange(Number(e.target.value));
          }}>
            <option value="">{hi ? 'चुनें' : 'Choose'}</option>
            {Array.from({ length: ASSISTED_MAX - ONLINE_MAX }, (_, i) => (
              <option key={i} value={ONLINE_MAX + i + 1}>
                {ONLINE_MAX + i + 1}
              </option>
            ))}
            <option value="13">{hi ? '13 या अधिक' : '13+'}</option>
          </select>
        </label>
      )}
      {desk && <label>{hi ? 'कुल सिलेंडर (13 या अधिक)' : 'Total cylinders (13 or more)'}
        <input type="number" inputMode="numeric" min={13} max={9999} required
          defaultValue={value || ''} onChange={e => onChange(e.target.validity.valid ? e.target.valueAsNumber : 0)} />
      </label>}
    </div>
  );
}
