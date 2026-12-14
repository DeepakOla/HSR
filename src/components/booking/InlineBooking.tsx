import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bus,
  Calendar,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  MapPin,
  MessageSquare,
  Navigation,
  Phone,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Truck,
  X,
} from 'lucide-react';
import type { Locale } from '../../lib/constants';
import { localeHref } from '../../lib/i18n';
import { readApiJson } from '../../lib/client-api';
import { validateVehicleRegistration } from '../../lib/vehicle-registration';
import TurnstileWidget from '../common/TurnstileWidget';
import {
  DEFAULT_CONTACT_PHONE,
  DEFAULT_CONTACT_WHATSAPP,
  todayInIndia,
  addDays,
} from '../../lib/booking-wizard-helpers';

export interface SearchStation {
  id: string;
  slug: string;
  display_name: string;
  legal_entity_name: string;
  peso_license_no: string;
  peso_valid_until: string | null;
  gstin: string | null;
  state: string;
  district: string;
  city_or_hub: string;
  address_line: string;
  latitude: number | null;
  longitude: number | null;
  onboarding_status: string;
  booking_consent: string;
  can_book_online: boolean;
  is_owned_by_hsr: boolean;
  car_station_tariff_inr: number | null;
  truck_station_tariff_per_cyl_inr: number | null;
  bus_station_tariff_per_cyl_inr: number | null;
  platform_fee_inr: number | null;
  car_platform_fee_inr: number | null;
  truck_platform_fee_inr: number | null;
  fee_model: string;
  pricing_display_mode: string;
  price_visibility: string;
  pricing_summary: any;
  distance_km: number | null;
  next_available_date: string | null;
  contact_phone_e164: string | null;
  whatsapp_phone_e164: string | null;
  supports_cars: number;
  supports_heavy_trucks_buses: number;
}

export interface PartnerSlot {
  slotCode: string;
  slotStartTime: string;
  slotEndTime: string;
  vehicleClass: 'CAR' | 'TRUCK_BUS' | 'ANY';
  maxVehicles: number;
  maxCylinders: number;
  remainingVehicles: number;
  remainingCylinders: number;
  isAvailable: boolean;
  reportingHours?: string[];
  defaultReportingSlotTime?: string;
}

export interface SearchFacets {
  states: string[];
  districtsByState: Record<string, string[]>;
}

