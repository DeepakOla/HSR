import { readApiJson } from '../../lib/client-api';
import { useCallback, useEffect, useState } from 'react';
import '../../styles/admin.css';
import { validateVehicleRegistration } from '../../lib/vehicle-registration';

type Locale = 'en' | 'hi';
type SlotUnit = {
  slotSnapshotId: number; labelEn: string; labelHi: string; startTime: string; endTime: string;
  capacity: number; reserved: number; remaining: number; isClosed: boolean; isPublic: boolean;
};
type StartSlot = {
  slotSnapshotId: number; serviceDate: string; slotLabel: string; startTime: string;
  endTime: string; canStartBooking: boolean; bookingEndTime: string | null; dayRemaining: number;
};
type Category = { id: number; name: string; cylinderCount: number; totalPaise: number; advancePaise: number | null };
type Booking = {
  bookingCode: string; serviceDate: string; slotStart: string; slotEnd: string;
  reservationState: string; paymentState: string; source: string; cylinderCount: number;
  vehicleType: string; totalPricePaise: number; amountPaidPaise: number;
  advancePaise: number | null; balancePaise: number | null;
  customerName: string; mobile: string; vehicleRegistration: string; utr: string | null;
};
type Dashboard = {
  date: string; dailyCapacity: number; dailyReserved: number; dailyRemaining: number;
  pendingVerificationCount: number; slots: SlotUnit[];
};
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

function toLegacyHoldVehicleType(v: string): string {
  const u = v.toUpperCase();
  if (u.includes('TRUCK') || u.includes('BUS')) return 'Truck';
  if (u.includes('TEMPO') || u.includes('LCV')) return 'Tempo';
  if (u.includes('AUTO')) return 'Taxi';
  return 'Car';
}

