import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Clock,
  ExternalLink,
  Filter,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  X,
} from 'lucide-react';
import { buildStationWhatsAppEnquiryMessage, generateEnquiryRefCode } from '../../lib/crm-refs';
import {
  resolveStationPricingSummary,
  validateCylinderRateRange,
} from '../../lib/station-pricing';
import {
  DEFAULT_TILE_CONFIG,
  formatAreaDistrictLabel,
  formatDeduplicatedAddress,
  type StationTileConfig,
} from '../../lib/stations-shared';
import type { PublicStationItem } from '../../lib/stations-public';
import BookingBottomSheet from './BookingBottomSheet';
import TurnstileWidget from '../common/TurnstileWidget';
import './StationFinder.css';

export type StationVehicleFilter = 'ALL' | 'CAR' | 'TRUCK' | 'BUS' | 'BOOKABLE';

interface Props {
  stations: PublicStationItem[];
  locale?: 'en' | 'hi';
  initialArea?: string;
  initialVehicle?: StationVehicleFilter;
  showSearch?: boolean;
  showBookableFilter?: boolean;
  showGpsSort?: boolean;
  enableFilterIds?: boolean;
  deskPhone?: string | null;
  deskWhatsapp?: string | null;
  directoryHref?: string;
  emptyActionHref?: string;
  emptyActionLabel?: string;
  showCorridorMap?: boolean;
  enableServerPagination?: boolean;
  enableInPageBooking?: boolean;
  tileConfig?: StationTileConfig;
  turnstileSiteKey?: string | null;
}

const SERVER_PAGE_SIZE = 30;
const SSR_WA_REF_FALLBACK = 'HSR-01Jan-234';
const NCR_FILTER_TOWNS = [
  'Manesar',
  'Dharuhera',
  'Bawal',
  'Bahadurgarh',
  'Sohna',
  'Ballabhgarh',
  'Dwarka',
  'Samalka',
  'Chhatarpur',
  'Behror',
  'Neemrana',
] as const;
const HIGHWAY_CORRIDORS = [
  {
    id: 'nh48-delhi-jaipur',
    labelEn: 'NH-48 Delhi – Jaipur',
    labelHi: 'NH-48 दिल्ली – जयपुर',
    stops: ['Delhi', 'Gurugram', 'Manesar', 'Dharuhera', 'Bawal', 'Neemrana', 'Behror'],
  },
  {
    id: 'delhi-sohna-palwal',
    labelEn: 'Delhi – Gurugram – Sohna – Faridabad – Palwal',
    labelHi: 'दिल्ली – गुरुग्राम – सोहना – फरीदाबाद – पलवल',
    stops: ['Delhi', 'Gurugram', 'Sohna', 'Faridabad', 'Palwal'],
  },
  {
    id: 'delhi-rohtak',
    labelEn: 'Delhi – Bahadurgarh – Jhajjar – Rohtak',
    labelHi: 'दिल्ली – बहादुरगढ़ – झज्जर – रोहतक',
    stops: ['Delhi', 'Bahadurgarh', 'Jhajjar', 'Rohtak'],
  },
  {
    id: 'delhi-chandigarh',
    labelEn: 'Delhi – Panipat – Chandigarh',
    labelHi: 'दिल्ली – पानीपत – चंडीगढ़',
    stops: ['Delhi', 'Sonipat', 'Panipat', 'Karnal', 'Ambala', 'Chandigarh'],
  },
  {
    id: 'delhi-agra',
    labelEn: 'Delhi – Noida – Agra',
    labelHi: 'दिल्ली – नोएडा – आगरा',
    stops: ['Delhi', 'Noida', 'Greater Noida', 'Mathura', 'Agra'],
  },
  {
    id: 'delhi-meerut',
    labelEn: 'Delhi – Ghaziabad – Meerut',
    labelHi: 'दिल्ली – गाजियाबाद – मेरठ',
    stops: ['Delhi', 'Ghaziabad', 'Modinagar', 'Meerut'],
  },
] as const;

const CORRIDOR_HUBS: Record<string, { lat: number; lng: number; label: string }> = {
  delhi: { lat: 28.5452, lng: 77.0354, label: 'Delhi' },
  gurugram: { lat: 28.4595, lng: 77.0266, label: 'Gurugram' },
  manesar: { lat: 28.3537, lng: 76.9388, label: 'Manesar' },
  dharuhera: { lat: 28.2054, lng: 76.7946, label: 'Dharuhera' },
  rewari: { lat: 28.192, lng: 76.6186, label: 'Rewari' },
  bawal: { lat: 28.0786, lng: 76.5936, label: 'Bawal' },
  faridabad: { lat: 28.4089, lng: 77.3178, label: 'Faridabad' },
  palwal: { lat: 28.1487, lng: 77.332, label: 'Palwal' },
  neemrana: { lat: 27.9888, lng: 76.388, label: 'Neemrana' },
};

function calcApproxDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const earthRadiusKm = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return Math.round(earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.28 * 10) / 10;
}

export function filterStationList(
  stations: PublicStationItem[],
  search: string,
  stateVal: string,
  districtVal: string,
  area: string,
  vehicle: StationVehicleFilter,
  corridorId: string = ''
): PublicStationItem[] {
  const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const s = stateVal.trim().toLowerCase();
  const d = districtVal.trim().toLowerCase();
  const a = area.trim().toLowerCase();
  const corridor = HIGHWAY_CORRIDORS.find((c) => c.id === corridorId);

  return stations.filter((st) => {
    const stState = (st.state || 'Haryana').trim().toLowerCase();
    const stDistrict = (st.district || '').trim().toLowerCase();
    const stCity = (st.cityOrHub || '').trim().toLowerCase();
    const matchSearch = tokens.length === 0 || tokens.every((tok) => st.searchText.includes(tok));
    const matchState = !s || stState === s;
    const matchDistrict =
      !d ||
      stDistrict === d ||
      stCity === d ||
      stCity.includes(d) ||
      (st.addressLine || '').toLowerCase().includes(d);
    const matchArea = !a || st.searchText.includes(a);
    const matchCorridor =
      !corridor ||
      corridor.stops.some((stop) => st.searchText.includes(stop.toLowerCase()));
    const matchVehicle =
      vehicle === 'ALL' ||
      (vehicle === 'CAR' && st.supportsCars) ||
      ((vehicle === 'TRUCK' || vehicle === 'BUS') && st.supportsHeavyTrucks) ||
      (vehicle === 'BOOKABLE' && st.canBookOnline);
    return matchSearch && matchState && matchDistrict && matchArea && matchCorridor && matchVehicle;
  });
}

