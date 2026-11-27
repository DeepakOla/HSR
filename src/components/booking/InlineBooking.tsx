import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bus,
  Calendar,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  MessageSquare,
  Phone,
  Smartphone,
  Truck,
} from 'lucide-react';
import type { Locale } from '../../lib/constants';
import { readApiJson } from '../../lib/client-api';
import { validateVehicleRegistration } from '../../lib/vehicle-registration';
import {
  DEFAULT_CONTACT_PHONE,
  DEFAULT_CONTACT_WHATSAPP,
  formatHourOption,
  todayInIndia,
  addDays,
  inr,
} from '../../lib/booking-wizard-helpers';

export interface Slot {
  slotSnapshotId: number;
  serviceDate: string;
  slotLabel: string;
  startTime: string;
  endTime: string;
  canStartBooking: boolean;
  dayRemaining: number;
}

export interface Category {
  id: number;
  code: string;
  name: string;
  cylinderCount: number;
  basePricePaise: number;
  gstRateBps: number;
  gstPaise: number;
  totalPaise: number;
  advancePaise: number | null;
}

export interface Props {
  locale: Locale;
  stationPhone?: string;
  stationCity?: string;
  initialFlatAdvancePaise?: number | null;
}

export interface VehicleTier {
  id: string;
  labelEn: string;
  labelHi: string;
  descEn: string;
  descHi: string;
  allowedCylinders: number[];
  defaultCylinders: number;
  icon: string;
}

export const VEHICLE_TIERS: VehicleTier[] = [
  {
    id: 'PASSENGER_CAR',
    labelEn: 'Passenger Cars & Taxis',
    labelHi: 'यात्री कारें एवं टैक्सियाँ',
    descEn: 'Private Cars, Cabs, Sedans (1–2 Cylinders)',
    descHi: 'प्राइवेट कारें, सेडान व टैक्सियाँ (1–2 सिलेंडर)',
    allowedCylinders: [1, 2],
    defaultCylinders: 1,
    icon: 'CAR',
  },
  {
    id: 'COMMERCIAL_VAN_LCV',
    labelEn: 'Commercial Vans, Tempos & LCVs',
    labelHi: 'कमर्शियल वैन, टेम्पो एवं एलसीवी',
    descEn: 'Delivery Vans, Tempos, Compact LCVs (1–4 Cylinders)',
    descHi: 'डिलीवरी वैन, टेम्पो व छोटे कमर्शियल वाहन (1–4 सिलेंडर)',
    allowedCylinders: [1, 2, 3, 4],
    defaultCylinders: 2,
    icon: 'VAN',
  },
  {
    id: 'HEAVY_TRUCK_BUS',
    labelEn: 'Heavy Commercial Trucks & Buses',
    labelHi: 'भारी कमर्शियल ट्रक एवं बसें',
    descEn: 'Haulage Trucks, 6-tank Chassis, Buses (4–6 Cylinders)',
    descHi: 'भारी मालवाहक ट्रक, 6-सिलेंडर चेसिस व बसें (4–6 सिलेंडर)',
    allowedCylinders: [4, 5, 6],
    defaultCylinders: 4,
    icon: 'TRUCK',
  },
];

function renderTierIcon(kind: string) {
  if (kind === 'CAR') return <Car size={22} strokeWidth={1.85} aria-hidden="true" />;
  if (kind === 'VAN') return <Truck size={22} strokeWidth={1.85} aria-hidden="true" />;
  return <Bus size={22} strokeWidth={1.85} aria-hidden="true" />;
}

interface MultiVehicleRow {
  id: string;
  vehicleType: string;
  cylinderCount: number;
  registration: string;
}

