import { readApiJson } from '../../lib/client-api';
import { useCallback, useEffect, useState } from 'react';
import '../../styles/admin.css';
import { validateVehicleRegistration } from '../../lib/vehicle-registration';

type Locale = 'en' | 'hi';
type ConciergeStation = {
  id: string; name: string; district: string; city_or_hub: string;
  car_station_tariff_inr: number; truck_station_tariff_per_cyl_inr: number | null;
  default_car_platform_fee_inr: number; default_truck_flat_platform_fee_inr: number;
  onboarding_status: string; is_owned_by_hsr: number;
};
type DueSoonItem = {
  registration: string; displayRegNo: string; vehicleClass: 'CAR' | 'TRUCK_BUS';
  cylinderCount: number; dueDate: string | null; daysRemaining: number | null;
  ownerName: string; mobile: string | null; source: string;
};
type StationBookingItem = {
  id: string; station_id: string; station_name: string; slot_date: string; slot_code: string;
  reporting_slot_time?: string | null;
  vehicle_class: string; booked_cylinder_count: number; vehicle_registration: string;
  customer_name: string | null; customer_mobile: string | null;
  station_payable_inr: number; platform_fee_inr: number; platformFeeLabel: string; status: string;
  payment_state?: string | null;
  driverMessage: string; driverWhatsappUrl: string | null;
  ownerMessage: string; ownerWhatsappUrl: string | null;
};
type StationSlot = {
  slotCode: string; slotStartTime: string; slotEndTime: string; vehicleClass: string;
  isAvailable: boolean; remainingVehicles: number; remainingCylinders: number;
};

const vehicleTypes = [
  'Passenger Car / Taxi / Van',
  'Auto / 3-Wheeler',
  'Mini-Truck / Tempo / LCV',
  'Heavy Truck',
  'Bus',
  'Other',
];

function isHeavyVehicleType(v: string): boolean {
  const u = v.toUpperCase();
  return u.includes('TRUCK') || u.includes('BUS');
}

