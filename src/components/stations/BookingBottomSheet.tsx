import React, { useEffect, useMemo, useState } from 'react';
import { localeHref } from '../../lib/i18n';
import { todayInIndia } from '../../lib/expiry';
import {
  deriveDefaultReportingSlotTime,
  formatArrivalNote,
  getAllowedReportingHoursForQuota,
} from '../../lib/reporting-slots';
import type { PublicStationItem } from '../../lib/stations-public';

interface Props {
  station: PublicStationItem;
  locale: 'en' | 'hi';
  initialVehicleClass?: 'CAR' | 'TRUCK_BUS';
  initialCylinders?: number;
  onClose: () => void;
}

interface Slot {
  slotCode: string;
  slotStartTime: string;
  slotEndTime: string;
  vehicleClass: string;
  isAvailable: boolean;
  remainingVehicles: number;
  remainingCylinders: number;
  reportingHours?: string[];
  defaultReportingSlotTime?: string;
}

interface PlatformMeta {
  r2UploadAvailable?: boolean;
  pendingSlotExpiryMinutes?: number;
  truckNoshowStationShareInr?: number;
  feeRefundPolicy?: 'FREE_12H_CANCEL' | 'NON_REFUNDABLE_NO_SHOW';
  gstEnabled?: boolean;
  gstRateBps?: number;
  carFeeLabelEn?: string;
  carFeeLabelHi?: string;
  truckFeeLabelEn?: string;
  truckFeeLabelHi?: string;
  grievanceOfficerName?: string;
  grievanceOfficerEmail?: string;
  grievanceOfficerPhone?: string;
}

function sanitizeCylinderInput(value: number, vehicleClass: 'CAR' | 'TRUCK_BUS'): number {
  const min = vehicleClass === 'TRUCK_BUS' ? 4 : 1;
  if (!Number.isFinite(value)) return min;
  return Math.max(1, Math.min(12, Math.round(value)));
}

