import React, { useEffect, useState, lazy, Suspense } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  HelpCircle,
  MessageSquare,
  Phone,
  RotateCcw,
  Search,
  Tag,
} from 'lucide-react';
import type { Locale } from '../../lib/constants';
import { localeHref } from '../../lib/i18n';
import { DEFAULT_CONTACT_WHATSAPP } from '../../lib/booking-wizard-helpers';

const RetestDueModal = lazy(() => import('./RetestDueModal'));

interface DueDateRecord {
  registration: string;
  lastTestDate: string | null;
  nextDueDate: string;
  daysRemaining: number;
  timeRemainingFormatted: string;
  status: 'VALID' | 'EXPIRING_SOON' | 'OVERDUE';
  statusLabel: string;
  certificateReference?: string | null;
}

interface DueDateCheckerProps {
  locale: Locale;
  bookUrl?: string;
  stationPhone?: string;
  initialFlatAdvancePaise?: number | null;
}

export default function DueDateChecker({ locale, bookUrl = localeHref('/book/', locale), stationPhone, initialFlatAdvancePaise }: DueDateCheckerProps) {
  const hindi = locale === 'hi';
  const [queryInput, setQueryInput] = useState<string>('');
  const [manualDate, setManualDate] = useState<string>('');
  const [manufactureYear, setManufactureYear] = useState<string>('');
  const [showManualDateFallback, setShowManualDateFallback] = useState<boolean>(false);

  const currentYear = new Date().getFullYear();
  const parsedMfgYear = manufactureYear ? parseInt(manufactureYear, 10) : NaN;
  const cylinderAgeYears =
    Number.isFinite(parsedMfgYear) && parsedMfgYear >= 1985 && parsedMfgYear <= currentYear
      ? currentYear - parsedMfgYear
      : null;
  const showMfgLifeWarning = cylinderAgeYears !== null && cylinderAgeYears >= 15;
  const mfgYearOptions = Array.from({ length: 32 }, (_, idx) => currentYear - idx);

  const rawWaDigits = (stationPhone || DEFAULT_CONTACT_WHATSAPP).replace(/\D/g, '');
  const waDigits =
    rawWaDigits.length === 10
      ? `91${rawWaDigits}`
      : rawWaDigits.length >= 11
        ? rawWaDigits
        : '919910055355';
  const waPhotoHref = `https://wa.me/${waDigits}?text=${encodeURIComponent(
    hindi
      ? 'नमस्ते HSR, मुझे अपने CNG सिलेंडर की रीटेस्ट तारीख जाननी है। मैं सिलेंडर प्लेट / RC की फ़ोटो भेज रहा हूँ।'
      : 'Hello HSR, I want to check my CNG cylinder retest due date. Sharing a photo of my cylinder plate / Vehicle RC.'
  )}`;

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [results, setResults] = useState<DueDateRecord[] | null>(null);
  const [notFoundMsg, setNotFoundMsg] = useState<string>('');
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [modalInitialPath, setModalInitialPath] = useState<'assist' | 'calculate'>('assist');

  // Option B: Retest Reminder Notification state
  const [remindersEnabled, setRemindersEnabled] = useState<boolean>(true);
  const [reminderMobile, setReminderMobile] = useState<string>('');
  const [reminderChannel, setReminderChannel] = useState<'WHATSAPP' | 'SMS'>('WHATSAPP');
  const [reminderSubmitting, setReminderSubmitting] = useState<boolean>(false);
  const [reminderStatus, setReminderStatus] = useState<{ [reg: string]: { success?: boolean; message?: string } }>({});

  useEffect(() => {
    fetch('/api/public/config/')
      .then((res) => res.json())
      .then((data: any) => {
        if (data?.data && typeof data.data.enablePublicReminders === 'boolean') {
          setRemindersEnabled(data.data.enablePublicReminders);
        }
      })
      .catch(() => {});
  }, []);

  const handleSetReminder = async (e: React.SyntheticEvent<HTMLFormElement>, reg: string, dueDate: string, lastDate?: string | null) => {
    e.preventDefault();
    const phone = reminderMobile.trim().replace(/\D/g, '');
    if (phone.length !== 10) {
      setReminderStatus((prev) => ({ ...prev, [reg]: { success: false, message: hindi ? 'कृपया 10-अंकों का मान्य मोबाइल नंबर दर्ज करें।' : 'Please enter a valid 10-digit mobile number.' } }));
      return;
    }

    setReminderSubmitting(true);
    try {
      const res = await fetch('/api/public/retest-reminder/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          vehicleRegistration: reg,
          mobile: phone,
          lastTestDate: lastDate || undefined,
          dueDate,
          reminderChannel,
          locale,
        }),
      });
      const data: any = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message || (hindi ? 'रिमाइंडर सेट करने में त्रुटि' : 'Could not schedule reminder'));
      }
      setReminderStatus((prev) => ({ ...prev, [reg]: { success: true, message: data.message || (hindi ? 'रिमाइंडर सफलतापूर्वक दर्ज!' : 'Reminder registered!') } }));
    } catch (err: any) {
      setReminderStatus((prev) => ({ ...prev, [reg]: { success: false, message: err.message } }));
    } finally {
      setReminderSubmitting(false);
    }
  };

  const handleLookup = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    setNotFoundMsg('');
    setResults(null);

    const clean = queryInput.trim();
    if (!clean) {
      setError(hindi ? 'कृपया गाड़ी नंबर (RC Number) या 10 अंकों का मोबाइल नंबर डालें।' : 'Please enter vehicle registration number or 10-digit mobile number.');
      return;
    }

    const digitsOnly = clean.replace(/\D/g, '');
    const isMobile = digitsOnly.length === 10 && !/[a-zA-Z]/.test(clean);

    const queryParams = new URLSearchParams({ locale });
    if (isMobile) {
      queryParams.set('mobile', digitsOnly);
    } else {
      const cleanReg = clean.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleanReg.length < 5) {
        setError(hindi ? 'कृपया सही गाड़ी नंबर (RC) डालें (जैसे HR26AB1234)।' : 'Please enter a valid vehicle registration number (e.g. HR26AB1234).');
        return;
      }
      queryParams.set('regNumber', cleanReg);
      if (manualDate) {
        queryParams.set('lastTestDate', manualDate);
      }
    }

    setLoading(true);
    try {
      const res = await fetch(`/api/public/due-date-lookup/?${queryParams.toString()}`);
      const raw: any = await res.json();
      const data = raw?.data ?? raw;
      if (!res.ok) {
        throw new Error(raw?.error?.message || (hindi ? 'जाँच करने में त्रुटि' : 'Error checking status'));
      }

      if (data.found && Array.isArray(data.records) && data.records.length > 0) {
        setResults(data.records);
        setShowManualDateFallback(false);
      } else {
        setNotFoundMsg(data.message || (hindi ? 'कोई रिकॉर्ड नहीं मिला।' : 'No records found.'));
        setShowManualDateFallback(true);
      }
    } catch (err: any) {
      setError(err.message || (hindi ? 'सर्वर से संपर्क करने में समस्या हुई।' : 'Could not complete lookup. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleManualDateCheck = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!manualDate) {
      setError(hindi ? 'कृपया अंतिम टेस्ट की तारीख चुनें।' : 'Please select the last test date.');
      return;
    }
    setError('');
    setLoading(true);

    try {
      const queryParams = new URLSearchParams({
        locale,
        lastTestDate: manualDate,
      });

      const clean = queryInput.trim();
      const digitsOnly = clean.replace(/\D/g, '');
      const isMobile = digitsOnly.length === 10 && !/[a-zA-Z]/.test(clean);
      if (clean && !isMobile) {
        queryParams.set('regNumber', clean.toUpperCase().replace(/[^A-Z0-9]/g, ''));
      }

      const res = await fetch(`/api/public/due-date-lookup/?${queryParams.toString()}`);
      const raw: any = await res.json();
      const data = raw?.data ?? raw;
      if (!res.ok) {
        throw new Error(raw?.error?.message || (hindi ? 'तारीख गणना में त्रुटि' : 'Date calculation error'));
      }

      if (data.found && Array.isArray(data.records)) {
        setResults(data.records);
        setNotFoundMsg('');
        setShowManualDateFallback(false);
      }
    } catch (err: any) {
      setError(err.message || (hindi ? 'गणना में त्रुटि' : 'Calculation error'));
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setResults(null);
    setNotFoundMsg('');
    setError('');
    setShowManualDateFallback(false);
    setQueryInput('');
    setManualDate('');
    setManufactureYear('');
  };

  const mfgLifeWarningNode = showMfgLifeWarning ? (
    <div className="mfg-life-warning" role="status">
      <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
      <div>
        <strong>
          {hindi
            ? `सिलेंडर आयु सूचना (${cylinderAgeYears} वर्ष पुराना — ${parsedMfgYear})`
            : `Service Life Advisory (${cylinderAgeYears} years old — Mfg ${parsedMfgYear})`}
        </strong>
        <p>
          {hindi
            ? 'सिलेंडर के प्रकार (Type 1–4) और PESO अनुमोदन के अनुसार CNG सिलेंडर की अधिकतम आयु सीमा 15–20 वर्ष होती है। आप अभी भी रीटेस्ट तारीख जाँच सकते हैं या स्लॉट बुक कर सकते हैं — स्टेशन पर इंजीनियर जाँच करेंगे।'
            : 'The maximum CNG cylinder service life is 15–20 years depending on cylinder type and PESO approval. This is an advisory only — you can still check your retest date or book an inspection.'}
        </p>
      </div>
    </div>
  ) : null;

  return (
    <div className="due-date-checker-card">
      {!results ? (
        <div className="checker-compact-box">
          {/* Line 1: Header / Title */}
          <div className="checker-compact-header">
            <div className="checker-title-inline">
              <span className="metric-chip metric-cyan">
                <Search size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{hindi ? 'वैधता जाँच' : 'Retest Due Checker'}</span>
              </span>
              <h3 className="checker-title-compact">
                {hindi ? 'CNG Cylinder Retest Due Date चेक करें' : 'Check CNG Cylinder Retest Due Date'}
              </h3>
            </div>
            <span className="checker-subtext-inline">
              {hindi ? '3 वर्ष वैधानिक वैधता जाँच' : 'Statutory 3-Year Retest Verification'}
            </span>
          </div>

          {/* Line 2: Single unified input row + optional Manufacture Year selector */}
          <form onSubmit={handleLookup} className="checker-compact-form">
            <div className="checker-compact-input-row">
              <div className="checker-input-wrapper">
                <input
                  id="checker-query-input"
                  type="text"
                  required
                  placeholder={
                    hindi
                      ? 'गाड़ी नंबर (RC) या मोबाइल नंबर (Multi-Vehicle)'
                      : 'Vehicle Registration Number or Phone number (Multi-Vehicle)'
                  }
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  className="checker-input-compact font-mono-num"
                  autoComplete="off"
                />
              </div>
              <button type="submit" className="btn btn-primary checker-compact-btn" disabled={loading}>
                {loading ? (hindi ? 'जाँच हो रही है...' : 'Checking...') : (hindi ? 'स्थिति जाँचें' : 'Check Status')}
              </button>
            </div>

            <div className="checker-mfg-row">
              <label htmlFor="checker-mfg-year" className="checker-mfg-label">
                {hindi ? 'सिलेंडर निर्माण वर्ष (वैकल्पिक):' : 'Cylinder Manufacture Year (Optional):'}
              </label>
              <select
                id="checker-mfg-year"
                value={manufactureYear}
                onChange={(e) => setManufactureYear(e.target.value)}
                className="checker-mfg-select font-mono-num"
              >
                <option value="">{hindi ? 'वर्ष चुनें (वैकल्पिक)' : 'Select Year (Optional)'}</option>
                {mfgYearOptions.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
          </form>

          {mfgLifeWarningNode}

          {/* Quick 2-path action chips for vehicle owners who don't know cylinder dates */}
          <div style={{ marginTop: '0.35rem', display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => {
                setModalInitialPath('assist');
                setModalOpen(true);
              }}
              className="btn btn-outline"
              style={{ minHeight: '40px', padding: '0.4rem 0.85rem', fontSize: '0.84rem', borderColor: 'var(--color-action)', color: 'var(--color-action-active)' }}
            >
              <Tag size={15} strokeWidth={2} aria-hidden="true" />
              <span>{hindi ? 'तारीख नहीं पता? सहायता लें व ₹200 वाउचर पाएँ' : "Don't know test date? Get Help & ₹200 Voucher"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setModalInitialPath('calculate');
                setModalOpen(true);
              }}
              className="btn btn-secondary"
              style={{ minHeight: '40px', padding: '0.4rem 0.85rem', fontSize: '0.84rem' }}
            >
              <HelpCircle size={15} strokeWidth={2} aria-hidden="true" />
              <span>{hindi ? 'सिलेंडर प्लेट गाइड' : 'How to Read Cylinder Plate'}</span>
            </button>
          </div>

          {/* Official PESO Portal 3-Step Guide + 1-Tap WhatsApp Photo Check */}
          <div className="peso-portal-box">
            <div className="peso-portal-head">
              <strong>
                {hindi
                  ? 'आधिकारिक PESO पोर्टल पर सर्टिफिकेट जाँचें (या WhatsApp पर फ़ोटो भेजें)'
                  : 'Verify Official Certificate on PESO Portal (or Send Photo on WhatsApp)'}
              </strong>
              <details className="peso-steps-toggle">
                <summary>{hindi ? 'PESO पोर्टल 3 चरण देखें' : 'View 3 PESO portal steps'}</summary>
                <ol className="peso-steps-list">
                  <li>
                    {hindi
                      ? 'PESO पोर्टल खोलें → Status → Gas Cylinders Rules, 2016 चुनें।'
                      : 'Open PESO Portal → Status → Gas Cylinders Rules, 2016.'}
                  </li>
                  <li>
                    {hindi
                      ? 'Search CNG Certificate by Vehicle Number पर क्लिक करें।'
                      : 'Select Search CNG Certificate by Vehicle Number.'}
                  </li>
                  <li>
                    {hindi
                      ? 'गाड़ी नंबर, मालिक का नाम, मोबाइल, कैप्चा और OTP दर्ज करें।'
                      : 'Enter Vehicle No, Owner Name, Mobile, Captcha & OTP.'}
                  </li>
                </ol>
              </details>
            </div>
            <div className="peso-actions-row">
              <a
                href="https://online.peso.gov.in/PublicDomain/SearchOption.aspx"
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-outline peso-portal-btn"
              >
                <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
                <span>{hindi ? 'आधिकारिक PESO पोर्टल खोलें' : 'Open Official PESO Portal'}</span>
              </a>
              <a
                href={waPhotoHref}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary wa-photo-btn"
              >
                <MessageSquare size={15} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>
                  {hindi
                    ? 'पता नहीं? सिलेंडर प्लेट या RC की फ़ोटो WhatsApp करें — हम बता देंगे'
                    : 'Not sure? Send a photo of your cylinder plate or RC on WhatsApp — we will check for you'}
                </span>
              </a>
            </div>
          </div>

          {/* Error Message */}
          {error && (
            <div className="checker-error-alert" role="alert" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Not Found / Manual Fallback */}
          {notFoundMsg && showManualDateFallback && (
            <div className="checker-fallback-box">
              <div className="fallback-header">
                <strong>{hindi ? 'पिछला रिकॉर्ड उपलब्ध नहीं' : 'No Past HSR Record Found'}</strong>
                <p>{notFoundMsg}</p>
              </div>

              <form onSubmit={handleManualDateCheck} className="fallback-date-form">
                <label htmlFor="fallback-test-date" className="fallback-label">
                  {hindi ? 'सिलेंडर पर अंकित अंतिम टेस्ट की तारीख (DD-MM-YYYY):' : 'Enter last test date stamped on cylinder collar / brass plate:'}
                </label>
                <div className="fallback-input-row">
                  <input
                    id="fallback-test-date"
                    type="date"
                    required
                    value={manualDate}
                    onChange={(e) => setManualDate(e.target.value)}
                    className="fallback-date-input"
                  />
                  <button type="submit" className="btn btn-secondary fallback-btn" disabled={loading}>
                    {hindi ? 'वैधता निकालें' : 'Calculate Expiry'}
                  </button>
                </div>
              </form>

              <div className="fallback-cta-row" style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginTop: '1rem', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setModalInitialPath('assist');
                    setModalOpen(true);
                  }}
                >
                  <Tag size={15} strokeWidth={2} aria-hidden="true" />
                  <span>{hindi ? 'तारीख खोजने में सहायता लें (₹200 वाउचर)' : 'Help me find my due date (₹200 Voucher)'}</span>
                </button>
                <a href={bookUrl} className="btn btn-primary">
                  {hindi ? 'नया Slot बुक करें' : 'Book Appointment Slot'}
                </a>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* RESULTS VIEW */
        <div className="checker-results-wrap">
          {mfgLifeWarningNode}
          <div className="results-list">
            {results.map((rec, index) => {
              const isOverdue = rec.status === 'OVERDUE';
              const isExpiringSoon = rec.status === 'EXPIRING_SOON';

              return (
                <div key={index} className={`result-card ${isOverdue ? 'result-overdue' : isExpiringSoon ? 'result-expiring' : 'result-valid'}`}>
                  <div className="result-card-header">
                    <div className="result-vehicle-id">
                      <span className="vehicle-tag">{hindi ? 'वाहन नंबर' : 'Vehicle'}</span>
                      <strong className="vehicle-num font-mono-num">{rec.registration}</strong>
                    </div>
                    <div className="result-status-badge">
                      <span className={`metric-chip ${isOverdue ? 'metric-fail' : isExpiringSoon ? 'metric-amber' : 'metric-pass'}`}>
                        {isOverdue ? (
                          <AlertTriangle size={13} strokeWidth={2.2} aria-hidden="true" />
                        ) : isExpiringSoon ? (
                          <Clock size={13} strokeWidth={2.2} aria-hidden="true" />
                        ) : (
                          <CheckCircle2 size={13} strokeWidth={2.2} aria-hidden="true" />
                        )}
                        <span>{rec.statusLabel}</span>
                      </span>
                    </div>
                  </div>

                  <div className="result-details-grid">
                    {rec.lastTestDate && (
                      <div className="detail-item">
                        <span className="detail-label">{hindi ? 'अंतिम टेस्ट की तारीख' : 'Last Tested Date'}</span>
                        <strong className="detail-val font-mono-num">{rec.lastTestDate}</strong>
                      </div>
                    )}
                    <div className="detail-item">
                      <span className="detail-label">{hindi ? 'अगली देय तारीख (रीटेस्ट)' : 'Next Retest Due Date'}</span>
                      <strong className="detail-val font-mono-num highlight-due">{rec.nextDueDate}</strong>
                    </div>
                    <div className="detail-item time-item">
                      <span className="detail-label">{hindi ? 'शेष समय / स्थिति' : 'Time Remaining'}</span>
                      <strong className={`detail-val ${isOverdue ? 'text-overdue' : 'text-remaining'}`}>
                        {rec.timeRemainingFormatted}
                      </strong>
                    </div>
                    {rec.certificateReference && (
                      <div className="detail-item">
                        <span className="detail-label">{hindi ? 'Certificate नंबर' : 'Certificate Ref'}</span>
                        <span className="detail-val font-mono-num">{rec.certificateReference}</span>
                      </div>
                    )}
                  </div>

                  <div className="result-action-bar">
                    {isOverdue || isExpiringSoon ? (
                      <div className="urgent-refill-alert">
                        <span>
                          {isOverdue
                            ? (hindi ? 'आपका Cylinder Hydro Test Overdue है। CNG Pump पर गैस भरने से मना किया जा सकता है।' : 'Your cylinder testing is overdue. CNG fuel stations may refuse refilling.')
                            : (hindi ? 'आपका परीक्षण जल्द ही देय है। पंप पर असुविधा से बचने के लिए समय पूर्व बुक करें।' : 'Testing is due shortly. Book in advance to avoid refilling disruption.')}
                        </span>
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem', alignItems: 'center' }}>
                          <a href={bookUrl} className="btn btn-primary result-book-btn">
                            {hindi ? 'तुरंत Slot बुक करें' : 'Book Testing Appointment'}
                          </a>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => (window as any).openComplianceModal?.()}
                            style={{ fontSize: '0.84rem', padding: '0.45rem 0.85rem', minHeight: '42px' }}
                          >
                            {hindi ? 'नियम 35 नोटिस देखें' : 'View Rule 35 Notice'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="valid-safe-bar">
                        <span>{hindi ? 'आपका CNG Cylinder अभी नियमों के अनुसार वैलिड और सेफ है।' : 'Your CNG cylinder is currently certified and compliant with safety norms.'}</span>
                        <a href={bookUrl} className="btn btn-outline" style={{ background: '#ffffff' }}>
                          <Calendar size={16} strokeWidth={2} aria-hidden="true" />
                          <span>{hindi ? 'एडवांस में Slot बुक करें' : 'Schedule Future Test'}</span>
                        </a>
                      </div>
                    )}
                  </div>

                  {/* Option B: Retest Reminder Alert Sign-up */}
                  {remindersEnabled && (
                    <div className="retest-reminder-box">
                      <div className="reminder-header">
                        <Bell size={18} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--color-steel-600)', flexShrink: 0, marginTop: '2px' }} />
                        <div className="reminder-text">
                          <strong>{hindi ? 'रीटेस्ट रिमाइंडर अलर्ट प्राप्त करें' : 'Get Free Expiry & Retest Reminder Alert'}</strong>
                          <p>{hindi ? 'अंतिम तारीख से 30 दिन पहले WhatsApp या SMS द्वारा सूचना प्राप्त करें।' : 'Receive timely WhatsApp / SMS alerts 30 days before statutory expiry to prevent pump refusal.'}</p>
                        </div>
                      </div>

                      {reminderStatus[rec.registration]?.success ? (
                        <div className="reminder-success-msg" role="status" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
                          <span>{reminderStatus[rec.registration].message}</span>
                        </div>
                      ) : (
                        <form onSubmit={(e) => handleSetReminder(e, rec.registration, rec.nextDueDate, rec.lastTestDate)} className="reminder-inline-form">
                          <input
                            type="tel"
                            placeholder={hindi ? '10-अंकों का मोबाइल नंबर' : '10-digit mobile number'}
                            maxLength={10}
                            value={reminderMobile}
                            onChange={(e) => setReminderMobile(e.target.value.replace(/\D/g, ''))}
                            required
                            className="reminder-input"
                          />
                          <select
                            value={reminderChannel}
                            onChange={(e) => setReminderChannel(e.target.value as any)}
                            className="reminder-channel-select"
                          >
                            <option value="WHATSAPP">WhatsApp</option>
                            <option value="SMS">SMS</option>
                          </select>
                          <button type="submit" className="btn btn-secondary reminder-submit-btn" disabled={reminderSubmitting}>
                            {reminderSubmitting ? '...' : (hindi ? 'रिमाइंडर सेट करें' : 'Set Retest Alert')}
                          </button>
                        </form>
                      )}
                      {reminderStatus[rec.registration]?.success === false && (
                        <div className="reminder-error-msg" role="alert">
                          {reminderStatus[rec.registration].message}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="results-footer-row">
            <button type="button" onClick={resetForm} className="btn btn-secondary">
              <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />
              <span>{hindi ? 'अन्य वाहन की जाँच करें' : 'Check Another Vehicle'}</span>
            </button>
            {stationPhone && (
              <a href={`tel:${stationPhone}`} className="contact-help-link" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                <Phone size={15} strokeWidth={2} aria-hidden="true" />
                <span>{hindi ? 'मदद चाहिए? कॉल करें: ' : 'Need assistance? Call: '} {stationPhone}</span>
              </a>
            )}
          </div>
        </div>
      )}

      <div className="checker-disclaimer">
        <p>
          {hindi
            ? 'सूचनात्मक अनुस्मारक मात्र। आधिकारिक सिलेंडर मार्किंग, पीतल की प्लेट, टेस्टिंग प्रमाणपत्र एवं लागू गैस सिलेंडर नियम 2016 अंतिम वैधता निर्धारित करते हैं।'
            : 'Informational reminder only. Official cylinder collar markings, stamped brass plate, test certificate, and Gas Cylinders Rules 2016 govern final legal validity.'}
        </p>
      </div>

      {modalOpen && (
        <Suspense fallback={null}>
          <RetestDueModal
            locale={locale}
            isOpen={modalOpen}
            onClose={() => setModalOpen(false)}
            bookUrl={bookUrl}
            initialPath={modalInitialPath}
            initialFlatAdvancePaise={initialFlatAdvancePaise}
          />
        </Suspense>
      )}

      <style>{`
        .checker-mfg-row {
          display: flex;
          align-items: center;
          gap: 0.6rem;
          flex-wrap: wrap;
          margin-top: 0.6rem;
        }
        .checker-mfg-label {
          font-size: 0.82rem;
          font-weight: 600;
          color: var(--color-slate-700, #334155);
        }
        .checker-mfg-select {
          height: 38px;
          padding: 0 0.7rem;
          border: 1px solid var(--border-default, #cbd5e1);
          border-radius: var(--radius-sm, 8px);
          background: #ffffff;
          color: var(--color-navy-900, #0a1128);
          font-size: 0.85rem;
          font-weight: 600;
        }
        .mfg-life-warning {
          display: flex;
          align-items: flex-start;
          gap: 0.65rem;
          padding: 0.85rem 1rem;
          background: #fffbeb;
          border: 1px solid #f59e0b;
          border-radius: var(--radius-md, 10px);
          color: #92400e;
          font-size: 0.84rem;
          line-height: 1.45;
          margin: 0.5rem 0;
        }
        .mfg-life-warning strong {
          display: block;
          font-size: 0.88rem;
          margin-bottom: 0.2rem;
        }
        .mfg-life-warning p {
          margin: 0;
          color: #78350f;
        }
        .peso-portal-box {
          margin-top: 0.5rem;
          padding: 0.9rem 1rem;
          background: #f8fafc;
          border: 1px solid var(--border-default, #e2e8f0);
          border-radius: var(--radius-md, 10px);
          display: flex;
          flex-direction: column;
          gap: 0.65rem;
        }
        .peso-portal-head strong {
          display: block;
          font-size: 0.86rem;
          color: var(--color-navy-900, #0a1128);
          margin-bottom: 0.35rem;
        }
        .peso-steps-list {
          margin: 0;
          padding-left: 1.2rem;
          font-size: 0.8rem;
          color: var(--color-slate-600, #475569);
          line-height: 1.5;
        }
        .peso-actions-row {
          display: flex;
          flex-wrap: wrap;
          gap: 0.6rem;
          align-items: stretch;
        }
        .peso-portal-btn,
        .wa-photo-btn {
          min-height: 42px;
          padding: 0.5rem 0.9rem;
          font-size: 0.84rem;
          display: inline-flex;
          align-items: center;
          gap: 0.45rem;
          white-space: normal;
          text-align: left;
          line-height: 1.35;
          max-width: 100%;
          box-sizing: border-box;
        }
        .wa-photo-btn {
          background: #15803d !important;
          border-color: #15803d !important;
          color: #ffffff !important;
        }
        .wa-photo-btn:hover {
          background: #166534 !important;
          border-color: #166534 !important;
        }
        @media (max-width: 640px) {
          .peso-actions-row {
            flex-direction: column;
          }
          .peso-portal-btn,
          .wa-photo-btn {
            width: 100%;
            justify-content: flex-start;
          }
        }
      `}</style>
    </div>
  );
}
