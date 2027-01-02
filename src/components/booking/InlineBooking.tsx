import { nextReportingDate } from '../../lib/next-reporting';
import { bookingFee } from '../../lib/booking-fee';
import MobileField from '../common/MobileField';
import { buildPublicWhatsAppUrl, buildStationWhatsAppEnquiryMessage, generateEnquiryRefCode, normalizeIndianMobileDigits } from '../../lib/crm-refs';
import {onlineCount} from '../../lib/booking-policy';
import {CylinderPicker} from '../booking/CylinderPicker';
import { validateVehicleRegistration } from '../../lib/vehicle-registration';
import React, { useEffect, useState } from 'react';
import { nextWeekdayInIndia, todayInIndia } from '../../lib/expiry';
import { splitInclusiveGst } from '../../lib/pricing';
import { checkoutPrice } from '../../lib/stations-shared';
import type { PublicStationItem } from '../../lib/stations-public';
import SellerDetails from './SellerDetails';
import { selectableSlots, checkoutTerms, type AvailabilityData } from './checkout-terms';
import './booking.css';

type Vehicle = 'CAR' | 'TRUCK' | 'BUS';
interface Props {
  stations: PublicStationItem[];
  initialStationId?: string;
  initialRegistration?: string;
  initialVehicleClass?: Vehicle;
  initialCylinders?: number;
  locale: 'en' | 'hi';
  deskWhatsapp?:string|null;
  stationPhone?: string;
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

export default function InlineBooking({
  stations,
  initialStationId,
  initialRegistration = '',
  initialVehicleClass = 'CAR',
  initialCylinders,
  locale,
  stationPhone,deskWhatsapp,
}: Props) {
  const [ready, setReady] = useState(false);
  const [refCode,setRefCode]=useState('');
  useEffect(() => { setRefCode(generateEnquiryRefCode()); setReady(true); }, []);
  const hi = locale === 'hi';
  const desk = stationPhone && stationPhone !== 'SETUP_REQUIRED' ? stationPhone : '+919910055355';
  const [vehicleClass, setVehicleClass] = useState<Vehicle>(initialVehicleClass);
  const [pickedCount,setPickedCount]=useState(Boolean(initialRegistration) || (initialCylinders ?? 0) > 8);
  const [cylinders, setCylinders] = useState(initialCylinders ?? (vehicleClass === 'CAR' ? 1 : 4));
  const [date, setDate] = useState(() => nextWeekdayInIndia());
  const [revision, setRevision] = useState(0);
  const [time, setTime] = useState('');
  const [driver, setDriver] = useState(false);
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [stationId, setStationId] = useState(initialStationId || '');
  const eligible = stations.filter(
    (s) => s.canBookOnline && (vehicleClass === 'CAR' ? s.supportsCars : s.supportsHeavyTrucks),
  );
  const station =
    eligible.find((s) => s.id === stationId);
  const [availability, setAvailability] = useState<
    { key: string; data: AvailabilityData<Slot> | null } | null
  >(null);
  const [vehicleRegistration, setVehicleRegistration] = useState(initialRegistration);
  const rc = validateVehicleRegistration(vehicleRegistration, locale);
  const rcError = vehicleRegistration.length > 0 && !rc.valid ? rc.error : undefined;
  const [ownerName, setOwnerName] = useState('');
  const [mobile, setMobile] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [acceptedDisclosures, setAcceptedDisclosures] = useState(false);
  const [confirmation, setConfirmation] = useState<any>(null);
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `hsr_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
  );

  // Payment evidence state after reservation
  const [utrInput, setUtrInput] = useState('');
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceError, setEvidenceError] = useState('');
  const [evidenceSubmitted, setEvidenceSubmitted] = useState(false);
  const [submittedUtr, setSubmittedUtr] = useState('');
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const key =
    station && date && onlineCount(cylinders)
      ? new URLSearchParams({
          stationId: station.id,
          vehicleClass,
          date,
          cylinderCount: String(cylinders),
        }).toString()
      : '';
  const found = React.useRef<typeof availability>(null);
  useEffect(() => {
    setAcceptedDisclosures(false);
    setError('');
    setTime('');
    const match = found.current;
    found.current = null;
    if (match && match.key === key) {
      setAvailability(match);
      return;
    }
    setAvailability(null);
    if (!key) return;
    const controller = new AbortController();
    fetch('/api/booking/reserve-slot/?' + key, { signal: controller.signal, cache: 'no-store' })
      .then(async (res) => {
        const json = (await res.json()) as { data?: AvailabilityData<Slot> };
        if (!res.ok || !json.data?.platform || !Array.isArray(json.data.slots)) throw Error();
        if (!controller.signal.aborted) setAvailability({ key, data: json.data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setAvailability({ key, data: null });
      });
    return () => controller.abort();
  }, [key, vehicleClass, revision]);

  const stationSelect = React.useRef<HTMLSelectElement>(null);
  const [scan, setScan] = useState<'idle'|'busy'|'none'|'failed'>('idle');
  const scanController = React.useRef<AbortController | null>(null);
  useEffect(() => {
    setScan('idle');
    return () => scanController.current?.abort();
  }, [key, revision]);
  async function findNext() {
    if (!station || !key) return;
    scanController.current?.abort();
    const controller = new AbortController();
    scanController.current = controller;
    const {signal} = controller;
    setScan('busy');
    try {
      const day = await nextReportingDate(date, station.pesoValidUntil, async candidate => {
        const params = new URLSearchParams(key);
        params.set('date', candidate);
        const response = await fetch('/api/booking/reserve-slot/?' + params, {signal, cache:'no-store'});
        if (!response.ok) throw Error();
        const {data} = await response.json() as {data: AvailabilityData<Slot>};
        signal.throwIfAborted();
        if (data.platform.bookingEnabled !== true) {
          setAvailability({ key, data });
          throw Error('paused');
        }
        if (!selectableSlots(data, vehicleClass, cylinders).length) return false;
        found.current = { key: params.toString(), data };
        return true;
      }, signal);
      if (signal.aborted) return;
      if (day) { setDate(day); setScan('idle'); }
      else setScan('none');
    } catch {
      if (!signal.aborted) setScan('failed');
    }
  }

  const current = availability?.key === key ? availability : null;
  const paused = current?.data && current.data.platform.bookingEnabled !== true;
  const availableSlots = selectableSlots(current?.data, vehicleClass, cylinders);
  const times = Array.from(new Set(availableSlots.flatMap(s => s.reportingHours ?? [])));
  const slot = availableSlots.find(s => s.reportingHours?.includes(time));
  const live = current?.data?.station;
  const summary = live?.pricingSummary ?? station?.pricingSummary;
  const quote = checkoutPrice(summary?.priceVisibility === 'CONFIRMED' ? summary.classes[vehicleClass] : null, cylinders);
  const fee = live
    ? live.feeModel === 'CUSTOMER_PLATFORM_FEE'
      ? Number((vehicleClass === 'CAR' ? live.defaultCarPlatformFeeInr : live.defaultTruckFlatPlatformFeeInr) ?? 0)
      : 0
    : vehicleClass === 'CAR' ? station?.carPlatformFeeInr : station?.truckPlatformFeeInr;
  // Availability returns the effective policy, including any station override.
  const feeBasis = live?.feeBasis ?? station?.feeBasis;
  const feeAmount = bookingFee(fee ?? 0, feeBasis, Number.isSafeInteger(cylinders) && cylinders > 0 ? cylinders : 1);
  const gstActive = Boolean(current?.data?.platform?.gstEnabled);
  const gstRateBps = gstActive ? Number(current?.data?.platform?.gstRateBps ?? 1800) : 0;
  const gstBreakdown = feeAmount > 0 && gstRateBps > 0 ? splitInclusiveGst(feeAmount * 100, gstRateBps) : null;
  const paiseToInr = (p: number) => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 });
  const terms = checkoutTerms(feeAmount, null, current?.data ?? null, hi);
  const money = (amount: number) => '₹' + amount.toLocaleString('en-IN');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (terms === null || !station || !slot || !acceptedDisclosures || submitting || !onlineCount(cylinders)) return;
    if (!rc.valid) { setError(rc.error || 'Invalid RC'); return; }
    const slotCode = slot.slotCode;
    setError('');
    const cleanMobile = normalizeIndianMobileDigits(mobile);
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      setError(
        hi
          ? 'कृपया 6–9 से शुरू होने वाला 10 अंकों का मान्य भारतीय मोबाइल नंबर दर्ज करें।'
          : 'Please enter a valid 10-digit Indian mobile number starting with 6–9.',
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
          reportingSlotTime: time,
          vehicleRegistration: rc.normalized,
          vehicleClass,
          bookedCylinderCount: cylinders,
          customerName: ownerName,
          driverName: driver ? driverName.trim() || undefined : undefined,
          driverMobile: driver ? driverMobile.trim() || undefined : undefined,
          customerMobile: cleanMobile,
          bookingSource: 'DIRECT_WEB',
          acceptedDisclosures,
          reviewedTerms: {
            stationTotal: quote.total,
            platformFee: feeAmount,
            policy: current?.data?.platform.feeRefundPolicy ?? null,
          },
          emptyTankConfirmed: true,
          idempotencyKey,
        }),
      });
      const payload: any = await response.json();
      const bookingData = payload?.data;
      if (!response.ok || payload?.success === false || !bookingData?.bookingId) {
        if (payload?.error?.code === 'TERMS_CHANGED') {
          setAcceptedDisclosures(false);
          setRevision(value => value + 1);
        }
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
    if (!/^\d{12}$/.test(cleanUtr)) {
      setEvidenceError(
        hi
          ? 'कृपया 12 अंकों का वैध UPI UTR दर्ज करें।'
          : 'Please enter a valid 12-digit UPI UTR / transaction reference.',
      );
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
  if (confirmation)
    return (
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
        <p>
          <strong>{confirmation.bookingId}</strong>
        </p>
        <p>
          {confirmation.stationName} · {confirmation.slotDate} (
          {(confirmation.reportingSlotTime || time).replace(/^0/, '')})
        </p>
        {confirmation.arrivalNote && (
          <p
            className="hsr-arrival-banner"
            style={{
              fontSize: '0.8rem',
              color: '#065f46',
              background: '#ecfdf5',
              padding: '0.45rem 0.65rem',
              borderRadius: '8px',
              border: '1px solid #a7f3d0',
            }}
          >
            {confirmation.arrivalNote}
          </p>
        )}
        <p>
          {hi ? 'वाहन:' : 'Vehicle:'} {confirmation.vehicleRegistration}
        </p>
        <div className="hsr-sheet-disclosure" style={{ textAlign: 'left' }}>
          <div>
            <div>Slot Pass: {money(confirmation.platformFeeInr)}</div>
            <div>
              Pay at Station:{' '}
              {confirmation.stationPayableInr === quote.total ? quote.label : confirmation.stationPayableDisplay}
            </div>
          </div>
          <div style={{ marginTop: '0.3rem', fontSize: '0.78rem', color: '#475569' }}>
            {confirmation.platformFeeInr === 0
              ? hi
                ? '₹0 ऑनलाइन शुल्क — स्लॉट से 12 घंटे पहले तक निःशुल्क रद्दीकरण; कोई नो-शो शुल्क कटौती नहीं।'
                : '₹0 HSR online fee — free cancellation & zero online deduction; station fee paid directly at gate.'
              : confirmation.feeRefundPolicy === 'NON_REFUNDABLE_NO_SHOW'
                ? hi
                  ? 'ग्राहक नो-शो / लेट कैंसिलेशन पर ऑनलाइन पास शुल्क रिफंड नहीं होगा (स्टेशन की गलती पर 100% रिफंड लागू)।'
                  : 'Platform convenience fee is non-refundable on no-show or late cancellation (100% refundable if station fault).'
                : Number(confirmation.truckNoshowStationShareInr ?? 0) > 0
                  ? hi
                    ? `12 घंटे पहले निःशुल्क रद्दीकरण व स्टेशन त्रुटि पर 100% रिफंड (5–7 कार्यदिवस)। भारी ट्रक लेट नो-शो विभाजन: ₹${confirmation.truckNoshowStationShareInr}।`
                    : `12-hour free cancellation & 100% refund on station fault (5–7 business days). Heavy-truck late no-show station split: ₹${confirmation.truckNoshowStationShareInr}.`
                  : hi
                    ? '12 घंटे पहले निःशुल्क रद्दीकरण व स्टेशन त्रुटि पर 100% रिफंड (5–7 कार्यदिवस)।'
                    : '12-hour free cancellation & 100% refund on station fault (5–7 business days).'}
          </div>
        </div>

        {confirmation.platformFeeInr > 0 && confirmation.status === 'PENDING' && !evidenceSubmitted && (
          <div className="hsr-sheet-payment-box">
            {confirmation.upiQrDataUrl && (
              <div className="hsr-sheet-qr-wrap">
                <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: '0.4rem' }}>
                  {hi
                    ? `UPI QR स्कैन करें (₹${confirmation.platformFeeInr})`
                    : `Scan UPI QR (₹${confirmation.platformFeeInr})`}
                </div>
                <img
                  src={confirmation.upiQrDataUrl}
                  alt="UPI Payment QR"
                  width="150"
                  height="150"
                  style={{ borderRadius: '8px', margin: '0 auto', display: 'block' }}
                />
                {confirmation.upiUri && (
                  <a
                    href={confirmation.upiUri}
                    style={{
                      display: 'inline-block',
                      marginTop: '0.4rem',
                      color: '#ea580c',
                      fontWeight: 700,
                      fontSize: '0.82rem',
                    }}
                  >
                    {hi ? 'UPI ऐप में खोलें →' : 'Open in UPI App →'}
                  </a>
                )}
              </div>
            )}

            <form
              onSubmit={submitUtrEvidence}
              style={{ display: 'grid', gap: '0.45rem', textAlign: 'left', marginTop: '0.75rem' }}
            >
              <label style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                {hi ? '12-अंकों का UPI UTR / संदर्भ नंबर दर्ज करें *' : 'Enter 12-Digit UPI UTR / Reference Number *'}
                <input
                  type="text"
                  required
                  minLength={12}
                  maxLength={12}
                  placeholder="432198765432"
                  inputMode="numeric"
                  value={utrInput}
                  onChange={(e) => setUtrInput(e.target.value)}
                  style={{
                    marginTop: '0.25rem',
                    width: '100%',
                    padding: '0.5rem 0.65rem',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                  }}
                />
              </label>
              <button type="submit" className="hsr-btn-primary" disabled={evidenceBusy}>
                {evidenceBusy
                  ? hi
                    ? 'जमा हो रहा है...'
                    : 'Submitting...'
                  : hi
                    ? 'UTR प्रमाण जमा करें'
                    : 'Submit UPI UTR Reference'}
              </button>
            </form>

            {confirmation.r2UploadAvailable ? (
              <form
                onSubmit={submitScreenshotEvidence}
                style={{
                  display: 'grid',
                  gap: '0.45rem',
                  textAlign: 'left',
                  marginTop: '0.65rem',
                  paddingTop: '0.65rem',
                  borderTop: '1px dashed #cbd5e1',
                }}
              >
                <label style={{ fontSize: '0.76rem', fontWeight: 600 }}>
                  {hi
                    ? 'या भुगतान स्क्रीनशॉट अपलोड करें (PNG/JPG/WEBP)'
                    : 'Or upload payment screenshot (PNG/JPG/WEBP)'}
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

            {evidenceError && (
              <p className="hsr-assist-msg is-err" role="alert">
                {evidenceError}
              </p>
            )}
          </div>
        )}

        {evidenceSubmitted && (
          <div className="hsr-assist-msg is-ok" role="status">
            {hi
              ? `प्रमाण प्राप्त हुआ${submittedUtr ? ` (UTR: ${submittedUtr})` : ''}। सत्यापन के बाद बुकिंग पुष्ट होगी।`
              : `Payment proof received${submittedUtr ? ` (UTR: ${submittedUtr})` : ''}. Our desk/reconciler will confirm your slot shortly.`}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            gap: '0.6rem',
            justifyContent: 'center',
            flexWrap: 'wrap',
            marginTop: '0.35rem',
          }}
        >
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
              `HSR Gate Pass ${confirmation.bookingId}: ${confirmation.stationName}, ${confirmation.slotDate}, ${time}`,
            )}`}
          >
            {hi ? 'WhatsApp पर साझा करें' : 'Share on WhatsApp'}
          </a>
        </div>
      </div>
    );

  const assisted = !onlineCount(cylinders);
  const deskNumber = deskWhatsapp?.replace(/\D/g,'') || desk.replace(/\D/g,'');
  const message = assisted && cylinders > 0 ? buildStationWhatsAppEnquiryMessage({
    stationName: station?.name || (hi ? 'नज़दीकी केंद्र' : 'a nearby centre'),
    vehicleLabel: vehicleClass, cylinderCount: cylinders, hindi: hi, mode: 'PARTNER', refCode
  }) : '';
  const prefix = hi ? '/hi' : '';
  return (
    <form className="hsr-checkout" onSubmit={submit}>
      {!station && !assisted && eligible.length > 0 && <button type="button" onClick={() => {
        stationSelect.current?.scrollIntoView({block:'center'});
        stationSelect.current?.focus({preventScroll:true});
      }}>{hi ? 'पहले केंद्र चुनकर समय देखें' : 'Choose a centre first to see times'}</button>}
      <fieldset>
        <legend>1 · {hi ? 'वाहन और सिलेंडर' : 'Vehicle & Cylinders'}</legend>
        <div className="vehicle-choice">
          {(['CAR', 'TRUCK', 'BUS'] as const).map((kind, i) => (
            <button
              key={kind}
              type="button"
              aria-pressed={vehicleClass === kind}
              onClick={() => {
                setVehicleClass(kind);
                if(!pickedCount) setCylinders(kind === 'CAR' ? 1 : 4);
              }}
            >
              {(hi ? ['कार', 'ट्रक', 'बस'] : ['Car', 'Truck', 'Bus'])[i]}
            </button>
          ))}
        </div>
        <CylinderPicker value={cylinders} hi={hi} onChange={n=>{setPickedCount(true);setCylinders(n)}}/>
        {assisted ? (
          <>
          <p role="status">{!cylinders ? (hi ? 'सही संख्या चुनें' : 'Choose the exact quantity') :
            cylinders > 12 ? (hi ? '13 या अधिक सिलेंडर के लिए एचएसआर डेस्क से संपर्क करें।' : '13 or more cylinders — contact HSR Desk.') :
            (hi ? 'एक वाहन के लिए बुकिंग सहायता' : 'Assisted booking for one vehicle')}</p>
          {station && <strong>{station.name}</strong>}
          <a href={'tel:' + desk}>{hi ? 'एचएसआर डेस्क को कॉल करें' : 'Call HSR Desk'} · {desk}</a>
          {message && <>
            <a href={buildPublicWhatsAppUrl(deskNumber, message)}>{hi ? 'व्हाट्सऐप पर एचएसआर डेस्क' : 'WhatsApp HSR Desk'}</a>
            <a href={buildPublicWhatsAppUrl(deskNumber, message + (hi ? ' कृपया मुझे कॉल करें।' : ' Please call me back.'))}>
              {hi ? 'व्हाट्सऐप से कॉल का अनुरोध करें' : 'Request a callback via WhatsApp'}
            </a>
          </>}
          </>
        ) : (
          <label>
            {hi ? 'वाहन नंबर' : 'Vehicle registration'}
            <input
              required
              minLength={4}
              maxLength={20}
              placeholder={hi ? 'जैसे HR26AB1234' : 'e.g. HR26AB1234'}
              aria-invalid={Boolean(rcError)}
              aria-describedby={rcError ? 'rc-error' : undefined}
              value={vehicleRegistration}
              onChange={(e) => setVehicleRegistration(e.target.value.toUpperCase())}
            />
            <span id="rc-error" aria-live="polite">{rcError}</span>
          </label>
        )}
      </fieldset>
      {!assisted && (
        <>
          <fieldset>
            <legend>2 · {hi ? 'संपर्क' : 'Contact Details'}</legend>
            <label>
              {hi ? 'वाहन मालिक का नाम (RC के अनुसार)' : 'Vehicle Owner Name (as on RC)'}
              <input
                required
                autoComplete="name"
                minLength={2}
                maxLength={120}
                placeholder={hi ? 'जैसे रमेश कुमार' : 'e.g. Ramesh Kumar'}
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
              />
            </label>
            <label>
              {hi ? 'मोबाइल नंबर' : 'Mobile Number'}
              <MobileField hi={hi} value={mobile} onChange={setMobile} required />
            </label>
            <label className="check">
              <input type="checkbox" checked={driver} onChange={(e) => setDriver(e.target.checked)} />
              {hi
                ? 'कोई और वाहन ला रहा है? (ड्राइवर / फ्लीट)'
                : 'Someone else bringing the vehicle? (Driver / Fleet)'}
            </label>
            {driver && (
              <>
                <label>
                  {hi ? 'ड्राइवर का नाम' : 'Driver Name'}
                  <input
                    minLength={2}
                    maxLength={120}
                    placeholder={hi ? 'जैसे सुरेश कुमार' : 'e.g. Suresh Kumar'}
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                  />
                </label>
                <label>
                  {hi ? 'ड्राइवर का मोबाइल' : 'Driver Mobile'}
                  <MobileField hi={hi} value={driverMobile} onChange={setDriverMobile} />
                </label>
              </>
            )}
          </fieldset>
          <fieldset>
            <legend>3 · {hi ? 'दिन और समय' : 'Date & Time'}</legend>
            <div className="when">
              <label>
                {hi ? 'तारीख' : 'Date'}
                <input
                  type="date"
                  required
                  disabled={!ready}
                  min={todayInIndia()}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <label>
                {hi ? 'समय' : 'Time'}
                <select
                  required
                  disabled={!times.length} value={time}
                  onChange={(e) => {
                    setTime(e.target.value);
                    setAcceptedDisclosures(false);
                  }}
                >
                  <option value="">{times.length ? (hi ? 'समय चुनें' : 'Choose time') : (hi ? 'समय नहीं' : 'No times')}</option>
                  {times.map((t) => (
                    <option key={t} value={t}>
                      {t.replace(/^0/, '')}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {times.length > 0 && !time && <p role="status">
              {hi ? `${times.length} समय उपलब्ध हैं। ऊपर समय चुनें।` : `${times.length} available. Choose a reporting time above.`}
            </p>}
          </fieldset>
          <fieldset>
            <legend>4 · {hi ? 'स्टेशन चुनें और पुष्टि करें' : 'Choose Testing Station & Confirm'}</legend>
            <label>
              {hi ? 'टेस्टिंग स्टेशन' : 'Testing Station'}
              <select ref={stationSelect} required value={station?.id || ''} onChange={(e) => setStationId(e.target.value)}>
                <option value="">{hi ? 'स्टेशन चुनें' : 'Select an eligible station'}</option>
                {eligible.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {stationId && !station && <p role="status">{hi ? 'यह स्टेशन उपलब्ध नहीं है।' : 'Selected station unavailable for this vehicle.'}</p>}
            {station ? (
              <>
                <div>{station.addressLine}</div>
                <div className="seller-summary-inline">
                  <strong>{station.legalEntityName || station.name}</strong>
                  {' · '}
                  {hi ? 'PESO लाइसेंस' : 'PESO'}: <code>{station.pesoLicense || (hi ? 'लंबित' : 'Pending')}</code>
                  {station.gstin ? (
                    <>
                      {' · '}GSTIN: <code>{station.gstin}</code>
                    </>
                  ) : null}
                </div>
                <SellerDetails station={station} hi={hi} />
                <a href="/legal/grievance/" target="_blank" rel="noreferrer">
                  {hi ? 'शिकायत सहायता' : 'Grievance support'}
                </a>
                <div className="totals">
                  <div>
                    {hi ? 'स्लॉट पास' : 'HSR Slot Pass'}: <strong>{money(feeAmount)}</strong>
                    {feeBasis === 'CYLINDER' && feeAmount > 0 && ` (${money(fee ?? 0)} × ${cylinders})`}
                  </div>
                  <div>
                    {hi ? 'स्टेशन पर दें' : 'Pay at Station'}: <strong>{quote.label}</strong>
                  </div>
                </div>
                {gstBreakdown ? (
                  <p className="fee-gst-note">
                    {hi ? '18% GST सहित' : `Includes ${gstRateBps / 100}% GST`}: {paiseToInr(gstBreakdown.taxableValuePaise)} + {paiseToInr(gstBreakdown.cgstPaise)} CGST + {paiseToInr(gstBreakdown.sgstPaise)} SGST
                  </p>
                ) : feeAmount > 0 ? (
                  <p className="fee-gst-note">
                    {hi ? 'अलग ऑनलाइन पास शुल्क (स्टेशन शुल्क से अलग)।' : 'Separate online pass fee (paid apart from station gate tariff).'}
                  </p>
                ) : null}
                {feeAmount > 0 && (
                  <p className="upi-method-note">
                    {hi
                      ? 'भुगतान विधि: अगले चरण में UPI QR स्कैन करें और 12-अंकों का UTR या स्क्रीनशॉट जमा करें (मैन्युअल सत्यापन)।'
                      : 'Payment method: Scan UPI QR on the next step and submit your 12-digit UTR or screenshot (manual verification before confirmation).'}
                  </p>
                )}
                {revision > 0 && !time && <p role="status">{hi ? 'दरें या शर्तें बदल गई हैं। समीक्षा करके समय फिर चुनें।' : 'Rates or terms changed. Please review and select a time again.'}</p>}
                {!times.length && (
                  <p role="status">
                    {!current
                      ? hi ? 'उपलब्धता जाँच रहे हैं…' : 'Checking availability…'
                    : paused ? (hi ? 'ऑनलाइन बुकिंग अभी बंद है। एचएसआर डेस्क से संपर्क करें।' : 'Online booking is paused. Contact HSR Desk.')
                    : !current.data
                        ? hi ? 'उपलब्धता जाँची नहीं जा सकी। दूसरी तारीख या स्टेशन चुनें।' : 'Could not check availability. Try another date or station.'
                        : hi
                          ? 'दूसरी तारीख, समय या स्टेशन चुनें।'
                          : 'No slot available. Choose another date, time or station.'}
                  </p>
                )}
                {current && !times.length && <div>
                  {current.data && !paused && terms !== null && <button type="button" disabled={scan === 'busy'} onClick={findNext}>
                    {scan === 'busy' ? (hi ? 'समय जाँच रहे हैं…' : 'Checking dates…') :
                      (hi ? 'अगली उपलब्ध तारीख खोजें' : 'Find next available date')}
                  </button>}
                  {scan === 'none' && <p role="status">{hi ? 'अगले 14 दिनों में कोई पात्र समय नहीं मिला।' : 'No eligible time found within the next 14 days.'}</p>}
                  {!paused && scan === 'failed' && <p role="alert">{hi ? 'तारीख जाँची नहीं जा सकी।' : 'Could not check later dates.'}</p>}
                  <a href={'tel:' + desk}>{hi ? 'एचएसआर डेस्क से सहायता लें' : 'Call HSR Desk for help'}</a>
                </div>}
                {current?.data && terms === null && <p role="status">{hi ? 'रिफंड की शर्तें उपलब्ध नहीं हैं। भुगतान वाली बुकिंग रुकी है।' : 'Refund terms unavailable. Paid booking paused.'}</p>}
                {terms && <p id="booking-cancellation-terms">{terms}</p>}
                <label className="check">
                  <input
                    id="booking-terms-checkbox"
                    disabled={!slot || terms === null}
                    aria-describedby={terms ? 'booking-cancellation-terms' : undefined}
                    type="checkbox"
                    required
                    checked={acceptedDisclosures}
                    onChange={(e) => setAcceptedDisclosures(e.target.checked)}
                  />
                  <span>
                    {terms && (hi
                      ? 'मैं ऊपर दी गई रद्द करने की शर्तें स्वीकार करता हूँ। '
                      : 'I accept the cancellation terms above. ')}
                    {hi
                      ? 'मैं मूल RC लाऊँगा और CNG 10% से कम रखूँगा। मैं सहमत हूँ '
                      : 'I’ll bring the original RC and arrive with less than 10% CNG. I accept the seller details and '}
                    {['terms', 'privacy', 'refund', 'disclaimer'].map((path, i) => (
                      <React.Fragment key={path}>
                        {i > 0 && ' · '}
                        <a target="_blank" rel="noreferrer" href={prefix + '/' + path + '/'}>
                          {
                            (hi
                              ? ['शर्तें', 'गोपनीयता', 'रिफंड', 'अस्वीकरण']
                              : ['Terms', 'Privacy', 'Refund Policy', 'Disclaimer'])[i]
                          }
                        </a>
                      </React.Fragment>
                    ))}
                  </span>
                </label>
                {error && <p role="alert">{error}</p>}
                <button className="confirm" type="submit" disabled={!slot || terms === null || submitting}>
                  {submitting ? '…' : hi ? 'स्लॉट बुक करें' : 'Book Testing Slot'}
                </button>
                {!submitting && current && (!slot || terms === null) && (
                  <p className="checkout-disabled-hint">
                    {terms === null
                      ? hi
                        ? 'रिफंड शर्तें लोड न होने से बुकिंग रुकी है।'
                        : 'Booking paused until refund terms load.'
                      : !times.length
                        ? hi
                          ? 'आगे बढ़ने के लिए उपलब्ध तारीख चुनें।'
                          : 'Select an available date above to continue.'
                        : hi
                          ? 'आगे बढ़ने के लिए रिपोर्टिंग समय चुनें।'
                          : 'Select a reporting time above to enable booking.'}
                  </p>
                )}
              </>
            ) : (
              <p role="status">
                {eligible.length ? (hi ? 'कृपया टेस्टिंग स्टेशन चुनें।' : 'Please choose a testing station.') : <>
                  {hi ? 'इस वाहन के लिए ऑनलाइन स्लॉट नहीं हैं।' : 'No online slots for this vehicle.'}{' '}
                  <a href={'tel:' + desk}>{hi ? 'HSR डेस्क को कॉल करें' : 'Call HSR Desk'}</a>
                </>}
              </p>
            )}
          </fieldset>
        </>
      )}
    </form>
  );
}
