import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  MessageSquare,
  RotateCcw,
  Search,
} from 'lucide-react';
import type { Locale } from '../../lib/constants';
import { localeHref } from '../../lib/i18n';
import { DEFAULT_CONTACT_WHATSAPP } from '../../lib/booking-wizard-helpers';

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
}

const OFFICIAL_PESO_URL = 'https://online.peso.gov.in/PublicDomain/SearchOption.aspx';

export default function DueDateChecker({
  locale,
  bookUrl = localeHref('/stations/', locale),
  stationPhone,
}: DueDateCheckerProps) {
  const hindi = locale === 'hi';
  const [queryInput, setQueryInput] = useState<string>('');
  const [lookupRc, setLookupRc] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [results, setResults] = useState<DueDateRecord[] | null>(null);
  const [notFoundMsg, setNotFoundMsg] = useState<string>('');
  const [copiedRc, setCopiedRc] = useState<boolean>(false);

  // WhatsApp assisted lookup lead state
  const [ownerName, setOwnerName] = useState<string>('');
  const [waPhone, setWaPhone] = useState<string>('');
  const [waSubmitting, setWaSubmitting] = useState<boolean>(false);
  const [waError, setWaError] = useState<string>('');
  const [waSentUrl, setWaSentUrl] = useState<string>('');

  const rawWaDigits = (stationPhone || DEFAULT_CONTACT_WHATSAPP).replace(/\D/g, '');
  const waDigits =
    rawWaDigits.length === 10
      ? `91${rawWaDigits}`
      : rawWaDigits.length >= 11
        ? rawWaDigits
        : '919910055355';

  const handleLookup = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    setNotFoundMsg('');
    setResults(null);
    setWaError('');
    setWaSentUrl('');
    setCopiedRc(false);

    const clean = queryInput.trim();
    if (!clean) {
      setError(
        hindi
          ? 'कृपया गाड़ी नंबर (RC Number) दर्ज करें।'
          : 'Please enter your vehicle registration (RC) number.'
      );
      return;
    }

    const digitsOnly = clean.replace(/\D/g, '');
    const isMobile = digitsOnly.length === 10 && !/[a-zA-Z]/.test(clean);
    const queryParams = new URLSearchParams({ locale });

    if (isMobile) {
      queryParams.set('mobile', digitsOnly);
      setLookupRc(digitsOnly);
    } else {
      const cleanReg = clean.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleanReg.length < 5) {
        setError(
          hindi
            ? 'कृपया सही गाड़ी नंबर (RC) डालें (जैसे HR26AB1234)।'
            : 'Please enter a valid RC number (e.g. HR26AB1234).'
        );
        return;
      }
      queryParams.set('regNumber', cleanReg);
      setLookupRc(cleanReg);
    }

    setLoading(true);
    try {
      const res = await fetch(`/api/public/due-date-lookup/?${queryParams.toString()}`);
      const raw: any = await res.json();
      const data = raw?.data ?? raw;
      if (!res.ok) {
        throw new Error(raw?.error?.message || (hindi ? 'जाँच में त्रुटि हुई।' : 'Error checking RC status.'));
      }

      if (data.found && Array.isArray(data.records) && data.records.length > 0) {
        setResults(data.records);
      } else {
        setNotFoundMsg(
          data.message ||
            (hindi
              ? 'इस RC नंबर का रिकॉर्ड अभी HSR में नहीं मिला। नीचे दिए दोनों तरीकों से जाँच करें।'
              : 'No HSR record found for this RC yet. Use one of the two verified options below.')
        );
      }
    } catch (err: any) {
      setError(err.message || (hindi ? 'सर्वर से संपर्क करने में समस्या हुई।' : 'Could not complete lookup. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleCopyRc = () => {
    if (!lookupRc) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(lookupRc).catch(() => {});
    }
    setCopiedRc(true);
  };

  const handleWhatsAppHelp = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setWaError('');

    const cleanName = ownerName.trim();
    const cleanPhone = waPhone.replace(/\D/g, '');
    if (cleanName.length < 2) {
      setWaError(hindi ? 'कृपया RC के अनुसार नाम लिखें।' : 'Please enter the owner name as on RC.');
      return;
    }
    if (cleanPhone.length !== 10 || !/^[6-9]\d{9}$/.test(cleanPhone)) {
      setWaError(
        hindi
          ? 'कृपया 10-अंकों का मान्य भारतीय WhatsApp नंबर दर्ज करें।'
          : 'Please enter a valid 10-digit Indian WhatsApp number.'
      );
      return;
    }

    setWaSubmitting(true);
    try {
      const res = await fetch('/api/public/due-date-assistance/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          vehicleRegistration: lookupRc,
          mobile: cleanPhone,
          cylinderInfo: `RC Owner: ${cleanName}`,
          locale,
        }),
      });
      const raw: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(raw?.error?.message || (hindi ? 'डेटा सहेजने में त्रुटि हुई।' : 'Could not save WhatsApp request.'));
      }

      const waText = hindi
        ? `नमस्ते HSR, मुझे अपनी CNG Cylinder Due Date पता करनी है। RC No: ${lookupRc}, नाम (RC पर): ${cleanName}, WhatsApp: ${cleanPhone}`
        : `Hi HSR, please help check my CNG cylinder due date. RC No: ${lookupRc}, Name on RC: ${cleanName}, WhatsApp: ${cleanPhone}`;
      const href = `https://wa.me/${waDigits}?text=${encodeURIComponent(waText)}`;
      setWaSentUrl(href);
      window.open(href, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      setWaError(err.message || (hindi ? 'अनुरोध सहेजा नहीं जा सका।' : 'Could not submit request. Please try again.'));
    } finally {
      setWaSubmitting(false);
    }
  };

  const resetForm = () => {
    setQueryInput('');
    setLookupRc('');
    setError('');
    setNotFoundMsg('');
    setResults(null);
    setWaError('');
    setWaSentUrl('');
    setCopiedRc(false);
  };

  return (
    <div className="due-date-checker-card">
      {!results ? (
        <div className="checker-compact-box">
          <div className="checker-compact-header">
            <div className="checker-title-inline">
              <span className="metric-chip metric-cyan">
                <Search size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{hindi ? 'Due Date जाँच' : 'Due Date Check'}</span>
              </span>
              <h2 className="checker-title-compact">
                {hindi ? 'अपना CNG Cylinder Due Date चेक करें' : 'Check CNG Cylinder Retest Due Date'}
              </h2>
            </div>
            <span className="checker-subtext-inline">
              {hindi ? '3-Year PESO Rule 35 वैधता' : 'Mandatory 3-Year Rule 35 Check'}
            </span>
          </div>

          <form onSubmit={handleLookup} className="checker-compact-form">
            <div className="checker-compact-input-row">
              <div className="checker-input-wrapper">
                <input
                  id="checker-query-input"
                  type="text"
                  required
                  placeholder={
                    hindi
                      ? 'गाड़ी का RC नंबर डालें (जैसे HR26AB1234)'
                      : 'Enter Vehicle RC Number (e.g. HR26AB1234)'
                  }
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  className="checker-input-compact font-mono-num"
                  autoComplete="off"
                />
              </div>
              <button type="submit" className="btn btn-primary checker-compact-btn" disabled={loading}>
                {loading ? (hindi ? 'जाँच जारी...' : 'Checking...') : hindi ? 'स्थिति जाँचें' : 'Check Status'}
              </button>
            </div>
          </form>

          {error && (
            <div className="checker-error-alert" role="alert" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {notFoundMsg && (
            <div className="checker-fallback-box">
              <div className="fallback-header">
                <strong>
                  {hindi
                    ? `RC ${lookupRc} का रिकॉर्ड HSR में नहीं मिला`
                    : `No HSR Record Found for ${lookupRc}`}
                </strong>
                <p>{notFoundMsg}</p>
              </div>

              <div className="not-found-options-grid">
                {/* Option 1: Copy RC No. & Open Official PESO Website */}
                <div className="not-found-option-card">
                  <span className="option-tag">{hindi ? 'विकल्प 1 · आधिकारिक वेबसाइट' : 'Option 1 · Official PESO Site'}</span>
                  <h3 className="option-heading">
                    {hindi ? 'RC कॉपी करें और PESO पोर्टल पर देखें' : 'Copy RC No. & Open Official PESO Website'}
                  </h3>
                  <ol className="peso-steps-list">
                    <li>{hindi ? 'Status → Gas Cylinders Rules चुनें' : 'Open Status → Gas Cylinders Rules'}</li>
                    <li>{hindi ? 'Search CNG Certificate by Vehicle Number खोलें' : 'Click Search CNG Certificate by Vehicle Number'}</li>
                    <li>{hindi ? 'RC No., Owner Name, Mobile और Captcha भरें' : 'Enter RC No., Owner Name, Mobile & Captcha'}</li>
                    <li>{hindi ? 'OTP डालकर Report देखें' : 'Enter OTP on PESO site to View Report'}</li>
                  </ol>
                  <div className="option-btn-row">
                    <a
                      href={OFFICIAL_PESO_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={handleCopyRc}
                      className="btn btn-outline peso-portal-btn"
                    >
                      <Copy size={15} strokeWidth={2} aria-hidden="true" />
                      <span>
                        {copiedRc
                          ? hindi
                            ? `${lookupRc} कॉपी हुआ — PESO खोलें`
                            : `Copied ${lookupRc} — Opening PESO`
                          : hindi
                            ? 'RC कॉपी करें और PESO वेबसाइट खोलें'
                            : 'Copy RC No. & Open Official PESO Website'}
                      </span>
                      <ExternalLink size={14} strokeWidth={2} aria-hidden="true" />
                    </a>
                  </div>
                </div>

                {/* Option 2: Get Help on WhatsApp */}
                <div className="not-found-option-card">
                  <span className="option-tag option-tag-wa">{hindi ? 'विकल्प 2 · WhatsApp सहायता' : 'Option 2 · HSR Desk Help'}</span>
                  <h3 className="option-heading">
                    {hindi ? 'WhatsApp पर Due Date पूछें' : 'Get Help on WhatsApp'}
                  </h3>
                  <form onSubmit={handleWhatsAppHelp} className="wa-help-form">
                    <div className="wa-rc-pill">
                      <span>RC:</span>
                      <strong className="font-mono-num">{lookupRc}</strong>
                    </div>
                    <input
                      id="due-wa-name"
                      type="text"
                      required
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder={hindi ? 'RC के अनुसार नाम (Name as on RC)' : 'Name as on RC *'}
                      className="wa-help-input"
                    />
                    <input
                      id="due-wa-phone"
                      type="tel"
                      required
                      maxLength={10}
                      value={waPhone}
                      onChange={(e) => setWaPhone(e.target.value.replace(/\D/g, ''))}
                      placeholder={hindi ? '10-अंकों का WhatsApp नंबर *' : '10-digit WhatsApp Number *'}
                      className="wa-help-input font-mono-num"
                    />
                    {waError && (
                      <div className="wa-help-error" role="alert">
                        {waError}
                      </div>
                    )}
                    <button type="submit" className="btn wa-photo-btn" disabled={waSubmitting}>
                      <MessageSquare size={15} strokeWidth={2} aria-hidden="true" />
                      <span>
                        {waSubmitting
                          ? hindi
                            ? 'भेजा जा रहा है...'
                            : 'Saving...'
                          : hindi
                            ? 'WhatsApp पर सहायता पाएँ'
                            : 'Get Help on WhatsApp'}
                      </span>
                    </button>
                    {waSentUrl && (
                      <div className="wa-help-success" role="status">
                        <span>{hindi ? 'अनुरोध दर्ज हो गया। ' : 'Request saved. '}</span>
                        <a href={waSentUrl} target="_blank" rel="noopener noreferrer">
                          {hindi ? 'WhatsApp चैट खोलें →' : 'Open WhatsApp chat →'}
                        </a>
                      </div>
                    )}
                  </form>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="checker-results-wrap">
          <div className="results-list">
            {results.map((rec, index) => {
              const isOverdue = rec.status === 'OVERDUE';
              const isExpiringSoon = rec.status === 'EXPIRING_SOON';
              const daysAbs = Math.abs(Number(rec.daysRemaining || 0));

              return (
                <div
                  key={index}
                  className={`result-card ${
                    isOverdue ? 'result-overdue' : isExpiringSoon ? 'result-expiring' : 'result-valid'
                  }`}
                >
                  <div className="result-card-header">
                    <div className="result-vehicle-id">
                      <span className="vehicle-tag">{hindi ? 'वाहन RC' : 'Vehicle RC'}</span>
                      <strong className="vehicle-num font-mono-num">{rec.registration}</strong>
                    </div>
                    <div className="result-status-badge">
                      <span
                        className={`metric-chip ${
                          isOverdue ? 'metric-fail' : isExpiringSoon ? 'metric-amber' : 'metric-pass'
                        }`}
                      >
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
                        <span className="detail-label">{hindi ? 'पिछली टेस्ट तारीख' : 'Last Tested Date'}</span>
                        <strong className="detail-val font-mono-num">{rec.lastTestDate}</strong>
                      </div>
                    )}
                    <div className="detail-item">
                      <span className="detail-label">{hindi ? 'अगली Due Date' : 'Next Due Date'}</span>
                      <strong className="detail-val font-mono-num highlight-due">{rec.nextDueDate}</strong>
                    </div>
                    <div className="detail-item time-item">
                      <span className="detail-label">
                        {isOverdue
                          ? hindi
                            ? 'ओवरड्यू अवधि'
                            : 'Days Overdue'
                          : hindi
                            ? 'शेष समय'
                            : 'Days Remaining'}
                      </span>
                      <strong className={`detail-val ${isOverdue ? 'text-overdue' : 'text-remaining'}`}>
                        {rec.timeRemainingFormatted || (isOverdue ? `${daysAbs} days overdue` : `${daysAbs} days remaining`)}
                      </strong>
                    </div>
                    {rec.certificateReference && (
                      <div className="detail-item">
                        <span className="detail-label">{hindi ? 'Certificate रेफ' : 'Certificate Ref'}</span>
                        <span className="detail-val font-mono-num">{rec.certificateReference}</span>
                      </div>
                    )}
                  </div>

                  <div className="result-action-bar">
                    <a href={bookUrl} className="btn btn-primary result-book-btn">
                      {hindi ? 'नज़दीकी Hydrotesting Centre खोजें' : 'Find Hydrotesting Centre'}
                    </a>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="results-footer-row">
            <button type="button" onClick={resetForm} className="btn btn-secondary">
              <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />
              <span>{hindi ? 'दूसरी गाड़ी चेक करें' : 'Check Another Vehicle'}</span>
            </button>
          </div>
        </div>
      )}

      <style>{`
        .not-found-options-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 1rem;
          margin-top: 0.9rem;
        }
        .not-found-option-card {
          background: #ffffff;
          border: 1px solid var(--border-default, #cbd5e1);
          border-radius: 12px;
          padding: 1rem;
          display: flex;
          flex-direction: column;
          gap: 0.55rem;
        }
        .option-tag {
          display: inline-block;
          align-self: flex-start;
          font-size: 0.72rem;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          padding: 0.18rem 0.55rem;
          border-radius: 999px;
          background: #e0f2fe;
          color: #0369a1;
        }
        .option-tag-wa {
          background: #dcfce7;
          color: #166534;
        }
        .option-heading {
          margin: 0;
          font-size: 0.98rem;
          color: var(--color-navy-900, #0a1128);
        }
        .peso-steps-list {
          margin: 0;
          padding-left: 1.15rem;
          font-size: 0.82rem;
          color: var(--color-slate-600, #475569);
          line-height: 1.5;
        }
        .option-btn-row {
          margin-top: auto;
          padding-top: 0.35rem;
        }
        .peso-portal-btn,
        .wa-photo-btn {
          width: 100%;
          min-height: 44px;
          padding: 0.55rem 0.85rem;
          font-size: 0.85rem;
          font-weight: 700;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 0.45rem;
          text-align: center;
          line-height: 1.3;
        }
        .wa-photo-btn {
          background: #15803d !important;
          border-color: #15803d !important;
          color: #ffffff !important;
          border-radius: 8px;
          cursor: pointer;
        }
        .wa-photo-btn:hover {
          background: #166534 !important;
          border-color: #166534 !important;
        }
        .wa-help-form {
          display: flex;
          flex-direction: column;
          gap: 0.55rem;
        }
        .wa-rc-pill {
          display: inline-flex;
          align-items: center;
          gap: 0.4rem;
          font-size: 0.82rem;
          color: var(--color-slate-700, #334155);
          background: var(--color-slate-100, #f1f5f9);
          padding: 0.3rem 0.65rem;
          border-radius: 6px;
          align-self: flex-start;
        }
        .wa-help-input {
          width: 100%;
          height: 40px;
          padding: 0.45rem 0.75rem;
          border: 1px solid var(--border-default, #cbd5e1);
          border-radius: 8px;
          font-size: 0.88rem;
          background: #ffffff;
          color: var(--color-navy-900, #0a1128);
        }
        .wa-help-error {
          font-size: 0.8rem;
          color: #b91c1c;
          background: #fef2f2;
          padding: 0.4rem 0.6rem;
          border-radius: 6px;
        }
        .wa-help-success {
          font-size: 0.82rem;
          color: #166534;
          background: #f0fdf4;
          padding: 0.45rem 0.65rem;
          border-radius: 6px;
        }
        .wa-help-success a {
          color: #15803d;
          font-weight: 700;
        }
        @media (max-width: 720px) {
          .not-found-options-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </div>
  );
}