function normalizeSearchStation(raw: any): SearchStation {
  const landmarkParts = String(raw?.landmark || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const priceVisibility = String(raw?.price_visibility || 'ON_REQUEST').toUpperCase();
  const hidePrivate = priceVisibility !== 'CONFIRMED';
  return {
    id: String(raw?.id || raw?.slug || ''),
    slug: String(raw?.slug || raw?.id || ''),
    display_name: String(raw?.display_name || raw?.station_name || raw?.name || ''),
    legal_entity_name: String(raw?.legal_entity_name || raw?.display_name || raw?.station_name || ''),
    peso_license_no: String(raw?.peso_license_no || raw?.peso_approval_no || ''),
    peso_valid_until: raw?.peso_valid_until ?? null,
    gstin: raw?.gstin ?? null,
    state: String(raw?.state || ''),
    district: String(raw?.district || landmarkParts[1] || ''),
    city_or_hub: String(raw?.city_or_hub || landmarkParts[0] || ''),
    address_line: String(raw?.address_line || ''),
    latitude: raw?.latitude != null ? Number(raw.latitude) : raw?.lat != null ? Number(raw.lat) : null,
    longitude: raw?.longitude != null ? Number(raw.longitude) : raw?.lng != null ? Number(raw.lng) : null,
    onboarding_status: String(raw?.onboarding_status || raw?.license_verification_badge || ''),
    booking_consent: String(raw?.booking_consent || 'LISTED_ONLY'),
    can_book_online: Boolean(raw?.can_book_online),
    is_owned_by_hsr: Boolean(raw?.is_owned_by_hsr ?? raw?.is_hsr_flagship),
    car_station_tariff_inr:
      !hidePrivate && raw?.car_station_tariff_inr != null
        ? Number(raw.car_station_tariff_inr)
        : !hidePrivate && raw?.car_price_inr != null
          ? Number(raw.car_price_inr)
          : null,
    truck_station_tariff_per_cyl_inr:
      !hidePrivate && raw?.truck_station_tariff_per_cyl_inr != null
        ? Number(raw.truck_station_tariff_per_cyl_inr)
        : null,
    bus_station_tariff_per_cyl_inr:
      !hidePrivate && raw?.bus_station_tariff_per_cyl_inr != null
        ? Number(raw.bus_station_tariff_per_cyl_inr)
        : null,
    platform_fee_inr:
      raw?.platform_fee_inr != null
        ? Number(raw.platform_fee_inr)
        : raw?.car_platform_fee_inr != null
          ? Number(raw.car_platform_fee_inr)
          : null,
    car_platform_fee_inr:
      raw?.car_platform_fee_inr != null
        ? Number(raw.car_platform_fee_inr)
        : raw?.platform_fee_inr != null
          ? Number(raw.platform_fee_inr)
          : null,
    truck_platform_fee_inr: raw?.truck_platform_fee_inr != null ? Number(raw.truck_platform_fee_inr) : null,
    fee_model: String(raw?.fee_model || 'CUSTOMER_PLATFORM_FEE'),
    pricing_display_mode: hidePrivate ? 'CALL_FOR_PRICE' : String(raw?.pricing_display_mode || 'CALL_FOR_PRICE'),
    price_visibility: priceVisibility,
    pricing_summary: raw?.pricing_summary ?? null,
    distance_km:
      raw?.distance_km != null
        ? Number(raw.distance_km)
        : raw?.approxDistanceKm != null
          ? Number(raw.approxDistanceKm)
          : null,
    next_available_date: raw?.next_available_date ?? null,
    contact_phone_e164: raw?.contact_phone_e164 ?? null,
    whatsapp_phone_e164: raw?.whatsapp_phone_e164 ?? null,
    supports_cars: Number(raw?.supports_cars ?? raw?.accepts_maruti_eeco ?? 1),
    supports_heavy_trucks_buses: Number(raw?.supports_heavy_trucks_buses ?? raw?.supports_heavy_trucks ?? 0),
  };
}

export interface Props {
  locale: Locale;
  stationPhone?: string;
  stationCity?: string;
  initialFlatAdvancePaise?: number | null;
  turnstileSiteKey?: string | null;
}

export interface VehicleTier {
  id: string;
  labelEn: string;
  labelHi: string;
  descEn: string;
  descHi: string;
  allowedCylinders: number[];
  defaultCylinders: number;
  pricingClass: 'CAR' | 'TRUCK' | 'BUS';
  dbVehicleClass: 'CAR' | 'TRUCK_BUS';
  icon: 'CAR' | 'VAN' | 'TRUCK' | 'BUS';
}

export const VEHICLE_TIERS: VehicleTier[] = [
  {
    id: 'PASSENGER_CAR',
    labelEn: 'Passenger Cars & Taxis',
    labelHi: 'यात्री कारें एवं टैक्सियाँ',
    descEn: 'Private Cars, Cabs, Sedans (1–2 Cylinders)',
    descHi: 'प्राइवेट कारें, सेडान व टैक्सियाँ (1–2 सिलेंडर)',
    allowedCylinders: [1, 2, 3],
    defaultCylinders: 1,
    pricingClass: 'CAR',
    dbVehicleClass: 'CAR',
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
    pricingClass: 'CAR',
    dbVehicleClass: 'CAR',
    icon: 'VAN',
  },
  {
    id: 'HEAVY_TRUCK',
    labelEn: 'Truck',
    labelHi: 'सीएनजी ट्रक',
    descEn: 'Heavy Commercial Trucks & Buses — Trucks (4 Cyl Default, Editable 1–6)',
    descHi: 'भारी कमर्शियल ट्रक (4 सिलेंडर डिफ़ॉल्ट, 1–6 संपादन योग्य)',
    allowedCylinders: [1, 2, 3, 4, 5, 6],
    defaultCylinders: 4,
    pricingClass: 'TRUCK',
    dbVehicleClass: 'TRUCK_BUS',
    icon: 'TRUCK',
  },
  {
    id: 'CNG_BUS',
    labelEn: 'Bus',
    labelHi: 'सीएनजी बस / कोच',
    descEn: 'School, Staff & Intercity Coaches (Separate Bus Rate, 1–6 Cylinders)',
    descHi: 'स्कूल, स्टाफ व इंटरसिटी बसें (अलग बस दर, 1–6 सिलेंडर)',
    allowedCylinders: [1, 2, 3, 4, 5, 6],
    defaultCylinders: 6,
    pricingClass: 'BUS',
    dbVehicleClass: 'TRUCK_BUS',
    icon: 'BUS',
  },
];

function renderTierIcon(kind: string) {
  if (kind === 'CAR') return <Car size={22} strokeWidth={1.85} aria-hidden="true" />;
  if (kind === 'VAN' || kind === 'TRUCK') return <Truck size={22} strokeWidth={1.85} aria-hidden="true" />;
  return <Bus size={22} strokeWidth={1.85} aria-hidden="true" />;
}

interface MultiVehicleRow {
  id: string;
  vehicleType: string;
  cylinderCount: number;
  registration: string;
}

export default function InlineBooking({ locale, stationPhone = DEFAULT_CONTACT_PHONE, stationCity: _stationCity = '', initialFlatAdvancePaise: _unusedAdvance, turnstileSiteKey }: Props) {
  const hindi = locale === 'hi';

  // Mode: single vehicle or multiple fleet
  const [bookingMode, setBookingMode] = useState<'single' | 'fleet'>('single');

  // Step 1: Vehicle Category (Car / Truck / Bus separate for pricing) & Cylinders (1-6)
  const [selectedTier, setSelectedTier] = useState<string>('PASSENGER_CAR');
  const [cylinderCount, setCylinderCount] = useState<number>(1);
  const [extraCylinderNotice, setExtraCylinderNotice] = useState<number | null>(null);

  // Step 2: Eligible PARTNER_ACTIVE Station State
  const [requestedStationSlug, setRequestedStationSlug] = useState<string>('');
  const [stations, setStations] = useState<SearchStation[]>([]);
  const [facets, setFacets] = useState<SearchFacets>({ states: [], districtsByState: {} });
  const [stationsLoading, setStationsLoading] = useState<boolean>(true);
  const [stationsError, setStationsError] = useState<string>('');
  const [selectedStation, setSelectedStation] = useState<SearchStation | null>(null);
  const [stationModalOpen, setStationModalOpen] = useState<boolean>(false);
  const [modalStation, setModalStation] = useState<SearchStation | null>(null);
  const [stateFilter, setStateFilter] = useState<string>('');
  const [districtFilter, setDistrictFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<'distance' | 'price' | 'next_available'>('distance');
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string>('');
  const [autoSelectDone, setAutoSelectDone] = useState<boolean>(false);
  const [showAskHsrDesk, setShowAskHsrDesk] = useState<boolean>(false);

  // Step 3: Date & Mandatory 1-Hour Reporting Window (09:00 AM - 03:00 PM)
  const [serviceDate, setServiceDate] = useState<string>(() => todayInIndia());
  const [hasUserSelectedDate, setHasUserSelectedDate] = useState<boolean>(true);
  const [selectedPartnerSlotCode, setSelectedPartnerSlotCode] = useState<string>('');
  const [selectedReportingHour, setSelectedReportingHour] = useState<string>('09:00 AM');
  const [partnerSlots, setPartnerSlots] = useState<PartnerSlot[]>([]);
  const [loadingPartnerSlots, setLoadingPartnerSlots] = useState<boolean>(false);
  const [partnerSlotsError, setPartnerSlotsError] = useState<string>('');
  const [platformLabels, setPlatformLabels] = useState<{ carEn?: string; carHi?: string; truckEn?: string; truckHi?: string } | null>(null);
  const lastSlotFetchKeyRef = React.useRef<string>('');

  // Step 4: Vehicle Registration, Contact & Review
  const [regNumber, setRegNumber] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [termsAccepted, setTermsAccepted] = useState<boolean>(false);
  const [showCompanyDrawer, setShowCompanyDrawer] = useState<boolean>(false);
  const [companyName, setCompanyName] = useState<string>('');
  const [companyGstin, setCompanyGstin] = useState<string>('');
  const [driverName, setDriverName] = useState<string>('');
  const [driverPhone, setDriverPhone] = useState<string>('');
  const [showDriverDrawer, setShowDriverDrawer] = useState<boolean>(false);

  // Honest Request Slot Assistance State (when 0 verified partners or no slots)
  const [assistanceArea, setAssistanceArea] = useState<string>('');
  const [assistancePhone, setAssistancePhone] = useState<string>('');
  const [assistanceConsent, setAssistanceConsent] = useState<boolean>(false);
  const [assistanceTurnstileToken, setAssistanceTurnstileToken] = useState<string | null>(null);
  const [assistanceTurnstileActive, setAssistanceTurnstileActive] = useState<boolean>(false);
  const [assistanceTurnstileReset, setAssistanceTurnstileReset] = useState<number>(0);
  const [assistanceSubmitting, setAssistanceSubmitting] = useState<boolean>(false);
  const [assistanceResult, setAssistanceResult] = useState<string>('');
  const [assistanceError, setAssistanceError] = useState<string>('');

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

  const activeTier = useMemo(() => {
    return VEHICLE_TIERS.find((t) => t.id === selectedTier) || VEHICLE_TIERS[0];
  }, [selectedTier]);

  const partnerVehicleClass: 'CAR' | 'TRUCK_BUS' = activeTier.dbVehicleClass;
  const pricingClass: 'CAR' | 'TRUCK' | 'BUS' = activeTier.pricingClass;

  const handleTierSelect = (tierId: string) => {
    const tier = VEHICLE_TIERS.find((t) => t.id === tierId) || VEHICLE_TIERS[0];
    setSelectedTier(tier.id);
    // Selecting Truck automatically preselects 4 cylinders (editable by user)
    if (tier.id === 'HEAVY_TRUCK') {
      setCylinderCount(4);
    } else if (!tier.allowedCylinders.includes(cylinderCount)) {
      setCylinderCount(tier.defaultCylinders);
    }
    setExtraCylinderNotice(null);
    setSelectedPartnerSlotCode('');
  };

  // Safely read ?station=<slug>&cylinders=<1..12> on client mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const cylParam = params.get('cylinders');
    if (cylParam) {
      const parsedCyl = parseInt(cylParam, 10);
      if (Number.isFinite(parsedCyl) && parsedCyl >= 1 && parsedCyl <= 12) {
        if (parsedCyl <= 6) {
          setCylinderCount(parsedCyl);
          if (parsedCyl <= 2) {
            setSelectedTier('PASSENGER_CAR');
          } else if (parsedCyl <= 4) {
            setSelectedTier('COMMERCIAL_VAN_LCV');
          } else {
            setSelectedTier('HEAVY_TRUCK');
          }
        } else {
          setCylinderCount(4);
          setSelectedTier('HEAVY_TRUCK');
          setExtraCylinderNotice(parsedCyl);
        }
      }
    }
    const stParam = params.get('station')?.trim();
    if (stParam) {
      setRequestedStationSlug(stParam);
    }
  }, []);

  // Close station modal on Escape
  useEffect(() => {
    if (!stationModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStationModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stationModalOpen]);

  // Submission & Partner Reservation State (strictly station_bookings sb_... — zero legacy bookings fallback)
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [partnerReserveResult, setPartnerReserveResult] = useState<any | null>(null);
  const [utrNumber, setUtrNumber] = useState<string>('');
  const [evidenceSubmitted, setEvidenceSubmitted] = useState<boolean>(false);
  const [evidenceError, setEvidenceError] = useState<string>('');
  const [idempotencyKey] = useState<string>(() => crypto.randomUUID());

  // Fetch verified bookable PARTNER_ACTIVE stations strictly from /api/public/search-cng/
  useEffect(() => {
    let cancelled = false;
    const loadStations = async () => {
      setStationsLoading(true);
      setStationsError('');
      try {
        const params = new URLSearchParams({
          bookableOnly: '1',
          vehicle: partnerVehicleClass,
          sort: sortBy,
          limit: '50',
        });
        if (stateFilter) params.set('state', stateFilter);
        if (districtFilter) params.set('district', districtFilter);
        if (userCoords) {
          params.set('lat', String(userCoords.lat));
          params.set('lng', String(userCoords.lng));
        }

        const res = await fetch(`/api/public/search-cng/?${params.toString()}`);
        const json: any = await readApiJson(res);
        if (!res.ok) {
          throw new Error(json?.error?.message || 'Could not load stations');
        }
        const payload = json?.data ?? json;
        const rawList: any[] = Array.isArray(payload?.stations) ? payload.stations : [];
        const normalized = rawList
          .map(normalizeSearchStation)
          .filter((st) => st.onboarding_status === 'PARTNER_ACTIVE' && st.can_book_online);

        if (cancelled) return;
        setStations(normalized);

        if (payload?.facets?.states && Array.isArray(payload.facets.states)) {
          setFacets({
            states: payload.facets.states,
            districtsByState: payload.facets.districtsByState || {},
          });
        } else {
          const stSet = new Set<string>();
          const byState: Record<string, Set<string>> = {};
          for (const st of normalized) {
            if (st.state) {
              stSet.add(st.state);
              if (!byState[st.state]) byState[st.state] = new Set<string>();
              if (st.district) byState[st.state].add(st.district);
            }
          }
          setFacets({
            states: Array.from(stSet).sort(),
            districtsByState: Object.fromEntries(
              Object.entries(byState).map(([k, v]) => [k, Array.from(v).sort()])
            ),
          });
        }

        // Preselect automatically when URL specifies station OR when only 1 eligible PARTNER_ACTIVE station exists
        if (requestedStationSlug) {
          const match = normalized.find(
            (st) => st.id === requestedStationSlug || st.slug === requestedStationSlug
          );
          if (match) {
            setSelectedStation(match);
            setModalStation(match);
            setAutoSelectDone(true);
          }
        } else if (normalized.length === 1) {
          setSelectedStation(normalized[0]);
          setModalStation(normalized[0]);
          setHasUserSelectedDate(true);
          setAutoSelectDone(true);
        } else if (!autoSelectDone && selectedStation && !normalized.some((st) => st.id === selectedStation.id)) {
          setSelectedStation(null);
        }
      } catch (err: any) {
        if (!cancelled) {
          setStationsError(err?.message || (hindi ? 'स्टेशन सूची लोड करने में समस्या' : 'Could not load verified stations'));
          setStations([]);
        }
      } finally {
        if (!cancelled) setStationsLoading(false);
      }
    };
    loadStations();
    return () => { cancelled = true; };
  }, [partnerVehicleClass, sortBy, stateFilter, districtFilter, userCoords, requestedStationSlug, autoSelectDone, hindi]);

  const activeSlotStation = stationModalOpen ? modalStation : selectedStation;

  // Fetch slots & 1-hour reporting windows ONLY via /api/booking/reserve-slot/
  useEffect(() => {
    if (!activeSlotStation || activeSlotStation.onboarding_status !== 'PARTNER_ACTIVE' || !activeSlotStation.can_book_online) {
      return;
    }
    if (!serviceDate) return;

    const fetchKey = `${activeSlotStation.id}|${serviceDate}|${cylinderCount}|${locale}`;
    if (lastSlotFetchKeyRef.current === fetchKey) return;

    let cancelled = false;
    const loadPartnerSlots = async () => {
      setLoadingPartnerSlots(true);
      setPartnerSlotsError('');
      setSelectedPartnerSlotCode('');
      try {
        const res = await fetch(
          `/api/booking/reserve-slot/?stationId=${encodeURIComponent(activeSlotStation.id)}&date=${encodeURIComponent(serviceDate)}&cylinderCount=${encodeURIComponent(String(cylinderCount))}`
        );
        const json: any = await readApiJson(res);
        if (!res.ok) {
          throw new Error(json?.error?.message || 'Could not load station slots');
        }
        if (!cancelled) {
          const rawSlots: PartnerSlot[] = Array.isArray(json?.data?.slots) ? json.data.slots : [];
          setPartnerSlots(rawSlots);
          if (json?.data?.platform) {
            setPlatformLabels({
              carEn: json.data.platform.carFeeLabelEn,
              carHi: json.data.platform.carFeeLabelHi,
              truckEn: json.data.platform.truckFeeLabelEn,
              truckHi: json.data.platform.truckFeeLabelHi,
            });
          }
          lastSlotFetchKeyRef.current = fetchKey;
        }
      } catch (err: any) {
        if (!cancelled) {
          setPartnerSlotsError(err?.message || 'Could not load station slots');
          setPartnerSlots([]);
          lastSlotFetchKeyRef.current = '';
        }
      } finally {
        if (!cancelled) setLoadingPartnerSlots(false);
      }
    };
    loadPartnerSlots();
    return () => { cancelled = true; };
  }, [activeSlotStation, serviceDate, cylinderCount, locale]);

  const carFeeLabel = hindi
    ? (platformLabels?.carHi || 'एक्सप्रेस स्लॉट पास')
    : (platformLabels?.carEn || 'Express Slot Pass');
  const truckFeeLabel = hindi
    ? (platformLabels?.truckHi || 'सेम-डे ट्रक बे आरक्षण एवं वाहन समन्वय शुल्क')
    : (platformLabels?.truckEn || 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee');
  const activeFeeLabel = partnerVehicleClass === 'TRUCK_BUS' ? truckFeeLabel : carFeeLabel;

  // Filter partner slots for chosen vehicle class
  const availablePartnerSlots = useMemo(() => {
    return partnerSlots.filter(
      (s) =>
        s.isAvailable &&
        (s.vehicleClass === 'ANY' || s.vehicleClass === partnerVehicleClass) &&
        Number(s.remainingCylinders ?? 0) >= cylinderCount
    );
  }, [partnerSlots, partnerVehicleClass, cylinderCount]);

  const selectedPartnerSlotObj = useMemo(() => {
    return availablePartnerSlots.find((s) => s.slotCode === selectedPartnerSlotCode) || null;
  }, [availablePartnerSlots, selectedPartnerSlotCode]);

  const allowedReportingHours = useMemo(() => {
    if (!selectedPartnerSlotObj) return [] as string[];
    if (Array.isArray(selectedPartnerSlotObj.reportingHours) && selectedPartnerSlotObj.reportingHours.length > 0) {
      return selectedPartnerSlotObj.reportingHours;
    }
    return [selectedPartnerSlotObj.defaultReportingSlotTime || '09:00 AM'];
  }, [selectedPartnerSlotObj]);

  useEffect(() => {
    if (allowedReportingHours.length > 0 && !allowedReportingHours.includes(selectedReportingHour)) {
      setSelectedReportingHour(allowedReportingHours[0]);
    }
  }, [allowedReportingHours, selectedReportingHour]);

  const hasSelectedStation = Boolean(
    selectedStation &&
      selectedStation.onboarding_status === 'PARTNER_ACTIVE' &&
      selectedStation.can_book_online
  );
  const hasSelectedSlot = Boolean(selectedPartnerSlotCode && selectedReportingHour);

  // Separate Car / Truck / Bus confirmed gate pricing (zero leak when ON_REQUEST)
  const partnerTariffInr = useMemo(() => {
    if (!selectedStation) return null;
    if (selectedStation.price_visibility !== 'CONFIRMED') return null;
    if (pricingClass === 'CAR') {
      return selectedStation.car_station_tariff_inr;
    }
    const perCyl =
      pricingClass === 'BUS'
        ? (selectedStation.bus_station_tariff_per_cyl_inr ?? selectedStation.truck_station_tariff_per_cyl_inr ?? selectedStation.car_station_tariff_inr)
        : (selectedStation.truck_station_tariff_per_cyl_inr ?? selectedStation.car_station_tariff_inr);
    return perCyl != null ? perCyl * cylinderCount : null;
  }, [selectedStation, pricingClass, cylinderCount]);

  const partnerFeeInr = useMemo(() => {
    if (!selectedStation) return 0;
    if (selectedStation.fee_model !== 'CUSTOMER_PLATFORM_FEE') return 0;
    if (pricingClass === 'CAR') {
      return Number(selectedStation.car_platform_fee_inr ?? selectedStation.platform_fee_inr ?? 0);
    }
    return Number(selectedStation.truck_platform_fee_inr ?? 0);
  }, [selectedStation, pricingClass]);

  const stationChargesDisplayText = useMemo(() => {
    if (!selectedStation) return '';
    if (selectedStation.price_visibility === 'CONFIRMED' && partnerTariffInr != null) {
      return `₹${partnerTariffInr.toLocaleString('en-IN')}`;
    }
    if (selectedStation.price_visibility === 'INDICATIVE' && selectedStation.pricing_summary?.classes?.[pricingClass]?.detailLabel) {
      return selectedStation.pricing_summary.classes[pricingClass].detailLabel;
    }
    return hindi ? 'स्टेशन पर सीधे कन्फर्म करें' : 'Confirm directly with station';
  }, [selectedStation, partnerTariffInr, pricingClass, hindi]);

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

  const handleUseGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus(hindi ? 'इस डिवाइस में GPS उपलब्ध नहीं है।' : 'GPS location is unavailable on this device.');
      return;
    }
    setGpsStatus(hindi ? 'लोकेशन प्राप्त की जा रही है...' : 'Detecting your location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setSortBy('distance');
        setGpsStatus(hindi ? 'नज़दीकी स्टेशन क्रमबद्ध किए गए।' : 'Sorted by your current GPS location.');
      },
      () => {
        setGpsStatus(hindi ? 'GPS अनुमति नहीं मिली — कृपया राज्य/ज़िला चुनें।' : 'Location permission denied — please select State / District.');
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  };

  const handleRequestAssistance = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAssistanceError('');
    setAssistanceResult('');
    const areaVal = (assistanceArea || districtFilter || stateFilter).trim();
    const phoneVal = (assistancePhone || customerPhone).replace(/\D/g, '');
    if (areaVal.length < 2) {
      setAssistanceError(hindi ? 'कृपया अपना शहर या ज़िला दर्ज करें।' : 'Please enter your town or district.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(phoneVal)) {
      setAssistanceError(hindi ? 'कृपया 10-अंकों का मान्य मोबाइल / WhatsApp नंबर दर्ज करें।' : 'Please enter a valid 10-digit Indian mobile / WhatsApp number.');
      return;
    }
    if (!assistanceConsent) {
      setAssistanceError(hindi ? 'कृपया आगे बढ़ने के लिए सहमति चेकबॉक्स चुनें।' : 'Please tick the DPDP consent checkbox before submitting.');
      return;
    }
    if (assistanceTurnstileActive && !assistanceTurnstileToken) {
      setAssistanceError(hindi ? 'कृपया मानव सत्यापन (Turnstile) पूरा करें।' : 'Please complete the human verification check before submitting.');
      return;
    }
    setAssistanceSubmitting(true);
    try {
      const res = await fetch('/api/public/station-demand/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          areaTown: areaVal,
          vehicleType: partnerVehicleClass,
          whatsappMobile: phoneVal,
          consentGiven: true,
          locale,
          ...(assistanceTurnstileToken ? { turnstileToken: assistanceTurnstileToken } : {}),
        }),
      });
      setAssistanceTurnstileReset((n) => n + 1);
      const json: any = await readApiJson(res);
      if (!res.ok) {
        throw new Error(json?.error?.message || (hindi ? 'अनुरोध दर्ज करने में त्रुटि' : 'Could not log assistance request'));
      }
      setAssistanceResult(
        json?.data?.message ||
          (hindi
            ? 'अनुरोध दर्ज हो गया! हमारी टीम जल्द ही WhatsApp पर संपर्क करेगी।'
            : 'Request logged! Our team will contact you on WhatsApp with nearest verified slot options.')
      );
    } catch (err: any) {
      setAssistanceError(err?.message || (hindi ? 'अनुरोध विफल रहा।' : 'Could not submit request.'));
    } finally {
      setAssistanceSubmitting(false);
    }
  };

  // Handle Marketplace Slot Submission (strictly station_bookings sb_...)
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

    if (!hasSelectedStation || !selectedStation) {
      setFormError(hindi ? 'कृपया चरण 2 में प्रमाणित टेस्टिंग स्टेशन चुनें।' : 'Please choose a verified testing station in Step 2.');
      setStationModalOpen(true);
      return;
    }

    if (!hasSelectedSlot) {
      setFormError(hindi ? 'कृपया परीक्षण की तारीख व 1-घंटे का समय चुनें।' : 'Please select testing date, slot, and 1-hour reporting window.');
      return;
    }

    const regValidation = validateVehicleRegistration(regNumber, locale);
    if (!regValidation.valid) {
      setFormError(regValidation.error || (hindi ? 'सही गाड़ी नंबर (RC) डालें।' : 'Invalid vehicle registration number'));
      return;
    }

    if (!customerName.trim() || customerName.trim().length < 2) {
      setFormError(
        hindi
          ? 'कृपया वाहन आरसी (RC) के अनुसार वाहन मालिक का कानूनी नाम दर्ज करें।'
          : 'Please enter registered vehicle owner legal name as on Vehicle RC.'
      );
      return;
    }

    const cleanPhone = customerPhone.replace(/\D/g, '');
    if (cleanPhone.length < 10) {
      setFormError(hindi ? 'कृपया मान्य 10-अंकों का मोबाइल नंबर दर्ज करें।' : 'Please enter a valid 10-digit mobile phone number.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/booking/reserve-slot/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stationId: selectedStation.id,
          slotDate: serviceDate,
          slotCode: selectedPartnerSlotCode,
          reportingSlotTime: selectedReportingHour,
          vehicleRegistration: regValidation.normalized,
          vehicleClass: partnerVehicleClass,
          pricingClass,
          bookedCylinderCount: cylinderCount,
          customerName: customerName.trim(),
          customerMobile: cleanPhone,
          ownerLegalName: customerName.trim(),
          driverName: driverName.trim() || undefined,
          driverMobile: driverPhone.trim() ? driverPhone.replace(/\D/g, '') : undefined,
          companyName: companyName.trim() || undefined,
          gstin: companyGstin.trim() || undefined,
          emptyTankConfirmed: true,
          bookingSource: 'DIRECT_WEB',
          acceptedDisclosures: termsAccepted,
          idempotencyKey,
        }),
      });
      const data: any = await readApiJson(res);
      if (!res.ok) {
        throw new Error(data?.error?.message || (hindi ? 'स्टेशन स्लॉट बुक करने में विफल।' : 'Could not reserve station slot.'));
      }
      setPartnerReserveResult(data?.data);
    } catch (err: any) {
      setFormError(err.message || (hindi ? 'बुकिंग त्रुटि। कृपया पुनः प्रयास करें।' : 'Booking failed. Please retry.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle UTR Evidence Submission (station_bookings sb_...)
  const handleSubmitUtr = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setEvidenceError('');
    const activeBookingCode = partnerReserveResult?.bookingId;
    const activeStatusToken = partnerReserveResult?.statusToken;
    if (!activeBookingCode || !activeStatusToken || !utrNumber.trim()) {
      setEvidenceError(hindi ? 'कृपया 12-अंकों का UPI UTR नंबर डालें।' : 'Please enter the 12-digit UPI UTR number.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/booking/submit-evidence/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingCode: activeBookingCode,
          statusToken: activeStatusToken,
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
      setEvidenceError(err.message || (hindi ? 'UTR जमा करने में त्रुटि' : 'Error submitting UTR reference'));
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
          {!partnerReserveResult ? (
            <form onSubmit={handleCreateHold} className="booking-form-flow">
              {/* Step 1: Vehicle Category (Car / Truck / Bus separate for pricing) & Cylinder Count */}
              <div className="flow-step">
                <div className="step-badge">
                  <span className="badge-num">1</span>
                  <label className="step-title">{hindi ? 'वाहन श्रेणी एवं सिलेंडर संख्या' : 'Vehicle Category & Cylinder Count'}</label>
                </div>

                {/* Vehicle Tiers (Car, Van/LCV, Truck, Bus separate for pricing) */}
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

                {/* Cylinder Selection Pills (1 to 6 + 7–12 Fleet Desk route) */}
                <div className="cylinder-pills-selection">
                  <div className="cyl-pills-wrap">
                    <label className="sub-label">
                      {hindi ? 'सिलेंडर संख्या चुनें (1–6):' : 'Select Number of Cylinders (1–6):'}
                      <span className="cyl-tier-hint" style={{ fontSize: '0.8rem', color: 'var(--color-slate-700)', marginLeft: '0.5rem', fontWeight: 500 }}>
                        ({hindi ? activeTier.descHi : activeTier.descEn})
                      </span>
                    </label>
                    <div className="cylinder-pills-row">
                      {[1, 2, 3, 4, 5, 6].map((num) => {
                        const isSelected = cylinderCount === num && !extraCylinderNotice;
                        return (
                          <button
                            type="button"
                            key={num}
                            className={`cyl-pill-btn ${isSelected ? 'selected' : ''}`}
                            onClick={() => {
                              setCylinderCount(num);
                              setExtraCylinderNotice(null);
                              setSelectedPartnerSlotCode('');
                            }}
                          >
                            <span className="cyl-num font-mono-num">{num}</span>
                            <span className="cyl-label">
                              {num === 1
                                ? (hindi ? 'सिलेंडर' : 'Cyl')
                                : (hindi ? 'सिलेंडर' : 'Cyls')}
                            </span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        className={`cyl-pill-btn ${extraCylinderNotice ? 'selected' : ''}`}
                        onClick={() => {
                          setExtraCylinderNotice(7);
                          setBookingMode('fleet');
                        }}
                      >
                        <span className="cyl-num font-mono-num">7–12</span>
                        <span className="cyl-label">{hindi ? 'फ्लीट' : 'Fleet'}</span>
                      </button>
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
                    {hindi ? '> 6 सिलेंडर? HSR डेस्क संपर्क करें' : '> 6 Cylinders? HSR Fleet Desk'}
                  </a>
                </div>

                {extraCylinderNotice && (
                  <div className="extra-cyl-notice" role="status">
                    <Info size={15} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
                    <span>
                      {hindi
                        ? `ऑनलाइन सेल्फ-बुकिंग अधिकतम 6 सिलेंडर तक सीमित है (${extraCylinderNotice}–12 सिलेंडर के लिए 'एकाधिक वाहन / फ्लीट' टैब या HSR डेस्क का उपयोग करें)।`
                        : `Online self-service booking supports 1–6 cylinders (for 7–12 cylinders, use Multiple Vehicles / Fleets or contact HSR Desk).`}
                    </span>
                  </div>
                )}
              </div>

              {/* Step 2: Choose Eligible PARTNER_ACTIVE Station */}
              <div className="flow-step">
                <div className="step-badge">
                  <span className="badge-num">2</span>
                  <label className="step-title">{hindi ? 'सत्यापित टेस्टिंग स्टेशन चुनें' : 'Choose Verified Testing Station'}</label>
                </div>

                {stationsLoading ? (
                  <div className="loading-slots-notice">
                    <span className="spinner"></span> {hindi ? 'सत्यापित पार्टनर स्टेशन लोड हो रहे हैं...' : 'Loading active verified partner stations...'}
                  </div>
                ) : stationsError ? (
                  <div className="form-error-banner">{stationsError}</div>
                ) : stations.length === 0 ? (
                  <div className="honest-assistance-box" style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '1rem' }}>
                    <strong>
                      {hindi ? 'अभी कोई ऑनलाइन पार्टनर स्टेशन स्लॉट सक्रिय नहीं है' : 'No Active Online Partner Stations Available Yet'}
                    </strong>
                    <p style={{ margin: '0.35rem 0 0.75rem', fontSize: '0.86rem', color: '#475569' }}>
                      {hindi
                        ? 'हम नकली या अनवेरिफाइड स्लॉट नहीं दिखाते। आप नज़दीकी PESO डायरेक्टरी देख सकते हैं या HSR डेस्क से कॉल/WhatsApp सहायता माँग सकते हैं।'
                        : 'We never show unverified slots. Browse PESO-listed stations in our directory or ask the HSR Desk to arrange a verified slot.'}
                    </p>
                    <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: showAskHsrDesk ? '0.85rem' : '0' }}>
                      <a href={localeHref('/stations/', locale)} className="btn btn-primary">
                        {hindi ? 'टेस्टिंग सेंटर खोजें' : 'Find Testing Centre'}
                      </a>
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => setShowAskHsrDesk((v) => !v)}
                      >
                        {hindi ? 'HSR डेस्क से पूछें' : 'Ask HSR Desk'}
                      </button>
                    </div>
                    {showAskHsrDesk && (
                      assistanceResult ? (
                        <div className="assistance-success-banner" role="status">
                          <CheckCircle2 size={16} strokeWidth={2} aria-hidden="true" />
                          <span>{assistanceResult}</span>
                        </div>
                      ) : (
                        <form onSubmit={handleRequestAssistance} className="assistance-form-grid">
                          <input
                            type="text"
                            placeholder={hindi ? 'आपका शहर / ज़िला' : 'Your Town / District'}
                            value={assistanceArea || districtFilter || stateFilter}
                            onChange={(e) => setAssistanceArea(e.target.value)}
                            className="form-input"
                            required
                          />
                          <input
                            type="tel"
                            maxLength={10}
                            placeholder={hindi ? '10-अंकों का WhatsApp / मोबाइल नंबर' : '10-digit WhatsApp / Mobile Number'}
                            value={assistancePhone || customerPhone}
                            onChange={(e) => setAssistancePhone(e.target.value.replace(/\D/g, ''))}
                            className="form-input font-mono-num"
                            required
                          />
                          <label style={{ display: 'flex', gap: '0.45rem', alignItems: 'flex-start', fontSize: '0.78rem', color: '#475569' }}>
                            <input
                              type="checkbox"
                              checked={assistanceConsent}
                              onChange={(e) => setAssistanceConsent(e.target.checked)}
                              required
                            />
                            <span>
                              {hindi
                                ? 'मैं सहमत हूँ कि HSR CNG Network मेरे नंबर का उपयोग केवल स्टेशन उपलब्धता हेतु कॉल/WhatsApp करने के लिए करेगा।'
                                : 'I consent to HSR CNG Network using my mobile to send slot availability via WhatsApp/Call.'}
                            </span>
                          </label>
                          <TurnstileWidget
                            siteKey={turnstileSiteKey}
                            action="station_demand"
                            onTokenChange={setAssistanceTurnstileToken}
                            onActiveChange={setAssistanceTurnstileActive}
                            resetSignal={assistanceTurnstileReset}
                          />
                          <button type="submit" className="btn btn-secondary" disabled={assistanceSubmitting}>
                            {assistanceSubmitting ? '...' : (hindi ? 'स्लॉट सहायता अनुरोध भेजें' : 'Send Request to HSR Desk')}
                          </button>
                          {assistanceError && <div className="form-error-banner">{assistanceError}</div>}
                        </form>
                      )
                    )}
                  </div>
                ) : hasSelectedStation && selectedStation ? (
                  <div className="selected-station-summary">
                    <div className="selected-station-meta">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <ShieldCheck size={17} strokeWidth={2} aria-hidden="true" style={{ color: '#15803d' }} />
                        <strong>{selectedStation.display_name}</strong>
                        <span className="verified-pill-mini">
                          {stations.length === 1
                            ? (hindi ? 'स्वतः चयनित पार्टनर' : 'Auto-Selected Partner')
                            : (hindi ? 'सत्यापित PESO केंद्र' : 'Verified PESO Station')}
                        </span>
                      </div>
                      <span className="selected-station-loc">
                        {[selectedStation.city_or_hub, selectedStation.district, selectedStation.state].filter(Boolean).join(', ')}
                        {selectedStation.peso_license_no ? ` · PESO: ${selectedStation.peso_license_no}` : ''}
                      </span>
                      <span className="selected-station-slot-line">
                        {hindi ? 'स्टेशन शुल्क: ' : 'Station charges: '}
                        <strong>{stationChargesDisplayText}</strong>
                      </span>
                    </div>
                    {stations.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-outline choose-station-modal-btn"
                        onClick={() => {
                          setModalStation(selectedStation);
                          setStationModalOpen(true);
                        }}
                      >
                        <SlidersHorizontal size={15} strokeWidth={2} aria-hidden="true" />
                        <span>{hindi ? 'स्टेशन बदलें' : 'Change Station'}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="station-picker-trigger-box">
                    <div className="station-picker-copy">
                      <strong>
                        {hindi
                          ? `${stations.length} सत्यापित PESO स्टेशन ऑनलाइन बुकिंग के लिए उपलब्ध हैं`
                          : `${stations.length} verified PESO station(s) available for online slot booking`}
                      </strong>
                      <span>
                        {hindi
                          ? 'अपना राज्य/ज़िला या GPS से नज़दीकी स्टेशन चुनें।'
                          : 'Filter by State / District or use GPS to choose an active partner station.'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary choose-station-modal-btn"
                      onClick={() => setStationModalOpen(true)}
                    >
                      <MapPin size={16} strokeWidth={2} aria-hidden="true" />
                      <span>{hindi ? 'टेस्टिंग स्टेशन चुनें' : 'Choose Testing Station'}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Step 3: Date & Mandatory 1-Hour Reporting Window */}
              <div className="flow-step">
                <div className="step-badge">
                  <span className="badge-num">3</span>
                  <label className="step-title">{hindi ? 'तारीख एवं 1-घंटे का रिपोर्टिंग समय' : 'Select Date & 1-Hour Reporting Window'}</label>
                </div>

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
                    <div className="calendar-pill-wrap">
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
                      </button>
                      <input
                        ref={datePickerRef}
                        id="booking-date-picker"
                        type="date"
                        aria-label={hindi ? 'कैलेंडर से तारीख चुनें' : 'Choose date from calendar'}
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
                    </div>
                  </div>
                </div>

                {!selectedStation ? (
                  <p style={{ margin: '0.4rem 0 0', fontSize: '0.86rem', color: '#64748b' }}>
                    {hindi ? 'स्लॉट देखने के लिए पहले चरण 2 में स्टेशन चुनें।' : 'Choose a station in Step 2 above to view weekday arrival windows.'}
                  </p>
                ) : loadingPartnerSlots ? (
                  <div className="loading-slots-notice">
                    <span className="spinner"></span> {hindi ? 'स्टेशन स्लॉट लोड हो रहे हैं...' : 'Loading station slots...'}
                  </div>
                ) : partnerSlotsError ? (
                  <div className="form-error-banner">{partnerSlotsError}</div>
                ) : availablePartnerSlots.length === 0 ? (
                  <div className="no-slots-alert">
                    <p>{hindi ? 'इस तारीख पर इस स्टेशन में स्लॉट उपलब्ध नहीं हैं। कृपया दूसरा कार्यदिवस (सोम–शुक्र) चुनें।' : 'No open slots on this date at this station (Mon–Fri weekday quotas apply). Please pick another weekday.'}</p>
                  </div>
                ) : (
                  <div className="slots-selection-container">
                    <div className="slot-cards-grid">
                      {availablePartnerSlots.map((slot) => {
                        const isSelected = selectedPartnerSlotCode === slot.slotCode;
                        return (
                          <button
                            type="button"
                            key={slot.slotCode}
                            className={`slot-card ${isSelected ? 'selected' : ''}`}
                            onClick={() => {
                              setSelectedPartnerSlotCode(slot.slotCode);
                              const hrs = slot.reportingHours?.length
                                ? slot.reportingHours
                                : [slot.defaultReportingSlotTime || '09:00 AM'];
                              setSelectedReportingHour(hrs[0]);
                            }}
                          >
                            <span className="slot-time font-mono-num">{slot.slotStartTime} – {slot.slotEndTime}</span>
                            <span className="slot-bay-tag">
                              <span className="metric-chip metric-pass">
                                {slot.remainingVehicles} {hindi ? 'स्लॉट' : 'slots'}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {selectedPartnerSlotObj && (
                      <div style={{ marginTop: '0.85rem' }}>
                        <label className="sub-label" htmlFor="inline-reporting-hour">
                          {hindi ? 'अनिवार्य 1-घंटे का रिपोर्टिंग समय (09:00 AM–03:00 PM) *' : 'Mandatory 1-Hour Reporting Window (09:00 AM–03:00 PM) *'}
                        </label>
                        <div className="hour-pills-row" id="inline-reporting-hour">
                          {allowedReportingHours.map((hr) => (
                            <button
                              type="button"
                              key={hr}
                              className={`hour-btn ${selectedReportingHour === hr ? 'active' : ''}`}
                              onClick={() => setSelectedReportingHour(hr)}
                            >
                              {hr}
                            </button>
                          ))}
                        </div>
                        <p style={{ margin: '0.5rem 0 0', fontSize: '0.82rem', color: '#065f46', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '8px', padding: '0.45rem 0.7rem', fontWeight: 600 }}>
                          {hindi
                            ? `${selectedReportingHour} par pahunchein (45-min grace; late hone par 3:30 PM se pehle daylight line mein number aayega).`
                            : `Report at ${selectedReportingHour} (45-min grace; late arrivals join the daylight queue before 3:30 PM).`}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Step 4: Vehicle Registration, Contact & Review */}
              <div className="flow-step">
                <div className="step-badge">
                  <span className="badge-num">4</span>
                  <label className="step-title">{hindi ? 'वाहन पंजीकरण, संपर्क व समीक्षा' : 'Vehicle Registration, Contact & Review'}</label>
                </div>

                <div className="form-grid-3">
                  <div className="input-field">
                    <label className="field-label" htmlFor="reg-input">
                      {hindi ? 'गाड़ी नंबर (RC Number) *' : 'Vehicle Registration *'}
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
                      placeholder={hindi ? 'वाहन आरसी (RC) के अनुसार नाम' : 'As on Vehicle RC'}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                    />
                    <span className="field-hint">
                      {hindi
                        ? 'PESO नियम 35 हाइड्रोस्टेटिक टेस्ट प्रमाणपत्र हेतु अनिवार्य'
                        : 'Mandatory for PESO Rule 35 Hydrostatic Test Certificate'}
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
                        ? '10-अंकों का मोबाइल नंबर (WhatsApp गेट पास यहाँ भेजा जाएगा)'
                        : '10-digit mobile number (WhatsApp gate pass will be sent here)'}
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

              {/* Price Breakdown & Review Card — shown after both station & slot are chosen */}
              {hasSelectedStation && hasSelectedSlot && selectedStation && (
                <div className="pricing-summary-card">
                  <div className="pricing-header-row">
                    <div>
                      <strong className="summary-title">{selectedStation.display_name}</strong>
                      <span className="summary-subtitle">
                        {selectedStation.legal_entity_name} · PESO: {selectedStation.peso_license_no}
                        {selectedStation.peso_valid_until ? ` (${hindi ? 'वैध' : 'Valid'} ${selectedStation.peso_valid_until})` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="price-calc-grid">
                    <div className="calc-item">
                      <span>{hindi ? 'स्टेशन परीक्षण शुल्क (केंद्र पर देय)' : 'Station testing charges'}:</span>
                      <strong>{stationChargesDisplayText}</strong>
                    </div>
                    <div className="calc-item">
                      <span>{hindi ? 'ऑनलाइन बुकिंग शुल्क' : 'Online booking fee'} ({activeFeeLabel}):</span>
                      <strong>{partnerFeeInr === 0 ? '₹0' : `₹${partnerFeeInr.toLocaleString('en-IN')}`}</strong>
                    </div>
                    <div className="calc-item total-item">
                      <span>{hindi ? 'चयनित रिपोर्टिंग समय' : 'Selected Reporting Window'}:</span>
                      <strong className="highlight-price">
                        {serviceDate} ({selectedReportingHour})
                      </strong>
                    </div>
                  </div>

                  {partnerFeeInr === 0 ? (
                    <div className="advance-highlight-banner" style={{ borderColor: '#16a34a', background: '#f0fdf4' }}>
                      <div className="advance-info">
                        <span className="adv-tag" style={{ background: '#dcfce7', color: '#166534' }}>
                          {hindi ? 'मुफ़्त ऑनलाइन स्लॉट आरक्षण' : 'Free Online Slot Reservation'}
                        </span>
                        <strong className="adv-amt" style={{ color: '#166534' }}>Online booking fee: ₹0</strong>
                        <span className="adv-desc">
                          {selectedStation.price_visibility === 'CONFIRMED'
                            ? (hindi
                                ? 'ऑनलाइन स्लॉट शुल्क ₹0 है। स्टेशन गेट पर परीक्षण शुल्क सीधे केंद्र पर देय होगा।'
                                : 'Online booking fee is ₹0. Station testing charges are payable directly at the station.')
                            : (hindi
                                ? 'ऑनलाइन स्लॉट शुल्क ₹0 है — स्टेशन परीक्षण शुल्क सीधे केंद्र से कन्फर्म व देय होगा (टेस्टिंग मुफ़्त नहीं है)।'
                                : 'Online booking fee: ₹0. Station testing charges: Confirm directly with station (testing is not free).')}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="advance-highlight-banner">
                      <div className="advance-info">
                        <span className="adv-tag">{activeFeeLabel}</span>
                        <strong className="adv-amt">₹{partnerFeeInr.toLocaleString('en-IN')}</strong>
                        <span className="adv-desc">
                          {hindi
                            ? `स्लॉट लॉक करने हेतु ₹${partnerFeeInr} (${activeFeeLabel}) ऑनलाइन दें। स्टेशन परीक्षण शुल्क सीधे केंद्र पर देय होगा।`
                            : `Pay ₹${partnerFeeInr} (${activeFeeLabel}) online to lock your slot. Station testing charges (${stationChargesDisplayText}) are settled directly at the station.`}
                        </span>
                      </div>
                    </div>
                  )}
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
                  <a href={localeHref('/refund/', locale)} target="_blank" rel="noopener noreferrer" style={{ color: '#9a3412', fontWeight: 700, textDecoration: 'underline' }}>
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
                  disabled={
                    isSubmitting ||
                    !hasSelectedStation ||
                    !hasSelectedSlot ||
                    !termsAccepted
                  }
                >
                  {isSubmitting ? (
                    <span>{hindi ? 'स्लॉट सुरक्षित हो रहा है...' : 'Reserving Appointment Slot...'}</span>
                  ) : (
                    <span>{hindi ? 'स्लॉट बुक करें' : 'Book CNG Cylinder Test'}</span>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="verified-confirmation-pane">
              <div className="success-icon-badge">✓</div>
              <h3 className="success-title">
                {evidenceSubmitted
                  ? (hindi ? `${activeFeeLabel} संदर्भ दर्ज — सत्यापन लंबित` : `${activeFeeLabel} Submitted — Pending Verification`)
                  : partnerReserveResult.status === 'CONFIRMED'
                    ? (hindi ? 'स्लॉट कन्फर्म — केंद्र पर भुगतान करें' : 'Booking Confirmed — Pay at Station')
                    : (hindi ? 'स्लॉट आरक्षित — ऑनलाइन शुल्क पूरा करें' : 'Slot Reserved — Complete Online Slot Fee')}
              </h3>
              <p className="success-desc">
                {evidenceSubmitted
                  ? (hindi
                      ? 'आपका भुगतान संदर्भ (UTR) दर्ज हो गया है। स्टेशन रिसेप्शन आगमन पर या बैंक अलर्ट द्वारा इसे सत्यापित कर स्लॉट अंतिम रूप देगा।'
                      : 'Your payment reference (UTR) has been recorded. Slot allocation is held and will be verified by authorized station staff upon arrival.')
                  : partnerReserveResult.status === 'CONFIRMED'
                    ? (hindi
                        ? 'आपका टेस्टिंग स्लॉट मुफ़्त आरक्षित हो गया है। कृपया परीक्षण पूर्ण होने पर स्टेशन पर शुल्क अदा करें।'
                        : 'Your testing slot is confirmed with ₹0 online booking fee. Station testing charges are settled directly at the testing station.')
                    : (hindi
                        ? 'आपका स्लॉट आरक्षित है। नीचे दिए गए UPI QR से ऑनलाइन शुल्क पूरा करें और स्टेशन पर बुकिंग आईडी दिखाएँ।'
                        : 'Your slot is reserved. Complete the online booking fee via UPI below and present your booking reference at the station.')}
              </p>

              <div className="booking-receipt-box">
                {evidenceSubmitted && (
                  <div className="receipt-row">
                    <span>{hindi ? 'स्थिति' : 'Status'}:</span>
                    <strong style={{ color: '#b45309', background: '#fef3c7', padding: '0.15rem 0.5rem', borderRadius: '4px', fontSize: '0.85rem' }}>
                      {hindi ? 'सत्यापन लंबित (UTR दर्ज)' : 'PENDING VERIFICATION'}
                    </strong>
                  </div>
                )}
                <div className="receipt-row">
                  <span>{hindi ? 'बुकिंग आईडी' : 'Booking ID'}:</span>
                  <strong className="font-mono-num">{partnerReserveResult.bookingId}</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'टेस्टिंग स्टेशन' : 'Testing Station'}:</span>
                  <strong>{partnerReserveResult.stationName}</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'वाहन नंबर' : 'Vehicle Reg'}:</span>
                  <strong className="font-mono-num">{partnerReserveResult.vehicleRegistration}</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'तारीख व रिपोर्टिंग समय' : 'Reporting Window'}:</span>
                  <strong>{partnerReserveResult.slotDate} ({partnerReserveResult.reportingSlotTime || partnerReserveResult.slotTimeWindow})</strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'स्टेशन परीक्षण शुल्क' : 'Station testing charges'}:</span>
                  <strong>
                    {partnerReserveResult.stationPayableInr != null
                      ? `₹${Number(partnerReserveResult.stationPayableInr).toLocaleString('en-IN')}`
                      : (partnerReserveResult.stationPayableDisplay || (hindi ? 'स्टेशन पर सीधे कन्फर्म करें' : 'Confirm directly with station'))}
                  </strong>
                </div>
                <div className="receipt-row">
                  <span>{hindi ? 'ऑनलाइन बुकिंग शुल्क' : 'Online booking fee'} ({partnerReserveResult.platformFeeLabelSnapshot || activeFeeLabel}):</span>
                  <strong>₹{Number(partnerReserveResult.platformFeeInr ?? 0).toLocaleString('en-IN')}</strong>
                </div>
              </div>

              {partnerReserveResult.status === 'PENDING' && !evidenceSubmitted && (
                <div className="upi-payment-grid">
                  {(partnerReserveResult.upiQrDataUrl || partnerReserveResult.upiUri) && (
                    <div className="upi-qr-box">
                      {partnerReserveResult.upiQrDataUrl && (
                        <div className="qr-img-wrap">
                          <img src={partnerReserveResult.upiQrDataUrl} alt="UPI Payment QR" className="qr-img" width={180} height={180} />
                        </div>
                      )}
                      <span className="qr-caption">{hindi ? 'किसी भी UPI ऐप से स्कैन करें' : 'Scan with GPay, PhonePe, Paytm'}</span>
                      {partnerReserveResult.upiUri && (
                        <a href={partnerReserveResult.upiUri} className="btn btn-outline upi-intent-btn">
                          <Smartphone size={16} strokeWidth={2} aria-hidden="true" />
                          <span>{hindi ? 'UPI ऐप में खोलें' : 'Pay via UPI App'}</span>
                        </a>
                      )}
                    </div>
                  )}

                  <div className="utr-submission-pane">
                    <form onSubmit={handleSubmitUtr}>
                      <label className="field-label" htmlFor="utr-input">
                        {hindi ? '12-अंक का UPI UTR / Ref नंबर डालें *' : 'Enter 12-digit UPI UTR / Ref Number *'}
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
                      {evidenceError && (
                        <div className="error-alert" role="alert" style={{ marginTop: '0.5rem' }}>
                          <AlertCircle size={14} strokeWidth={2} aria-hidden="true" />
                          <span>{evidenceError}</span>
                        </div>
                      )}
                      <button
                        type="submit"
                        className="btn btn-primary utr-submit-btn"
                        style={{ marginTop: '0.65rem', width: '100%' }}
                        disabled={isSubmitting}
                      >
                        {isSubmitting
                          ? (hindi ? 'सबमिट हो रहा है...' : 'Submitting...')
                          : (hindi ? 'UTR नंबर सबमिट करें' : 'Submit Payment Reference')}
                      </button>
                    </form>
                  </div>
                </div>
              )}

              {partnerReserveResult.statusToken && (
                <div style={{ margin: '0.75rem 0 1rem' }}>
                  <a
                    href={partnerReserveResult.statusTrackerUrl || `/booking-status/${partnerReserveResult.statusToken}/`}
                    className="btn btn-outline status-tracker-link"
                  >
                    {hindi ? 'लाइव Booking Status देखें' : 'Track Live Booking Status'}
                  </a>
                </div>
              )}

              <div className="arrival-tip-banner" role="note">
                <Info size={16} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  {partnerReserveResult.arrivalNote || (hindi
                    ? 'स्टेशन पर लगभग खाली CNG टैंक (आखिरी 5 किमी पेट्रोल पर चलाएं) और खाली डिक्की (बूट) के साथ आएं।'
                    : 'Arrive with near-empty CNG (switch to petrol for the last 5 km) and keep your boot empty.')}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 2 MODAL / BOTTOM-SHEET: CHOOSE TESTING STATION */}
      {stationModalOpen && (
        <div
          className="station-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={hindi ? 'टेस्टिंग स्टेशन चुनें' : 'Choose Testing Station'}
          onClick={(e) => {
            if (e.target === e.currentTarget) setStationModalOpen(false);
          }}
        >
          <div className="station-modal-sheet">
            <div className="station-modal-header">
              <div>
                <span className="modal-step-tag">{hindi ? 'चरण 2 · सत्यापित PESO नेटवर्क' : 'Step 2 · Verified PESO Network'}</span>
                <h3>{hindi ? 'सत्यापित टेस्टिंग स्टेशन चुनें' : 'Choose Verified Testing Station'}</h3>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label={hindi ? 'बंद करें' : 'Close'}
                onClick={() => setStationModalOpen(false)}
              >
                <X size={18} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>

            {/* Filters: State -> District/City + GPS + Sort */}
            <div className="station-modal-filters">
              <div className="filter-select-wrap">
                <label htmlFor="booking-state-select">{hindi ? 'राज्य' : 'State'}</label>
                <select
                  id="booking-state-select"
                  value={stateFilter}
                  onChange={(e) => {
                    setStateFilter(e.target.value);
                    setDistrictFilter('');
                  }}
                >
                  <option value="">{hindi ? 'सभी राज्य' : 'All States'}</option>
                  {facets.states.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>

              <div className="filter-select-wrap">
                <label htmlFor="booking-district-select">{hindi ? 'ज़िला / शहर' : 'District / City'}</label>
                <select
                  id="booking-district-select"
                  value={districtFilter}
                  onChange={(e) => setDistrictFilter(e.target.value)}
                >
                  <option value="">{hindi ? 'सभी ज़िले' : 'All Districts / Cities'}</option>
                  {(stateFilter
                    ? facets.districtsByState[stateFilter] || []
                    : Array.from(new Set(Object.values(facets.districtsByState).flat())).sort()
                  ).map((dist) => (
                    <option key={dist} value={dist}>{dist}</option>
                  ))}
                </select>
              </div>

              <div className="filter-select-wrap">
                <label htmlFor="booking-sort-select">{hindi ? 'क्रमबद्ध करें' : 'Sort By'}</label>
                <select
                  id="booking-sort-select"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'distance' | 'price' | 'next_available')}
                >
                  <option value="distance">{hindi ? 'दूरी (नज़दीकी)' : 'Distance (Nearest)'}</option>
                  <option value="price">{hindi ? 'कीमत (कम से ज़्यादा)' : 'Price (Low to High)'}</option>
                  <option value="next_available">{hindi ? 'अगली उपलब्ध तारीख' : 'Next Available Date'}</option>
                </select>
              </div>

              <div className="filter-gps-wrap">
                <button type="button" className="btn btn-outline gps-btn" onClick={handleUseGps}>
                  <Navigation size={15} strokeWidth={2} aria-hidden="true" />
                  <span>{hindi ? 'नज़दीकी (GPS उपयोग करें)' : 'Nearby (Use GPS)'}</span>
                </button>
              </div>
            </div>
            {gpsStatus && <div className="gps-status-note">{gpsStatus}</div>}

            {/* Verified Station List */}
            <div className="station-modal-body">
              {stationsLoading ? (
                <div className="loading-slots-notice">
                  <span className="spinner"></span> {hindi ? 'सत्यापित स्टेशन लोड हो रहे हैं...' : 'Loading verified stations...'}
                </div>
              ) : stationsError ? (
                <div className="form-error-banner">{stationsError}</div>
              ) : stations.length === 0 ? (
                <div className="honest-assistance-box">
                  <h4>{hindi ? 'इस क्षेत्र में अभी कोई ऑनलाइन पार्टनर स्लॉट नहीं मिला' : 'No Verified Online Partner Slots Available Here Yet'}</h4>
                  <p>
                    {hindi
                      ? 'हम नकली स्लॉट नहीं दिखाते। अपना शहर और WhatsApp नंबर भेजें — हमारी टीम नज़दीकी सक्रिय PESO केंद्र से आपका स्लॉट पक्का करवाएगी।'
                      : 'We never show unverified slots. Browse our directory or ask the HSR Desk to arrange an appointment near you.'}
                  </p>
                  <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                    <a href={localeHref('/stations/', locale)} className="btn btn-primary">
                      {hindi ? 'टेस्टिंग सेंटर खोजें' : 'Find Testing Centre'}
                    </a>
                  </div>
                </div>
              ) : (
                <div className="modal-stations-list">
                  {stations.map((st) => {
                    const isChosen = modalStation?.id === st.id;
                    const gatePrice =
                      st.price_visibility !== 'CONFIRMED'
                        ? null
                        : pricingClass === 'CAR'
                          ? st.car_station_tariff_inr
                          : pricingClass === 'BUS'
                            ? (st.bus_station_tariff_per_cyl_inr ?? st.truck_station_tariff_per_cyl_inr ?? st.car_station_tariff_inr)
                            : (st.truck_station_tariff_per_cyl_inr ?? st.car_station_tariff_inr);
                    const slotFee =
                      st.fee_model === 'CUSTOMER_PLATFORM_FEE'
                        ? pricingClass === 'CAR'
                          ? Number(st.car_platform_fee_inr ?? st.platform_fee_inr ?? 0)
                          : Number(st.truck_platform_fee_inr ?? 0)
                        : 0;
                    return (
                      <button
                        type="button"
                        key={st.id}
                        className={`modal-station-card ${isChosen ? 'selected' : ''}`}
                        onClick={() => {
                          setModalStation(st);
                          setSelectedStation(st);
                          setHasUserSelectedDate(true);
                          setSelectedPartnerSlotCode('');
                          setStationModalOpen(false);
                        }}
                      >
                        <div className="mst-top">
                          <div>
                            <strong>{st.display_name}</strong>
                            <span className="mst-loc">
                              {[st.city_or_hub, st.district, st.state].filter(Boolean).join(', ')}
                            </span>
                          </div>
                          <span className="verified-pill-mini">
                            {hindi ? 'सत्यापित' : 'Verified'}
                          </span>
                        </div>
                        <div className="mst-meta-row">
                          <span>PESO: {st.peso_license_no}</span>
                          {st.distance_km != null && <span>~{st.distance_km} km</span>}
                          {st.next_available_date && (
                            <span>{hindi ? 'अगला स्लॉट:' : 'Next:'} {st.next_available_date}</span>
                          )}
                        </div>
                        <div className="mst-price-row">
                          <span>
                            {hindi ? 'स्टेशन शुल्क:' : 'Station Charges:'}{' '}
                            <strong>
                              {gatePrice != null
                                ? pricingClass !== 'CAR'
                                  ? `₹${gatePrice}/cyl`
                                  : `₹${gatePrice}`
                                : (hindi ? 'कॉल पर पूछें' : 'Confirm directly with station')}
                            </strong>
                          </span>
                          <span>
                            {hindi ? 'ऑनलाइन शुल्क:' : 'Booking Fee:'}{' '}
                            <strong>{slotFee === 0 ? '₹0' : `₹${slotFee}`}</strong>
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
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
                          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((num) => (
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

        .calendar-pill-wrap {
          position: relative;
          display: inline-flex;
          flex-shrink: 0;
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

        .date-pills-row::-webkit-scrollbar,
        .hour-pills-row::-webkit-scrollbar {
          display: none;
        }

        .date-pills-row,
        .hour-pills-row {
          scrollbar-width: none;
          -ms-overflow-style: none;
          scroll-snap-type: x proximity;
        }

        .date-pill,
        .hour-btn {
          scroll-snap-align: start;
        }

        .extra-cyl-notice {
          margin-top: 0.85rem;
          padding: 0.75rem 1rem;
          background: #eff6ff;
          border: 1px solid #bfdbfe;
          border-radius: var(--radius-md);
          color: #1e40af;
          font-size: 0.84rem;
          display: flex;
          align-items: flex-start;
          gap: 0.5rem;
        }

        .station-picker-trigger-box,
        .selected-station-summary {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 1rem;
          flex-wrap: wrap;
          padding: 1.1rem 1.25rem;
          background: #f8fafc;
          border: 1.5px solid #cbd5e1;
          border-radius: var(--radius-md);
        }

        .selected-station-summary {
          background: #f0fdf4;
          border-color: #86efac;
        }

        .station-picker-copy,
        .selected-station-meta {
          display: flex;
          flex-direction: column;
          gap: 0.25rem;
          flex: 1;
          min-width: 220px;
        }

        .station-picker-copy strong,
        .selected-station-meta strong {
          font-size: 0.98rem;
          color: var(--color-navy-900);
        }

        .station-picker-copy span,
        .selected-station-loc {
          font-size: 0.82rem;
          color: var(--color-slate-600);
        }

        .selected-station-slot-line {
          font-size: 0.85rem;
          font-weight: 700;
          color: #166534;
          margin-top: 0.15rem;
        }

        .verified-pill-mini {
          background: #dcfce7;
          color: #166534;
          font-size: 0.72rem;
          font-weight: 800;
          padding: 0.15rem 0.55rem;
          border-radius: 999px;
          text-transform: uppercase;
        }

        .choose-station-modal-btn {
          min-height: 44px;
          white-space: nowrap;
        }

        .arrival-tip-banner {
          display: flex;
          align-items: flex-start;
          gap: 0.55rem;
          max-width: 500px;
          margin: 0 auto;
          padding: 0.85rem 1rem;
          background: #fffbeb;
          border: 1px solid #fde68a;
          border-radius: var(--radius-md);
          color: #92400e;
          font-size: 0.88rem;
          font-weight: 600;
          text-align: left;
          line-height: 1.45;
        }

        /* Step 4 Station & Slot Bottom-Sheet / Modal */
        .station-modal-backdrop {
          position: fixed;
          inset: 0;
          background: rgba(10, 17, 40, 0.72);
          backdrop-filter: blur(4px);
          z-index: 10050;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 1rem;
        }

        .station-modal-sheet {
          background: #ffffff;
          border-radius: 18px;
          width: 100%;
          max-width: 760px;
          max-height: 90vh;
          display: flex;
          flex-direction: column;
          box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.35);
          overflow: hidden;
        }

        .station-modal-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 1rem;
          padding: 1.15rem 1.35rem;
          border-bottom: 1px solid #e2e8f0;
        }

        .modal-step-tag {
          display: block;
          font-size: 0.72rem;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--color-action);
          margin-bottom: 0.15rem;
        }

        .station-modal-header h3 {
          margin: 0;
          font-size: 1.2rem;
          color: var(--color-navy-900);
        }

        .modal-close-btn {
          width: 36px;
          height: 36px;
          border-radius: 50%;
          border: 1px solid #e2e8f0;
          background: #f8fafc;
          color: #475569;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          flex-shrink: 0;
        }

        .station-modal-filters {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 0.65rem;
          padding: 0.9rem 1.35rem;
          background: #f8fafc;
          border-bottom: 1px solid #e2e8f0;
          align-items: end;
        }

        .filter-select-wrap {
          display: flex;
          flex-direction: column;
          gap: 0.25rem;
        }

        .filter-select-wrap label {
          font-size: 0.74rem;
          font-weight: 700;
          color: var(--color-slate-600);
        }

        .filter-select-wrap select {
          height: 40px;
          padding: 0 0.6rem;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          background: #ffffff;
          font-size: 0.84rem;
          color: var(--color-navy-900);
          width: 100%;
          min-width: 0;
        }

        .filter-gps-wrap {
          display: flex;
        }

        .gps-btn {
          width: 100%;
          min-height: 40px;
          font-size: 0.82rem;
          padding: 0.4rem 0.65rem;
          justify-content: center;
        }

        .gps-status-note {
          padding: 0.4rem 1.35rem;
          font-size: 0.78rem;
          color: #0369a1;
          background: #f0f9ff;
          border-bottom: 1px solid #bae6fd;
        }

        .station-modal-body {
          padding: 1.15rem 1.35rem;
          overflow-y: auto;
          flex: 1;
          display: flex;
          flex-direction: column;
          gap: 1rem;
        }

        .modal-stations-list {
          display: grid;
          gap: 0.75rem;
        }

        .modal-station-card {
          width: 100%;
          text-align: left;
          padding: 0.9rem 1rem;
          border: 1.5px solid #e2e8f0;
          border-radius: 12px;
          background: #ffffff;
          cursor: pointer;
          display: flex;
          flex-direction: column;
          gap: 0.45rem;
          transition: all 0.15s ease;
        }

        .modal-station-card:hover {
          border-color: var(--color-steel-600);
        }

        .modal-station-card.selected {
          border-color: var(--color-action);
          background: #fff7ed;
          box-shadow: 0 0 0 2px rgba(234, 88, 12, 0.18);
        }

        .mst-top {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 0.5rem;
        }

        .mst-top strong {
          display: block;
          font-size: 0.96rem;
          color: var(--color-navy-900);
        }

        .mst-loc {
          display: block;
          font-size: 0.8rem;
          color: var(--color-slate-600);
        }

        .mst-meta-row,
        .mst-price-row {
          display: flex;
          flex-wrap: wrap;
          gap: 0.75rem;
          font-size: 0.8rem;
          color: var(--color-slate-700);
        }

        .modal-slot-picker {
          border-top: 1px solid #e2e8f0;
          padding-top: 1rem;
        }

        .modal-slot-picker h4 {
          margin: 0 0 0.75rem;
          font-size: 0.98rem;
          color: var(--color-navy-900);
        }

        .modal-date-input {
          height: 38px;
          padding: 0 0.65rem;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          font-size: 0.82rem;
          flex-shrink: 0;
        }

        .honest-assistance-box {
          padding: 1rem;
          background: #f8fafc;
          border: 1px dashed #94a3b8;
          border-radius: 12px;
        }

        .honest-assistance-box h4 {
          margin: 0 0 0.35rem;
          font-size: 0.96rem;
          color: var(--color-navy-900);
        }

        .honest-assistance-box p {
          margin: 0 0 0.85rem;
          font-size: 0.84rem;
          color: var(--color-slate-600);
          line-height: 1.45;
        }

        .assistance-form-grid {
          display: grid;
          grid-template-columns: 1fr 1fr auto;
          gap: 0.6rem;
          align-items: center;
        }

        .assistance-success-banner {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          padding: 0.75rem 1rem;
          background: #dcfce7;
          border: 1px solid #86efac;
          border-radius: 8px;
          color: #166534;
          font-size: 0.86rem;
          font-weight: 600;
        }

        .station-modal-footer {
          padding: 0.9rem 1.35rem;
          border-top: 1px solid #e2e8f0;
          background: #ffffff;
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
          .station-modal-filters {
            grid-template-columns: 1fr 1fr;
          }
          .assistance-form-grid {
            grid-template-columns: 1fr;
          }
        }

        @media (max-width: 640px) {
          .station-modal-backdrop {
            align-items: flex-end;
            padding: 0;
          }
          .station-modal-sheet {
            border-radius: 20px 20px 0 0;
            max-height: 92vh;
          }
          .station-modal-filters {
            grid-template-columns: 1fr;
            padding: 0.85rem 1rem;
          }
          .station-modal-header,
          .station-modal-body,
          .station-modal-footer {
            padding-left: 1rem;
            padding-right: 1rem;
          }
          .choose-station-modal-btn {
            width: 100%;
          }
        }
      `}</style>
    </div>
  );
}
