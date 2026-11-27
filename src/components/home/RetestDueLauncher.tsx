import React, { useState, useEffect } from 'react';
import { Calendar } from 'lucide-react';
import RetestDueModal from './RetestDueModal';
import type { Locale } from '../../lib/constants';

interface RetestDueLauncherProps {
  locale: Locale;
  className?: string;
  style?: React.CSSProperties;
  buttonText?: string;
  bookUrl?: string;
  initialFlatAdvancePaise?: number | null;
}

export default function RetestDueLauncher({
  locale,
  className,
  style,
  buttonText,
  bookUrl = '#booking-section',
  initialFlatAdvancePaise,
}: RetestDueLauncherProps) {
  const [isOpen, setIsOpen] = useState(false);
  const hindi = locale === 'hi';
  const defaultText = buttonText || (hindi ? '3-वर्षीय रीटेस्ट तारीख जाँचें' : 'Check 3-Year Retest Due Date');

  useEffect(() => {
    // If URL has ?action=check-due-date, auto open modal
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('action') === 'check-due-date') {
        setIsOpen(true);
      }
    }
  }, []);

  return (
    <>
      <button
        type="button"
        id="check-due-date-btn"
        onClick={() => setIsOpen(true)}
        className={className || 'btn btn-outline'}
        style={style}
      >
        <Calendar size={17} strokeWidth={2} aria-hidden="true" />
        <span>{defaultText}</span>
      </button>

      <RetestDueModal
        locale={locale}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        bookUrl={bookUrl}
        initialFlatAdvancePaise={initialFlatAdvancePaise}
      />
    </>
  );
}