const copy = {
  en: {
    eyebrow: 'Operations / Reception & Concierge', title: 'Daily Booking & Concierge Desk',
    sub: 'Unified desk for HSR 20-min plant slots, multi-station Mon–Fri fleet quotas (1–12 cyl), 30–45d due-soon calls & WhatsApp dispatch.',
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
    markPaid: 'Mark paid at counter', language: 'हिंदी', noSlots: 'No consecutive start times are available for this date and cylinder count.',
    choose: 'Choose…', reload: 'Loading…', price: 'Estimated total', otherHint: 'Enter the vehicle make / model for Other.',
    more: 'More than 12 cylinders must be coordinated directly with station engineering.'
  },
  hi: {
    eyebrow: 'संचालन / रिसेप्शन एवं कॉन्शियर्ज', title: 'दैनिक बुकिंग व कॉन्शियर्ज डेस्क',
    sub: 'एचएसआर 20-मिनट स्लॉट, मल्टी-स्टेशन फ्लीट आरक्षण (1–12 सिलेंडर), आगामी रीटेस्ट कतार व व्हाट्सऐप डिस्पैच।',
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
function money(paise: number | null) {
  return paise == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
}
function statusLabel(state: string, locale: Locale) {
  if (locale === 'en') return state.replaceAll('_', ' ');
  const labels: Record<string, string> = {
    HELD: 'होल्ड', PENDING_VERIFICATION: 'सत्यापन लंबित', CONFIRMED: 'कन्फर्म', CHECKED_IN: 'चेक-इन',
    IN_PROGRESS: 'कार्य जारी', COMPLETED: 'पूर्ण', CANCELLED: 'रद्द', EXPIRED: 'समय समाप्त',
    REJECTED: 'अस्वीकृत', ADVANCE_PENDING: 'शुल्क लंबित', EVIDENCE_SUBMITTED: 'प्रमाण जमा',
    ADVANCE_VERIFIED: 'शुल्क सत्यापित', PAID_AT_COUNTER: 'काउंटर पर भुगतान', NOT_REQUIRED: 'लागू नहीं'
  };
  return labels[state] ?? state;
}

export default function ReceptionDashboard() {
  const [locale, setLocale] = useState<Locale>('en');
  const t = copy[locale];
  const [date, setDate] = useState(businessToday());
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [startSlots, setStartSlots] = useState<StartSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Station & Concierge State
  const [stations, setStations] = useState<ConciergeStation[]>([]);
  const [selectedStationId, setSelectedStationId] = useState<string>('hsr-primary');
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
  const [vehicleModel, setVehicleModel] = useState('');
  const [cylinderCount, setCylinderCount] = useState(1);
  const [cylinderLengthMm, setCylinderLengthMm] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [gstin, setGstin] = useState('');
  const [showOptionalPartyFields, setShowOptionalPartyFields] = useState(false);
  const [slotId, setSlotId] = useState('');
  const [source, setSource] = useState<'PHONE' | 'WHATSAPP' | 'WALKIN' | 'FLEET_DESK'>('PHONE');
  const [paymentCollected, setPaymentCollected] = useState(false);
  const [matchedVoucher, setMatchedVoucher] = useState<{ code: string; status: string; discount: number } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const isMultiStationMode = Boolean(selectedStationId && selectedStationId !== 'hsr-primary');
  const activeStation = stations.find((s) => s.id === selectedStationId) || null;

  const filteredBookings = bookings.filter((b) => {
    if (statusFilter !== 'ALL' && b.reservationState !== statusFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      b.bookingCode.toLowerCase().includes(q) ||
      b.customerName.toLowerCase().includes(q) ||
      b.mobile.includes(q) ||
      b.vehicleRegistration.toLowerCase().includes(q)
    );
  });

  const filteredDueQueue = dueSoonQueue.filter((item) => {
    if (!conciergeSearch.trim()) return true;
    const q = conciergeSearch.toLowerCase();
    return (
      item.registration.toLowerCase().includes(q) ||
      item.ownerName.toLowerCase().includes(q) ||
      (item.mobile || '').includes(q)
    );
  });

  const category = categories.find((item) => item.cylinderCount === cylinderCount);
  const vehicleDescription = vehicleType === 'Other'
    ? vehicleModel.trim()
    : vehicleModel.trim() ? `${vehicleType} - ${vehicleModel.trim()}` : vehicleType;

  const loadStationQuotas = useCallback(async (stId: string, d: string, cls: 'CAR' | 'TRUCK_BUS', cylCount: number) => {
    try {
      const r = await fetch(
        `/api/booking/reserve-slot/?stationId=${encodeURIComponent(stId)}&date=${encodeURIComponent(d)}&cylinderCount=${encodeURIComponent(String(cylCount))}`
      );
      if (!r.ok) {
        setStationSlots([]);
        return;
      }
      const j: any = await r.json();
      const matching = (j?.data?.slots || []).filter(
        (s: StationSlot) =>
          s.isAvailable &&
          (s.vehicleClass === 'ANY' || s.vehicleClass === cls) &&
          Number(s.remainingCylinders ?? 0) >= cylCount
      );
      setStationSlots(matching);
      setSelectedStationSlotCode((prev) => matching.some((s: StationSlot) => s.slotCode === prev) ? prev : (matching[0]?.slotCode || ''));
    } catch {
      setStationSlots([]);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setStartSlots([]);
    setSlotId('');
    try {
      const [dashRes, bookingsRes, catsRes, availabilityRes, conciergeRes] = await Promise.all([
        fetch(`/api/admin/dashboard/?date=${encodeURIComponent(date)}`),
        fetch(`/api/admin/bookings/?fromDate=${encodeURIComponent(date)}`),
        fetch(`/api/public/vehicle-categories/?locale=${locale}`),
        fetch(`/api/admin/availability/?locale=${locale}&fromDate=${encodeURIComponent(date)}&days=1&cylinderCount=${cylinderCount}`),
        fetch('/api/admin/concierge/'),
      ]);
      const [dash, book, cats, availability, concierge] = await Promise.all([
        readApiJson(dashRes),
        readApiJson(bookingsRes),
        readApiJson(catsRes),
        readApiJson(availabilityRes),
        conciergeRes.ok ? readApiJson(conciergeRes) : Promise.resolve(null),
      ]) as any[];
      if (!dashRes.ok || !bookingsRes.ok || !catsRes.ok || !availabilityRes.ok) {
        throw new Error(dash?.error?.message ?? book?.error?.message ?? cats?.error?.message ?? availability?.error?.message ?? t.error);
      }
      const validStarts = (availability.data.slots ?? []).filter((slot: StartSlot) =>
        slot.serviceDate === date && slot.canStartBooking
      );
      setDashboard(dash.data);
      setBookings(book.data.rows ?? []);
      setCategories(cats.data.categories ?? []);
      setStartSlots(validStarts);
      setSlotId((current) => validStarts.some((slot: StartSlot) => String(slot.slotSnapshotId) === current)
        ? current : String(validStarts[0]?.slotSnapshotId ?? ''));

      if (concierge?.data) {
        const stList: ConciergeStation[] = concierge.data.stations || [];
        setStations(stList);
        setDueSoonQueue(concierge.data.dueSoonQueue || []);
        setConciergeBookings(concierge.data.recentBookings || []);
        const defaultSt = concierge.data.staff?.defaultStationId;
        if (defaultSt && stList.some((s) => s.id === defaultSt) && selectedStationId === 'hsr-primary') {
          setSelectedStationId(defaultSt);
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.error);
      setStartSlots([]);
      setSlotId('');
    } finally {
      setLoading(false);
    }
  }, [date, locale, cylinderCount]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (isMultiStationMode) {
      const cls: 'CAR' | 'TRUCK_BUS' = isHeavyVehicleType(vehicleType) ? 'TRUCK_BUS' : 'CAR';
      void loadStationQuotas(selectedStationId, date, cls, cylinderCount);
    }
  }, [isMultiStationMode, selectedStationId, date, vehicleType, cylinderCount, loadStationQuotas]);

  const handleVehicleChange = (value: string) => {
    setVehicleType(value);
    setVehicleModel('');
    setCylinderCount(isHeavyVehicleType(value) ? 4 : 1);
    setSlotId('');
  };

  const handleCylinderChange = (value: string) => {
    setCylinderCount(Number(value));
    setSlotId('');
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
      setMatchedVoucher(null);
    } else {
      setRegistration(res.normalized);
      setRegError('');
      fetch(`/api/admin/vouchers?q=${encodeURIComponent(res.normalized)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: any) => {
          const list = data?.data?.vouchers || data?.vouchers || [];
          if (list.length > 0) {
            const v = list[0];
            setMatchedVoucher({ code: v.voucher_code, status: v.status, discount: v.voucher_discount_paise || 20000 });
          } else {
            setMatchedVoucher(null);
          }
        })
        .catch(() => setMatchedVoucher(null));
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
    setSource('FLEET_DESK');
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
      if (isMultiStationMode) {
        if (!selectedStationSlotCode) throw new Error('Select a weekday quota slot window for the partner station.');
        const response = await fetch('/api/booking/reserve-slot/', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            stationId: selectedStationId,
            slotDate: date,
            slotCode: selectedStationSlotCode,
            vehicleClass: vehicleType === 'Bus' ? 'BUS' : isHeavyVehicleType(vehicleType) ? 'TRUCK' : 'CAR',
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
            acceptedDisclosures: true,
          }),
        });
        const payload: any = await readApiJson(response);
        if (!response.ok) throw new Error(payload.error?.message ?? t.loadFail);
        setMessage(`${t.saved} ${payload.data.bookingId} (${activeStation?.name || selectedStationId})`);
        setName(''); setMobile(''); setRegistration(''); setRegError(''); setVehicleModel('');
        setCylinderLengthMm(''); setDriverName(''); setDriverMobile(''); setCompanyName(''); setGstin('');
        await load();
        return;
      }

      if (!category || !slotId || !vehicleDescription) return;
      const response = await fetch('/api/admin/manual-bookings/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          locale, slotSnapshotId: Number(slotId), categoryId: category.id,
          vehicleType: toLegacyHoldVehicleType(vehicleType),
          customerName: name, mobile,
          ownerLegalName: name.trim() || null,
          driverName: driverName.trim() || null,
          driverMobile: driverMobile.trim() || null,
          companyName: companyName.trim() || null,
          gstin: gstin.trim().toUpperCase() || null,
          cylinderLengthMm: cylinderLengthMm.trim() ? Number(cylinderLengthMm.trim()) : null,
          vehicleRegistration: regCheck.normalized, source: source === 'FLEET_DESK' ? 'PHONE' : source,
          paymentCollected, idempotencyKey
        })
      });
      const payload: any = await readApiJson(response);
      if (!response.ok) throw new Error(payload.error?.message ?? t.loadFail);
      setMessage(`${t.saved} ${payload.data.bookingCode}`);
      setName(''); setMobile(''); setRegistration(''); setRegError(''); setVehicleModel('');
      setCylinderLengthMm(''); setDriverName(''); setDriverMobile(''); setCompanyName(''); setGstin('');
      setVehicleType('Passenger Car / Taxi / Van'); setCylinderCount(1); setPaymentCollected(false);
      setIdempotencyKey(crypto.randomUUID());
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.loadFail);
    } finally { setBusy(false); }
  };

  const act = async (bookingCode: string, action: string) => {
    setBusy(true); setMessage(''); setError('');
    try {
      const response = await fetch('/api/admin/bookings/', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ bookingCode, action })
      });
      const payload: any = await readApiJson(response);
      if (!response.ok) throw new Error(payload.error?.message ?? t.loadFail);
      setMessage(`${bookingCode}: ${statusLabel(payload.data.reservationState, locale)}`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.loadFail);
    } finally { setBusy(false); }
  };

  const actStationBooking = async (bookingId: string, status: 'ARRIVED' | 'NO_SHOW' | 'STATION_FAULT_REFUND') => {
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

  const actionsFor = (booking: Booking) => {
    if (booking.reservationState === 'PENDING_VERIFICATION') return [
      { key: 'VERIFY_PAYMENT', text: t.verify, cls: 'admin-button' },
      { key: 'REJECT', text: t.reject, cls: 'admin-button danger' },
    ];
    if (booking.reservationState === 'HELD' || booking.reservationState === 'CONFIRMED') return [
      ...(booking.reservationState === 'CONFIRMED' ? [
        { key: 'CHECK_IN', text: t.checkin, cls: 'admin-button' },
        ...(booking.paymentState !== 'PAID_AT_COUNTER' ? [
          { key: 'MARK_PAID_AT_COUNTER', text: t.markPaid, cls: 'admin-button secondary' }
        ] : []),
      ] : []),
      { key: 'CANCEL', text: t.cancel, cls: 'admin-button danger' },
    ];
    if (booking.reservationState === 'CHECKED_IN') return [{ key: 'START', text: t.start, cls: 'admin-button' }];
    if (booking.reservationState === 'IN_PROGRESS') return [{ key: 'COMPLETE', text: t.complete, cls: 'admin-button' }];
    return [];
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
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.id === 'hsr-primary' ? '20-Min Plant' : s.onboarding_status})
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className="admin-button secondary" onClick={() => setShowQuickAdd(!showQuickAdd)}>
            + Quick-Add Vehicle
          </button>
          <a href="/admin/vouchers/" className="admin-button secondary" style={{ textDecoration: 'none' }}>
            🎟️ Vouchers
          </a>
          <a href="/admin/cylinder-register/" className="admin-button secondary" style={{ textDecoration: 'none' }}>
            🛢️ Cylinder Register
          </a>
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

      {loading && !dashboard ? <div className="admin-loading">{t.loading}</div> : dashboard && (
        <>
          <div className="admin-metrics">
            <div className="admin-card"><div className="admin-metric-label">{t.booked}</div><div className="admin-metric-value">{dashboard.dailyReserved}</div><div className="admin-metric-note">{t.capacity}: {dashboard.dailyCapacity}</div></div>
            <div className="admin-card"><div className="admin-metric-label">{t.free}</div><div className="admin-metric-value">{dashboard.dailyRemaining}</div><div className="admin-metric-note">{t.capacity}: {dashboard.dailyCapacity}</div></div>
            <div className="admin-card"><div className="admin-metric-label">{t.pending}</div><div className="admin-metric-value">{dashboard.pendingVerificationCount}</div><div className="admin-metric-note">{t.date}: {date}</div></div>
            <div className="admin-card"><div className="admin-metric-label">Due-Soon Fleet Queue</div><div className="admin-metric-value">{dueSoonQueue.length}</div><div className="admin-metric-note">Station Bookings: {conciergeBookings.length}</div></div>
          </div>

          <div className="admin-main-grid">
            <section className="admin-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
                <h2 className="admin-section-title" style={{ margin: 0 }}>
                  {isMultiStationMode ? `${activeStation?.name || selectedStationId} Weekday Quotas` : t.slots}
                </h2>
              </div>

              {isMultiStationMode ? (
                stationSlots.length ? (
                  <div className="admin-slot-list">
                    {stationSlots.map((slot) => (
                      <div className="admin-slot" key={slot.slotCode}>
                        <div className="admin-slot-head"><span>{slot.slotStartTime}–{slot.slotEndTime} ({slot.vehicleClass})</span><strong>{slot.remainingVehicles} veh</strong></div>
                        <div className="admin-slot-sub">{slot.remainingCylinders} cylinders remaining</div>
                      </div>
                    ))}
                  </div>
                ) : <div className="admin-empty">Closed / no weekday quotas open on {date} (Sat/Sun closed).</div>
              ) : (
                dashboard.slots.length ? <div className="admin-slot-list">{dashboard.slots.map((slot) => (
                  <div className="admin-slot" key={slot.slotSnapshotId}>
                    <div className="admin-slot-head"><span>{slot.startTime}–{slot.endTime}{!slot.isPublic ? ' · Staff only' : ''}</span><strong>{slot.reserved}/{slot.capacity}</strong></div>
                    <div className="admin-slot-sub">{slot.remaining} {t.free}</div>
                    <div className="admin-track"><span style={{ width: `${slot.capacity > 0 ? Math.min(100, slot.reserved / slot.capacity * 100) : 0}%` }} /></div>
                  </div>
                ))}</div> : <div className="admin-empty">{t.noSlots}</div>
              )}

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
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '260px', overflowY: 'auto' }}>
                  {filteredDueQueue.slice(0, 15).map((item) => (
                    <div className="staff-subbox" key={item.registration} style={{ padding: '0.55rem 0.7rem', border: '1px solid #cbd5e1', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem' }}>
                      <div>
                        <strong>{item.displayRegNo}</strong> ({item.cylinderCount} cyl)
                        <div className="admin-note">{item.ownerName} • {item.mobile || 'No phone'} • Due: {item.dueDate || '—'}</div>
                      </div>
                      <button type="button" className="admin-button secondary" onClick={() => prefillFromQueue(item)}>Book →</button>
                    </div>
                  ))}
                  {filteredDueQueue.length === 0 && <div className="admin-note">No vehicles due in next 45 days.</div>}
                </div>
              </div>
            </section>

            <section className="admin-card">
              <h2 className="admin-section-title">{t.add} ({activeStation?.name || 'HSR Plant'})</h2>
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
                {!isMultiStationMode && (
                  <label className="admin-field">{t.model}
                    <input className="admin-input" required={vehicleType === 'Other'} value={vehicleModel} onChange={(e) => setVehicleModel(e.target.value)} placeholder="e.g. Tata 407, Maruti WagonR" />
                  </label>
                )}
                {isHeavyVehicleType(vehicleType) && (
                  <label className="admin-field">Max Cylinder Length (mm, optional — Jumbo Truck/Bus)
                    <input className="admin-input" type="number" min={400} max={3000} placeholder="e.g. 1850" value={cylinderLengthMm} onChange={(e) => setCylinderLengthMm(e.target.value)} />
                  </label>
                )}
                <label className="admin-field">{t.registration}
                  <input className="admin-input" required minLength={4} value={registration} onChange={(e) => handleRegistrationChange(e.target.value)} onBlur={handleRegistrationBlur} />
                  {regError && <span style={{ color: '#dc2626', fontSize: '0.8rem', marginTop: '0.2rem' }}>{regError}</span>}
                  {matchedVoucher && (
                    <div style={{ marginTop: '0.35rem', padding: '0.45rem 0.75rem', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '8px', fontSize: '0.85rem', color: '#065f46', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>🎟️ <strong>₹{Math.round(matchedVoucher.discount / 100)} Voucher: {matchedVoucher.code}</strong> ({matchedVoucher.status})</span>
                      <a href="/admin/vouchers/" target="_blank" rel="noopener noreferrer" style={{ color: '#059669', fontWeight: 700, textDecoration: 'none', fontSize: '0.8rem' }}>View ↗</a>
                    </div>
                  )}
                </label>
                <label className="admin-field">{t.cylinder}
                  <select className="admin-select" required value={cylinderCount} onChange={(e) => handleCylinderChange(e.target.value)}>
                    {Array.from({ length: 12 }, (_, index) => index + 1).map((count) =>
                      <option key={count} value={count}>{count} {count === 1 ? 'cylinder' : 'cylinders'}</option>
                    )}
                  </select>
                </label>
                <div style={{ border: '1px solid #cbd5e1', borderRadius: '8px', padding: '0.65rem 0.8rem', background: '#f8fafc' }}>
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

                {isMultiStationMode ? (
                  <label className="admin-field">Station Weekday Quota Window
                    <select className="admin-select" required value={selectedStationSlotCode} onChange={(e) => setSelectedStationSlotCode(e.target.value)}>
                      <option value="">{t.choose}</option>
                      {stationSlots.map((s) => (
                        <option key={s.slotCode} value={s.slotCode}>
                          {s.slotStartTime}–{s.slotEndTime} ({s.remainingVehicles} veh / {s.remainingCylinders} cyl left)
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <>
                    {category && <p className="admin-note">{t.price}: {money(category.totalPaise)}</p>}
                    {vehicleType === 'Other' && <p className="admin-note">{t.otherHint}</p>}
                    <label className="admin-field">{t.time}
                      <select className="admin-select" required value={slotId} onChange={(e) => setSlotId(e.target.value)}>
                        <option value="">{t.choose}</option>
                        {startSlots.map((slot) => <option key={slot.slotSnapshotId} value={slot.slotSnapshotId}>{slot.startTime}–{slot.bookingEndTime} · {cylinderCount} {t.cylinders}</option>)}
                      </select>
                    </label>
                    <label className="admin-field">{t.source}
                      <select className="admin-select" value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
                        <option value="PHONE">{t.phone}</option>
                        <option value="WHATSAPP">{t.whatsapp}</option>
                        <option value="WALKIN">{t.walkin}</option>
                        <option value="FLEET_DESK">{t.fleetDesk}</option>
                      </select>
                    </label>
                    <label className="admin-check"><input type="checkbox" checked={paymentCollected} onChange={(e) => setPaymentCollected(e.target.checked)} />{t.payment}</label>
                  </>
                )}

                <button
                  className="admin-button"
                  type="submit"
                  disabled={busy || loading || (isMultiStationMode ? !selectedStationSlotCode : (!category || !startSlots.length || !slotId || !vehicleDescription))}
                >
                  {busy ? t.reload : (isMultiStationMode ? 'Reserve FLEET_DESK Station Slot' : t.save)}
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
                        <td><code>{cb.id}</code><div className="admin-note">{cb.station_name}</div></td>
                        <td><strong>{cb.vehicle_registration}</strong><div className="admin-note">{cb.vehicle_class} ({cb.booked_cylinder_count} cyl)</div></td>
                        <td>{cb.slot_date}<div className="admin-note">{cb.reporting_slot_time || cb.slot_code}</div></td>
                        <td>Gate ₹{cb.station_payable_inr}<div className="admin-note">{cb.platformFeeLabel}: ₹{cb.platform_fee_inr}</div></td>
                        <td><span className="admin-status">{cb.status}</span></td>
                        <td>
                          <div className="admin-row-actions">
                            {cb.driverWhatsappUrl && (
                              <a href={cb.driverWhatsappUrl} target="_blank" rel="noopener noreferrer" className="admin-button" style={{ textDecoration: 'none' }}>
                                WhatsApp Driver
                              </a>
                            )}
                            <button type="button" className="admin-button secondary" onClick={() => copyText(cb.driverMessage, 'Driver')}>Copy Driver</button>
                            {cb.ownerWhatsappUrl && (
                              <a href={cb.ownerWhatsappUrl} target="_blank" rel="noopener noreferrer" className="admin-button secondary" style={{ textDecoration: 'none' }}>
                                WhatsApp Station
                              </a>
                            )}
                            <button type="button" className="admin-button secondary" onClick={() => copyText(cb.ownerMessage, 'Station')}>Copy Station</button>
                            {['CONFIRMED', 'PENDING'].includes(cb.status) && (
                              <button type="button" className="admin-button secondary" disabled={busy} onClick={() => void actStationBooking(cb.id, 'ARRIVED')}>Mark Arrived</button>
                            )}
                            {['CONFIRMED', 'PENDING', 'CHECKED_IN'].includes(cb.status) && (
                              <button type="button" className="admin-button danger" disabled={busy} onClick={() => void actStationBooking(cb.id, 'NO_SHOW')}>No-Show</button>
                            )}
                            {['CONFIRMED', 'PENDING', 'CHECKED_IN'].includes(cb.status) && Number(cb.platform_fee_inr || 0) > 0 && (
                              <button type="button" className="admin-button danger" disabled={busy} onClick={() => void actStationBooking(cb.id, 'STATION_FAULT_REFUND')}>Station-Fault Refund</button>
                            )}
                            {Number(cb.platform_fee_inr || 0) > 0 && cb.payment_state && cb.payment_state !== 'NOT_REQUIRED' && cb.payment_state !== 'NOT_REQUESTED' && (
                              <button type="button" className="admin-button secondary" onClick={() => window.open(`/api/admin/evidence/?bookingCode=${encodeURIComponent(cb.id)}`, '_blank', 'noopener,noreferrer')}>Screenshot</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="admin-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1rem' }}>
              <h2 className="admin-section-title" style={{ margin: 0 }}>{t.bookings} ({filteredBookings.length})</h2>
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', flex: 1, justifyContent: 'flex-end' }}>
                <input
                  type="search"
                  placeholder={locale === 'hi' ? 'वाहन, नाम या कोड से खोजें...' : 'Search by vehicle, customer or code...'}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="admin-input"
                  style={{ maxWidth: '280px' }}
                />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="admin-select"
                  style={{ width: 'auto', minWidth: '160px' }}
                >
                  <option value="ALL">{locale === 'hi' ? 'सभी स्थितियाँ' : 'All Statuses'}</option>
                  <option value="PENDING_VERIFICATION">{locale === 'hi' ? 'सत्यापन लंबित' : 'Pending Verification'}</option>
                  <option value="CONFIRMED">{locale === 'hi' ? 'कन्फर्म' : 'Confirmed'}</option>
                  <option value="CHECKED_IN">{locale === 'hi' ? 'चेक-इन' : 'Checked In'}</option>
                  <option value="IN_PROGRESS">{locale === 'hi' ? 'कार्य जारी' : 'In Progress'}</option>
                  <option value="COMPLETED">{locale === 'hi' ? 'पूर्ण' : 'Completed'}</option>
                </select>
              </div>
            </div>

            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead><tr><th>{t.code}</th><th>{t.customer}</th><th>{t.vehicleCol}</th><th>{t.timeCol}</th><th>{t.cylinders}</th><th>{t.status}</th><th>{t.paymentStatus}</th><th>{t.actions}</th></tr></thead>
                <tbody>
                  {filteredBookings.length ? filteredBookings.map((booking) => (
                    <tr key={booking.bookingCode}>
                      <td><strong>{booking.bookingCode}</strong><div className="admin-note">{booking.source}</div></td>
                      <td>{booking.customerName}<div className="admin-note">{booking.mobile}</div></td>
                      <td>{booking.vehicleType}<div className="admin-note">{booking.vehicleRegistration}</div></td>
                      <td>{booking.slotStart}–{booking.slotEnd}</td>
                      <td>{booking.cylinderCount}</td>
                      <td><span className={`admin-status ${booking.reservationState === 'PENDING_VERIFICATION' ? 'pending' : ''}`}>{statusLabel(booking.reservationState, locale)}</span></td>
                      <td>{statusLabel(booking.paymentState, locale)}<div className="admin-note">Paid: {money(booking.amountPaidPaise)} / {money(booking.totalPricePaise)}</div>{booking.utr && <div className="admin-note">UTR: {booking.utr}</div>}</td>
                      <td><div className="admin-row-actions">{actionsFor(booking).map((action) => <button key={action.key} className={action.cls} disabled={busy} onClick={() => void act(booking.bookingCode, action.key)}>{action.text}</button>)}{booking.paymentState === 'EVIDENCE_SUBMITTED' && <button className="admin-button secondary" onClick={() => window.open(`/api/admin/evidence/?bookingCode=${encodeURIComponent(booking.bookingCode)}`, '_blank', 'noopener,noreferrer')}>{t.screenshot}</button>}</div></td>
                    </tr>
                  )) : <tr><td colSpan={8} className="admin-empty">{t.empty}</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