function mapApiStationToPublicItem(
  raw: any
): PublicStationItem & { approxDistanceKm?: number | null } {
  const state = String(raw.state || 'Haryana');
  const district = String(raw.district || '');
  const cityOrHub = String(raw.city_or_hub || raw.landmark || '');
  const addressLine = String(raw.address_line || '');
  const pesoLicense =
    raw.peso_approval_no && raw.peso_approval_no !== 'PENDING_VERIFICATION'
      ? String(raw.peso_approval_no)
      : null;
  const lat = raw.lat != null && !Number.isNaN(Number(raw.lat)) ? Number(raw.lat) : null;
  const lng = raw.lng != null && !Number.isNaN(Number(raw.lng)) ? Number(raw.lng) : null;
  const directionsUrl =
    raw.directions_url ||
    (lat != null && lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}` : null);
  const googleMapsUrl = raw.google_maps_url || directionsUrl;
  const reviewCount = Number(raw.review_count ?? 0);
  const avgRating = reviewCount > 0 && raw.avg_rating != null ? Number(raw.avg_rating) : null;
  const pricingDisplayMode = raw.pricing_display_mode === 'CALL_FOR_PRICE' ? 'CALL_FOR_PRICE' : 'FIXED';
  const rawCarTariff =
    pricingDisplayMode === 'FIXED' && raw.car_price_inr != null ? Number(raw.car_price_inr) : null;
  const rawTruckTariff =
    pricingDisplayMode === 'FIXED' && raw.truck_price_inr != null ? Number(raw.truck_price_inr) : null;
  const pricingSummary =
    raw.pricing_summary ||
    resolveStationPricingSummary({
      priceVisibility: raw.price_visibility,
      priceDisplayMode: raw.price_display_mode,
      carBaseInr: raw.car_base_inr != null ? Number(raw.car_base_inr) : null,
      carGstMode: raw.car_gst_mode,
      carExactTotalInr: raw.car_exact_total_inr != null ? Number(raw.car_exact_total_inr) : null,
      truckBaseInr: raw.truck_base_inr != null ? Number(raw.truck_base_inr) : null,
      truckGstMode: raw.truck_gst_mode,
      truckExactTotalInr: raw.truck_exact_total_inr != null ? Number(raw.truck_exact_total_inr) : null,
      busBaseInr: raw.bus_base_inr != null ? Number(raw.bus_base_inr) : null,
      busGstMode: raw.bus_gst_mode,
      busExactTotalInr: raw.bus_exact_total_inr != null ? Number(raw.bus_exact_total_inr) : null,
      legacyCarTariffInr: rawCarTariff,
      legacyTruckTariffInr: rawTruckTariff,
      legacyPricingDisplayMode: pricingDisplayMode,
    });
  const isPrivateRate = pricingSummary.priceVisibility === 'ON_REQUEST';
  const carTariffInr = isPrivateRate ? null : pricingSummary.classes.CAR.exactTotalInr ?? rawCarTariff;
  const truckTariffPerCylInr = isPrivateRate ? null : pricingSummary.classes.TRUCK.exactTotalInr ?? rawTruckTariff;

  return {
    id: String(raw.id),
    name: String(raw.station_name || ''),
    legalEntityName: raw.legal_entity_name ? String(raw.legal_entity_name) : null,
    pesoLicense,
    pesoValidUntil: raw.peso_valid_until ? String(raw.peso_valid_until) : null,
    pesoValid: Boolean(raw.peso_valid),
    gstin: raw.gstin ? String(raw.gstin) : null,
    msmeUdyamNo: raw.msme_udyam_no ? String(raw.msme_udyam_no) : null,
    state,
    district,
    cityOrHub,
    addressLine,
    pincode: String(raw.pincode || ''),
    latitude: lat,
    longitude: lng,
    googleMapsUrl,
    directionsUrl,
    contactPhone: raw.contact_phone_e164 || null,
    whatsappPhone: raw.whatsapp_phone_e164 || null,
    supportsCars: Number(raw.accepts_maruti_eeco ?? 1) === 1,
    supportsHeavyTrucks: Number(raw.supports_heavy_trucks ?? 0) === 1,
    maxCylinderLengthMm: raw.max_cylinder_length_mm != null ? Number(raw.max_cylinder_length_mm) : null,
    carTariffInr,
    truckTariffPerCylInr,
    pricingDisplayMode: isPrivateRate ? 'CALL_FOR_PRICE' : pricingDisplayMode,
    priceVisibility: pricingSummary.priceVisibility,
    priceDisplayMode: pricingSummary.priceDisplayMode,
    carBaseInr: pricingSummary.classes.CAR.baseInr,
    carGstMode: pricingSummary.classes.CAR.gstMode,
    carExactTotalInr: pricingSummary.classes.CAR.exactTotalInr,
    truckBaseInr: pricingSummary.classes.TRUCK.baseInr,
    truckGstMode: pricingSummary.classes.TRUCK.gstMode,
    truckExactTotalInr: pricingSummary.classes.TRUCK.exactTotalInr,
    busBaseInr: pricingSummary.classes.BUS.baseInr,
    busGstMode: pricingSummary.classes.BUS.gstMode,
    busExactTotalInr: pricingSummary.classes.BUS.exactTotalInr,
    pricingSummary,
    feeRefundPolicy: raw.fee_refund_policy || null,
    carPlatformFeeInr: Number(raw.car_platform_fee_inr ?? 0),
    truckPlatformFeeInr: Number(raw.truck_platform_fee_inr ?? 0),
    isSponsored: Number(raw.is_sponsored ?? 0) === 1,
    isOwnedByHsr: Number(raw.is_hsr_flagship ?? 0) === 1,
    onboardingStatus: String(raw.onboarding_status || 'LISTED_UNCLAIMED'),
    bookingConsent: String(raw.booking_consent || 'LISTED_ONLY'),
    canBookOnline: Boolean(raw.can_book_online),
    operatingHoursNotes: raw.operating_hours_notes ? String(raw.operating_hours_notes) : null,
    nextSlotLabel: raw.next_slot_label ? String(raw.next_slot_label) : null,
    avgRating,
    reviewCount,
    directoryRefCode: raw.directory_ref_code || null,
    corridorZone: raw.corridor_zone || null,
    tradeAliases: raw.trade_aliases || null,
    pesoDocNo: raw.peso_doc_no || null,
    pesoRegistryVintage: raw.peso_registry_vintage || null,
    verificationBadge: raw.verification_badge || null,
    operationalAlert: raw.operational_alert || null,
    highwayLandmark: raw.highway_landmark || raw.landmark || null,
    registeredOrBookingOffice: raw.registered_or_booking_office || null,
    officePlantSeparated: Number(raw.office_plant_separated ?? 0) === 1,
    plusCode: raw.plus_code || null,
    geocodeStatus: raw.geocode_status || 'PENDING_VERIFICATION',
    phoneSecondary: raw.phone_secondary || null,
    websiteUrl: raw.website_url || null,
    carPriceInrMin: !isPrivateRate && raw.car_price_inr_min != null ? Number(raw.car_price_inr_min) : null,
    carPriceInrMax: !isPrivateRate && raw.car_price_inr_max != null ? Number(raw.car_price_inr_max) : null,
    carPriceBasis: isPrivateRate ? null : raw.car_price_basis || null,
    commercialPriceNote: raw.commercial_price_note || null,
    turnaroundTimeNote: raw.turnaround_time_note || null,
    bookingWorkflowNote: raw.booking_workflow_note || null,
    lastVerifiedDate: raw.last_verified_date || null,
    partnerBookingMode: raw.partner_booking_mode || 'NONE',
    approvedPriceReport: raw.approved_price_report || null,
    approxDistanceKm: raw.approxDistanceKm != null ? Number(raw.approxDistanceKm) : null,
    searchText: [raw.station_name, raw.trade_aliases, raw.corridor_zone, state, district, cityOrHub, addressLine, pesoLicense]
      .filter(Boolean)
      .join(' ')
      .toLowerCase(),
  };
}

export default function StationFinder({
  stations,
  locale = 'en',
  initialArea = '',
  initialVehicle = 'ALL',
  showSearch = false,
  showGpsSort = false,
  enableFilterIds = false,
  deskPhone = null,
  deskWhatsapp = null,
  directoryHref,
  enableServerPagination = false,
  enableInPageBooking = false,
  tileConfig: initialTileConfig = DEFAULT_TILE_CONFIG,
  turnstileSiteKey,
}: Props) {
  const hi = locale === 'hi';
  const [tileConfig, setTileConfig] = useState<StationTileConfig>(initialTileConfig);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedState, setSelectedState] = useState<string>('');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('');
  const [selectedArea, setSelectedArea] = useState<string>(initialArea);
  const [selectedCorridor, setSelectedCorridor] = useState<string>('');
  const [selectedVehicle, setSelectedVehicle] = useState<StationVehicleFilter>(initialVehicle);
  const [selectedCylinders, setSelectedCylinders] = useState<number>(1);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState<boolean>(false);
  const [showAllCards, setShowAllCards] = useState<boolean>(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(false);
  const [hydrated, setHydrated] = useState<boolean>(false);

  const [openId, setOpenId] = useState<string | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const drawerCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastDetailTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [bookingStation, setBookingStation] = useState<PublicStationItem | null>(null);
  const [assistOpenId, setAssistOpenId] = useState<string | null>(null);
  const [assistPhone, setAssistPhone] = useState<string>('');
  const [assistVehicle, setAssistVehicle] = useState<'CAR' | 'TRUCK_BUS'>('CAR');
  const [assistSubmitting, setAssistSubmitting] = useState<boolean>(false);
  const [assistConsentById, setAssistConsentById] = useState<Record<string, boolean>>({});
  const [assistFeedback, setAssistFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [assistTurnstileToken, setAssistTurnstileToken] = useState<string | null>(null);
  const [assistTurnstileActive, setAssistTurnstileActive] = useState<boolean>(false);
  const [assistTurnstileReset, setAssistTurnstileReset] = useState<number>(0);
  const [priceReportOpenId, setPriceReportOpenId] = useState<string | null>(null);
  const [priceReportVehicle, setPriceReportVehicle] = useState<string>('CAR');
  const [priceReportPrice, setPriceReportPrice] = useState<string>('');
  const [priceReportNote, setPriceReportNote] = useState<string>('');
  const [priceReportFeedback, setPriceReportFeedback] = useState<Record<string, string>>({});
  const [priceTurnstileToken, setPriceTurnstileToken] = useState<string | null>(null);
  const [priceTurnstileActive, setPriceTurnstileActive] = useState<boolean>(false);
  const [priceTurnstileReset, setPriceTurnstileReset] = useState<number>(0);
  const [priceSort, setPriceSort] = useState<'recommended' | 'low' | 'high'>('recommended');
  const [bookableOnly, setBookableOnly] = useState<boolean>(false);

  const [gpsStatus, setGpsStatus] = useState<'idle' | 'locating' | 'active'>('idle');
  const [gpsNotice, setGpsNotice] = useState<string>('');
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [waRefByStation, setWaRefByStation] = useState<Record<string, string>>({});

  const availableStates = useMemo(() => {
    const preferred = ['Haryana', 'Delhi', 'Rajasthan'];
    const found = new Set(stations.map((s) => (s.state || 'Haryana').trim()).filter(Boolean));
    const extras = Array.from(found).filter((st) => !preferred.includes(st)).sort((a, b) => a.localeCompare(b));
    return [...preferred.filter((st) => found.has(st) || st === 'Haryana' || st === 'Delhi' || st === 'Rajasthan'), ...extras];
  }, [stations]);

  const availableDistrictOptions = useMemo(() => {
    const set = new Set<string>();
    stations.forEach((st) => {
      const stState = (st.state || 'Haryana').trim().toLowerCase();
      if (selectedState && stState !== selectedState.trim().toLowerCase()) return;
      if (st.district) set.add(st.district.trim());
      const haystack = `${st.cityOrHub || ''} ${st.addressLine || ''}`.toLowerCase();
      NCR_FILTER_TOWNS.forEach((town) => {
        if (haystack.includes(town.toLowerCase())) set.add(town);
      });
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [stations, selectedState]);

  const [hasServerSync, setHasServerSync] = useState<boolean>(false);
  const [serverLoading, setServerLoading] = useState<boolean>(false);
  const [serverRows, setServerRows] = useState<Array<{ station: PublicStationItem; approxKm: number | null }> | null>(null);
  const fetchSeqRef = useRef<number>(0);

  useEffect(() => {
    setWaRefByStation((prev) => {
      let changed = false;
      const next = { ...prev };
      const allStations = [...stations, ...(serverRows ? serverRows.map((r) => r.station) : [])];
      for (const st of allStations) {
        if (!next[st.id]) {
          next[st.id] = generateEnquiryRefCode();
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [stations, serverRows]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mqMobile = window.matchMedia('(max-width: 767px)');
    const mqDesktop = window.matchMedia('(min-width: 1024px)');
    const syncVp = () => {
      setIsMobileViewport(mqMobile.matches);
      setIsDesktopViewport(mqDesktop.matches);
    };
    syncVp();
    setHydrated(true);
    mqMobile.addEventListener?.('change', syncVp);
    mqDesktop.addEventListener?.('change', syncVp);
    return () => {
      mqMobile.removeEventListener?.('change', syncVp);
      mqDesktop.removeEventListener?.('change', syncVp);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const qUrl = params.get('q') || '';
    const areaUrl = params.get('area') || '';
    const stateUrl = params.get('state') || '';
    const distUrl = params.get('district') || '';
    const vUrl = (params.get('vehicle') || '').toUpperCase();
    const mappedV: StationVehicleFilter =
      vUrl === 'CAR' || vUrl === 'TRUCK' || vUrl === 'BUS' || vUrl === 'BOOKABLE'
        ? (vUrl as StationVehicleFilter)
        : vUrl === 'TRUCK_BUS'
          ? 'TRUCK'
          : initialVehicle;

    if (qUrl || areaUrl || stateUrl || distUrl || vUrl) {
      setSearchQuery(qUrl);
      if (areaUrl) setSelectedArea(areaUrl);
      if (stateUrl) setSelectedState(stateUrl);
      if (distUrl) setSelectedDistrict(distUrl);
      setSelectedVehicle(mappedV);
    }

    fetch('/api/public/config/')
      .then((r) => (r.ok ? r.json() : null))
      .then((json: any) => {
        if (json?.data?.tileConfig) {
          setTileConfig(json.data.tileConfig);
        }
      })
      .catch(() => {});
  }, [initialVehicle]);

  useEffect(() => {
    if (!enableServerPagination || !hasServerSync) return;
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;

    const seq = ++fetchSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setServerLoading(true);
      try {
        const params = new URLSearchParams();
        if (selectedState) params.set('state', selectedState);
        if (selectedDistrict) params.set('district', selectedDistrict);
        if (selectedArea.trim()) params.set('area', selectedArea.trim());
        if (searchQuery.trim()) params.set('q', searchQuery.trim());
        if (selectedArea && CORRIDOR_HUBS[selectedArea]) {
          params.set('hub', selectedArea);
        }
        if (selectedVehicle === 'CAR') params.set('vehicle', 'CAR');
        else if (selectedVehicle === 'TRUCK' || selectedVehicle === 'BUS') params.set('vehicle', 'TRUCK_BUS');
        else if (bookableOnly || selectedVehicle === 'BOOKABLE') params.set('bookableOnly', '1');
        else params.set('vehicle', 'ALL');

        if (gpsCoords) {
          params.set('lat', String(gpsCoords.lat));
          params.set('lng', String(gpsCoords.lng));
          params.set('sort', 'distance');
        } else if (showGpsSort && selectedArea && CORRIDOR_HUBS[selectedArea]) {
          params.set('sort', 'distance');
        }
        params.set('page', '1');
        params.set('limit', String(SERVER_PAGE_SIZE));

        const res = await fetch(`/api/public/search-cng/?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error('Search API error');
        const json = (await res.json()) as any;
        if (seq !== fetchSeqRef.current) return;
        const payload = json?.data ?? json;
        if (!payload || !Array.isArray(payload.stations)) {
          throw new Error('Malformed search response');
        }
        const mapped = payload.stations.map((raw: any) => {
          const item = mapApiStationToPublicItem(raw);
          return {
            station: item,
            approxKm: item.approxDistanceKm ?? null,
          };
        });
        setServerRows(mapped);
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        if (seq === fetchSeqRef.current) setServerRows(null);
      } finally {
        if (seq === fetchSeqRef.current) setServerLoading(false);
      }
    }, 140);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    enableServerPagination,
    hasServerSync,
    searchQuery,
    selectedState,
    selectedDistrict,
    selectedArea,
    selectedVehicle,
    bookableOnly,
    gpsCoords,
    showGpsSort,
    deskPhone,
    deskWhatsapp,
  ]);

  const localFilteredWithDistance = useMemo(() => {
    const matched = filterStationList(
      stations,
      searchQuery,
      selectedState,
      selectedDistrict,
      selectedArea,
      selectedVehicle,
      selectedCorridor
    ).filter((st) => !bookableOnly || st.canBookOnline);

    const refPoint =
      gpsCoords ??
      (showGpsSort && selectedArea && CORRIDOR_HUBS[selectedArea] ? CORRIDOR_HUBS[selectedArea] : null);

    const mapped = matched.map((st) => {
      const approxKm =
        refPoint && st.latitude != null && st.longitude != null
          ? calcApproxDistanceKm(refPoint.lat, refPoint.lng, st.latitude, st.longitude)
          : null;
      return { station: st, approxKm };
    });

    if (refPoint) {
      mapped.sort((a, b) => (a.approxKm ?? 99999) - (b.approxKm ?? 99999));
    }
    const resolveSortTariff = (st: PublicStationItem): number | null => {
      if (st.priceVisibility === 'ON_REQUEST') return null;
      const cls =
        selectedVehicle === 'BUS'
          ? st.pricingSummary.classes.BUS
          : selectedVehicle === 'TRUCK'
            ? st.pricingSummary.classes.TRUCK
            : st.pricingSummary.classes.CAR;
      return cls.exactTotalInr ?? cls.baseInr ?? st.carTariffInr ?? st.carPriceInrMin ?? null;
    };
    if (priceSort === 'low') {
      mapped.sort((a, b) => (resolveSortTariff(a.station) ?? 999999) - (resolveSortTariff(b.station) ?? 999999));
    } else if (priceSort === 'high') {
      mapped.sort((a, b) => (resolveSortTariff(b.station) ?? -1) - (resolveSortTariff(a.station) ?? -1));
    } else if (bookableOnly) {
      mapped.sort((a, b) => Number(b.station.canBookOnline) - Number(a.station.canBookOnline));
    }

    return mapped;
  }, [
    stations,
    searchQuery,
    selectedState,
    selectedDistrict,
    selectedArea,
    selectedCorridor,
    selectedVehicle,
    bookableOnly,
    gpsCoords,
    showGpsSort,
    priceSort,
  ]);

  const usingServerResults = Boolean(enableServerPagination && hasServerSync && serverRows !== null && !selectedCorridor);
  const allRows = usingServerResults && serverRows ? serverRows : localFilteredWithDistance;
  const activeDetailRow = isDesktopViewport && openId ? allRows.find((r) => r.station.id === openId) ?? null : null;

  const closeDetailDrawer = (opts?: { restoreFocus?: boolean }) => {
    const shouldRestore = opts?.restoreFocus !== false;
    setOpenId(null);
    if (shouldRestore && typeof window !== 'undefined') {
      const trigger = lastDetailTriggerRef.current;
      window.setTimeout(() => {
        trigger?.focus();
      }, 0);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('hsr:overlay-change', { detail: { open: Boolean(openId || bookingStation) } }));
  }, [openId, bookingStation]);

  useEffect(() => {
    if (!activeDetailRow || typeof document === 'undefined' || typeof window === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => {
      drawerCloseBtnRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDetailDrawer({ restoreFocus: true });
        return;
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const focusable = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.getClientRects().length > 0);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [activeDetailRow?.station.id]);
  const totalCount = allRows.length;
  const initialLimit = isMobileViewport ? 4 : 6;
  const visibleRows = showAllCards ? allRows : allRows.slice(0, initialLimit);
  const hasMoreCards = !showAllCards && totalCount > initialLimit;

  const applyFilters = (
    nextSearch: string,
    nextState: string,
    nextDist: string,
    nextArea: string,
    nextVehicle: StationVehicleFilter,
    nextCorridor: string = selectedCorridor
  ) => {
    setSearchQuery(nextSearch);
    setSelectedState(nextState);
    setSelectedDistrict(nextDist);
    setSelectedArea(nextArea);
    setSelectedVehicle(nextVehicle);
    setSelectedCorridor(nextCorridor);
    setShowAllCards(false);
    if (enableServerPagination) setHasServerSync(true);
  };

  const handleUseMyLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsNotice(
        hi ? 'लोकेशन बंद है — नीचे राज्य और ज़िला चुनें।' : 'Location off — pick your State & District below.'
      );
      return;
    }
    setGpsStatus('locating');
    setGpsNotice('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: hi ? 'आपकी GPS लोकेशन' : 'your GPS Location',
        });
        setGpsStatus('active');
        setGpsNotice('');
        setShowAllCards(false);
        if (enableServerPagination) setHasServerSync(true);
      },
      () => {
        setGpsStatus('idle');
        setGpsNotice(
          hi ? 'लोकेशन बंद है — नीचे राज्य और ज़िला चुनें।' : 'Location off — pick your State & District below.'
        );
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const trackOutboundClick = (
    stationId: string,
    channel: 'WHATSAPP' | 'CALL' | 'DIRECTIONS' | 'BOOK_NOW',
    refCode: string
  ) => {
    if (typeof window === 'undefined') return;
    try {
      const payload = JSON.stringify({
        refCode,
        stationId,
        channel,
        vehicleFilter: selectedVehicle,
        pagePath: window.location.pathname,
      });
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon('/api/public/track-outbound/', new Blob([payload], { type: 'application/json' }));
      } else {
        fetch('/api/public/track-outbound/', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: payload,
          keepalive: true,
        }).catch(() => {});
      }
    } catch {
      // Non-blocking telemetry
    }
  };

  const handlePriceReportSubmit = async (e: React.SyntheticEvent<HTMLFormElement>, st: PublicStationItem) => {
    e.preventDefault();
    const priceNum = Math.round(Number(priceReportPrice));
    const check = validateCylinderRateRange(priceNum, hi ? 'प्रति सिलेंडर दर' : 'Per-cylinder final amount');
    if (!check.ok) {
      setPriceReportFeedback((prev) => ({
        ...prev,
        [st.id]: hi
          ? 'प्रति सिलेंडर अंतिम शुल्क ₹1,000 से ₹5,000 के बीच दर्ज करें (सामान्य NCR दर: ₹1,500–₹3,500)।'
          : check.error,
      }));
      return;
    }
    if (priceTurnstileActive && !priceTurnstileToken) {
      setPriceReportFeedback((prev) => ({
        ...prev,
        [st.id]: hi
          ? 'कृपया सबमिट करने से पहले मानव सत्यापन (Turnstile) पूरा करें।'
          : 'Please complete the human verification check before submitting.',
      }));
      return;
    }
    try {
      const res = await fetch('/api/public/station-price-report/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          stationId: st.id,
          vehicleClass: priceReportVehicle,
          reportedPriceInr: priceNum,
          includesPlateCert: true,
          reporterNote: priceReportNote,
          ...(priceTurnstileToken ? { turnstileToken: priceTurnstileToken } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error((json as any)?.error?.message || 'Price report could not be submitted');
      setPriceReportFeedback((prev) => ({
        ...prev,
        [st.id]: hi ? 'दर रिपोर्ट समीक्षा के लिए भेज दी गई।' : 'Price report submitted for Admin moderation.',
      }));
      setPriceReportPrice('');
      setPriceReportNote('');
      setPriceReportOpenId(null);
      setPriceTurnstileReset((n) => n + 1);
    } catch (err) {
      setPriceTurnstileReset((n) => n + 1);
      setPriceReportFeedback((prev) => ({
        ...prev,
        [st.id]: err instanceof Error ? err.message : 'Price report could not be submitted',
      }));
    }
  };

  const handleAssistanceSubmit = async (e: React.SyntheticEvent<HTMLFormElement>, st: PublicStationItem) => {
    e.preventDefault();
    if (!assistConsentById[st.id]) {
      setAssistFeedback((prev) => ({
        ...prev,
        [st.id]: {
          ok: false,
          text: hi
            ? 'कृपया आगे बढ़ने से पहले सहमति चेकबॉक्स चुनें।'
            : 'Please tick the consent box before submitting.',
        },
      }));
      return;
    }
    if (assistTurnstileActive && !assistTurnstileToken) {
      setAssistFeedback((prev) => ({
        ...prev,
        [st.id]: {
          ok: false,
          text: hi
            ? 'कृपया आगे बढ़ने से पहले मानव सत्यापन (Turnstile) पूरा करें।'
            : 'Please complete the human verification check before submitting.',
        },
      }));
      return;
    }
    setAssistSubmitting(true);
    try {
      const areaTown = `${st.name} (${st.cityOrHub}, ${st.district})`;
      const res = await fetch('/api/public/station-demand/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          areaTown,
          stationId: st.id,
          source: 'WEB_CALLBACK',
          sourcePath: typeof window !== 'undefined' ? window.location.pathname : '/',
          vehicleType: assistVehicle,
          whatsappMobile: assistPhone.trim(),
          consentGiven: true,
          locale: hi ? 'hi' : 'en',
          ...(assistTurnstileToken ? { turnstileToken: assistTurnstileToken } : {}),
        }),
      });
      const json = (await res.json()) as any;
      setAssistTurnstileReset((n) => n + 1);
      if (!res.ok) {
        setAssistFeedback((prev) => ({
          ...prev,
          [st.id]: {
            ok: false,
            text: json?.error?.message || (hi ? 'कृपया 10 अंकों का मान्य WhatsApp नंबर दर्ज करें।' : 'Please enter a valid 10-digit WhatsApp number.'),
          },
        }));
      } else {
        setAssistFeedback((prev) => ({
          ...prev,
          [st.id]: {
            ok: true,
            text: json?.data?.message || (hi ? 'अनुरोध दर्ज हो गया! HSR टीम जल्द संपर्क करेगी।' : 'Request recorded! HSR will coordinate on WhatsApp.'),
          },
        }));
        setAssistPhone('');
        setAssistConsentById((prev) => ({ ...prev, [st.id]: false }));
      }
    } catch {
      setAssistFeedback((prev) => ({
        ...prev,
        [st.id]: { ok: false, text: hi ? 'नेटवर्क त्रुटि। पुनः प्रयास करें।' : 'Network error. Please try again.' },
      }));
    } finally {
      setAssistSubmitting(false);
    }
  };

  const activeCorridorObj = HIGHWAY_CORRIDORS.find((c) => c.id === selectedCorridor);
  const hasActiveFilter = Boolean(
    searchQuery.trim() || selectedState || selectedDistrict || selectedArea || selectedCorridor || selectedVehicle !== 'ALL' || bookableOnly
  );
  const waDeskDigits = deskWhatsapp ? deskWhatsapp.replace(/\D/g, '') : '919910055355';
  const helplinePhone = deskPhone || '+919910055355';
  const deskPhoneDigits = helplinePhone.replace(/\D/g, '');
  const contextFilterParams = new URLSearchParams();
  if (selectedVehicle === 'CAR' || selectedVehicle === 'TRUCK' || selectedVehicle === 'BUS') {
    contextFilterParams.set('vehicle', selectedVehicle);
  }
  if (selectedCylinders > 1) contextFilterParams.set('cylinders', String(selectedCylinders));
  const contextTown = selectedArea || selectedDistrict;
  if (contextTown) contextFilterParams.set('town', contextTown);
  const pricingContextQs = contextFilterParams.toString();
  const bookContextParams = new URLSearchParams(contextFilterParams);
  if (hi) bookContextParams.set('lang', 'hi');
  const bookContextQs = bookContextParams.toString();
  const extraSsrRows = showAllCards ? [] : allRows.slice(initialLimit);

  const buildStationDisplayMeta = (st: PublicStationItem, approxKm: number | null) => {
    const stationWaDigits = (st.whatsappPhone || '').replace(/\D/g, '');
    const hasOwnStationWa =
      stationWaDigits.length >= 10 &&
      stationWaDigits !== waDeskDigits &&
      stationWaDigits !== '919910055355' &&
      stationWaDigits !== '9910055355';
    const waDigits = hasOwnStationWa ? stationWaDigits : waDeskDigits;
    const waLabel = hasOwnStationWa
      ? hi
        ? 'WhatsApp स्टेशन'
        : 'WhatsApp Station'
      : hi
        ? 'WhatsApp HSR डेस्क'
        : 'WhatsApp HSR Desk';

    const stationPhone = (st.contactPhone || '').trim();
    const stationPhoneDigits = stationPhone.replace(/\D/g, '');
    const hasOwnStationPhone =
      stationPhoneDigits.length >= 10 &&
      stationPhoneDigits !== deskPhoneDigits &&
      stationPhoneDigits !== '919910055355' &&
      stationPhoneDigits !== '9910055355';
    const callLabel = hi ? 'कॉल स्टेशन' : 'Call Station';
    const hasVerifiedGps = st.latitude != null && st.longitude != null && approxKm !== null;
    const fullStationHref = hi ? `/stations/${st.id}/?lang=hi` : `/stations/${st.id}/`;
    const vehicleTag =
      st.supportsCars && st.supportsHeavyTrucks
        ? hi
          ? 'कार + भारी ट्रक / बस'
          : 'Cars + Heavy Trucks / Buses'
        : st.supportsHeavyTrucks
          ? hi
            ? 'भारी ट्रक / बस'
            : 'Heavy Trucks / Buses'
          : hi
            ? 'कार / ऑटो'
            : 'Cars / Auto';

    const trustState: 'green' | 'amber' | 'red' =
      st.pesoLicense && st.pesoValid
        ? 'green'
        : st.verificationBadge === 'AUDIT_ALERT_UNLISTED_SEP2026' || !st.pesoLicense
          ? 'red'
          : 'amber';
    const trustLabel =
      trustState === 'green'
        ? '✓ PESO Approved'
        : trustState === 'amber'
          ? hi
            ? 'नवीनीकरण जांचें'
            : 'Check Renewal'
          : hi
            ? 'लाइसेंस सत्यापित करें'
            : 'Verify Licence';

    const summary =
      st.pricingSummary ||
      resolveStationPricingSummary(
        {
          priceVisibility: st.priceVisibility,
          priceDisplayMode: st.priceDisplayMode,
          carBaseInr: st.carBaseInr,
          carGstMode: st.carGstMode,
          carExactTotalInr: st.carExactTotalInr,
          truckBaseInr: st.truckBaseInr,
          truckGstMode: st.truckGstMode,
          truckExactTotalInr: st.truckExactTotalInr,
          busBaseInr: st.busBaseInr,
          busGstMode: st.busGstMode,
          busExactTotalInr: st.busExactTotalInr,
          legacyCarTariffInr: st.carTariffInr,
          legacyTruckTariffInr: st.truckTariffPerCylInr,
          legacyPricingDisplayMode: st.pricingDisplayMode,
        },
        hi
      );

    const activeClassPrice =
      selectedVehicle === 'BUS'
        ? summary.classes.BUS
        : selectedVehicle === 'TRUCK'
          ? summary.classes.TRUCK
          : summary.classes.CAR;

    const hasVerifiedReport = Boolean(st.approvedPriceReport && summary.priceVisibility !== 'CONFIRMED');
    const showPrimaryPriceChip = hasVerifiedReport || summary.priceVisibility !== 'ON_REQUEST';
    const priceDisplay = hasVerifiedReport
      ? `₹${st.approvedPriceReport!.reportedPriceInr}/cyl`
      : activeClassPrice.primaryLabel;
    const badgeLabel = hasVerifiedReport
      ? hi
        ? 'सत्यापित रिपोर्ट'
        : 'Verified Report'
      : hi
        ? summary.badge.labelHi
        : summary.badge.label;
    const showRatingOnCard = Boolean(st.reviewCount >= 3 && st.avgRating != null);

    const areaDistrictLabel = formatAreaDistrictLabel(st.cityOrHub, st.district, st.state);
    const waRefCode = hydrated && waRefByStation[st.id] ? waRefByStation[st.id] : SSR_WA_REF_FALLBACK;
    const directionsUrl =
      st.directionsUrl ||
      (st.latitude != null && st.longitude != null
        ? `https://www.google.com/maps/dir/?api=1&destination=${st.latitude},${st.longitude}`
        : null);

    const prefilledWaText = st.canBookOnline
      ? `Hi, I would like to book CNG hydrotesting at ${st.name} (${areaDistrictLabel}${st.pesoLicense ? `, Form GCT ${st.pesoLicense}` : ''}) for my ${selectedCylinders >= 4 || selectedVehicle === 'TRUCK' || selectedVehicle === 'BUS' ? 'Truck/Bus' : 'Car/Auto'}.\n— Ref: ${waRefCode}\nHSR CNG Testing Network`
      : buildStationWhatsAppEnquiryMessage({
          stationName: st.name,
          townOrArea: areaDistrictLabel,
          pesoLicenseNo: st.pesoLicense,
          vehicleLabel: selectedVehicle === 'BUS' ? 'Bus' : selectedVehicle === 'TRUCK' ? 'Truck' : 'Car/Auto',
          refCode: waRefCode,
          hindi: hi,
        });
    const cleanAddress = formatDeduplicatedAddress(st.addressLine, st.district, st.state, st.pincode);

    return {
      waDigits,
      waLabel,
      hasOwnStationWa,
      stationPhone,
      hasOwnStationPhone,
      callLabel,
      hasVerifiedGps,
      fullStationHref,
      vehicleTag,
      trustState,
      trustLabel,
      summary,
      activeClassPrice,
      showPrimaryPriceChip,
      priceDisplay,
      badgeLabel,
      showRatingOnCard,
      areaDistrictLabel,
      waRefCode,
      directionsUrl,
      prefilledWaText,
      cleanAddress,
    };
  };

  const renderStationDetailsContent = (
    st: PublicStationItem,
    meta: ReturnType<typeof buildStationDisplayMeta>,
    inDrawer: boolean
  ) => {
    const isAssistOpen = assistOpenId === st.id;
    const feedback = assistFeedback[st.id];

    return (
      <>
        <p className="hsr-address-line">
          <strong>{st.legalEntityName || st.name}</strong> &bull; {meta.cleanAddress}
          {st.gstin || st.msmeUdyamNo ? (
            <> &bull; <span className="hsr-mono">{st.gstin || st.msmeUdyamNo}</span></>
          ) : null}
        </p>

        {st.highwayLandmark && (
          <p className="hsr-detail-line">
            <strong>{hi ? 'हाईवे लैंडमार्क:' : 'Highway Access:'}</strong> {st.highwayLandmark}
          </p>
        )}

        {st.officePlantSeparated && (
          <p className="hsr-office-warning">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              {hi
                ? `कार्यालय और प्लांट अलग हो सकते हैं${st.registeredOrBookingOffice ? ` (${st.registeredOrBookingOffice})` : ''} — जाने से पहले पुष्टि करें।`
                : `Booking office and physical testing plant may be separated${st.registeredOrBookingOffice ? ` (${st.registeredOrBookingOffice})` : ''}. Verify address before travel.`}
            </span>
          </p>
        )}

        {st.operationalAlert && (
          <p className="hsr-operational-alert">{st.operationalAlert}</p>
        )}

        <div className="hsr-drawer-price-card">
          <div className="hsr-drawer-price-head">
            <strong>{hi ? 'गाड़ी के अनुसार हाइड्रोटेस्टिंग रेट (GST विवरण)' : 'Class Pricing & GST Breakdown'}</strong>
            <span
              className="hsr-confidence-badge"
              style={{
                backgroundColor: meta.summary.badge.bgColor,
                color: meta.summary.badge.textColor,
                borderColor: meta.summary.badge.borderColor,
              }}
            >
              {hi ? meta.summary.badge.labelHi : meta.summary.badge.label}
            </span>
          </div>
          <table className="hsr-drawer-price-table">
            <thead>
              <tr>
                <th>{hi ? 'गाड़ी' : 'Class'}</th>
                <th>{hi ? 'GST सहित दर' : 'Per Cylinder'}</th>
                <th>{hi ? 'विवरण' : 'GST Info'}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Car / Auto</strong></td>
                <td><strong>{meta.summary.classes.CAR.primaryLabel}</strong></td>
                <td>{meta.summary.classes.CAR.noteLabel}</td>
              </tr>
              <tr>
                <td><strong>Truck</strong></td>
                <td><strong>{meta.summary.classes.TRUCK.primaryLabel}</strong></td>
                <td>{meta.summary.classes.TRUCK.noteLabel}</td>
              </tr>
              <tr>
                <td><strong>Bus</strong></td>
                <td><strong>{meta.summary.classes.BUS.primaryLabel}</strong></td>
                <td>{meta.summary.classes.BUS.noteLabel}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="hsr-decision-grid">
          <div className="hsr-meta-box">
            <span className="hsr-meta-label">PESO Form GCT</span>
            <span className={`hsr-meta-val hsr-mono ${st.pesoValid ? 'hsr-verified' : 'hsr-pending'}`}>
              <ShieldCheck size={14} aria-hidden="true" />
              {st.pesoLicense || (hi ? 'सत्यापन लंबित' : 'Verification Pending')}
            </span>
            <span className="hsr-meta-sub">
              {st.pesoValidUntil ? `${hi ? 'वैध:' : 'Valid until'} ${st.pesoValidUntil}` : hi ? 'वैधता लंबित' : 'Validity pending'}
            </span>
          </div>

          <div className="hsr-meta-box">
            <span className="hsr-meta-label">{hi ? 'समय व कार्य दिवस' : 'Turnaround & Hours'}</span>
            <span className="hsr-meta-val">
              <Clock size={14} aria-hidden="true" />
              {st.turnaroundTimeNote || (hi ? 'स्टेशन पुष्टि करेगा' : 'Confirmed by station')}
            </span>
            {st.operatingHoursNotes && <span className="hsr-meta-sub">{st.operatingHoursNotes}</span>}
          </div>
        </div>

        {inDrawer && (
          <div className="hsr-drawer-primary-ctas">
            {st.canBookOnline && (
              enableInPageBooking ? (
                <button
                  type="button"
                  className="hsr-btn-book"
                  onClick={() => {
                    closeDetailDrawer({ restoreFocus: false });
                    setBookingStation(st);
                  }}
                >
                  {hi ? 'Slot Book करें' : 'Book Slot'}
                </button>
              ) : (
                <a href={`/book/${st.id}/${bookContextQs ? `?${bookContextQs}` : ''}`} className="hsr-btn-book">
                  {hi ? 'Slot Book करें' : 'Book Slot'}
                </a>
              )
            )}
            {meta.waDigits && (
              <a
                href={`https://wa.me/${meta.waDigits}?text=${encodeURIComponent(meta.prefilledWaText)}`}
                target="_blank"
                rel="noreferrer"
                className="hsr-btn-action"
                onClick={() => {
                  const ref = meta.waRefCode;
                  setWaRefByStation((prev) => ({ ...prev, [st.id]: generateEnquiryRefCode() }));
                  trackOutboundClick(st.id, 'WHATSAPP', ref);
                }}
              >
                <MessageCircle size={14} aria-hidden="true" />
                <span>{meta.waLabel}</span>
              </a>
            )}
            {meta.hasOwnStationPhone && (
              <a
                href={`tel:${meta.stationPhone}`}
                className="hsr-btn-action"
                onClick={() => trackOutboundClick(st.id, 'CALL', meta.waRefCode)}
              >
                <Phone size={14} aria-hidden="true" />
                <span>{meta.callLabel}</span>
              </a>
            )}
            {meta.directionsUrl && (
              <a
                href={meta.directionsUrl}
                target="_blank"
                rel="noreferrer"
                className="hsr-btn-action"
                onClick={() => trackOutboundClick(st.id, 'DIRECTIONS', meta.waRefCode)}
              >
                <MapPin size={14} aria-hidden="true" />
                <span>{hi ? 'रास्ता (Maps)' : 'Directions'}</span>
              </a>
            )}
          </div>
        )}

        <div className="hsr-drawer-actions">
          <button
            type="button"
            className="hsr-btn-secondary"
            onClick={() => setPriceReportOpenId((prev) => (prev === st.id ? null : st.id))}
          >
            {hi ? 'दर रिपोर्ट / अपडेट करें' : 'Report / Update Price'}
          </button>

          {!st.canBookOnline && (
            <button
              type="button"
              className="hsr-btn-secondary"
              onClick={() => setAssistOpenId((prev) => (prev === st.id ? null : st.id))}
            >
              {hi ? 'HSR सहायता लें' : 'Ask HSR Desk'}
            </button>
          )}

          <a href={meta.fullStationHref} className="hsr-full-link">
            {hi ? 'पूरा स्टेशन पेज →' : 'Full Station Page →'}
          </a>
        </div>

        {priceReportOpenId === st.id && (
          <form className="hsr-price-report-form" onSubmit={(e) => handlePriceReportSubmit(e, st)}>
            <label className="hsr-price-report-label" style={{ gridColumn: '1 / -1', fontSize: '0.78rem', fontWeight: 700 }}>
              {hi
                ? 'प्रति सिलेंडर अंतिम भुगतान की गई राशि (GST सहित) ₹ में (₹1,000–₹5,000)'
                : 'Final amount paid per cylinder (with GST) in ₹'}
            </label>
            <select
              aria-label={hi ? 'वाहन श्रेणी' : 'Vehicle class'}
              value={priceReportVehicle}
              onChange={(e) => setPriceReportVehicle(e.target.value)}
            >
              <option value="CAR">Car / Auto</option>
              <option value="TRUCK">Truck</option>
              <option value="BUS">Bus</option>
            </select>
            <input
              type="number"
              min={1000}
              max={5000}
              required
              placeholder={hi ? '₹1,000–₹5,000' : '₹1,000–₹5,000'}
              value={priceReportPrice}
              onChange={(e) => setPriceReportPrice(e.target.value)}
            />
            <input
              type="text"
              maxLength={240}
              placeholder={hi ? 'नोट (वैकल्पिक)' : 'Note (optional)'}
              value={priceReportNote}
              onChange={(e) => setPriceReportNote(e.target.value)}
            />
            <div style={{ gridColumn: '1 / -1' }}>
              <TurnstileWidget
                siteKey={turnstileSiteKey}
                action="price_report"
                onTokenChange={setPriceTurnstileToken}
                onActiveChange={setPriceTurnstileActive}
                resetSignal={priceTurnstileReset}
              />
            </div>
            <button type="submit" className="hsr-btn-dark">
              {hi ? 'रिपोर्ट भेजें' : 'Submit Report'}
            </button>
          </form>
        )}
        {priceReportFeedback[st.id] && (
          <p className="hsr-assist-msg is-ok" role="status">{priceReportFeedback[st.id]}</p>
        )}

        {isAssistOpen && (
          <form className="hsr-assist-form" onSubmit={(e) => handleAssistanceSubmit(e, st)}>
            <select
              aria-label={hi ? 'वाहन प्रकार' : 'Vehicle type'}
              value={assistVehicle}
              onChange={(e) => setAssistVehicle(e.target.value as 'CAR' | 'TRUCK_BUS')}
            >
              <option value="CAR">{hi ? 'कार / टैक्सी' : 'Car / Taxi'}</option>
              <option value="TRUCK_BUS">{hi ? 'ट्रक / बस' : 'Truck / Bus'}</option>
            </select>
            <input
              type="tel"
              required
              inputMode="tel"
              placeholder={hi ? '10 अंकों का WhatsApp नंबर' : '10-digit WhatsApp number'}
              value={assistPhone}
              onChange={(e) => setAssistPhone(e.target.value)}
            />
            <label className="hsr-dpdp-consent">
              <input
                type="checkbox"
                required
                checked={Boolean(assistConsentById[st.id])}
                onChange={(e) =>
                  setAssistConsentById((prev) => ({
                    ...prev,
                    [st.id]: e.target.checked,
                  }))
                }
              />
              <span>
                {hi
                  ? 'मैं सहमत हूँ कि मेरा नंबर केवल HSR CNG Network द्वारा स्टेशन उपलब्धता पर कॉल/WhatsApp करने हेतु उपयोग होगा (हटाने हेतु: contact@hsrcng.app)।'
                  : 'I consent to HSR CNG Network using my mobile only to call/WhatsApp back with station availability (withdraw/erase via contact@hsrcng.app).'}
              </span>
            </label>
            <div style={{ gridColumn: '1 / -1' }}>
              <TurnstileWidget
                siteKey={turnstileSiteKey}
                action="station_demand"
                onTokenChange={setAssistTurnstileToken}
                onActiveChange={setAssistTurnstileActive}
                resetSignal={assistTurnstileReset}
              />
            </div>
            <button type="submit" disabled={assistSubmitting} className="hsr-btn-dark">
              {assistSubmitting ? '...' : hi ? 'सहायता भेजें' : 'Send'}
            </button>
          </form>
        )}
        {feedback && (
          <p className={`hsr-assist-msg ${feedback.ok ? 'is-ok' : 'is-err'}`} role="status">
            {feedback.text}
          </p>
        )}
      </>
    );
  };

  const activeDetailMeta = activeDetailRow
    ? buildStationDisplayMeta(activeDetailRow.station, activeDetailRow.approxKm)
    : null;

  return (
    <div className="hsr-finder-wrap" data-hydrated={hydrated ? 'true' : 'false'}>
      {bookingStation && (
        <BookingBottomSheet
          station={bookingStation}
          locale={locale}
          initialVehicleClass={selectedVehicle === 'TRUCK' || selectedVehicle === 'BUS' || selectedCylinders >= 4 ? 'TRUCK_BUS' : 'CAR'}
          initialCylinders={selectedCylinders}
          onClose={() => setBookingStation(null)}
        />
      )}

      {activeDetailRow && activeDetailMeta && (
        <div className="hsr-detail-backdrop" onClick={() => closeDetailDrawer({ restoreFocus: true })}>
          <div
            ref={drawerRef}
            id="hsr-station-detail-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hsr-drawer-title"
            className="hsr-detail-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="hsr-detail-drawer-head">
              <div className="hsr-detail-drawer-head-main">
                <div className="hsr-card-row1">
                  <span className={`hsr-trust-badge is-${activeDetailMeta.trustState}`}>{activeDetailMeta.trustLabel}</span>
                  {activeDetailRow.station.canBookOnline && (
                    <span className="hsr-partner-pill">Partner · Online Booking</span>
                  )}
                  {activeDetailRow.station.isSponsored && <span className="sp-badge">Sponsored</span>}
                </div>
                <h2 id="hsr-drawer-title" className="hsr-drawer-title">
                  {activeDetailRow.station.name}
                </h2>
                <p className="hsr-drawer-sub">
                  {activeDetailRow.station.cityOrHub || activeDetailRow.station.district}
                  {activeDetailMeta.hasVerifiedGps ? ` · ${activeDetailRow.approxKm} km` : ''}
                  {' · '}
                  <strong className="hsr-mono">
                    {activeDetailMeta.showPrimaryPriceChip ? activeDetailMeta.priceDisplay : activeDetailMeta.badgeLabel}
                  </strong>
                  {' · '}
                  {activeDetailMeta.vehicleTag}
                </p>
              </div>
              <button
                ref={drawerCloseBtnRef}
                type="button"
                className="hsr-drawer-close"
                aria-label={hi ? 'स्टेशन विवरण बंद करें' : 'Close station details'}
                onClick={() => closeDetailDrawer({ restoreFocus: true })}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </header>

            <div className="hsr-detail-drawer-body">
              {renderStationDetailsContent(activeDetailRow.station, activeDetailMeta, true)}
            </div>
          </div>
        </div>
      )}

      {/* TOP ACTION BAR: GPS + SEARCH (OPTIONAL) + MORE FILTERS TOGGLE */}
      <div className="hsr-top-action-bar">
        <button
          type="button"
          id={enableFilterIds ? 'hsr-gps-btn' : undefined}
          className={`hsr-gps-primary-btn ${gpsStatus === 'active' ? 'is-active' : ''}`}
          onClick={handleUseMyLocation}
        >
          <Navigation size={15} aria-hidden="true" />
          <span>
            {gpsStatus === 'locating'
              ? hi
                ? 'GPS खोज रहे हैं...'
                : 'Locating GPS...'
              : hi
                ? 'पास का Approved प्लांट खोजें (GPS)'
                : 'Find Nearest Approved Plant (GPS)'}
          </span>
        </button>

        {showSearch && (
          <div className="hsr-search-inline">
            <Search size={15} aria-hidden="true" className="hsr-search-icon" />
            <input
              id={enableFilterIds ? 'hsr-search-input' : undefined}
              type="search"
              className="hsr-search-input"
              value={searchQuery}
              placeholder={hi ? 'स्टेशन नाम, शहर या Form GCT...' : 'Station name, town, or Form GCT...'}
              onChange={(e) => applyFilters(e.target.value, selectedState, selectedDistrict, selectedArea, selectedVehicle)}
            />
          </div>
        )}

        <button
          type="button"
          id="hsr-more-filters-btn"
          className={`hsr-more-filters-btn ${moreFiltersOpen ? 'is-open' : ''}`}
          aria-expanded={moreFiltersOpen}
          aria-controls="hsr-more-filters-panel"
          onClick={() => setMoreFiltersOpen((v) => !v)}
        >
          <SlidersHorizontal size={15} aria-hidden="true" />
          <span>{hi ? 'और फ़िल्टर व हाईवे रूट ▾' : 'More Filters & Highway Routes ▾'}</span>
        </button>
      </div>

      {gpsNotice && (
        <p className="hsr-gps-inline-notice" role="status">
          {gpsNotice}
        </p>
      )}

      {/* 3 CLEAN VISIBLE CONTROLS DIRECTLY BELOW GPS: STATE -> DISTRICT -> VEHICLE TOGGLE */}
      <div className="hsr-rural-controls-bar" role="group" aria-label={hi ? 'राज्य, ज़िला और वाहन फ़िल्टर' : 'Location and vehicle filters'}>
        <label className="hsr-rural-control" htmlFor={enableFilterIds ? 'hsr-state-select' : undefined}>
          <span className="hsr-rural-label">{hi ? 'राज्य (State)' : 'State'}</span>
          <select
            id={enableFilterIds ? 'hsr-state-select' : undefined}
            className="hsr-select"
            value={selectedState}
            onChange={(e) => applyFilters(searchQuery, e.target.value, '', '', selectedVehicle, '')}
          >
            <option value="">{hi ? 'सभी NCR' : 'All NCR'}</option>
            {availableStates.map((stName) => (
              <option key={stName} value={stName}>{stName}</option>
            ))}
          </select>
        </label>

        <label className="hsr-rural-control" htmlFor={enableFilterIds ? 'hsr-district-select' : undefined}>
          <span className="hsr-rural-label">{hi ? 'ज़िला / शहर (District)' : 'District / Town'}</span>
          <select
            id={enableFilterIds ? 'hsr-district-select' : undefined}
            className="hsr-select"
            value={selectedDistrict}
            onChange={(e) => applyFilters(searchQuery, selectedState, e.target.value, '', selectedVehicle, '')}
          >
            <option value="">{hi ? 'सभी शहर / ज़िले' : 'All Districts / Towns'}</option>
            {availableDistrictOptions.map((dist) => (
              <option key={dist} value={dist}>{dist}</option>
            ))}
          </select>
        </label>

        <div className="hsr-rural-control hsr-rural-vehicle-box">
          <span className="hsr-rural-label">{hi ? 'वाहन (Vehicle Class)' : 'Vehicle'}</span>
          <div className="hsr-vehicle-toggle" role="group" aria-label={hi ? 'वाहन प्रकार चुनें' : 'Select vehicle type'}>
            <button
              type="button"
              className={`hsr-veh-pill ${selectedVehicle === 'ALL' ? 'is-active' : ''}`}
              aria-pressed={selectedVehicle === 'ALL'}
              onClick={() => applyFilters(searchQuery, selectedState, selectedDistrict, selectedArea, 'ALL', selectedCorridor)}
            >
              {hi ? 'सभी' : 'All'}
            </button>
            <button
              type="button"
              className={`hsr-veh-pill ${selectedVehicle === 'CAR' ? 'is-active' : ''}`}
              aria-pressed={selectedVehicle === 'CAR'}
              onClick={() => applyFilters(searchQuery, selectedState, selectedDistrict, selectedArea, 'CAR', selectedCorridor)}
            >
              {hi ? 'कार / ऑटो' : 'Car'}
            </button>
            <button
              type="button"
              className={`hsr-veh-pill ${selectedVehicle === 'TRUCK' ? 'is-active' : ''}`}
              aria-pressed={selectedVehicle === 'TRUCK'}
              onClick={() => applyFilters(searchQuery, selectedState, selectedDistrict, selectedArea, 'TRUCK', selectedCorridor)}
            >
              {hi ? 'ट्रक' : 'Truck'}
            </button>
            <button
              type="button"
              className={`hsr-veh-pill ${selectedVehicle === 'BUS' ? 'is-active' : ''}`}
              aria-pressed={selectedVehicle === 'BUS'}
              onClick={() => applyFilters(searchQuery, selectedState, selectedDistrict, selectedArea, 'BUS', selectedCorridor)}
            >
              {hi ? 'बस' : 'Bus'}
            </button>
          </div>
        </div>
      </div>

      {/* COLLAPSED MORE FILTERS & HIGHWAY ROUTES PANEL */}
      <div id="hsr-more-filters-panel" className="hsr-more-filters-panel" hidden={!moreFiltersOpen}>
        <div className="hsr-corridor-block">
          <label className="hsr-filter-label" htmlFor="hsr-corridor-select">
            <MapPin size={13} aria-hidden="true" />
            {hi ? 'हाईवे रूट (Highway Corridor)' : 'Highway Corridor Selector'}
          </label>
          <div className="hsr-corridor-pills">
            <button
              type="button"
              className={`hsr-corridor-chip ${!selectedCorridor ? 'is-active' : ''}`}
              onClick={() => applyFilters(searchQuery, selectedState, selectedDistrict, selectedArea, selectedVehicle, '')}
            >
              {hi ? 'सभी रूट' : 'All Routes'}
            </button>
            {HIGHWAY_CORRIDORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`hsr-corridor-chip ${selectedCorridor === c.id ? 'is-active' : ''}`}
                onClick={() => applyFilters(searchQuery, '', '', '', selectedVehicle, c.id)}
              >
                {hi ? c.labelHi : c.labelEn}
              </button>
            ))}
          </div>
          {activeCorridorObj && (
            <div className="hsr-corridor-stops" aria-label={hi ? 'रूट स्टॉप' : 'Corridor stops'}>
              {activeCorridorObj.stops.map((stop) => {
                const stopLower = stop.toLowerCase();
                const stopActive = selectedArea === stopLower;
                return (
                  <button
                    key={stop}
                    type="button"
                    className={`hsr-stop-btn ${stopActive ? 'is-active' : ''}`}
                    onClick={() => applyFilters(searchQuery, '', '', stopActive ? '' : stopLower, selectedVehicle, selectedCorridor)}
                  >
                    {stop}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="hsr-advanced-grid">
          <div className="hsr-filter-group">
            <span className="hsr-filter-label">
              <Truck size={13} aria-hidden="true" />
              {hi ? 'सिलेंडर संख्या (1–6)' : 'Cylinders (1–6)'}
            </span>
            <div className="hsr-cyl-row" role="group" aria-label={hi ? 'सिलेंडर संख्या' : 'Cylinder count'}>
              {[1, 2, 3, 4, 5, 6].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  className={`hsr-cyl-btn ${selectedCylinders === cnt ? 'is-active' : ''}`}
                  onClick={() => {
                    setSelectedCylinders(cnt);
                    const nextV: StationVehicleFilter = cnt >= 4 ? 'TRUCK' : 'ALL';
                    applyFilters(searchQuery, selectedState, selectedDistrict, selectedArea, nextV);
                  }}
                >
                  {cnt}
                </button>
              ))}
              <a href={locale === 'hi' ? '/hi/#fleets' : '/#fleets'} className="hsr-fleet-helper-link">
                {hi ? '7–12? फ्लीट डेस्क' : '7–12? Fleet / Phone'}
              </a>
            </div>
            <select
              id="hsr-vehicle-select"
              aria-label={hi ? 'वाहन श्रेणी' : 'Vehicle class'}
              className="hsr-select"
              value={selectedVehicle}
              onChange={(e) => applyFilters(searchQuery, selectedState, selectedDistrict, selectedArea, e.target.value as StationVehicleFilter)}
            >
              <option value="ALL">{hi ? 'सभी वाहन (कार / ट्रक / बस)' : 'All Vehicles (Cars, Trucks, Buses)'}</option>
              <option value="CAR">{hi ? 'कार / ऑटो / वैन (1–3 सिलेंडर)' : 'Car / Auto / Van (1–3 Cyl)'}</option>
              <option value="TRUCK">{hi ? 'भारी ट्रक (4+ सिलेंडर)' : 'Heavy Truck (4+ Cyl)'}</option>
              <option value="BUS">{hi ? 'CNG बस (4+ सिलेंडर)' : 'CNG Bus (4+ Cyl)'}</option>
            </select>
          </div>

          <div className="hsr-filter-group">
            <label htmlFor="hsr-price-sort" className="hsr-filter-label">
              <Filter size={13} aria-hidden="true" />
              {hi ? 'रेट क्रम (Price Sort)' : 'Sort Stations'}
            </label>
            <select
              id="hsr-price-sort"
              className="hsr-select"
              value={priceSort}
              onChange={(e) => setPriceSort(e.target.value as typeof priceSort)}
            >
              <option value="recommended">{hi ? 'अनुशंसित' : 'Recommended'}</option>
              <option value="low">{hi ? 'दर: कम → ज़्यादा' : 'Price: Low → High'}</option>
              <option value="high">{hi ? 'दर: ज़्यादा → कम' : 'Price: High → Low'}</option>
            </select>
          </div>
        </div>
      </div>

      {/* STATUS COUNTER + SINGLE BOOKABLE TOGGLE */}
      <div className="hsr-filter-status">
        <span className="hsr-match-count">
          <Filter size={13} aria-hidden="true" />
          {hi ? (
            <>
              <strong>{totalCount}</strong> PESO-सूचीबद्ध केंद्र दिखाए जा रहे हैं
            </>
          ) : (
            <>
              Showing <strong>{totalCount}</strong> PESO-listed {totalCount === 1 ? 'station' : 'stations'}
            </>
          )}
          {gpsCoords ? ` · ${hi ? 'क्रम:' : 'Sorted near'} ${gpsCoords.label}` : ''}
          {serverLoading ? ` · ${hi ? 'अपडेट हो रहा है...' : 'Updating...'}` : ''}
        </span>

        <div className="hsr-status-actions">
          <label className="hsr-bookable-toggle">
            <input
              type="checkbox"
              checked={bookableOnly}
              onChange={(e) => setBookableOnly(e.target.checked)}
            />
            <span>{hi ? 'केवल Online Booking' : 'Online Bookable Only'}</span>
          </label>

          {hasActiveFilter && (
            <button
              type="button"
              className="hsr-reset-btn"
              onClick={() => {
                setBookableOnly(false);
                setPriceSort('recommended');
                setSelectedCylinders(1);
                applyFilters('', '', '', '', 'ALL', '');
              }}
            >
              <RotateCcw size={12} aria-hidden="true" />
              {hi ? 'फ़िल्टर साफ़ करें' : 'Reset'}
            </button>
          )}
        </div>
      </div>

      {/* EMPTY STATE OR RESPONSIVE PROGRESSIVE GRID */}
      {totalCount === 0 ? (
        <div className="hsr-empty-box">
          <h3>{hi ? 'यहाँ अभी कोई स्टेशन सूचीबद्ध नहीं है' : 'No stations listed here yet — Call HSR or Suggest a Station'}</h3>
          <p>
            {hi
              ? 'इस शहर या रूट पर अभी कोई सक्रिय PESO केंद्र नहीं जुड़ा है। सहायता के लिए HSR को कॉल करें या नया केंद्र सुझाएँ।'
              : 'No listed PESO centre matched this route or filter yet. Call HSR for guidance or suggest a station in your town.'}
          </p>
          <div className="hsr-empty-actions">
            <a href={`tel:${helplinePhone}`} className="hsr-btn-secondary">
              <Phone size={15} aria-hidden="true" />
              {hi ? `कॉल HSR (${helplinePhone})` : `Call HSR (${helplinePhone})`}
            </a>
            <a
              href={`https://wa.me/${waDeskDigits}?text=${encodeURIComponent(
                hi
                  ? `नमस्ते HSR, मुझे ${selectedArea || activeCorridorObj?.labelEn || 'अपने क्षेत्र'} में CNG Hydro Testing Centre की जानकारी चाहिए।`
                  : `Hi HSR, please suggest a CNG hydrotesting station near ${selectedArea || activeCorridorObj?.labelEn || 'my town'}.`
              )}`}
              target="_blank"
              rel="noreferrer"
              className="hsr-btn-primary"
            >
              <MessageCircle size={15} aria-hidden="true" />
              {hi ? 'स्टेशन सुझाएँ (WhatsApp)' : 'Suggest a Station'}
            </a>
            {hasActiveFilter && (
              <button
                type="button"
                className="hsr-btn-secondary"
                onClick={() => applyFilters('', '', '', '', 'ALL', '')}
              >
                {hi ? 'सभी NCR केंद्र देखें' : 'Show All NCR Stations'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="hsr-station-list hsr-stations-grid" role="region" aria-live="polite">
            {visibleRows.map(({ station: st, approxKm }) => {
              const isOpen = openId === st.id;
              const isInlineOpen = isOpen && !isDesktopViewport;
              const meta = buildStationDisplayMeta(st, approxKm);

              return (
                <article
                  key={st.id}
                  className={`st-card hsr-station-card ${isInlineOpen ? 'is-expanded' : ''}`}
                  data-station-id={st.id}
                >
                  {/* COMPACT 4-LINE CLOSED CARD */}
                  <div className="hsr-card-closed">
                    {/* Line 1: PESO Badge + Area, District (+ GPS km) + Partner Pill */}
                    <div className="hsr-card-row1">
                      <span className={`hsr-trust-badge is-${meta.trustState}`}>{meta.trustLabel}</span>
                      <span className="hsr-town-text">
                        {meta.areaDistrictLabel}
                        {meta.hasVerifiedGps ? ` • ${approxKm} km` : ''}
                      </span>
                      {st.canBookOnline && (
                        <span className="hsr-partner-pill">
                          Partner · Online Booking
                        </span>
                      )}
                      {st.isSponsored && <span className="sp-badge">Sponsored</span>}
                    </div>

                    {/* Line 2 & 3: Clickable Station Name + 1-Line Price & Confidence Badge */}
                    <div className="hsr-card-row2">
                      <h3 className="hsr-station-name">
                        <a
                          href={meta.fullStationHref}
                          className="hsr-station-link"
                          onClick={() => {
                            if (hi && typeof document !== 'undefined') {
                              document.cookie = 'hsr_lang=hi; path=/; max-age=31536000; SameSite=Lax';
                            }
                          }}
                        >
                          {st.name}
                        </a>
                      </h3>
                      <div className="hsr-row2-meta">
                        {tileConfig.showPrice && meta.showPrimaryPriceChip && (
                          <span className="hsr-price-chip">{meta.priceDisplay}</span>
                        )}
                        <span
                          className="hsr-confidence-badge"
                          style={{
                            backgroundColor: meta.summary.badge.bgColor,
                            color: meta.summary.badge.textColor,
                            borderColor: meta.summary.badge.borderColor,
                          }}
                        >
                          {meta.badgeLabel}
                        </span>
                        {meta.showRatingOnCard && st.avgRating != null && (
                          <span
                            className="hsr-rating-chip"
                            title={`${st.avgRating.toFixed(1)}/5 (${st.reviewCount} verified reviews)`}
                          >
                            ★ {st.avgRating.toFixed(1)} ({st.reviewCount})
                          </span>
                        )}
                        {tileConfig.showVehicleTag && <span className="hsr-vehicle-chip">{meta.vehicleTag}</span>}
                      </div>
                    </div>

                    {/* Line 4: Thumb-Friendly Actions */}
                    <div className="hsr-card-row3">
                      {st.canBookOnline && (
                        enableInPageBooking ? (
                          <button
                            type="button"
                            className="hsr-btn-book"
                            onClick={() => setBookingStation(st)}
                          >
                            {hi ? 'Slot Book करें' : 'Book Slot'}
                          </button>
                        ) : (
                          <a href={`/book/${st.id}/${bookContextQs ? `?${bookContextQs}` : ''}`} className="hsr-btn-book">
                            {hi ? 'Slot Book करें' : 'Book Slot'}
                          </a>
                        )
                      )}
                      {meta.waDigits && (
                        <a
                          href={`https://wa.me/${meta.waDigits}?text=${encodeURIComponent(meta.prefilledWaText)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="hsr-btn-action"
                          onClick={() => {
                            const ref = meta.waRefCode;
                            setWaRefByStation((prev) => ({ ...prev, [st.id]: generateEnquiryRefCode() }));
                            trackOutboundClick(st.id, 'WHATSAPP', ref);
                          }}
                        >
                          <MessageCircle size={14} aria-hidden="true" />
                          <span>{meta.waLabel}</span>
                        </a>
                      )}
                      {meta.hasOwnStationPhone && (
                        <a
                          href={`tel:${meta.stationPhone}`}
                          className="hsr-btn-action"
                          onClick={() => trackOutboundClick(st.id, 'CALL', meta.waRefCode)}
                        >
                          <Phone size={14} aria-hidden="true" />
                          <span>{meta.callLabel}</span>
                        </a>
                      )}
                      {meta.directionsUrl && (
                        <a
                          href={meta.directionsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="hsr-btn-action"
                          onClick={() => trackOutboundClick(st.id, 'DIRECTIONS', meta.waRefCode)}
                        >
                          <MapPin size={14} aria-hidden="true" />
                          <span>{hi ? 'रास्ता' : 'Directions'}</span>
                        </a>
                      )}
                      <button
                        type="button"
                        className="hsr-station-trigger hsr-btn-details"
                        onClick={(e) => {
                          lastDetailTriggerRef.current = e.currentTarget;
                          setOpenId((prev) => (prev === st.id ? null : st.id));
                        }}
                        aria-expanded={isOpen}
                        aria-haspopup={isDesktopViewport ? 'dialog' : undefined}
                        aria-controls={isDesktopViewport ? 'hsr-station-detail-drawer' : `panel-${st.id}`}
                      >
                        <span>{hi ? 'विवरण' : 'Details'}</span>
                        <ChevronDown size={14} className="hsr-chevron-icon" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* MOBILE / NARROW VIEWPORT (< 1024px) INLINE EXPANSION */}
                  <div id={`panel-${st.id}`} className="hsr-station-panel" hidden={!isInlineOpen}>
                    {isInlineOpen ? renderStationDetailsContent(st, meta, false) : null}
                  </div>
                </article>
              );
            })}
          </div>

          <div className="hsr-show-all-wrap">
            {hasMoreCards && (
              <button
                type="button"
                className="hsr-show-all-btn"
                onClick={() => setShowAllCards(true)}
              >
                {hi ? `सभी (${totalCount}) स्टेशन देखें` : `Show All (${totalCount}) Stations`}
              </button>
            )}
            <a
              href={`/pricing/${pricingContextQs ? `?${pricingContextQs}` : ''}`}
              className="hsr-dir-link"
            >
              {hi ? 'रेट चार्ट तुलना करें →' : 'Compare Testing Prices →'}
            </a>
            {directoryHref && (
              <a href={hi ? `${directoryHref}?lang=hi` : directoryHref} className="hsr-dir-link">
                <ExternalLink size={14} aria-hidden="true" />
                {hi ? 'पूरी स्टेशन डायरेक्टरी देखें' : 'Open Full Stations Directory'}
              </a>
            )}
          </div>
          {extraSsrRows.length > 0 && (
            <nav className="sr-only" aria-label={hi ? 'सभी सूचीबद्ध केंद्र लिंक' : 'All listed testing stations'}>
              {extraSsrRows.map(({ station: extraSt }) => (
                <a
                  key={extraSt.id}
                  href={hi ? `/stations/${extraSt.id}/?lang=hi` : `/stations/${extraSt.id}/`}
                >
                  {extraSt.name}
                </a>
              ))}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