const copy = {
  en: {
    eyebrow: 'Operations / Reception & Concierge', title: 'Daily Booking & Concierge Desk',
    sub: 'Partner station slots, retest calls and assisted bookings for up to 12 cylinders.',
    date: 'Appointment date', refresh: 'Refresh', booked: 'Cylinder-work units reserved', capacity: 'Available work units', free: 'Free',
    pending: 'Awaiting payment verification', slots: '20-minute work units', add: 'Create Manual / Fleet Desk Booking',
    name: 'Customer / Fleet Name', mobile: 'Mobile number', vehicle: 'Vehicle type', model: 'Make / model', registration: 'Vehicle registration',
    cylinder: 'CNG Cylinders Fitted (1–12 Desk Cap)', time: 'Available start time', duration: 'Reserved time',
    source: 'Booking source', phone: 'Phone', whatsapp: 'WhatsApp', walkin: 'Walk-in', fleetDesk: 'Fleet Concierge Desk',
    payment: 'Full payment collected at counter', save: 'Create booking', bookings: 'HSR Bay Appointments',
    code: 'Booking', customer: 'Customer', vehicleCol: 'Vehicle', timeCol: 'Time', cylinders: 'CNG cylinders',
    status: 'Status', paymentStatus: 'Payment', actions: 'Actions',
    loading: 'Loading desk…', empty: 'No appointments for this date.', error: 'Could not load the receptionist desk.',
    saved: 'Booking created and capacity locked:', verify: 'Verify payment',
    reject: 'Reject', cancel: 'Cancel', checkin: 'Check in', start: 'Start work', complete: 'Mark completed',
    screenshot: 'View screenshot', loadFail: 'Action failed. Refresh and check the current booking status.',
    markPaid: 'Mark paid at counter', language: 'हिंदी', noSlots: 'No open slots for this date and cylinder count.',
    choose: 'Choose…', reload: 'Loading…', price: 'Estimated total', otherHint: 'Enter the vehicle make / model for Other.',
    more: 'More than 12 cylinders must be coordinated directly with station engineering.'
  },
  hi: {
    eyebrow: 'संचालन / रिसेप्शन एवं कॉन्शियर्ज', title: 'दैनिक बुकिंग व कॉन्शियर्ज डेस्क',
    sub: 'पार्टनर स्टेशन के स्लॉट, रीटेस्ट कॉल और 12 सिलेंडर तक की बुकिंग।',
    date: 'अपॉइंटमेंट की तारीख', refresh: 'रीफ्रेश', booked: 'आरक्षित कार्य इकाइयाँ', capacity: 'उपलब्ध कार्य इकाइयाँ', free: 'खाली',
    pending: 'भुगतान सत्यापन लंबित', slots: '20-मिनट कार्य इकाइयाँ', add: 'मैनुअल / फ्लीट बुकिंग बनाएँ',
    name: 'ग्राहक / फ्लीट नाम', mobile: 'मोबाइल नंबर', vehicle: 'वाहन का प्रकार', model: 'कंपनी / मॉडल', registration: 'वाहन रजिस्ट्रेशन',
    cylinder: 'CNG सिलेंडर संख्या (1–12)', time: 'उपलब्ध शुरू होने का समय', duration: 'आरक्षित समय',
    source: 'बुकिंग का माध्यम', phone: 'फोन', whatsapp: 'व्हाट्सऐप', walkin: 'वॉक-इन', fleetDesk: 'फ्लीट कॉन्शियर्ज डेस्क',
    payment: 'काउंटर पर पूरा भुगतान प्राप्त हुआ', save: 'बुकिंग बनाएँ', bookings: 'एचएसआर अपॉइंटमेंट',
    code: 'बुकिंग', customer: 'ग्राहक', vehicleCol: 'वाहन', timeCol: 'समय', cylinders: 'CNG सिलेंडर',
    status: 'स्थिति', paymentStatus: 'भुगतान', actions: 'कार्रवाई',
    loading: 'डेस्क लोड हो रही है…', empty: 'इस तारीख के लिए कोई अपॉइंटमेंट नहीं है।', error: 'रिसेप्शन डेस्क लोड नहीं हो सकी।',
    saved: 'बुकिंग बन गई और स्लॉट सुरक्षित हो गया:', verify: 'भुगतान सत्यापित करें',
    reject: 'अस्वीकार करें', cancel: 'रद्द करें', checkin: 'चेक-इन', start: 'काम शुरू करें', complete: 'पूरा हुआ',
    screenshot: 'स्क्रीनशॉट देखें', loadFail: 'कार्रवाई असफल रही। रीफ्रेश करके वर्तमान स्थिति जांचें।',
    markPaid: 'काउंटर पर भुगतान दर्ज करें', language: 'English', noSlots: 'इस तारीख और सिलेंडर संख्या के लिए स्लॉट उपलब्ध नहीं है।',
    choose: 'चुनें…', reload: 'लोड हो रहा है…', price: 'अनुमानित कुल राशि', otherHint: 'Other चुनने पर वाहन कंपनी / मॉडल भरें।',
    more: '12 से अधिक सिलेंडर के लिए मालिक से मैनुअल आकलन करवाएँ।'
  }
};

