import React, { useEffect, useId, useRef, useState } from 'react';
import { normalizeIndianMobileDigits } from '../../lib/crm-refs';

export default function MobileField({
  hi,
  value,
  onChange,
  required = false,
}: {
  hi: boolean;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState(false);
  const digitsValid = /^[6-9]\d{9}$/.test(normalizeIndianMobileDigits(value));
  const invalid = touched && (required || !!value) && !digitsValid;
  const errorMessage = hi
    ? '6–9 से शुरू होने वाले 10 अंक डालें।'
    : 'Enter 10 digits starting with 6–9.';

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (value && !digitsValid) {
      el.setCustomValidity(errorMessage);
    } else {
      el.setCustomValidity('');
    }
  }, [value, digitsValid, errorMessage]);

  return (
    <>
      <span className="hsr-mobile-field-row" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="hsr-mobile-prefix" style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
          +91
        </span>
        <input
          ref={inputRef}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          required={required}
          style={{ minWidth: 0, flex: 1, fontSize: 16 }}
          placeholder="98765 43210"
          value={value}
          aria-invalid={invalid}
          aria-describedby={id}
          onBlur={() => {
            setTouched(true);
            const digits = normalizeIndianMobileDigits(value);
            if (digits) onChange(digits);
          }}
          onChange={(e) => onChange(e.target.value)}
        />
      </span>
      <small id={id} aria-live="polite" style={{ display: 'block', marginTop: 4, color: invalid ? 'var(--hsr-status-red-fg, #991b1b)' : 'var(--text-muted)' }}>
        {invalid
          ? errorMessage
          : hi
            ? '10 अंक डालें। +91 या 0 के साथ भी पेस्ट कर सकते हैं।'
            : 'Enter 10 digits. Pasting +91 or a leading 0 also works.'}
      </small>
    </>
  );
}