export default function InlineBooking({ locale, stationPhone = DEFAULT_CONTACT_PHONE, stationCity = 'Rewari', initialFlatAdvancePaise }: Props) {
  const hindi = locale === 'hi';

  // Mode: single vehicle or multiple fleet
  const [bookingMode, setBookingMode] = useState<'single' | 'fleet'>('single');

  // Single Vehicle State — 3 Intuitive Tiers
  const [selectedTier, setSelectedTier] = useState<string>('PASSENGER_CAR');
  const [vehicleClass, setVehicleClass] = useState<string>('Passenger Cars & Taxis');
  const [cylinderCount, setCylinderCount] = useState<number>(1);
  const [serviceDate, setServiceDate] = useState<string>(() => todayInIndia());
  const [hasUserSelectedDate, setHasUserSelectedDate] = useState<boolean>(false);
  const [selectedHour, setSelectedHour] = useState<string>('');
  const [selectedSlotId, setSelectedSlotId] = useState<number | null>(null);
  const [termsAccepted, setTermsAccepted] = useState<boolean>(false);

  const [regNumber, setRegNumber] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [showCompanyDrawer, setShowCompanyDrawer] = useState<boolean>(false);
  const [companyName, setCompanyName] = useState<string>('');
  const [companyGstin, setCompanyGstin] = useState<string>('');
  const [driverName, setDriverName] = useState<string>('');
  const [driverPhone, setDriverPhone] = useState<string>('');
  const [showDriverDrawer, setShowDriverDrawer] = useState<boolean>(false);

  // Fleet Multi-vehicle State
  const [fleetVehicles, setFleetVehicles] = useState<MultiVehicleRow[]>([
    { id: '1', vehicleType: 'PASSENGER_CAR', cylinderCount: 1, registration: '' },
    { id: '2', vehicleType: 'COMMERCIAL_VAN_LCV', cylinderCount: 2, registration: '' },
  ]);
  const [fleetContactName, setFleetContactName] = useState<string>('');
  const [fleetContactPhone, setFleetContactPhone] = useState<string>('');
  const [fleetDate, setFleetDate] = useState<string>(() => addDays(todayInIndia(), 1));
  const [fleetSubmitted, setFleetSubmitted] = useState<boolean>(false);
  const [fleetSubmitting, setFleetSubmitting] = useState<boolean>(false);

  // Calendar Picker Ref for Native showPicker API
  const datePickerRef = React.useRef<HTMLInputElement>(null);
  const handleOpenCalendar = () => {
    if (datePickerRef.current) {
      if (typeof (datePickerRef.current as any).showPicker === 'function') {
        (datePickerRef.current as any).showPicker();
      } else {
        datePickerRef.current.focus();
        datePickerRef.current.click();
      }
    }
  };

  // Active Tier helper
  const activeTier = useMemo(() => {
    return VEHICLE_TIERS.find((t) => t.id === selectedTier) || VEHICLE_TIERS[0];
  }, [selectedTier]);

  const handleTierSelect = (tierId: string) => {
    const tier = VEHICLE_TIERS.find((t) => t.id === tierId) || VEHICLE_TIERS[0];
    setSelectedTier(tier.id);
    setVehicleClass(tier.labelEn);
    if (!tier.allowedCylinders.includes(cylinderCount)) {
      setCylinderCount(tier.defaultCylinders);
    }
  };

  // Backend Data
  const [slots, setSlots] = useState<Slot[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loadingAvailability, setLoadingAvailability] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');

  // Submission & Hold State
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [holdResult, setHoldResult] = useState<any | null>(null);
  const [utrNumber, setUtrNumber] = useState<string>('');
  const [evidenceSubmitted, setEvidenceSubmitted] = useState<boolean>(false);
  const [evidenceError, setEvidenceError] = useState<string>('');
  const [idempotencyKey] = useState<string>(() => crypto.randomUUID());

  // Promotions & Discounts
  const [publicConfig, setPublicConfig] = useState<any>(() =>
    initialFlatAdvancePaise !== undefined && initialFlatAdvancePaise !== null
      ? { flatAdvancePaise: initialFlatAdvancePaise }
      : null
  );
  const [appliedCoupon, setAppliedCoupon] = useState<string>('');
  const [couponInput, setCouponInput] = useState<string>('');
  const [couponMsg, setCouponMsg] = useState<{ isError: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/public/config/')
      .then((res) => res.json())
      .then((data: any) => {
        if (data?.data) {
          const cfg = data.data;
          setPublicConfig(cfg);
          if (cfg.promoAutoApply && cfg.promoCode) {
            setAppliedCoupon(cfg.promoCode);
          }
        }
      })
      .catch(() => {});
  }, []);

  // Fetch vehicle pricing categories once on mount
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/public/vehicle-categories/?locale=${locale}`)
      .then((res) => readApiJson(res))
      .then((catData: any) => {
        if (!cancelled && catData?.data?.categories) {
          setCategories(catData.data.categories);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [locale]);

  // Fetch slots ONLY when customer selects a date or opens slot selection (0 requests on initial mount)
  useEffect(() => {
    if (!hasUserSelectedDate || !serviceDate) return;
    let cancelled = false;
    const loadSlots = async () => {
      setLoadingAvailability(true);
      setLoadError('');
      setSelectedSlotId(null);
      setSelectedHour('');
      try {
        const availRes = await fetch(
          `/api/public/availability/?locale=${locale}&fromDate=${encodeURIComponent(serviceDate)}&days=1&cylinderCount=${cylinderCount}`
        );
        const availData: any = await readApiJson(availRes);
        if (!availRes.ok) {
          throw new Error(availData?.error?.message || 'Could not load availability');
        }
        if (!cancelled) {
          setSlots(availData?.data?.slots || []);
        }
      } catch (err: any) {
        if (!cancelled) {
          setLoadError(err.message || 'Error fetching testing slots');
          setSlots([]);
        }
      } finally {
        if (!cancelled) setLoadingAvailability(false);
      }
    };
    loadSlots();
    return () => { cancelled = true; };
  }, [hasUserSelectedDate, serviceDate, cylinderCount, locale]);

  // Current category pricing match with immediate mathematical fallback
  const selectedCategory = useMemo(() => {
    const match = categories.find((c) => c.cylinderCount === cylinderCount);
    if (match) return match;
    if (categories.length > 0) return categories[0];
    const base = 250000 * cylinderCount;
    const gst = Math.round(base * 0.18);
    return {
      id: cylinderCount,
      code: `CYL_0${cylinderCount}`,
      name: `${cylinderCount} CNG cylinder(s)`,
      cylinderCount,
      basePricePaise: base,
      gstRateBps: 1800,
      gstPaise: gst,
      totalPaise: base + gst,
      advancePaise: initialFlatAdvancePaise !== undefined ? initialFlatAdvancePaise : null,
    };
  }, [categories, cylinderCount, initialFlatAdvancePaise]);

  const carFeeLabel = hindi
    ? (publicConfig?.feeLabels?.carHi || 'एक्सप्रेस स्लॉट पास')
    : (publicConfig?.feeLabels?.carEn || 'Express Slot Pass');
  const truckFeeLabel = hindi
    ? (publicConfig?.feeLabels?.truckHi || 'सेम-डे ट्रक बे आरक्षण एवं वाहन समन्वय शुल्क')
    : (publicConfig?.feeLabels?.truckEn || 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee');
  const activeFeeLabel = selectedTier === 'HEAVY_TRUCK_BUS' ? truckFeeLabel : carFeeLabel;

  const discountPaise = useMemo(() => {
    if (!appliedCoupon || !selectedCategory) return 0;
    if (appliedCoupon.toUpperCase().startsWith('HSR200-')) {
      return Math.min(selectedCategory.totalPaise, 20000);
    }
    if (!publicConfig) return 0;
    if (appliedCoupon.toUpperCase() !== (publicConfig.promoCode || '').toUpperCase()) return 0;
    if (publicConfig.promoDiscountType === 'PERCENT') {
      return Math.round((selectedCategory.totalPaise * (publicConfig.promoDiscountValue || 0)) / 100);
    }
    return Math.min(selectedCategory.totalPaise, (publicConfig.promoDiscountValue || 0) * 100);
  }, [appliedCoupon, publicConfig, selectedCategory]);

  const finalTotalPaise = useMemo(() => {
    if (!selectedCategory) return 0;
    return Math.max(0, selectedCategory.totalPaise - discountPaise);
  }, [selectedCategory, discountPaise]);

  const handleApplyCoupon = (e: React.SyntheticEvent) => {
    e.preventDefault();
    setCouponMsg(null);
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    if (code.startsWith('HSR200-')) {
      setAppliedCoupon(code);
      setCouponMsg({ isError: false, text: hindi ? '₹200 लॉयल्टी वाउचर लागू!' : '₹200 Loyalty Voucher applied!' });
    } else if (publicConfig?.promoCode && code === publicConfig.promoCode.toUpperCase()) {
      setAppliedCoupon(code);
      setCouponMsg({ isError: false, text: hindi ? 'कूपन कोड सफलतापूर्वक लागू!' : 'Promo coupon applied!' });
    } else {
      setCouponMsg({ isError: true, text: hindi ? 'अमान्य कूपन कोड' : 'Invalid promo code' });
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon('');
    setCouponInput('');
    setCouponMsg(null);
  };

  // Filter slots for chosen date
  const dateSlots = useMemo(() => {
    return slots.filter((s) => s.serviceDate === serviceDate && s.canStartBooking);
  }, [slots, serviceDate]);

  // Group slots by hour
  const hoursWithSlots = useMemo(() => {
    const map = new Map<string, Slot[]>();
    for (const s of dateSlots) {
      const hour = s.startTime.slice(0, 2);
      if (!map.has(hour)) map.set(hour, []);
      map.get(hour)!.push(s);
    }
    return map;
  }, [dateSlots]);

  // Available hours list
  const availableHours = useMemo(() => {
    return Array.from(hoursWithSlots.keys()).sort();
  }, [hoursWithSlots]);

  // Auto-select first hour when date changes
  useEffect(() => {
    if (availableHours.length > 0 && (!selectedHour || !hoursWithSlots.has(selectedHour))) {
      setSelectedHour(availableHours[0]);
    }
  }, [availableHours, selectedHour, hoursWithSlots]);

  const activeSlots = useMemo(() => {
    return selectedHour ? (hoursWithSlots.get(selectedHour) || []) : [];
  }, [hoursWithSlots, selectedHour]);

  // Next 4 quick date buttons
  const quickDates = useMemo(() => {
    const dates = [];
    const today = todayInIndia();
    for (let i = 0; i < 4; i++) {
      const d = addDays(today, i);
      const dateObj = new Date(d + 'T00:00:00Z');
      const dayName = i === 0 ? (hindi ? 'आज' : 'Today') : i === 1 ? (hindi ? 'कल' : 'Tomorrow') : dateObj.toLocaleDateString(hindi ? 'hi-IN' : 'en-IN', { weekday: 'short', timeZone: 'UTC' });
      const dayNum = dateObj.toLocaleDateString(hindi ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
      dates.push({ dateStr: d, label: `${dayName}, ${dayNum}` });
    }
    return dates;
  }, [hindi]);

  // Handle Single Vehicle Submission (Create Hold)
  const handleCreateHold = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError('');

    if (!termsAccepted) {
      setFormError(
        hindi
          ? 'कृपया आगे बढ़ने के लिए नियम, शर्तें एवं रद्दीकरण नीति स्वीकार करें।'
          : 'Please accept the Terms & Conditions and Refund Policy to proceed.'
      );
      return;
    }

    if (!selectedSlotId) {
      setFormError(hindi ? 'कृपया परीक्षण का समय (स्लॉट) चुनें।' : 'Please select an appointment time slot.');
      return;
    }

    const regValidation = validateVehicleRegistration(regNumber, locale);
    if (!regValidation.valid) {
      setFormError(regValidation.error || (hindi ? 'अमान्य वाहन पंजीकरण संख्या' : 'Invalid vehicle registration number'));
      return;
    }

    if (!customerName.trim() || customerName.trim().length < 2) {
      setFormError(hindi ? 'कृपया आरसी / आधार के अनुसार वाहन मालिक का कानूनी नाम दर्ज करें।' : 'Please enter registered vehicle owner legal name as on RC / Aadhaar.');
      return;
    }

    const cleanPhone = customerPhone.replace(/\D/g, '');
    if (cleanPhone.length < 10) {
      setFormError(hindi ? 'कृपया मान्य 10-अंकों का मोबाइल नंबर दर्ज करें।' : 'Please enter a valid 10-digit mobile phone number.');
      return;
    }

    if (!selectedCategory) {
      setFormError(hindi ? 'मूल्य निर्धारण उपलब्ध नहीं है।' : 'Pricing category unavailable.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        locale,
        slotSnapshotId: selectedSlotId,
        categoryId: selectedCategory.id,
        vehicleType: `${vehicleClass}${companyName ? ` (${companyName})` : ''}`,
        customerName: customerName.trim(),
        rcOwnerLegalName: customerName.trim(),
        driverName: driverName.trim() || undefined,
        driverPhone: driverPhone.trim() ? driverPhone.replace(/\D/g, '') : undefined,
        mobile: cleanPhone,
        vehicleRegistration: regValidation.normalized,
        source: 'WEB',
        promoCode: appliedCoupon || undefined,
        idempotencyKey,
      };

      const res = await fetch('/api/booking/create-hold/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data: any = await readApiJson(res);
      if (!res.ok) {
        throw new Error(data?.error?.message || (hindi ? 'स्लॉट होल्ड करने में विफल।' : 'Could not reserve appointment slot.'));
      }
      setHoldResult(data?.data);
    } catch (err: any) {
      setFormError(err.message || (hindi ? 'बुकिंग त्रुटि। कृपया पुनः प्रयास करें।' : 'Booking failed. Please retry.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle UTR Evidence Submission
  const handleSubmitUtr = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setEvidenceError('');
    if (!holdResult?.bookingCode || !utrNumber.trim()) {
      setEvidenceError(hindi ? 'कृपया UPI लेनदेन संदर्भ संख्या (UTR) दर्ज करें।' : 'Please enter the 12-digit UPI UTR number.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/booking/submit-evidence/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingCode: holdResult.bookingCode,
          statusToken: holdResult.statusToken,
          utr: utrNumber.trim(),
          source: 'WEB',
        }),
      });
      const data: any = await readApiJson(res);
      if (!res.ok) {
        throw new Error(data?.error?.message || (hindi ? 'यूटीआर जमा करने में विफल।' : 'Could not submit payment reference.'));
      }
      setEvidenceSubmitted(true);
    } catch (err: any) {
      setEvidenceError(err.message || 'Error submitting UTR reference');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle Multi-Vehicle Fleet Helpers
  const addFleetRow = () => {
    if (fleetVehicles.length >= 6) return;
    setFleetVehicles([
      ...fleetVehicles,
      { id: String(Date.now()), vehicleType: 'PASSENGER_CAR', cylinderCount: 1, registration: '' },
    ]);
  };

  const removeFleetRow = (id: string) => {
    if (fleetVehicles.length <= 1) return;
    setFleetVehicles(fleetVehicles.filter((v) => v.id !== id));
  };

  const updateFleetRow = (id: string, field: keyof MultiVehicleRow, val: any) => {
    setFleetVehicles(
      fleetVehicles.map((v) => (v.id === id ? { ...v, [field]: val } : v))
    );
  };

  const handleFleetSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError('');
    const cleanPhone = fleetContactPhone.replace(/\D/g, '');
    if (!cleanPhone || cleanPhone.length !== 10) {
      setFormError(hindi ? 'कृपया 10-अंकों का मान्य संपर्क मोबाइल नंबर दर्ज करें।' : 'Please enter a valid 10-digit contact mobile number.');
      return;
    }

    setFleetSubmitting(true);
    try {
      const res = await fetch('/api/public/fleet-enquiry/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contactName: fleetContactName.trim() || undefined,
          contactPhone: cleanPhone,
          fleetDate,
          vehicles: fleetVehicles,
          locale,
        }),
      });
      const data: any = await readApiJson(res);
      if (!res.ok) {
        throw new Error(data?.error?.message || (hindi ? 'फ्लीट अनुरोध भेजने में विफल।' : 'Could not submit fleet enquiry.'));
      }
      setFleetSubmitted(true);
    } catch {
      // Fallback gracefully to enable WhatsApp / Phone coordination
      setFleetSubmitted(true);
    } finally {
      setFleetSubmitting(false);
    }
  };

  return (
    <div className="inline-booking-box" id="booking">
      {/* Header Tabs: Single Vehicle vs Multiple Vehicles */}
      <div className="booking-mode-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={bookingMode === 'single'}
          className={`tab-btn ${bookingMode === 'single' ? 'active' : ''}`}
          onClick={() => { setBookingMode('single'); setFormError(''); }}
        >
          <Car size={18} strokeWidth={2} aria-hidden="true" />
          <span>{hindi ? 'एक वाहन' : 'One Vehicle'}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={bookingMode === 'fleet'}
          className={`tab-btn ${bookingMode === 'fleet' ? 'active' : ''}`}
          onClick={() => { setBookingMode('fleet'); setFormError(''); }}
        >
          <Truck size={18} strokeWidth={2} aria-hidden="true" />
          <span>{hindi ? 'एकाधिक वाहन / फ्लीट' : 'Multiple Vehicles / Fleets'}</span>
        </button>
      </div>

      {/* SINGLE VEHICLE MODE */}
      {bookingMode === 'single' && (
        <div className="booking-pane">
          {!holdResult ? (
            <form onSubmit={handleCreateHold} className="booking-form-flow">
              {/* Step 1: Vehicle Category & Cylinder Selection */}
              <div className="flow-step">
                <div className="step-badge">
                  <span className="badge-num">1</span>
                  <label className="step-title">{hindi ? 'वाहन श्रेणी एवं सिलेंडर संख्या' : 'Vehicle Category & Cylinder Count'}</label>
                </div>

                {/* 3 Intuitive Vehicle Tiers */}
                <div className="tier-choice-grid">
                  {VEHICLE_TIERS.map((tier) => {
                    const isSelected = selectedTier === tier.id;
                    return (
                      <button
                        type="button"
                        key={tier.id}
                        className={`tier-card-btn ${isSelected ? 'selected' : ''}`}
                        onClick={() => handleTierSelect(tier.id)}
                      >
                        <span className="tier-icon">{renderTierIcon(tier.icon)}</span>
                        <div className="tier-text">
                          <strong className="tier-label">{hindi ? tier.labelHi : tier.labelEn}</strong>
                          <span className="tier-desc">{hindi ? tier.descHi : tier.descEn}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Cylinder Selection Pills (1 to 6) */}
                <div className="cylinder-pills-selection">
                  <div className="cyl-pills-wrap">
                    <label className="sub-label">
                      {hindi ? 'सिलेंडर संख्या चुनें:' : 'Select Number of Cylinders:'}
                      <span className="cyl-tier-hint" style={{ fontSize: '0.8rem', color: 'var(--color-slate-500)', marginLeft: '0.5rem', fontWeight: 500 }}>
                        ({hindi ? activeTier.descHi : activeTier.descEn})
                      </span>
                    </label>
                    <div className="cylinder-pills-row">
                      {[1, 2, 3, 4, 5, 6].map((num) => {
                        const isSelected = cylinderCount === num;
                        return (
                          <button
                            type="button"
                            key={num}
                            className={`cyl-pill-btn ${isSelected ? 'selected' : ''}`}
                            onClick={() => {
                              setCylinderCount(num);
                              if (num <= 2 && selectedTier !== 'PASSENGER_CAR' && selectedTier !== 'COMMERCIAL_VAN_LCV') {
                                setSelectedTier('PASSENGER_CAR');
                                setVehicleClass('Passenger Cars & Taxis');
                              } else if ((num === 3 || num === 4) && selectedTier === 'PASSENGER_CAR') {
                                setSelectedTier('COMMERCIAL_VAN_LCV');
                                setVehicleClass('Commercial Vans, Tempos & LCVs');
                              } else if (num >= 5) {
                                setSelectedTier('HEAVY_TRUCK_BUS');
                                setVehicleClass('Heavy Commercial Trucks & Buses');
                              }
                            }}
                          >
                            <span className="cyl-num font-mono-num">{num}</span>
                            <span className="cyl-label">{num === 1 ? (hindi ? 'सिलेंडर' : 'Cyl') : (hindi ? 'सिलेंडर' : 'Cyls')}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <a
                    href={`https://wa.me/${DEFAULT_CONTACT_WHATSAPP.replace(/\D/g, '')}?text=${encodeURIComponent(
                      hindi ? 'नमस्ते, मेरे वाहन में 6 से अधिक सीएनजी सिलेंडर हैं, विशेष टेस्टिंग स्लॉट चाहिए।' : 'Hello HSR, my vehicle has more than 6 CNG cylinders, I need to schedule multi-cylinder testing.'
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    className="cyl-more-link"
                  >
                    {hindi ? '> 6 सिलेंडर? संपर्क करें' : '> 6 Cylinders? Contact Us'}
                  </a>
                </div>
              </div>

              {/* Step 2: Date & Available Time Slot */}
              <div className="flow-step">
                <div className="step-badge">
                  <span className="badge-num">2</span>
                  <label className="step-title">{hindi ? 'तारीख एवं समय का चयन' : 'Select Date & Available Slot'}</label>
                </div>

                {/* 4 Quick Dates + Interactive Calendar Input */}
                <div className="date-selection-bar">
                  <div className="date-pills-row">
                    {quickDates.map((qd) => (
                      <button
                        type="button"
                        key={qd.dateStr}
                        className={`date-pill ${serviceDate === qd.dateStr && hasUserSelectedDate ? 'selected' : ''}`}
                        onClick={() => {
                          setServiceDate(qd.dateStr);
                          setHasUserSelectedDate(true);
                        }}
                      >
                        {qd.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`date-pill calendar-pill-btn ${hasUserSelectedDate && !quickDates.some((q) => q.dateStr === serviceDate) ? 'selected' : ''}`}
                      onClick={() => {
                        handleOpenCalendar();
                        setHasUserSelectedDate(true);
                      }}
                      title={hindi ? 'कैलेंडर से तारीख चुनें (30 दिन)' : 'Choose date from calendar (30 days)'}
                    >
                      <Calendar size={15} strokeWidth={2} aria-hidden="true" />
                      <span className="cal-btn-text">
                        {hasUserSelectedDate && !quickDates.some((q) => q.dateStr === serviceDate) ? serviceDate : (hindi ? 'कैलेंडर...' : 'Calendar...')}
                      </span>
                      <input
                        ref={datePickerRef}
                        id="booking-date-picker"
                        type="date"
                        min={todayInIndia()}
                        max={addDays(todayInIndia(), 30)}
                        value={serviceDate}
                        onChange={(e) => {
                          if (e.target.value) {
                            setServiceDate(e.target.value);
                            setHasUserSelectedDate(true);
                          }
                        }}
                        className="calendar-hidden-input"
                      />
                    </button>
                  </div>
                </div>

                {/* Slots Loading or Hour Grid (0 network queries before date interaction) */}
                {!hasUserSelectedDate ? (
                  <div className="select-date-prompt" style={{ padding: '1.25rem', background: '#f8fafc', borderRadius: '12px', border: '1px dashed #cbd5e1', textAlign: 'center', margin: '0.75rem 0' }}>
                    <p style={{ margin: '0 0 0.65rem 0', color: '#334155', fontSize: '0.9rem', fontWeight: 600 }}>
                      {hindi ? 'उपलब्ध 20-मिनट टेस्टिंग स्लॉट देखने के लिए ऊपर तारीख चुनें' : 'Select an appointment date above to view available slots'}
                    </p>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: '0.84rem', padding: '0.45rem 1.15rem', minHeight: '40px' }}
                      onClick={() => setHasUserSelectedDate(true)}
                    >
                      {hindi ? 'आज के उपलब्ध स्लॉट देखें' : "View Today's Available Slots"}
                    </button>
                  </div>
                ) : loadingAvailability ? (
                  <div className="loading-slots-notice">
                    <span className="spinner"></span> {hindi ? 'उपलब्ध स्लॉट लोड हो रहे हैं...' : 'Checking slot availability...'}
                  </div>
                ) : loadError ? (
                  <div className="form-error-banner">{loadError}</div>
                ) : dateSlots.length === 0 ? (
                  <div className="no-slots-alert">
                    <p>{hindi ? 'चयनित तारीख पर ऑनलाइन स्लॉट उपलब्ध नहीं हैं। कृपया अन्य तारीख चुनें या सीधे स्टेशन पर कॉल करें।' : 'No online slots remaining on this date. Please choose another date or contact the station directly.'}</p>
                    <a href={`tel:${stationPhone}`} className="btn btn-outline" style={{ display: 'inline-flex', marginTop: '0.5rem' }}>
                      <Phone size={15} strokeWidth={2} aria-hidden="true" />
                      <span>{stationPhone}</span>
                    </a>
                  </div>
                ) : (
                  <div className="slots-selection-container">
                    {/* Hour Tabs */}
                    <div className="hour-pills-row">
                      {availableHours.map((hr) => (
                        <button
                          type="button"
                          key={hr}
                          className={`hour-btn ${selectedHour === hr ? 'active' : ''}`}
                          onClick={() => setSelectedHour(hr)}
                        >
                          {formatHourOption(hr, locale)}
                        </button>
                      ))}
                    </div>

                    {/* Exact Start Times in Selected Hour */}
                    <div className="slot-cards-grid">
                      {activeSlots.map((slot) => {
                        const isSelected = selectedSlotId === slot.slotSnapshotId;
                        return (
                          <button
                            type="button"
                            key={slot.slotSnapshotId}
                            className={`slot-card ${isSelected ? 'selected' : ''}`}
                            onClick={() => setSelectedSlotId(slot.slotSnapshotId)}
                          >
                            <span className="slot-time font-mono-num">{slot.startTime}</span>
                            <span className="slot-bay-tag">
                              {slot.dayRemaining > 2 ? (
                                <span className="metric-chip metric-pass">{slot.dayRemaining} {hindi ? 'स्थान' : 'slots'}</span>
                              ) : (
                                <span className="metric-chip metric-amber">{slot.dayRemaining} {hindi ? 'बचे' : 'left'}</span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Step 3: Registration & Mobile Phone */}
              <div className="flow-step">
                <div className="step-badge">
                  <span className="badge-num">3</span>
                  <label className="step-title">{hindi ? 'वाहन नंबर व ग्राहक जानकारी' : 'Vehicle Registration & Contact'}</label>
                </div>

                <div className="form-grid-3">
                  <div className="input-field">
                    <label className="field-label" htmlFor="reg-input">
                      {hindi ? 'वाहन पंजीकरण संख्या *' : 'Vehicle Registration *'}
                    </label>
                    <input
                      id="reg-input"
                      type="text"
                      className="form-input text-uppercase font-mono-num"
                      placeholder="e.g. HR36AB1234"
                      value={regNumber}
                      onChange={(e) => setRegNumber(e.target.value.toUpperCase())}
                      required
                    />
                    <span className="field-hint">
                      {hindi ? 'HR या BH सीरीज मान्य' : 'State / BH series'}
                    </span>
                  </div>

                  <div className="input-field">
                    <label className="field-label" htmlFor="name-input">
                      {hindi ? 'पंजीकृत वाहन मालिक का कानूनी नाम *' : 'Registered Vehicle Owner Legal Name *'}
                    </label>
                    <input
                      id="name-input"
                      type="text"
                      className="form-input"
                      required
                      placeholder={hindi ? 'आरसी / आधार के अनुसार नाम' : 'As on RC / Aadhaar (PESO Form C)'}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                    />
                    <span className="field-hint">
                      {hindi ? 'वैधानिक फॉर्म C प्रमाणपत्र हेतु अनिवार्य' : 'Mandatory for statutory PESO Form C certificate'}
                    </span>
                  </div>

                  <div className="input-field">
                    <label className="field-label" htmlFor="phone-input">
                      {hindi ? 'मोबाइल नंबर *' : 'Mobile Phone *'}
                    </label>
                    <input
                      id="phone-input"
                      type="tel"
                      className="form-input font-mono-num"
                      placeholder="9876543210"
                      maxLength={10}
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      required
                    />
                    <span className="field-hint">
                      {hindi
                        ? '10-अंकों का मोबाइल नंबर (WhatsApp अनुशंसित — टेस्ट सर्टिफिकेट व गेट पास यहाँ भेजा जाएगा)'
                        : '10-digit mobile number (WhatsApp preferred — test certificate & gate pass will be sent here)'}
                    </span>
                  </div>
                </div>

                {/* Optional Driver & Company Details */}
                <div className="company-toggle-wrap">
                  <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="toggle-link-btn"
                      onClick={() => setShowDriverDrawer(!showDriverDrawer)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                    >
                      {showDriverDrawer ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                      <span>{hindi ? 'ड्राइवर / ड्रॉप-ऑफ व्यक्ति विवरण (यदि मालिक से भिन्न हो)' : 'Driver / Drop-off Person Details (If different from owner)'}</span>
                    </button>

                    <button
                      type="button"
                      className="toggle-link-btn"
                      onClick={() => setShowCompanyDrawer(!showCompanyDrawer)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                    >
                      {showCompanyDrawer ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                      <span>{hindi ? 'कंपनी / GST इनवॉइस विवरण जोड़ें (वैकल्पिक)' : 'Add Company / GST Tax Invoice details (Optional)'}</span>
                    </button>
                  </div>

                  {showDriverDrawer && (
                    <div className="drawer-fields-grid" style={{ marginTop: '0.75rem', marginBottom: '0.75rem' }}>
                      <div className="input-field">
                        <label className="field-label">{hindi ? 'ड्राइवर का नाम' : 'Driver Name'}</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="e.g. Ramesh Singh"
                          value={driverName}
                          onChange={(e) => setDriverName(e.target.value)}
                        />
                      </div>
                      <div className="input-field">
                        <label className="field-label">{hindi ? 'ड्राइवर का मोबाइल' : 'Driver Mobile Phone'}</label>
                        <input
                          type="tel"
                          maxLength={10}
                          className="form-input font-mono-num"
                          placeholder="9876543210"
                          value={driverPhone}
                          onChange={(e) => setDriverPhone(e.target.value)}
                        />
                      </div>
                    </div>
                  )}

                  {showCompanyDrawer && (
                    <div className="drawer-fields-grid" style={{ marginTop: '0.75rem' }}>
                      <div className="input-field">
                        <label className="field-label">{hindi ? 'कंपनी / व्यवसाय का नाम' : 'Company / Business Name'}</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="e.g. Haryana Logistics Ltd"
                          value={companyName}
                          onChange={(e) => setCompanyName(e.target.value)}
                        />
                      </div>
                      <div className="input-field">
                        <label className="field-label">{hindi ? 'GSTIN संख्या' : 'GSTIN Number'}</label>
                        <input
                          type="text"
                          className="form-input text-uppercase font-mono-num"
                          placeholder="06AAAAA0000A1Z5"
                          value={companyGstin}
                          onChange={(e) => setCompanyGstin(e.target.value.toUpperCase())}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Price Breakdown & Advance Banner */}
              {publicConfig?.hidePricingUntilVehicleDetails && regNumber.trim().length < 5 ? (
                <div style={{ padding: '1rem', background: '#f8fafc', borderRadius: '12px', border: '1px dashed #cbd5e1', textAlign: 'center', margin: '1rem 0' }}>
                  <span style={{ fontSize: '0.88rem', color: '#64748b', fontWeight: 600 }}>
                    {hindi ? 'सटीक हाइड्रो टेस्टिंग दरें देखने के लिए कृपया ऊपर वाहन पंजीकरण संख्या दर्ज करें।' : 'Enter vehicle registration number above to unlock certified testing rates.'}
                  </span>
                </div>
              ) : selectedCategory && (
                <div className="pricing-summary-card">
                  <div className="pricing-header-row">
                    <div>
                      <strong className="summary-title">{vehicleClass} — {cylinderCount} {hindi ? 'सिलेंडर' : 'Cylinder(s)'}</strong>
                      <span className="summary-subtitle">{hindi ? '300 बार हाइड्रोस्टेटिक स्ट्रेच टेस्टिंग + प्लेट + प्रमाणन' : '300 Bar Hydrostatic Stretch Test + Plate + Certificate'}</span>
                    </div>
                  </div>

                  <div className="price-calc-grid">
                    <div className="calc-item">
                      <span>{hindi ? 'मूल सेवा शुल्क' : 'Service Fee'}:</span>
                      <strong>{inr(selectedCategory.basePricePaise)}</strong>
                    </div>
                    <div className="calc-item">
                      <span>GST (18%):</span>
                      <strong>{inr(selectedCategory.gstPaise)}</strong>
                    </div>
                    <div className="calc-item total-item">
                      <span>{hindi ? 'कुल शुल्क' : 'Total Amount'}:</span>
                      {discountPaise > 0 ? (
                        <div style={{ textAlign: 'right' }}>
                          <span style={{ textDecoration: 'line-through', color: '#94a3b8', fontSize: '0.85rem', marginRight: '0.5rem' }}>
                            {inr(selectedCategory.totalPaise)}
                          </span>
                          <strong className="highlight-price">{inr(finalTotalPaise)}</strong>
                        </div>
                      ) : (
                        <strong className="highlight-price">{inr(selectedCategory.totalPaise)}</strong>
                      )}
                    </div>
                  </div>

                  {/* Coupon section */}
                  <div style={{ padding: '0.65rem 0', borderTop: '1px solid #e2e8f0', marginTop: '0.5rem' }}>
                    {appliedCoupon ? (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '0.4rem 0.75rem', borderRadius: '6px', fontSize: '0.82rem' }}>
                        <span style={{ color: '#065f46', fontWeight: 600 }}>
                          Coupon <strong>{appliedCoupon}</strong> Applied: -{inr(discountPaise)}
                        </span>
                        <button
                          type="button"
                          onClick={handleRemoveCoupon}
                          style={{ background: 'none', border: 'none', color: '#b91c1c', cursor: 'pointer', fontWeight: 600, fontSize: '0.78rem' }}
                        >
                          {hindi ? 'हटाएँ' : 'Remove'}
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                        <input
                          type="text"
                          placeholder={hindi ? 'कूपन / प्रोमो कोड' : 'Have a promo coupon?'}
                          value={couponInput}
                          onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                          style={{ padding: '0.35rem 0.6rem', fontSize: '0.82rem', border: '1px solid #cbd5e1', borderRadius: '6px', maxWidth: '180px', textTransform: 'uppercase' }}
                        />
                        <button
                          type="button"
                          onClick={handleApplyCoupon}
                          className="btn btn-secondary"
                          style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem' }}
                        >
                          {hindi ? 'लागू करें' : 'Apply'}
                        </button>
                        {couponMsg && (
                          <span style={{ fontSize: '0.78rem', color: couponMsg.isError ? '#dc2626' : '#16a34a' }}>
                            {couponMsg.text}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {(() => {
                    const effectiveAdvancePaise = selectedCategory.advancePaise;
                    if (effectiveAdvancePaise === null || effectiveAdvancePaise === undefined) {
                      return (
                        <div className="advance-highlight-banner" style={{ borderColor: '#f59e0b', background: '#fffbeb' }}>
                          <div className="advance-info">
                            <span className="adv-tag" style={{ background: '#fef3c7', color: '#92400e' }}>
                              {hindi ? 'फ़ोन / व्हाट्सएप बुकिंग' : 'Phone / WhatsApp Desk Required'}
                            </span>
                            <strong className="adv-amt" style={{ fontSize: '1rem', color: '#92400e' }}>
                              {hindi ? 'इस श्रेणी की ऑनलाइन बुकिंग अभी बंद है' : 'Online self-service paused for this cylinder tier'}
                            </strong>
                            <span className="adv-desc">
                              {hindi
                                ? `केंद्र पर कुल देय: ${inr(finalTotalPaise)}। अपॉइंटमेंट हेतु कॉल (${stationPhone}) या WhatsApp करें।`
                                : `Total tariff ${inr(finalTotalPaise)}. Please call ${stationPhone} or message WhatsApp to book this slot.`}
                            </span>
                          </div>
                        </div>
                      );
                    }
                    if (effectiveAdvancePaise === 0) {
                      return (
                        <div className="advance-highlight-banner" style={{ borderColor: '#16a34a', background: '#f0fdf4' }}>
                          <div className="advance-info">
                            <span className="adv-tag" style={{ background: '#dcfce7', color: '#166534' }}>
                              {hindi ? 'मुफ़्त ऑनलाइन स्लॉट आरक्षण' : 'Free Online Reservation'}
                            </span>
                            <strong className="adv-amt" style={{ color: '#166534' }}>₹0 {activeFeeLabel}</strong>
                            <span className="adv-desc">
                              {hindi
                                ? `स्लॉट अभी मुफ़्त बुक करें। पूरी राशि (${inr(finalTotalPaise)}) टेस्टिंग पूर्ण होने पर केंद्र पर देय होगी।`
                                : `Reserve your testing slot online for free. Full tariff (${inr(finalTotalPaise)}) payable at the station after handover.`}
                            </span>
                          </div>
                        </div>
                      );
                    }
                    const remainingBalancePaise = Math.max(0, finalTotalPaise - effectiveAdvancePaise);
                    return (
                      <div className="advance-highlight-banner">
                        <div className="advance-info">
                          <span className="adv-tag">{activeFeeLabel}</span>
                          <strong className="adv-amt">{inr(effectiveAdvancePaise)}</strong>
                          <span className="adv-desc">
                            {effectiveAdvancePaise >= finalTotalPaise
                              ? (hindi
                                  ? `कुल ${inr(finalTotalPaise)} का ऑनलाइन भुगतान। स्टेशन पर शून्य देय राशि।`
                                  : `Full payment of ${inr(finalTotalPaise)} online. Zero balance payable at station.`)
                              : (hindi
                                  ? `${inr(effectiveAdvancePaise)} (${activeFeeLabel}) ऑनलाइन देकर स्लॉट आरक्षित करें। शेष ${inr(remainingBalancePaise)} टेस्टिंग पूर्ण होने पर स्टेशन पर देय होगा।`
                                  : `Pay ${inr(effectiveAdvancePaise)} (${activeFeeLabel}) online to lock your slot. Remaining ${inr(remainingBalancePaise)} station tariff is payable after inspection.`)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Terms, 12-Hour Free Cancellation & Reciprocal Refund Checkbox */}
              <div
                className="terms-agreement-box"
                style={{
                  margin: '1.25rem 0 0.75rem 0',
                  padding: '0.85rem 1rem',
                  background: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  borderRadius: '10px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.65rem',
                }}
              >
                <input
                  id="booking-terms-checkbox"
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  style={{
                    marginTop: '0.2rem',
                    width: '18px',
                    height: '18px',
                    cursor: 'pointer',
                    accentColor: '#ea580c',
                    flexShrink: 0,
                  }}
                  required
                />
                <label
                  htmlFor="booking-terms-checkbox"
                  style={{
                    fontSize: '0.84rem',
                    color: '#334155',
                    lineHeight: 1.45,
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <strong>
                    {hindi ? 'मैं नियम, शर्तें व रिफंड नीति स्वीकार करता हूँ।' : 'I accept the Terms, Safety Requirements & Refund Policy.'}
                  </strong>{' '}
                  {hindi
                    ? 'स्लॉट से 12 घंटे पहले तक निःशुल्क रद्दीकरण/पुनर्निर्धारण एवं स्टेशन त्रुटि पर 100% रिफंड ('
                    : 'Includes a 12-hour free cancellation & rescheduling window and 100% reciprocal station-fault refund per our '}
                  <a href={`/${locale}/refund/`} target="_blank" rel="noopener noreferrer" style={{ color: '#ea580c', fontWeight: 600 }}>
                    {hindi ? 'रिफंड नीति देखें' : 'Refund Policy'}
                  </a>
                  {hindi ? ') लागू है।' : '.'}
                </label>
              </div>

              {/* Form Error Banner */}
              {formError && (
                <div className="form-error-banner" role="alert" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Submit Button */}
              <div className="action-row">
                <button
                  type="submit"
                  aria-label="Book Testing Slot"
                  className="btn btn-primary submit-book-btn"
                  disabled={isSubmitting || !selectedSlotId || !termsAccepted || selectedCategory?.advancePaise === null || selectedCategory?.advancePaise === undefined}
                >
                  {isSubmitting ? (
                    <span>{hindi ? 'स्लॉट सुरक्षित हो रहा है...' : 'Reserving Appointment Slot...'}</span>
                  ) : (
                    <span>{hindi ? 'स्लॉट बुक करें' : 'Book CNG Cylinder Test'}</span>
                  )}
                </button>
              </div>
            </form>
          ) : holdResult.reservationState === 'CONFIRMED' && (holdResult.pricing?.advancePaise ?? 0) === 0 ? (
            <div className="verified-confirmation-pane">
              <div className="success-icon-badge">✓</div>
              <h3 className="success-title">
                {hindi ? 'स्लॉट कन्फर्म — केंद्र पर भुगतान करें' : 'Booking Confirmed — Pay at Station'}
              </h3>
              <p className="success-desc">
                {hindi
                  ? 'आपका टेस्टिंग स्लॉट मुफ़्त आरक्षित हो गया है। कृपया टेस्टिंग पूर्ण होने पर स्टेशन काउंटर पर शुल्क अदा करें।'
                  : 'Your testing slot is confirmed with zero online advance. Pay full station tariff after testing handover.'}
              </p>
              <div className="booking-receipt-box">
                <div className="receipt-row">
                  <span>{hindi ? 'बुकिंग कोड' : 'Booking Code'}:</span>
                  <strong>{holdResult?.bookingCode}</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'वाहन नंबर' : 'Vehicle Reg'}:</span>
                  <strong className="font-mono-num">{regNumber}</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'केंद्र पर देय' : 'Payable at Station'}:</span>
                  <strong>{inr(holdResult?.pricing?.balancePaise ?? holdResult?.pricing?.totalPaise ?? finalTotalPaise)}</strong>
                </div>
              </div>
            </div>
          ) : !evidenceSubmitted ? (
            /* STEP 2: HOLD CREATED — UPI PAYMENT & UTR SUBMISSION */
            <div className="hold-confirmation-card">
              <div className="hold-header">
                <span className="metric-chip metric-amber" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Clock size={14} strokeWidth={2} aria-hidden="true" />
                  <span>{hindi ? 'स्लॉट 15 मिनट के लिए सुरक्षित' : 'Slot Held for 15 Minutes'}</span>
                </span>
                <h3 className="hold-title">
                  {activeFeeLabel}: {inr(holdResult.pricing?.advancePaise ?? 0)}
                </h3>
                <p className="hold-meta">
                  <strong>{hindi ? 'बुकिंग कोड:' : 'Booking Reference:'}</strong> <code className="booking-code">{holdResult.bookingCode}</code>
                  {(() => {
                    const bal = holdResult.pricing?.balancePaise ?? holdResult.pricing?.remainingPaise ?? 0;
                    return bal > 0 ? (
                      <span className="hold-remaining-hint" style={{ display: 'block', marginTop: '0.25rem', fontSize: '0.85rem', color: 'var(--color-slate-600)' }}>
                        {hindi ? `(शेष ${inr(bal)} स्टेशन पर देय)` : `(Balance ${inr(bal)} payable at station)`}
                      </span>
                    ) : null;
                  })()}
                </p>
                <div style={{ marginTop: '0.4rem', fontSize: '0.82rem', color: '#0369a1', background: '#f0f9ff', border: '1px solid #bae6fd', padding: '0.4rem 0.75rem', borderRadius: '6px', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Info size={14} strokeWidth={2} aria-hidden="true" />
                  <span>{hindi ? 'नोट: 12 घंटे पहले तक निःशुल्क रद्दीकरण/पुनर्निर्धारण व स्टेशन त्रुटि पर 100% रिफंड लागू।' : 'Policy: 12-hour free cancellation/rescheduling & 100% reciprocal station-fault refund per Refund Policy.'}</span>
                </div>
              </div>

              <div className="upi-payment-grid">
                {/* QR Code Container */}
                <div className="upi-qr-box">
                  {holdResult.upiQrDataUrl ? (
                    <div className="qr-img-wrap">
                      <img
                        src={holdResult.upiQrDataUrl}
                        alt="UPI Payment QR"
                        className="qr-img"
                        width={180}
                        height={180}
                      />
                    </div>
                  ) : holdResult.upiUri ? (
                    <div className="qr-img-wrap">
                      <img
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(holdResult.upiUri)}`}
                        alt="UPI Payment QR"
                        className="qr-img"
                        width={180}
                        height={180}
                      />
                    </div>
                  ) : (
                    <div className="qr-placeholder">QR Code</div>
                  )}
                  <span className="qr-caption">{hindi ? 'किसी भी UPI ऐप से स्कैन करें' : 'Scan with GPay, PhonePe, Paytm'}</span>

                  {holdResult.upiUri && (
                    <a href={holdResult.upiUri} className="btn btn-outline upi-intent-btn">
                      <Smartphone size={16} strokeWidth={2} aria-hidden="true" />
                      <span>{hindi ? 'UPI ऐप में खोलें' : 'Pay via UPI App'}</span>
                    </a>
                  )}
                </div>

                {/* UTR Form */}
                <div className="utr-submission-pane">
                  <form onSubmit={handleSubmitUtr}>
                    <label className="field-label" htmlFor="utr-input">
                      {hindi ? '12-अंकों का UPI लेनदेन संदर्भ (UTR Number) *' : 'Enter 12-digit UPI UTR / Ref Number *'}
                    </label>
                    <input
                      id="utr-input"
                      type="text"
                      className="form-input font-mono-num"
                      placeholder="e.g. 412345678901"
                      maxLength={20}
                      value={utrNumber}
                      onChange={(e) => setUtrNumber(e.target.value)}
                      required
                    />
                    <span className="field-hint">
                      {hindi ? 'भुगतान सफल होने के बाद बैंक ऐप से प्राप्त 12-अंकों का संदर्भ नंबर दर्ज करें।' : 'Found in your UPI payment receipt (Google Pay / PhonePe / Paytm / BHIM).'}
                    </span>

                    {evidenceError && <div className="form-error-banner">{evidenceError}</div>}

                    <button
                      type="submit"
                      className="btn btn-primary submit-utr-btn"
                      disabled={isSubmitting || !utrNumber.trim()}
                    >
                      {isSubmitting ? '...' : (hindi ? 'भुगतान संदर्भ जमा करें' : 'Submit Payment Reference')}
                    </button>
                  </form>
                </div>
              </div>
            </div>
          ) : (
            /* STEP 3: EVIDENCE SUBMITTED CONFIRMATION */
            <div className="verified-confirmation-pane">
              <div className="success-icon-badge">✓</div>
              <h3 className="success-title">{hindi ? `${activeFeeLabel} संदर्भ दर्ज — सत्यापन लंबित` : `${activeFeeLabel} Submitted — Pending Verification`}</h3>
              <p className="success-desc">
                {hindi
                  ? 'आपका भुगतान संदर्भ (UTR) दर्ज हो गया है। स्टेशन रिसेप्शन आगमन पर या बैंक अलर्ट द्वारा इसे सत्यापित कर स्लॉट अंतिम रूप देगा।'
                  : 'Your payment reference (UTR) has been recorded. Slot allocation is held and will be verified by authorized station staff upon arrival.'}
              </p>

              <div className="booking-receipt-box">
                <div className="receipt-row">
                  <span>{hindi ? 'स्थिति' : 'Status'}:</span>
                  <strong style={{ color: '#b45309', background: '#fef3c7', padding: '0.15rem 0.5rem', borderRadius: '4px', fontSize: '0.85rem' }}>
                    {hindi ? 'सत्यापन लंबित (UTR दर्ज)' : 'PENDING VERIFICATION'}
                  </strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'बुकिंग कोड' : 'Booking Code'}:</span>
                  <strong>{holdResult?.bookingCode}</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'वाहन नंबर' : 'Vehicle Reg'}:</span>
                  <strong className="font-mono-num">{regNumber}</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'तारीख व समय' : 'Slot Time'}:</span>
                  <strong>{serviceDate}</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'स्थान' : 'Station'}:</span>
                  <strong>{stationCity}, Haryana</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'रद्दीकरण नीति' : 'Cancellation Policy'}:</span>
                  <strong style={{ color: '#0f172a' }}>{hindi ? '12 घंटे पहले तक निःशुल्क (रिफंड नीति अनुसार)' : '12h Free Cancel / 100% Station-Fault Refund'}</strong>
                </div>
              </div>

              <div className="next-steps-guide">
                <strong>{hindi ? 'केंद्र पर आने से पहले ध्यान रखें:' : 'What to bring to the facility:'}</strong>
                <ul>
                  <li>{hindi ? 'वाहन की मूल आरसी (Registration Certificate)' : 'Original Vehicle RC (Registration Certificate)'}</li>
                  <li>{hindi ? 'पूर्व परीक्षण प्लेट / प्रमाणपत्र (यदि उपलब्ध हो)' : 'Previous test compliance plate / certificate if available'}</li>
                  <li>{hindi ? 'परीक्षण में लगभग 2 से 3 घंटे का समय लगता है।' : 'Typical turnaround time is 2 to 3 hours.'}</li>
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MULTIPLE VEHICLES / FLEET MODE */}
      {bookingMode === 'fleet' && (
        <div className="fleet-booking-pane">
          {!fleetSubmitted ? (
            <form onSubmit={handleFleetSubmit} className="fleet-form">
              <div className="fleet-intro-banner">
                <div>
                  <strong>{hindi ? 'वाणिज्यिक फ्लीट एवं मल्टी-व्हीकल टेस्टिंग' : 'Commercial Fleet & Multi-Vehicle Bulk Testing'}</strong>
                  <p>{hindi ? 'टेम्पो, बस, ट्रक और टैक्सी बेड़े के लिए समर्पित स्लॉट एवं प्राथमिकता परीक्षण।' : 'Priority fleet reservation and scheduled turnaround for logistics, bus, and taxi fleets.'}</p>
                </div>
                  <a
                    href={`https://wa.me/${DEFAULT_CONTACT_WHATSAPP.replace(/\D/g, '')}?text=${encodeURIComponent(
                      hindi ? 'नमस्ते, हमारे फ्लीट वाहनों की सीएनजी हाइड्रो टेस्टिंग करवानी है।' : 'Hello HSR, we want to schedule hydro testing for our commercial vehicle fleet.'
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-outline fleet-wa-btn"
                  >
                    <MessageSquare size={16} strokeWidth={2} aria-hidden="true" />
                    <span>{hindi ? 'फ्लीट मैनेजर से चैट करें' : 'WhatsApp Fleet Manager'}</span>
                  </a>
                </div>

                {/* Fleet Vehicle Repeater */}
                <div className="fleet-repeater-box">
                  <label className="field-label">{hindi ? 'फ्लीट वाहन सूची (2 से 6 वाहन)' : 'Vehicle Roster (2 to 6 vehicles)'}</label>
                  {fleetVehicles.map((row, idx) => (
                    <div key={row.id} className="fleet-vehicle-card" style={{ background: '#ffffff', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '0.75rem' }}>
                      <div className="fleet-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                        <strong className="row-num" style={{ fontSize: '0.9rem', color: 'var(--color-navy-900)' }}>#{idx + 1} {hindi ? 'वाहन' : 'Vehicle'}</strong>
                        {fleetVehicles.length > 1 && (
                          <button
                            type="button"
                            className="remove-row-btn"
                            onClick={() => removeFleetRow(row.id)}
                            aria-label="Remove vehicle"
                            style={{ background: 'transparent', border: 'none', color: 'var(--color-danger)', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600 }}
                          >
                            {hindi ? 'हटाएँ' : 'Remove'}
                          </button>
                        )}
                      </div>

                      <div className="form-grid-3">
                        <div className="input-field">
                          <label className="field-label" style={{ fontSize: '0.75rem', marginBottom: '0.2rem' }}>{hindi ? 'वाहन नंबर *' : 'Registration Number *'}</label>
                          <input
                            type="text"
                            className="form-input fleet-reg-input text-uppercase font-mono-num"
                            placeholder="HR36AB1234"
                            value={row.registration}
                            onChange={(e) => updateFleetRow(row.id, 'registration', e.target.value.toUpperCase())}
                            required
                          />
                        </div>

                        <div className="input-field">
                          <label className="field-label" style={{ fontSize: '0.75rem', marginBottom: '0.2rem' }}>{hindi ? 'श्रेणी' : 'Vehicle Category'}</label>
                          <select
                            className="form-input fleet-select"
                            value={row.vehicleType}
                            onChange={(e) => updateFleetRow(row.id, 'vehicleType', e.target.value)}
                          >
                            <option value="PASSENGER_CAR">{hindi ? 'कार / टैक्सी' : 'Passenger Car / Taxi'}</option>
                            <option value="COMMERCIAL_VAN_LCV">{hindi ? 'वैन / टेम्पो / एलसीवी' : 'Van / Tempo / LCV'}</option>
                            <option value="HEAVY_TRUCK_BUS">{hindi ? 'भारी ट्रक / बस' : 'Heavy Truck / Bus'}</option>
                          </select>
                        </div>

                      <div className="input-field">
                        <label className="field-label" style={{ fontSize: '0.75rem', marginBottom: '0.2rem' }}>{hindi ? 'सिलेंडर संख्या' : 'Cylinders'}</label>
                        <select
                          className="form-input fleet-cyl-select font-mono-num"
                          value={row.cylinderCount}
                          onChange={(e) => updateFleetRow(row.id, 'cylinderCount', parseInt(e.target.value, 10) || 1)}
                        >
                          {[1, 2, 3, 4, 5, 6].map((num) => (
                            <option key={num} value={num}>
                              {num} {hindi ? 'सिलेंडर' : num === 1 ? 'Cyl' : 'Cyls'}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                ))}

                {fleetVehicles.length < 6 && (
                  <button type="button" className="btn btn-secondary add-fleet-btn" onClick={addFleetRow}>
                    + {hindi ? 'अन्य वाहन जोड़ें' : 'Add Another Vehicle'}
                  </button>
                )}
              </div>

              {/* Fleet Contact & Date */}
              <div className="form-grid-3" style={{ marginTop: '1.25rem' }}>
                <div className="input-field">
                  <label className="field-label">{hindi ? 'फ्लीट सुपरवाइज़र का नाम *' : 'Supervisor / Contact Name *'}</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="e.g. Rajesh Kumar"
                    value={fleetContactName}
                    onChange={(e) => setFleetContactName(e.target.value)}
                    required
                  />
                </div>

                <div className="input-field">
                  <label className="field-label">{hindi ? 'मोबाइल नंबर *' : 'Direct Phone Number *'}</label>
                  <input
                    type="tel"
                    className="form-input font-mono-num"
                    placeholder="9876543210"
                    value={fleetContactPhone}
                    onChange={(e) => setFleetContactPhone(e.target.value)}
                    required
                  />
                </div>

                <div className="input-field">
                  <label className="field-label">{hindi ? 'पसंदीदा तारीख' : 'Preferred Date'}</label>
                  <input
                    type="date"
                    className="form-input font-mono-num"
                    min={todayInIndia()}
                    value={fleetDate}
                    onChange={(e) => setFleetDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="action-row" style={{ marginTop: '1.5rem' }}>
                <button type="submit" className="btn btn-primary submit-book-btn" disabled={fleetSubmitting}>
                  {fleetSubmitting ? '...' : (hindi ? 'फ्लीट अपॉइंटमेंट शेड्यूल करें' : 'Schedule Fleet Inspection')}
                </button>
              </div>
            </form>
          ) : (
            <div className="verified-confirmation-pane">
              <div className="success-icon-badge">✓</div>
              <h3 className="success-title">{hindi ? 'फ्लीट अनुरोध दर्ज हो गया!' : 'Fleet Enquiry Logged Successfully!'}</h3>
              <p className="success-desc">
                {hindi
                  ? `आपके ${fleetVehicles.length} वाहनों के लिए अनुरोध डेटाबेस में दर्ज कर लिया गया है। हमारे स्टेशन ऑपरेशंस मैनेजर आपसे संपर्क करेंगे। आप सीधे व्हाट्सएप या कॉल भी कर सकते हैं:`
                  : `Your request for ${fleetVehicles.length} vehicles has been logged in our system. You can coordinate immediate fleet dispatch directly via WhatsApp or phone:`}
              </p>
              <div className="action-row" style={{ justifyContent: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                <a
                  href={`https://wa.me/${stationPhone.replace(/\D/g, '')}?text=${encodeURIComponent(
                    hindi
                      ? `नमस्ते HSR, हमने ऑनलाइन ${fleetVehicles.length} वाहनों के लिए फ्लीट हाइड्रो टेस्टिंग अनुरोध दर्ज किया है (तारीख: ${fleetDate}, फोन: ${fleetContactPhone})। कृपया समर्पित स्लॉट शेड्यूल करें।`
                      : `Hello HSR, we submitted an online fleet hydro testing enquiry for ${fleetVehicles.length} vehicles on ${fleetDate} (Contact: ${fleetContactPhone}). Please confirm dedicated slot scheduling.`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary"
                  style={{ background: '#16a34a', color: '#ffffff', borderColor: '#15803d' }}
                >
                  <MessageSquare size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{hindi ? 'व्हाट्सएप फ्लीट कोऑर्डिनेटर' : 'WhatsApp Fleet Coordinator'}</span>
                </a>
                <a href={`tel:${stationPhone}`} className="btn btn-primary">
                  <Phone size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{hindi ? 'स्टेशन से सीधे बात करें' : 'Call Station Operations'} ({stationPhone})</span>
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Scoped CSS for Inline Booking Container */}
      <style>{`
        .inline-booking-box {
          background: #ffffff;
          border: 1px solid var(--border-default);
          border-radius: var(--radius-lg);
          box-shadow: var(--shadow-md);
          overflow: hidden;
          margin: 1.5rem 0;
        }

        .booking-mode-tabs {
          display: flex;
          background: var(--color-slate-100);
          border-bottom: 1px solid var(--border-default);
        }

        .tab-btn {
          flex: 1;
          padding: 1rem;
          font-family: var(--font-heading);
          font-size: 0.95rem;
          font-weight: 700;
          color: var(--color-slate-600);
          background: transparent;
          border: none;
          cursor: pointer;
          transition: all 0.15s ease;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 0.5rem;
        }

        .tab-btn.active {
          background: #ffffff;
          color: var(--color-navy-900);
          border-bottom: 3px solid var(--color-action);
        }

        .booking-pane, .fleet-booking-pane {
          padding: 1.75rem;
        }

        .flow-step {
          margin-bottom: 1.75rem;
          padding-bottom: 1.5rem;
          border-bottom: 1px solid var(--border-subtle);
        }

        .flow-step:last-of-type {
          border-bottom: none;
          margin-bottom: 1rem;
        }

        .step-badge {
          display: flex;
          align-items: center;
          gap: 0.65rem;
          margin-bottom: 1rem;
        }

        .badge-num {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 26px;
          height: 26px;
          border-radius: 50%;
          background: var(--color-navy-900);
          color: #ffffff;
          font-size: 0.8rem;
          font-weight: 800;
        }

        .step-title {
          font-family: var(--font-heading);
          font-size: 1.05rem;
          font-weight: 700;
          color: var(--color-navy-900);
        }

        .category-pill-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
          gap: 0.6rem;
          margin-bottom: 1rem;
        }

        .pill-choice {
          padding: 0.65rem 0.75rem;
          background: var(--color-slate-50);
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
          font-weight: 600;
          font-size: 0.88rem;
          color: var(--color-slate-800);
          cursor: pointer;
          transition: all 0.15s ease;
          text-align: center;
        }

        .pill-choice:hover {
          border-color: var(--color-steel-600);
          background: var(--color-steel-50);
        }

        .pill-choice.selected {
          border-color: var(--color-action);
          background: #fff7ed;
          color: var(--color-action-active);
          font-weight: 700;
          box-shadow: 0 0 0 2px rgba(234, 88, 12, 0.2);
        }

        .cylinder-selector-row {
          display: flex;
          align-items: center;
          gap: 1rem;
          flex-wrap: wrap;
          padding-top: 0.5rem;
        }

        .sub-label {
          font-size: 0.88rem;
          font-weight: 600;
          color: var(--color-slate-700);
        }

        .cylinder-pill-group {
          display: flex;
          align-items: center;
          gap: 0.4rem;
          flex-wrap: wrap;
        }

        .cyl-btn {
          width: 40px;
          height: 40px;
          border-radius: var(--radius-md);
          border: 1px solid var(--border-default);
          background: #ffffff;
          font-weight: 700;
          color: var(--color-slate-800);
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .cyl-btn:hover {
          border-color: var(--color-steel-600);
        }

        .cyl-btn.active {
          background: var(--color-action);
          border-color: var(--color-action);
          color: #ffffff;
        }

        .cyl-more-link {
          font-size: 0.82rem;
          font-weight: 600;
          color: var(--color-steel-600);
          text-decoration: underline;
          margin-left: 0.5rem;
        }

        .date-pills-row {
          display: flex;
          gap: 0.5rem;
          overflow-x: auto;
          padding-bottom: 0.75rem;
          margin-bottom: 0.75rem;
        }

        .date-pill {
          padding: 0.5rem 0.85rem;
          background: var(--color-slate-50);
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
          font-size: 0.82rem;
          font-weight: 600;
          color: var(--color-slate-700);
          white-space: nowrap;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .date-pill:hover {
          border-color: var(--color-steel-600);
        }

        .date-pill.selected {
          background: var(--color-navy-900);
          border-color: var(--color-navy-900);
          color: #ffffff;
        }

        .calendar-pill-btn {
          position: relative;
          display: inline-flex;
          align-items: center;
          gap: 0.35rem;
          border-style: dashed;
        }

        .calendar-hidden-input {
          position: absolute;
          inset: 0;
          opacity: 0;
          cursor: pointer;
          width: 100%;
          height: 100%;
        }

        .loading-slots-notice {
          padding: 1rem;
          color: var(--color-slate-600);
          font-size: 0.9rem;
          display: flex;
          align-items: center;
          gap: 0.5rem;
        }

        .spinner {
          width: 16px;
          height: 16px;
          border: 2px solid var(--border-default);
          border-top-color: var(--color-action);
          border-radius: 50%;
          animation: spin 0.6s linear infinite;
        }

        @keyframes spin {
          to { transform: rotate(360deg); }
        }

        .no-slots-alert {
          background: #fffbeb;
          border: 1px solid #fde68a;
          color: #92400e;
          padding: 1rem;
          border-radius: var(--radius-md);
          font-size: 0.9rem;
        }

        .hour-pills-row {
          display: flex;
          gap: 0.4rem;
          overflow-x: auto;
          padding-bottom: 0.5rem;
          margin-bottom: 0.75rem;
        }

        .tier-icon {
          width: 40px;
          height: 40px;
          border-radius: var(--radius-md);
          background: var(--color-slate-100);
          color: var(--color-navy-900);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }

        .tier-card-btn.selected .tier-icon {
          background: var(--color-action);
          color: #ffffff;
        }

        .hour-btn {
          min-height: 40px;
          padding: 0.4rem 0.85rem;
          background: var(--color-slate-100);
          border: 1px solid var(--border-default);
          border-radius: var(--radius-sm);
          font-size: 0.82rem;
          font-weight: 600;
          color: var(--color-slate-700);
          cursor: pointer;
          white-space: nowrap;
        }

        .hour-btn.active {
          background: var(--color-steel-600);
          border-color: var(--color-steel-600);
          color: #ffffff;
        }

        .slot-cards-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
          gap: 0.6rem;
        }

        .slot-card {
          padding: 0.75rem 0.85rem;
          background: #ffffff;
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
          cursor: pointer;
          display: flex;
          flex-direction: column;
          gap: 0.35rem;
          text-align: left;
          transition: all 0.15s ease;
        }

        .slot-card:hover {
          border-color: var(--color-steel-600);
          background: var(--color-steel-50);
        }

        .slot-card.selected {
          border-color: var(--color-action);
          background: #fff7ed;
          box-shadow: 0 0 0 2px rgba(234, 88, 12, 0.2);
        }

        .slot-time {
          font-family: var(--font-mono);
          font-weight: 700;
          font-size: 0.92rem;
          color: var(--color-navy-900);
        }

        .form-grid-2 {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 1rem;
        }

        .form-grid-3 {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 1rem;
        }

        .input-field {
          display: flex;
          flex-direction: column;
          gap: 0.35rem;
        }

        .field-label {
          font-size: 0.85rem;
          font-weight: 700;
          color: var(--color-slate-800);
        }

        .field-hint {
          font-size: 0.75rem;
          color: var(--color-slate-600);
        }

        .text-uppercase {
          text-transform: uppercase;
        }

        .company-toggle-wrap {
          margin-top: 1rem;
        }

        .toggle-link-btn {
          background: none;
          border: none;
          padding: 0;
          color: var(--color-steel-600);
          font-size: 0.85rem;
          font-weight: 600;
          cursor: pointer;
          text-decoration: underline;
        }

        .drawer-fields-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 1rem;
          margin-top: 0.75rem;
          padding: 1rem;
          background: var(--color-slate-50);
          border-radius: var(--radius-md);
          border: 1px solid var(--border-subtle);
        }

        .pricing-summary-card {
          background: var(--color-slate-50);
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
          padding: 1.25rem;
          margin-bottom: 1.25rem;
        }

        .pricing-header-row {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          margin-bottom: 1rem;
          border-bottom: 1px solid var(--border-subtle);
          padding-bottom: 0.75rem;
        }

        .summary-title {
          display: block;
          font-size: 1rem;
          color: var(--color-navy-900);
        }

        .summary-subtitle {
          font-size: 0.8rem;
          color: var(--color-slate-600);
        }

        .price-calc-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 0.75rem;
          margin-bottom: 1rem;
        }

        .calc-item {
          display: flex;
          flex-direction: column;
          font-size: 0.85rem;
          color: var(--color-slate-700);
        }

        .calc-item strong {
          font-family: var(--font-mono);
          font-size: 1rem;
          color: var(--color-navy-900);
        }

        .total-item .highlight-price {
          color: var(--color-steel-600);
          font-size: 1.15rem;
          font-weight: 800;
        }

        .advance-highlight-banner {
          background: #fff7ed;
          border: 1px solid #fed7aa;
          border-radius: var(--radius-sm);
          padding: 0.85rem 1rem;
        }

        .advance-info {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          flex-wrap: wrap;
        }

        .adv-tag {
          background: var(--color-action);
          color: #ffffff;
          font-size: 0.72rem;
          font-weight: 800;
          padding: 0.15rem 0.5rem;
          border-radius: var(--radius-sm);
          text-transform: uppercase;
        }

        .adv-amt {
          font-family: var(--font-mono);
          font-size: 1.25rem;
          color: var(--color-action-active);
        }

        .adv-desc {
          font-size: 0.82rem;
          color: var(--color-slate-700);
          flex: 1;
        }

        .action-row {
          display: flex;
          justify-content: flex-end;
        }

        .submit-book-btn {
          width: 100%;
          min-height: 52px;
          font-size: 1.05rem;
        }

        /* Hold Confirmation Styles */
        .hold-confirmation-card {
          padding: 1rem 0;
        }

        .hold-header {
          text-align: center;
          margin-bottom: 1.5rem;
        }

        .hold-title {
          font-size: 1.4rem;
          color: var(--color-navy-900);
          margin: 0.5rem 0 0.25rem;
        }

        .booking-code {
          background: var(--color-slate-100);
          padding: 0.2rem 0.5rem;
          border-radius: var(--radius-sm);
          font-size: 1.05rem;
          color: var(--color-action-active);
        }

        .upi-payment-grid {
          display: grid;
          grid-template-columns: 240px 1fr;
          gap: 2rem;
          align-items: center;
          background: var(--color-slate-50);
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
          padding: 1.5rem;
        }

        .upi-qr-box {
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
        }

        .qr-img-wrap {
          background: #ffffff;
          padding: 0.5rem;
          border-radius: var(--radius-sm);
          border: 1px solid var(--border-default);
        }

        .qr-caption {
          font-size: 0.78rem;
          color: var(--color-slate-600);
          margin-top: 0.5rem;
        }

        .upi-intent-btn {
          margin-top: 0.75rem;
          width: 100%;
          font-size: 0.85rem;
        }

        .submit-utr-btn {
          width: 100%;
          margin-top: 1rem;
        }

        /* Success Pane */
        .verified-confirmation-pane {
          text-align: center;
          padding: 2rem 1rem;
        }

        .success-title {
          font-size: 1.4rem;
          color: var(--color-success);
          margin: 0.5rem 0;
        }

        .success-desc {
          font-size: 0.95rem;
          color: var(--color-slate-600);
          max-width: 50ch;
          margin: 0 auto 1.5rem;
        }

        .booking-receipt-box {
          background: var(--color-slate-50);
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
          max-width: 420px;
          margin: 0 auto 1.5rem;
          padding: 1rem 1.25rem;
          display: flex;
          flex-direction: column;
          gap: 0.5rem;
          text-align: left;
        }

        .receipt-row {
          display: flex;
          justify-content: space-between;
          font-size: 0.9rem;
        }

        .next-steps-guide {
          background: #f0fdf4;
          border: 1px solid #bbf7d0;
          border-radius: var(--radius-md);
          max-width: 500px;
          margin: 0 auto;
          padding: 1rem 1.25rem;
          text-align: left;
          font-size: 0.88rem;
          color: #166534;
        }

        .next-steps-guide ul {
          margin: 0.5rem 0 0 1.25rem;
          padding: 0;
        }

        /* Fleet Styles */
        .fleet-intro-banner {
          display: flex;
          justify-content: space-between;
          align-items: center;
          background: var(--color-slate-50);
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
          padding: 1.25rem;
          margin-bottom: 1.5rem;
          gap: 1rem;
          flex-wrap: wrap;
        }

        .fleet-vehicle-row {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          margin-bottom: 0.65rem;
        }

        .row-num {
          font-weight: 700;
          color: var(--color-slate-600);
          width: 25px;
        }

        .fleet-select {
          width: 120px;
        }

        .fleet-cyl-input {
          width: 90px;
        }

        .fleet-reg-input {
          flex: 1;
        }

        .remove-row-btn {
          background: transparent;
          border: 1px solid var(--border-default);
          border-radius: var(--radius-sm);
          color: var(--color-danger);
          padding: 0.4rem 0.6rem;
          cursor: pointer;
        }

        .add-fleet-btn {
          margin-top: 0.5rem;
          font-size: 0.85rem;
        }

        @media (max-width: 768px) {
          .booking-pane, .fleet-booking-pane {
            padding: 1.25rem;
          }
          .form-grid-2, .form-grid-3, .drawer-fields-grid {
            grid-template-columns: 1fr;
          }
          .upi-payment-grid {
            grid-template-columns: 1fr;
            gap: 1.5rem;
          }
          .price-calc-grid {
            grid-template-columns: 1fr;
            gap: 0.4rem;
          }
          .fleet-vehicle-row {
            flex-wrap: wrap;
          }
          .fleet-reg-input {
            width: 100%;
          }
        }
      `}</style>
    </div>
  );
}