function businessToday() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
export default function ReceptionDashboard({ owner = false }: { owner?: boolean }) {
  const [locale, setLocale] = useState<Locale>('en');
  const t = copy[locale];
  const [date, setDate] = useState(businessToday());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Station & Concierge State
  const [stations, setStations] = useState<ConciergeStation[]>([]);
  const [selectedStationId, setSelectedStationId] = useState<string>('');
  const [stationSlots, setStationSlots] = useState<StationSlot[]>([]);
  const [selectedStationSlotCode, setSelectedStationSlotCode] = useState<string>('');
  const [dueSoonQueue, setDueSoonQueue] = useState<DueSoonItem[]>([]);
  const [conciergeBookings, setConciergeBookings] = useState<StationBookingItem[]>([]);
  const [conciergeSearch, setConciergeSearch] = useState('');
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [qaReg, setQaReg] = useState('');
  const [qaOwner, setQaOwner] = useState('');
  const [qaMobile, setQaMobile] = useState('');
  const [qaCyls, setQaCyls] = useState(4);
  const [qaDue, setQaDue] = useState('');

  // Manual Booking Fields (aligned with Public Step-3)
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [registration, setRegistration] = useState('');
  const [regError, setRegError] = useState('');
  const [vehicleType, setVehicleType] = useState('Passenger Car / Taxi / Van');
  const [cylinderCount, setCylinderCount] = useState(1);
  const [cylinderLengthMm, setCylinderLengthMm] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [gstin, setGstin] = useState('');
  const [showOptionalPartyFields, setShowOptionalPartyFields] = useState(false);
  const activeStation = stations.find((s) => s.id === selectedStationId) || null;
  const filteredDueQueue = dueSoonQueue.filter((item) => {
    if (!conciergeSearch.trim()) return true;
    const q = conciergeSearch.toLowerCase();
    return (
      item.registration.toLowerCase().includes(q) ||
      item.ownerName.toLowerCase().includes(q) ||
      (item.mobile || '').includes(q)
    );
  });

  const [slotNotice, setSlotNotice] = useState('');
  const [disclosed, setDisclosed] = useState(false);
  const vehicleClass = vehicleType === 'Bus' ? 'BUS' : isHeavyVehicleType(vehicleType) ? 'TRUCK' : 'CAR';
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/concierge/');
      const payload: any = await readApiJson(response);
      if (!response.ok || !payload?.data) throw new Error(payload?.error?.message || t.error);
      setStations(payload.data.stations);
      setDueSoonQueue(payload.data.dueSoonQueue);
      setConciergeBookings(payload.data.recentBookings);
    } catch (caught) {
      setStations([]);
      setDueSoonQueue([]);
      setConciergeBookings([]);
      setError(caught instanceof Error ? caught.message : t.error);
    } finally {
      setLoading(false);
    }
  }, [t.error]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    setStationSlots([]);
    setSelectedStationSlotCode('');
    setDisclosed(false);
    setSlotNotice('');
    if (!activeStation || !date) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      stationId: activeStation.id, date, vehicleClass, cylinderCount: String(cylinderCount), bookingSource: 'FLEET_DESK',
    });
    setSlotNotice(t.loading);
    void (async () => {
      try {
        const response = await fetch('/api/booking/reserve-slot/?' + params, { signal: controller.signal });
        const payload: any = await readApiJson(response);
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(payload?.data?.slots)) throw new Error(t.loadFail);
        const open = payload.data.slots.filter((slot: StationSlot) => slot.isAvailable && slot.remainingCylinders >= cylinderCount);
        setStationSlots(open);
        setSlotNotice(open.length ? '' : t.noSlots);
      } catch {
        if (!controller.signal.aborted) setSlotNotice(t.loadFail);
      }
    })();
    return () => controller.abort();
  }, [activeStation, date, vehicleClass, cylinderCount, t]);

  const handleVehicleChange = (value: string) => {
    setVehicleType(value);
    setCylinderCount(isHeavyVehicleType(value) ? 4 : 1);
  };

  const handleCylinderChange = (value: string) => {
    setCylinderCount(Number(value));
  };

  const handleRegistrationChange = (val: string) => {
    const upper = val.toUpperCase();
    setRegistration(upper);
    if (regError) {
      const res = validateVehicleRegistration(upper, locale);
      if (res.valid) setRegError('');
    }
  };

  const handleRegistrationBlur = () => {
    if (!registration.trim()) return;
    const res = validateVehicleRegistration(registration, locale);
    if (!res.valid) {
      setRegError(res.error || (locale === 'hi' ? 'अमान्य वाहन पंजीकरण संख्या' : 'Invalid vehicle registration number'));
    } else {
      setRegistration(res.normalized);
      setRegError('');
    }
  };


  const handleQuickAddVehicle = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const r = await fetch('/api/admin/concierge/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'QUICK_ADD_VEHICLE',
          vehicleRegistration: qaReg.trim().toUpperCase(),
          ownerName: qaOwner.trim(),
          mobile: qaMobile.trim(),
          vehicleClass: qaCyls >= 4 ? 'TRUCK_BUS' : 'CAR',
          cylinderCount: qaCyls,
          dueDate: qaDue || null,
        }),
      });
      const j: any = await readApiJson(r);
      if (!r.ok) throw new Error(j?.error?.message || 'Quick-Add failed');
      setMessage(`Vehicle ${j.data.vehicleRegistration} added to concierge queue (Due: ${j.data.dueDate}).`);
      setQaReg(''); setQaOwner(''); setQaMobile(''); setQaDue(''); setShowQuickAdd(false);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Quick-Add failed');
    } finally {
      setBusy(false);
    }
  };

  const prefillFromQueue = (item: DueSoonItem) => {
    setRegistration(item.registration);
    setName(item.ownerName || '');
    setMobile((item.mobile || '').replace(/\D/g, '').slice(-10));
    setVehicleType(item.vehicleClass === 'TRUCK_BUS' ? 'Heavy Truck' : 'Passenger Car / Taxi / Van');
    setCylinderCount(item.cylinderCount || 1);
    setDisclosed(false);
    setSelectedStationSlotCode('');
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(() => setMessage(`Copied ${label} text to clipboard.`)).catch(() => {});
  };

  const submitManualBooking = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (busy) return;

    const regCheck = validateVehicleRegistration(registration, locale);
    if (!regCheck.valid) {
      const errMsg = regCheck.error || (locale === 'hi' ? 'अमान्य वाहन पंजीकरण संख्या' : 'Invalid vehicle registration number');
      setRegError(errMsg);
      setError(errMsg);
      return;
    }

    setBusy(true); setMessage(''); setError('');
    try {
        if (!activeStation || !disclosed || !stationSlots.some(slot => slot.slotCode === selectedStationSlotCode)) throw new Error('Select a reporting time for the partner station.');
        const response = await fetch('/api/booking/reserve-slot/', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            stationId: selectedStationId,
            slotDate: date,
            slotCode: selectedStationSlotCode,
            vehicleClass,
            bookedCylinderCount: cylinderCount,
            cylinderLengthMm: cylinderLengthMm.trim() ? Number(cylinderLengthMm.trim()) : null,
            vehicleRegistration: regCheck.normalized,
            customerName: name.trim() || null,
            ownerLegalName: name.trim() || null,
            customerMobile: mobile.trim() || null,
            driverName: driverName.trim() || null,
            driverMobile: driverMobile.trim() || null,
            companyName: companyName.trim() || null,
            gstin: gstin.trim().toUpperCase() || null,
            bookingSource: 'FLEET_DESK',
            acceptedDisclosures: disclosed,
          }),
        });
        const payload: any = await readApiJson(response);
        if (!response.ok) throw new Error(payload.error?.message ?? t.loadFail);
        setMessage(`${t.saved} ${payload.data.bookingId} (${activeStation?.name || selectedStationId})`);
        setName(''); setMobile(''); setRegistration(''); setRegError('');
        setCylinderLengthMm(''); setDriverName(''); setDriverMobile(''); setCompanyName(''); setGstin('');
        await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.loadFail);
    } finally { setBusy(false); }
  };

  const actStationBooking = async (bookingId: string, status: 'ARRIVED' | 'NO_SHOW' | 'STATION_FAULT_REFUND') => {
    if (status !== 'ARRIVED' && !window.confirm(status === 'NO_SHOW'
      ? (locale === 'hi' ? 'अनुपस्थित दर्ज करें?' : 'Mark this booking as a no-show?')
      : (locale === 'hi' ? 'स्टेशन की गलती के कारण रिफ़ंड दर्ज करें?' : 'Record a station-fault refund for this booking?'))) return;
    setBusy(true); setMessage(''); setError('');
    try {
      const response = await fetch('/api/admin/concierge/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_BOOKING_STATUS', bookingId, status }),
      });
      const payload: any = await readApiJson(response);
      if (!response.ok) throw new Error(payload.error?.message ?? t.loadFail);
      setMessage(
        status === 'STATION_FAULT_REFUND'
          ? `${bookingId}: Station-Fault Refund marked REFUND_PENDING`
          : `${bookingId}: ${payload.data?.status || status}`
      );
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.loadFail);
    } finally { setBusy(false); }
  };

  return (
    <div className="admin-app" lang={locale}>
      <div className="admin-heading">
        <div><p className="admin-eyebrow">{t.eyebrow}</p><h1>{t.title}</h1><p className="admin-subtitle">{t.sub}</p></div>
        <div className="admin-actions reception-toolbar">
          {stations.length > 0 && (
            <label className="admin-inline reception-station">
              <span className="admin-note">Station</span>
              <select
                id="concierge-station-select"
                className="admin-control"
                value={selectedStationId}
                onChange={(e) => setSelectedStationId(e.target.value)}
              >
                <option value="">{t.choose}</option>
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className="admin-button secondary" onClick={() => setShowQuickAdd(!showQuickAdd)}>
            + Quick-Add Vehicle
          </button>
          <button className="admin-lang" onClick={() => setLocale(locale === 'en' ? 'hi' : 'en')}>{t.language}</button>
          <label className="admin-inline"><span className="admin-note">{t.date}</span><input className="admin-control" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
          <button className="admin-button secondary" onClick={() => void load()} disabled={loading}>{loading ? t.reload : t.refresh}</button>
        </div>
      </div>

      {error && <div className="admin-alert error" role="alert">{error}</div>}
      {message && <div className="admin-alert" role="status">{message}</div>}

      {showQuickAdd && (
        <section className="admin-card" style={{ borderLeft: '4px solid #0284c7' }}>
          <h2 className="admin-section-title">Quick-Add Fleet / Walk-In Vehicle to Concierge Queue</h2>
          <form onSubmit={handleQuickAddVehicle} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.75rem', alignItems: 'end' }}>
            <label className="admin-field">Plate *<input className="admin-input" required placeholder="HR47X1234" value={qaReg} onChange={(e) => setQaReg(e.target.value.toUpperCase())} /></label>
            <label className="admin-field">Owner Name *<input className="admin-input" required value={qaOwner} onChange={(e) => setQaOwner(e.target.value)} /></label>
            <label className="admin-field">Mobile *<input className="admin-input" required maxLength={10} value={qaMobile} onChange={(e) => setQaMobile(e.target.value.replace(/\D/g, ''))} /></label>
            <label className="admin-field">Cylinders<input className="admin-input" type="number" min={1} max={12} value={qaCyls} onChange={(e) => setQaCyls(Number(e.target.value || 1))} /></label>
            <label className="admin-field">Retest Due Date<input className="admin-input" type="date" value={qaDue} onChange={(e) => setQaDue(e.target.value)} /></label>
            <button type="submit" className="admin-button" disabled={busy}>Save to Queue</button>
          </form>
        </section>
      )}

      {loading ? <div className="admin-loading">{t.loading}</div> : (
        <>
          <div className="admin-main-grid">
            <section className="admin-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
                <h2 className="admin-section-title" style={{ margin: 0 }}>
                  {activeStation?.name || (locale === 'hi' ? 'पार्टनर स्टेशन चुनें' : 'Choose a partner station')}
                </h2>
              </div>

              {stationSlots.length ? (
                  <div className="admin-slot-list">
                    {stationSlots.map((slot) => (
                      <div className="admin-slot" key={slot.slotCode}>
                        <div className="admin-slot-head"><span>{slot.slotStartTime}–{slot.slotEndTime} ({slot.vehicleClass})</span><strong>{slot.remainingVehicles} veh</strong></div>
                        <div className="admin-slot-sub">{slot.remainingCylinders} cylinders remaining</div>
                      </div>
                    ))}
                  </div>
              ) : <div role="status" className="admin-note">{slotNotice}</div>}

              <div style={{ marginTop: '1.25rem', borderTop: '1px solid #cbd5e1', paddingTop: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.65rem' }}>
                  <h3 style={{ margin: 0, fontSize: '0.95rem' }}>30–45 Day Due-Soon Concierge Queue ({filteredDueQueue.length})</h3>
                  <input
                    type="search"
                    placeholder="Filter plate / phone..."
                    className="admin-input"
                    style={{ maxWidth: '175px', padding: '0.3rem 0.55rem', fontSize: '0.8rem' }}
                    value={conciergeSearch}
                    onChange={(e) => setConciergeSearch(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '360px', overflowY: 'auto', paddingRight: '0.2rem' }}>
                  {filteredDueQueue.slice(0, 15).map((item) => (
                    <div className="staff-subbox" key={item.registration} style={{ padding: '0.55rem 0.7rem', border: '1px solid #cbd5e1', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem' }}>
                      <div>
                        <strong>{item.displayRegNo}</strong> ({item.cylinderCount} cyl)
                        <div className="admin-note">{item.ownerName} • {item.mobile || 'No phone'} • Due: {item.dueDate || '—'}</div>
                      </div>
                      <button type="button" className="admin-button secondary" style={{ whiteSpace: 'nowrap', flexShrink: 0 }} onClick={() => prefillFromQueue(item)}>Book →</button>
                    </div>
                  ))}
                  {filteredDueQueue.length === 0 && <div className="admin-note">No vehicles due in next 45 days.</div>}
                </div>
              </div>
            </section>

            <section className="admin-card">
              <h2 className="admin-section-title">{t.add} ({activeStation?.name || t.choose})</h2>
              <form className="admin-form" onSubmit={submitManualBooking}>
                <div className="admin-form-grid">
                  <label className="admin-field">Registered Owner Legal Name (PESO Form C) *<input className="admin-input" required minLength={2} placeholder="As on RC / Aadhaar" value={name} onChange={(e) => setName(e.target.value)} /></label>
                  <label className="admin-field">{t.mobile}<input className="admin-input" required inputMode="numeric" maxLength={10} placeholder="9876543210" value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))} /></label>
                </div>
                <label className="admin-field">{t.vehicle}
                  <select className="admin-select" required value={vehicleType} onChange={(e) => handleVehicleChange(e.target.value)}>
                    {vehicleTypes.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                {isHeavyVehicleType(vehicleType) && (
                  <label className="admin-field">Max Cylinder Length (mm, optional — Jumbo Truck/Bus)
                    <input className="admin-input" type="number" min={400} max={3000} placeholder="e.g. 1850" value={cylinderLengthMm} onChange={(e) => setCylinderLengthMm(e.target.value)} />
                  </label>
                )}
                <label className="admin-field">{t.registration}
                  <input className="admin-input" required minLength={4} value={registration} onChange={(e) => handleRegistrationChange(e.target.value)} onBlur={handleRegistrationBlur} />
                  {regError && <span style={{ color: '#dc2626', fontSize: '0.8rem', marginTop: '0.2rem' }}>{regError}</span>}
                </label>
                <label className="admin-field">{t.cylinder}
                  <select className="admin-select" required value={cylinderCount} onChange={(e) => handleCylinderChange(e.target.value)}>
                    {Array.from({ length: 12 }, (_, index) => index + 1).map((count) =>
                      <option key={count} value={count}>{count} {count === 1 ? 'cylinder' : 'cylinders'}</option>
                    )}
                  </select>
                </label>
                <div className="reception-optional">
                  <button
                    type="button"
                    onClick={() => setShowOptionalPartyFields((p) => !p)}
                    style={{ background: 'none', border: 'none', padding: 0, color: '#0284c7', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                  >
                    {showOptionalPartyFields ? '▾ Hide Driver & Company / GSTIN details' : '▸ Add Driver Drop-off & Company / GSTIN Tax Invoice (Optional)'}
                  </button>
                  {showOptionalPartyFields && (
                    <div className="admin-form-grid" style={{ marginTop: '0.65rem' }}>
                      <label className="admin-field">Driver Name<input className="admin-input" placeholder="e.g. Ramesh Singh" value={driverName} onChange={(e) => setDriverName(e.target.value)} /></label>
                      <label className="admin-field">Driver Mobile<input className="admin-input" inputMode="numeric" maxLength={10} placeholder="9876543210" value={driverMobile} onChange={(e) => setDriverMobile(e.target.value.replace(/\D/g, ''))} /></label>
                      <label className="admin-field">Company / Business Name<input className="admin-input" placeholder="e.g. Haryana Logistics Ltd" value={companyName} onChange={(e) => setCompanyName(e.target.value)} /></label>
                      <label className="admin-field">GSTIN Number<input className="admin-input" maxLength={15} placeholder="06AAAAA0000A1Z5" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} /></label>
                    </div>
                  )}
                </div>

                  <label className="admin-field">Station reporting time
                    <select className="admin-select" required value={selectedStationSlotCode} onChange={(e) => { setSelectedStationSlotCode(e.target.value); setDisclosed(false); }}>
                      <option value="">{t.choose}</option>
                      {stationSlots.map((s) => (
                        <option key={s.slotCode} value={s.slotCode}>
                          {s.slotStartTime}–{s.slotEndTime} ({s.remainingVehicles} veh / {s.remainingCylinders} cyl left)
                        </option>
                      ))}
                    </select>
                  </label>
                <label className="admin-check">
                  <input type="checkbox" required checked={disclosed} onChange={e => setDisclosed(e.target.checked)} />
                  {locale === 'hi' ? 'ग्राहक ने शुल्क और रद्द करने की शर्तें स्वीकार की हैं।' : 'Customer accepted the fees and cancellation terms.'}
                </label>
                <button
                  className="admin-button"
                  type="submit"
                  disabled={busy || loading || !activeStation || !selectedStationSlotCode || !disclosed}
                >
                  {busy ? t.reload : t.save}
                </button>
                <p className="admin-note">{t.more}</p>
              </form>
            </section>
          </div>

          {conciergeBookings.length > 0 && (
            <section className="admin-card">
              <h2 className="admin-section-title">Concierge &amp; Multi-Station Dispatch Queue ({conciergeBookings.length})</h2>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>ID / Station</th>
                      <th>Vehicle &amp; Cyl</th>
                      <th>Date / Slot</th>
                      <th>Gate vs Fee</th>
                      <th>Status</th>
                      <th>Driver &amp; Station WhatsApp Dispatch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conciergeBookings.map((cb) => (
                      <tr key={cb.id}>
                        <td data-label="Station"><code>{cb.id}</code><div className="admin-note">{cb.station_name}</div></td>
                        <td data-label="Vehicle"><strong>{cb.vehicle_registration}</strong><div className="admin-note">{cb.vehicle_class} ({cb.booked_cylinder_count} cyl)</div></td>
                        <td data-label="Date & time">{cb.slot_date}<div className="admin-note">{cb.reporting_slot_time || cb.slot_code}</div></td>
                        <td data-label="Charges">Gate ₹{cb.station_payable_inr}<div className="admin-note">{cb.platformFeeLabel}: ₹{cb.platform_fee_inr}</div></td>
                        <td data-label="Status"><span className="admin-status">{cb.status}</span></td>
                        <td data-label="Dispatch">
                          <div className="admin-row-actions">
                            {cb.driverWhatsappUrl && (
                              <a href={cb.driverWhatsappUrl} target="_blank" rel="noopener noreferrer" className="admin-button" style={{ textDecoration: 'none' }}>
                                WhatsApp Driver
                              </a>
                            )}
                            {['CONFIRMED', 'PENDING'].includes(cb.status) && (
                              <button type="button" className="admin-button" disabled={busy} onClick={() => void actStationBooking(cb.id, 'ARRIVED')}>Mark Arrived</button>
                            )}
                            <details>
                              <summary className="admin-button secondary">{locale === 'hi' ? 'अन्य विकल्प' : 'More actions'}</summary>
                              <div className="admin-row-actions">
                            <button type="button" className="admin-button secondary" onClick={() => copyText(cb.driverMessage, 'Driver')}>Copy Driver</button>
                            {cb.ownerWhatsappUrl && (
                              <a href={cb.ownerWhatsappUrl} target="_blank" rel="noopener noreferrer" className="admin-button secondary" style={{ textDecoration: 'none' }}>
                                WhatsApp Station
                              </a>
                            )}
                            <button type="button" className="admin-button secondary" onClick={() => copyText(cb.ownerMessage, 'Station')}>Copy Station</button>
                            {['CONFIRMED', 'PENDING', 'CHECKED_IN'].includes(cb.status) && (
                              <button type="button" className="admin-button danger" disabled={busy} onClick={() => void actStationBooking(cb.id, 'NO_SHOW')}>No-Show</button>
                            )}
                            {['CONFIRMED', 'PENDING', 'CHECKED_IN'].includes(cb.status) && owner && Number(cb.platform_fee_inr || 0) > 0 && (
                              <button type="button" className="admin-button danger" disabled={busy} onClick={() => void actStationBooking(cb.id, 'STATION_FAULT_REFUND')}>Station-Fault Refund</button>
                            )}
                            {Number(cb.platform_fee_inr || 0) > 0 && cb.payment_state && cb.payment_state !== 'NOT_REQUIRED' && cb.payment_state !== 'NOT_REQUESTED' && (
                              <button type="button" className="admin-button secondary" onClick={() => window.open(`/api/admin/evidence/?bookingCode=${encodeURIComponent(cb.id)}`, '_blank', 'noopener,noreferrer')}>Screenshot</button>
                            )}
                              </div>
                            </details>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

        </>
      )}
    </div>
  );
}