export default function BookingBottomSheet({
  station,
  locale,
  initialVehicleClass,
  initialCylinders,
  onClose,
}: Props) {
  const hi = locale === 'hi';
  const todayIst = useMemo(() => todayInIndia(), []);
  const [date, setDate] = useState(() => todayInIndia());
  const [vehicleClass, setVehicleClass] = useState<'CAR' | 'TRUCK_BUS'>(initialVehicleClass || 'CAR');
  const [cylinders, setCylinders] = useState(() =>
    sanitizeCylinderInput(initialCylinders ?? (initialVehicleClass === 'TRUCK_BUS' ? 4 : 1), initialVehicleClass || 'CAR')
  );
  const [vehicleRegistration, setVehicleRegistration] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [mobile, setMobile] = useState('');
  const [slotCode, setSlotCode] = useState('');
  const [reportingSlotTime, setReportingSlotTime] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [platformMeta, setPlatformMeta] = useState<PlatformMeta | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [acceptedDisclosures, setAcceptedDisclosures] = useState(false);
  const [confirmation, setConfirmation] = useState<any>(null);
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `hsr_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );

  // Payment evidence state after reservation
  const [utrInput, setUtrInput] = useState('');
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceError, setEvidenceError] = useState('');
  const [evidenceSubmitted, setEvidenceSubmitted] = useState(false);
  const [submittedUtr, setSubmittedUtr] = useState('');
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);

  useEffect(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem('hsr_booking_draft') || '{}');
      const nextClass: 'CAR' | 'TRUCK_BUS' =
        draft.vehicleClass === 'TRUCK_BUS' || draft.vehicleClass === 'CAR' ? draft.vehicleClass : initialVehicleClass || 'CAR';
      if (draft.vehicleRegistration) setVehicleRegistration(String(draft.vehicleRegistration));
      if (draft.ownerName) setOwnerName(String(draft.ownerName));
      if (draft.mobile) setMobile(String(draft.mobile));
      if (draft.vehicleClass === 'TRUCK_BUS' || draft.vehicleClass === 'CAR') setVehicleClass(nextClass);
      if (Number.isFinite(Number(draft.cylinders))) setCylinders(sanitizeCylinderInput(Number(draft.cylinders), nextClass));
    } catch {
      // Session storage is optional; booking remains usable without it.
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        'hsr_booking_draft',
        JSON.stringify({
          stationId: station.id,
          vehicleClass,
          cylinders,
          vehicleRegistration,
          ownerName,
          mobile,
        })
      );
    } catch {
      // Session storage is optional; booking remains usable without it.
    }
  }, [station.id, vehicleClass, cylinders, vehicleRegistration, ownerName, mobile]);

  useEffect(() => {
    if (!date) return;
    setLoadingSlots(true);
    setSlotCode('');
    fetch(
      `/api/booking/reserve-slot/?stationId=${encodeURIComponent(station.id)}&date=${encodeURIComponent(date)}&cylinderCount=${encodeURIComponent(String(cylinders))}`
    )
      .then(async (res) => ({ ok: res.ok, payload: await res.json() }))
      .then(({ ok, payload }: { ok: boolean; payload: any }) => {
        const data = payload?.data;
        if (!ok || payload?.success === false || !data?.station) {
          throw new Error(payload?.error?.message || 'Could not load slots');
        }
        setSlots(Array.isArray(data.slots) ? data.slots : []);
        if (data.platform) {
          setPlatformMeta(data.platform);
        }
      })
      .catch((err) => {
        setSlots([]);
        setError(err instanceof Error ? err.message : 'Could not load slots');
      })
      .finally(() => setLoadingSlots(false));
  }, [date, station.id, cylinders]);

  const rawStationTariff = vehicleClass === 'TRUCK_BUS'
    ? (station.truckTariffPerCylInr ?? station.carTariffInr)
    : station.carTariffInr;
  const isCallForPrice = station.pricingDisplayMode === 'CALL_FOR_PRICE' || rawStationTariff == null;
  const stationTariff = rawStationTariff != null ? Number(rawStationTariff) : 0;
  const gateTotalPayable = vehicleClass === 'TRUCK_BUS' ? stationTariff * cylinders : stationTariff;
  const slotPassFee = vehicleClass === 'TRUCK_BUS'
    ? Number(station.truckPlatformFeeInr ?? 0)
    : Number(station.carPlatformFeeInr ?? 0);

  const feeLabel = vehicleClass === 'TRUCK_BUS'
    ? (hi ? (platformMeta?.truckFeeLabelHi || 'ट्रक स्लॉट आरक्षण शुल्क') : (platformMeta?.truckFeeLabelEn || 'Truck Slot Reservation Fee'))
    : (hi ? (platformMeta?.carFeeLabelHi || 'एक्सप्रेस स्लॉट पास') : (platformMeta?.carFeeLabelEn || 'Express Slot Pass'));

  const configuredNoshow = Number(platformMeta?.truckNoshowStationShareInr ?? 0);
  const dynamicNoshowPenalty =
    slotPassFee > 0 && vehicleClass === 'TRUCK_BUS' && configuredNoshow > 0
      ? Math.min(slotPassFee, configuredNoshow)
      : 0;

  const availableSlots = useMemo(
    () =>
      slots.filter(
        (slot) =>
          slot.isAvailable &&
          (slot.vehicleClass === 'ANY' || slot.vehicleClass === vehicleClass) &&
          slot.remainingCylinders >= cylinders
      ),
    [slots, vehicleClass, cylinders]
  );

  useEffect(() => {
    setSlotCode((prev) => (availableSlots.some((s) => s.slotCode === prev) ? prev : availableSlots[0]?.slotCode || ''));
  }, [availableSlots]);

  const selectedSlotObj = availableSlots.find((s) => s.slotCode === slotCode) || null;
  const reportingHourOptions = useMemo(() => {
    if (!selectedSlotObj) return [];
    if (Array.isArray(selectedSlotObj.reportingHours) && selectedSlotObj.reportingHours.length > 0) {
      return selectedSlotObj.reportingHours;
    }
    return getAllowedReportingHoursForQuota(
      selectedSlotObj.slotStartTime,
      selectedSlotObj.slotEndTime,
      selectedSlotObj.slotCode
    );
  }, [selectedSlotObj]);

  useEffect(() => {
    const defaultHr =
      selectedSlotObj?.defaultReportingSlotTime ||
      reportingHourOptions[0] ||
      deriveDefaultReportingSlotTime(selectedSlotObj?.slotCode, selectedSlotObj?.slotStartTime);
    setReportingSlotTime((prev) => (prev && reportingHourOptions.includes(prev) ? prev : defaultHr));
  }, [selectedSlotObj, reportingHourOptions]);

  const activeReportingHour =
    reportingSlotTime ||
    reportingHourOptions[0] ||
    deriveDefaultReportingSlotTime(selectedSlotObj?.slotCode, selectedSlotObj?.slotStartTime);
  const effectiveRefundPolicy =
    platformMeta?.feeRefundPolicy ||
    station.feeRefundPolicy ||
    'FREE_12H_CANCEL';

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    const cleanMobile = mobile.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      setError(
        hi
          ? 'कृपया 6–9 से शुरू होने वाला 10 अंकों का मान्य भारतीय मोबाइल नंबर दर्ज करें।'
          : 'Please enter a valid 10-digit Indian mobile number starting with 6–9.'
      );
      return;
    }
    if (cylinders < 1 || cylinders > 6) {
      setError(
        hi
          ? 'ऑनलाइन सेल्फ-सर्विस बुकिंग 1–6 सिलेंडर तक है। 7–12 सिलेंडर के लिए फ्लीट/फोन सहायता से संपर्क करें।'
          : 'Self-service web booking supports 1–6 cylinders. Please contact HSR Fleet / Phone Concierge for 7–12 cylinders.'
      );
      return;
    }
    if (!acceptedDisclosures) {
      setError(
        hi
          ? 'आगे बढ़ने के लिए कृपया स्टेशन की जानकारी, PESO डिटेल्स, खाली टैंक (<10%) और रिफंड नियम स्वीकार करें।'
          : 'Please review and accept seller identity, PESO license, empty-tank, and cancellation disclosures before booking.'
      );
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch('/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stationId: station.id,
          slotDate: date,
          slotCode,
          reportingSlotTime: activeReportingHour,
          vehicleRegistration,
          vehicleClass,
          bookedCylinderCount: cylinders,
          customerName: ownerName,
          ownerLegalName: ownerName,
          customerMobile: mobile,
          bookingSource: 'DIRECT_WEB',
          acceptedDisclosures,
          emptyTankConfirmed: true,
          idempotencyKey,
        }),
      });
      const payload: any = await response.json();
      const bookingData = payload?.data;
      if (!response.ok || payload?.success === false || !bookingData?.bookingId) {
        throw new Error(payload?.error?.message || 'Booking could not be created');
      }
      setConfirmation(bookingData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking could not be created');
    } finally {
      setSubmitting(false);
    }
  }

  async function submitUtrEvidence(event: React.FormEvent) {
    event.preventDefault();
    if (!confirmation?.bookingId || !confirmation?.statusToken) return;
    const cleanUtr = utrInput.trim();
    if (cleanUtr.length < 8) {
      setEvidenceError(hi ? 'कृपया कम से कम 8 अंकों का वैध UTR दर्ज करें।' : 'Please enter a valid 12-digit UPI UTR / transaction reference.');
      return;
    }
    setEvidenceError('');
    setEvidenceBusy(true);
    try {
      const response = await fetch('/api/booking/submit-evidence/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingCode: confirmation.bookingId,
          statusToken: confirmation.statusToken,
          utr: cleanUtr,
          source: 'WEB',
        }),
      });
      const payload: any = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) {
        throw new Error(payload?.error?.message || 'Could not submit payment UTR');
      }
      setSubmittedUtr(cleanUtr);
      setEvidenceSubmitted(true);
    } catch (err) {
      setEvidenceError(err instanceof Error ? err.message : 'Could not submit payment UTR');
    } finally {
      setEvidenceBusy(false);
    }
  }

  async function submitScreenshotEvidence(event: React.FormEvent) {
    event.preventDefault();
    if (!confirmation?.bookingId || !confirmation?.statusToken || !screenshotFile) return;
    setEvidenceError('');
    setEvidenceBusy(true);
    try {
      const formData = new FormData();
      formData.append('bookingCode', confirmation.bookingId);
      formData.append('statusToken', confirmation.statusToken);
      formData.append('file', screenshotFile);
      const response = await fetch('/api/booking/upload-evidence/', {
        method: 'POST',
        body: formData,
      });
      const payload: any = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) {
        throw new Error(payload?.error?.message || 'Could not upload screenshot');
      }
      setEvidenceSubmitted(true);
    } catch (err) {
      setEvidenceError(err instanceof Error ? err.message : 'Could not upload screenshot');
    } finally {
      setEvidenceBusy(false);
    }
  }

  const legalEntityDisplay = station.legalEntityName || station.name;
  const gstinDisplay = station.gstin || station.msmeUdyamNo || (hi ? 'इनवॉइस के अनुसार' : 'As per station invoice');
  const grievanceName = platformMeta?.grievanceOfficerName || 'Deepak Ola';
  const grievanceEmail = platformMeta?.grievanceOfficerEmail || 'contact@hsrcng.app';
  const grievancePhone = platformMeta?.grievanceOfficerPhone || '+919910055355';

  return (
    <div className="hsr-booking-sheet-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="hsr-booking-sheet" role="dialog" aria-modal="true" aria-label={hi ? 'स्लॉट बुक करें' : 'Book a testing slot'}>
        <button type="button" className="hsr-booking-sheet-close" onClick={onClose} aria-label={hi ? 'बंद करें' : 'Close'}>×</button>
        {confirmation ? (
          <div className="hsr-booking-confirmation">
            <h3>
              {confirmation.status === 'CONFIRMED'
                ? hi
                  ? 'Gate Pass पुष्ट'
                  : 'Gate Pass Confirmed'
                : evidenceSubmitted
                  ? hi
                    ? 'भुगतान प्रमाण जमा — सत्यापन लंबित'
                    : 'Payment Evidence Submitted — Verification Pending'
                  : hi
                    ? `बुकिंग रोकी गई (${confirmation.status}) — शुल्क भुगतान बाकी`
                    : `Slot Held (${confirmation.status}) — Pay Fee to Confirm`}
            </h3>
            <p><strong>{confirmation.bookingId}</strong></p>
            <p>{confirmation.stationName} · {confirmation.slotDate} ({confirmation.reportingSlotTime || confirmation.slotTimeWindow})</p>
            {confirmation.arrivalNote && (
              <p className="hsr-arrival-banner" style={{ fontSize: '0.8rem', color: '#065f46', background: '#ecfdf5', padding: '0.45rem 0.65rem', borderRadius: '8px', border: '1px solid #a7f3d0' }}>
                {confirmation.arrivalNote}
              </p>
            )}
            <p>{hi ? 'वाहन:' : 'Vehicle:'} {confirmation.vehicleRegistration}</p>
            <div className="hsr-sheet-disclosure" style={{ textAlign: 'left' }}>
              <div>
                <strong>{hi ? 'स्टेशन गेट पर देय:' : 'Gate Payable:'}</strong>{' '}
                &#8377;{confirmation.stationPayableInr} &bull;{' '}
                <strong>{confirmation.platformFeeLabelSnapshot || (hi ? 'HSR शुल्क:' : 'HSR Fee:')}</strong>{' '}
                &#8377;{confirmation.platformFeeInr}
              </div>
              <div style={{ marginTop: '0.3rem', fontSize: '0.78rem', color: '#475569' }}>
                {confirmation.platformFeeInr === 0
                  ? (hi
                      ? '₹0 ऑनलाइन शुल्क — स्लॉट से 12 घंटे पहले तक निःशुल्क रद्दीकरण; कोई नो-शो शुल्क कटौती नहीं।'
                      : '₹0 HSR online fee — free cancellation & zero online deduction; station fee paid directly at gate.')
                  : confirmation.feeRefundPolicy === 'NON_REFUNDABLE_NO_SHOW'
                    ? (hi
                        ? 'ग्राहक नो-शो / लेट कैंसिलेशन पर ऑनलाइन पास शुल्क रिफंड नहीं होगा (स्टेशन की गलती पर 100% रिफंड लागू)।'
                        : 'Platform convenience fee is non-refundable on no-show or late cancellation (100% refundable if station fault).')
                    : Number(confirmation.truckNoshowStationShareInr ?? 0) > 0
                      ? (hi
                          ? `12 घंटे पहले निःशुल्क रद्दीकरण व स्टेशन त्रुटि पर 100% रिफंड (5–7 कार्यदिवस)। भारी ट्रक लेट नो-शो विभाजन: ₹${confirmation.truckNoshowStationShareInr}।`
                          : `12-hour free cancellation & 100% refund on station fault (5–7 business days). Heavy-truck late no-show station split: ₹${confirmation.truckNoshowStationShareInr}.`)
                      : (hi
                          ? '12 घंटे पहले निःशुल्क रद्दीकरण व स्टेशन त्रुटि पर 100% रिफंड (5–7 कार्यदिवस)।'
                          : '12-hour free cancellation & 100% refund on station fault (5–7 business days).')}
              </div>
            </div>

            {confirmation.platformFeeInr > 0 && confirmation.status === 'PENDING' && !evidenceSubmitted && (
              <div className="hsr-sheet-payment-box">
                {confirmation.upiQrDataUrl && (
                  <div className="hsr-sheet-qr-wrap">
                    <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: '0.4rem' }}>
                      {hi ? `UPI QR स्कैन करें (₹${confirmation.platformFeeInr})` : `Scan UPI QR (₹${confirmation.platformFeeInr})`}
                    </div>
                    <img src={confirmation.upiQrDataUrl} alt="UPI Payment QR" width="150" height="150" style={{ borderRadius: '8px', margin: '0 auto', display: 'block' }} />
                    {confirmation.upiUri && (
                      <a href={confirmation.upiUri} style={{ display: 'inline-block', marginTop: '0.4rem', color: '#ea580c', fontWeight: 700, fontSize: '0.82rem' }}>
                        {hi ? 'UPI ऐप में खोलें →' : 'Open in UPI App →'}
                      </a>
                    )}
                  </div>
                )}

                <form onSubmit={submitUtrEvidence} style={{ display: 'grid', gap: '0.45rem', textAlign: 'left', marginTop: '0.75rem' }}>
                  <label style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                    {hi ? '12-अंकों का UPI UTR / संदर्भ नंबर दर्ज करें *' : 'Enter 12-Digit UPI UTR / Reference Number *'}
                    <input
                      type="text"
                      required
                      minLength={8}
                      maxLength={32}
                      placeholder="432198765432"
                      value={utrInput}
                      onChange={(e) => setUtrInput(e.target.value)}
                      style={{ marginTop: '0.25rem', width: '100%', padding: '0.5rem 0.65rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                    />
                  </label>
                  <button type="submit" className="hsr-btn-primary" disabled={evidenceBusy}>
                    {evidenceBusy ? (hi ? 'जमा हो रहा है...' : 'Submitting...') : (hi ? 'UTR प्रमाण जमा करें' : 'Submit UPI UTR Reference')}
                  </button>
                </form>

                {confirmation.r2UploadAvailable ? (
                  <form onSubmit={submitScreenshotEvidence} style={{ display: 'grid', gap: '0.45rem', textAlign: 'left', marginTop: '0.65rem', paddingTop: '0.65rem', borderTop: '1px dashed #cbd5e1' }}>
                    <label style={{ fontSize: '0.76rem', fontWeight: 600 }}>
                      {hi ? 'या भुगतान स्क्रीनशॉट अपलोड करें (PNG/JPG/WEBP)' : 'Or upload payment screenshot (PNG/JPG/WEBP)'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => setScreenshotFile(e.target.files?.[0] || null)}
                        style={{ display: 'block', marginTop: '0.25rem', fontSize: '0.78rem' }}
                      />
                    </label>
                    <button type="submit" className="hsr-btn-secondary" disabled={evidenceBusy || !screenshotFile}>
                      {hi ? 'स्क्रीनशॉट अपलोड करें' : 'Upload Payment Screenshot'}
                    </button>
                  </form>
                ) : (
                  <p style={{ fontSize: '0.76rem', color: '#475569', margin: '0.5rem 0 0' }}>
                    {hi
                      ? 'स्क्रीनशॉट अपलोड अभी बंद है — ऊपर अपना 12-अंकों का UTR दर्ज करें।'
                      : 'Screenshot upload unavailable here — enter your 12-digit UTR above.'}
                  </p>
                )}

                {evidenceError && <p className="hsr-assist-msg is-err" role="alert">{evidenceError}</p>}
              </div>
            )}

            {evidenceSubmitted && (
              <div className="hsr-assist-msg is-ok" role="status">
                {hi
                  ? `प्रमाण प्राप्त हुआ${submittedUtr ? ` (UTR: ${submittedUtr})` : ''}। सत्यापन के बाद बुकिंग पुष्ट होगी।`
                  : `Payment proof received${submittedUtr ? ` (UTR: ${submittedUtr})` : ''}. Our desk/reconciler will confirm your slot shortly.`}
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'center', flexWrap: 'wrap', marginTop: '0.35rem' }}>
              {confirmation.statusToken && (
                <a className="hsr-btn-dark" href={`/booking-status/${confirmation.statusToken}/`}>
                  {hi ? 'लाइव स्टेटस ट्रैक करें' : 'Track Live Status'}
                </a>
              )}
              <a
                className="hsr-btn-primary"
                target="_blank"
                rel="noreferrer"
                href={`https://wa.me/?text=${encodeURIComponent(
                  `HSR Gate Pass ${confirmation.bookingId}: ${confirmation.stationName}, ${confirmation.slotDate}, ${confirmation.slotTimeWindow}`
                )}`}
              >
                {hi ? 'WhatsApp पर साझा करें' : 'Share on WhatsApp'}
              </a>
            </div>
          </div>
        ) : (
          <form onSubmit={submit}>
            <h3>{hi ? 'स्लॉट बुक करें' : 'Book a Testing Slot'}</h3>
            <p className="hsr-booking-station">{station.name}</p>

            <div className="hsr-sheet-disclosure">
              <div className="hsr-sheet-disclosure-title">
                {hi ? 'स्टेशन और PESO लाइसेंस जानकारी (G.S.R. 789(E))' : 'Seller & PESO License Disclosure (G.S.R. 789(E))'}
              </div>
              <div className="hsr-sheet-disclosure-grid">
                <div><span>{hi ? 'कानूनी नाम:' : 'Legal Entity:'}</span> <strong>{legalEntityDisplay}</strong></div>
                <div><span>{hi ? 'PESO लाइसेंस:' : 'PESO License:'}</span> <strong className="hsr-mono">{station.pesoLicense || (hi ? 'असत्यापित' : 'Unverified')}</strong></div>
                <div><span>{hi ? 'PESO वैधता:' : 'Valid Until:'}</span> <strong>{station.pesoValidUntil || (hi ? 'लंबित' : 'Pending')}</strong></div>
                <div><span>{hi ? 'GSTIN / उद्यम:' : 'GSTIN / Udyam:'}</span> <strong className="hsr-mono">{gstinDisplay}</strong></div>
                <div><span>{hi ? 'पता:' : 'Address:'}</span> <strong>{station.addressLine}, {station.district}</strong></div>
                {station.contactPhone && <div><span>{hi ? 'संपर्क:' : 'Phone:'}</span> <strong>{station.contactPhone}</strong></div>}
              </div>
            </div>

            <div className="hsr-booking-fields">
              <label htmlFor="bs-date">{hi ? 'तारीख' : 'Date'}
                <input id="bs-date" type="date" required value={date} min={todayIst} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label htmlFor="bs-class">{hi ? 'वाहन श्रेणी' : 'Vehicle class'}
                <select id="bs-class" value={vehicleClass} onChange={(e) => {
                  const next = e.target.value as 'CAR' | 'TRUCK_BUS';
                  setVehicleClass(next);
                  setCylinders(next === 'TRUCK_BUS' ? 4 : 1);
                }}>
                  <option value="CAR">{hi ? 'कार / ऑटो' : 'Car / Auto'}</option>
                  <option value="TRUCK_BUS">{hi ? 'ट्रक / बस' : 'Truck / Bus'}</option>
                </select>
              </label>
              <label htmlFor="bs-cyls">{hi ? 'सिलेंडर (1–6 ऑनलाइन)' : 'Cylinders (1–6 online)'}
                <input
                  id="bs-cyls"
                  type="number"
                  min={1}
                  max={6}
                  value={cylinders}
                  onChange={(e) => setCylinders(sanitizeCylinderInput(Number(e.target.value), vehicleClass))}
                />
              </label>
              <label htmlFor="bs-reg">{hi ? 'वाहन नंबर' : 'Vehicle No.'}
                <input id="bs-reg" required value={vehicleRegistration} onChange={(e) => setVehicleRegistration(e.target.value.toUpperCase())} />
              </label>
              <label htmlFor="bs-name">{hi ? 'RC पर मालिक का नाम' : <>Owner Name (as on RC)</>}
                <input id="bs-name" required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
              </label>
              <label htmlFor="bs-mobile">{hi ? 'मोबाइल' : 'Mobile'}
                <input id="bs-mobile" required inputMode="tel" pattern="[6-9][0-9]{9}" value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))} />
              </label>
              <label htmlFor="bs-slot">{hi ? 'समय स्लॉट' : 'Time slot'}
                <select id="bs-slot" required value={slotCode} onChange={(e) => setSlotCode(e.target.value)} disabled={loadingSlots}>
                  <option value="">--</option>
                  {availableSlots.map((slot) => (
                    <option key={slot.slotCode} value={slot.slotCode}>
                      {slot.slotStartTime}–{slot.slotEndTime}
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor="bs-reporting-hour">{hi ? '1-घंटे का रिपोर्टिंग समय *' : '1-Hr Arrival Time *'}
                <select
                  id="bs-reporting-hour"
                  required
                  value={activeReportingHour}
                  onChange={(e) => setReportingSlotTime(e.target.value)}
                  disabled={loadingSlots || !slotCode}
                >
                  {reportingHourOptions.map((hr) => (
                    <option key={hr} value={hr}>{hr}</option>
                  ))}
                </select>
              </label>
            </div>
            {slotCode && activeReportingHour && (
              <p className="hsr-arrival-note" style={{ margin: '0 0 0.65rem', padding: '0.45rem 0.65rem', borderRadius: '8px', background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46', fontSize: '0.78rem', fontWeight: 600 }}>
                {formatArrivalNote(activeReportingHour, hi)}
              </p>
            )}
            <div className="hsr-booking-fees">
              <span>
                {hi ? 'स्टेशन गेट पर देय:' : 'Paid at Station Gate:'}{' '}
                <strong>
                  {isCallForPrice
                    ? hi
                      ? 'स्टेशन से पूछें'
                      : 'Call station for tariff'
                    : vehicleClass === 'TRUCK_BUS'
                      ? `₹${gateTotalPayable} (₹${stationTariff}/cyl × ${cylinders})`
                      : `₹${gateTotalPayable}`}
                </strong>
              </span>
              <span>
                {feeLabel}: <strong>₹{slotPassFee}</strong>{' '}
                <small style={{ color: '#64748b' }}>
                  ({platformMeta?.gstEnabled ? (hi ? '18% GST सहित' : 'incl. 18% GST') : (hi ? '0% GST' : '0% GST')})
                </small>
              </span>
            </div>

            <div className="hsr-sheet-disclosure" style={{ marginBottom: '0.75rem' }}>
              <div style={{ fontSize: '0.76rem', color: '#334155', lineHeight: 1.45 }}>
                {slotPassFee === 0
                  ? (hi
                      ? '₹0 HSR ऑनलाइन शुल्क — निःशुल्क ऑनलाइन बुकिंग व कोई नो-शो कटौती नहीं। स्टेशन गेट पर टेस्टिंग शुल्क दें।'
                      : '₹0 HSR platform fee — free online reservation with zero online deduction. Pay station gate tariff directly at the station.')
                  : effectiveRefundPolicy === 'NON_REFUNDABLE_NO_SHOW'
                    ? (hi
                        ? 'पेड ऑनलाइन स्लॉट पास ग्राहक नो-शो या देर से रद्द करने पर नॉन-रिफंडेबल है (स्टेशन की गलती पर 100% रिफंड लागू रहेगा)।'
                        : 'Platform pass fee is non-refundable on customer no-show or late cancellation (100% refundable if station fault or cancellation).')
                    : dynamicNoshowPenalty > 0
                      ? (hi
                          ? `12 घंटे पहले तक निःशुल्क रद्दीकरण और स्टेशन रद्द होने पर 100% रिफंड (5–7 कार्यदिवस)। पेड भारी ट्रक लेट नो-शो स्टेशन विभाजन: ₹${dynamicNoshowPenalty}।`
                          : `12-hour free cancellation & reciprocal 100% refund on station fault (5–7 business days). Paid heavy-truck late no-show station split: ₹${dynamicNoshowPenalty}.`)
                      : (hi
                          ? '12 घंटे पहले तक निःशुल्क रद्दीकरण और स्टेशन रद्द होने पर 100% रिफंड (5–7 कार्यदिवस)।'
                          : '12-hour free cancellation & reciprocal 100% refund on station fault (5–7 business days).')}
                <div style={{ marginTop: '0.3rem', color: '#475569' }}>
                  {hi ? 'शिकायत अधिकारी:' : 'Grievance Officer:'} {grievanceName} ({grievanceEmail}, {grievancePhone})
                </div>
              </div>
            </div>

            <label className="hsr-sheet-consent">
              <input
                type="checkbox"
                required
                checked={acceptedDisclosures}
                onChange={(e) => setAcceptedDisclosures(e.target.checked)}
              />
              <span>
                {hi ? (
                  <>
                    मैं कन्फर्म करता हूँ कि गाड़ी खाली CNG टैंक (&lt;10% प्रेशर) और असली RC के साथ आएगी, और मैं{' '}
                    <a href="/hi/terms/" target="_blank" rel="noreferrer">नियम व शर्तें</a>,{' '}
                    <a href="/hi/refund/" target="_blank" rel="noreferrer">कैंसिलेशन व रिफंड पॉलिसी</a> और{' '}
                    <a href="/hi/legal/grievance/" target="_blank" rel="noreferrer">शिकायत अधिकारी नियम</a> स्वीकार करता हूँ।
                  </>
                ) : (
                  <>
                    I confirm my vehicle will arrive with &lt;10% CNG pressure and original RC, and accept the{' '}
                    <a href="/terms/" target="_blank" rel="noreferrer">Terms</a>,{' '}
                    <a href="/refund/" target="_blank" rel="noreferrer">Refund Policy</a> &amp;{' '}
                    <a href="/legal/grievance/" target="_blank" rel="noreferrer">Grievance Disclosure</a>.
                  </>
                )}
              </span>
            </label>

            {cylinders > 6 && (
              <p className="hsr-assist-msg" role="note">
                {hi
                  ? '7–12 सिलेंडर ऑनलाइन सेल्फ-सर्विस में उपलब्ध नहीं हैं — फ्लीट / फोन सहायता के लिए कॉल करें:'
                  : '7–12 cylinders require HSR Fleet / Phone Concierge instead of self-service:'}{' '}
                <a href={localeHref('/#book-cng', locale)}>{hi ? 'Fleet / Phone Support kholein' : 'Open Fleet Concierge'}</a>
                {station.contactPhone ? ` (${station.contactPhone})` : ''}
              </p>
            )}
            {error && <p className="hsr-assist-msg is-err" role="alert">{error}</p>}
            <button type="submit" className="hsr-btn-primary" disabled={submitting || !slotCode || cylinders > 6}>
              {submitting ? (hi ? 'बुक हो रहा है...' : 'Booking...') : (hi ? 'Gate Pass बुक करें' : 'Book Gate Pass')}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
