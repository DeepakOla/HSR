import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Filter,
  MapPin,
  MessageCircle,
  Phone,
  RotateCcw,
  ShieldCheck,
  Star,
  Truck,
} from 'lucide-react';
import type { PublicStationItem } from '../../lib/stations-public';
import BookingBottomSheet from './BookingBottomSheet';
import './StationFinder.css';

export type StationVehicleFilter = 'ALL' | 'CAR' | 'TRUCK' | 'BOOKABLE';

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
}

const PAGE_SIZE = 20;

const DEFAULT_AREAS = [
  { value: 'gurugram', labelEn: 'Gurugram', labelHi: 'गुरुग्राम' },
  { value: 'manesar', labelEn: 'Manesar', labelHi: 'मानेसर' },
  { value: 'dharuhera', labelEn: 'Dharuhera', labelHi: 'धारूहेड़ा' },
  { value: 'bhiwadi', labelEn: 'Bhiwadi', labelHi: 'भिवाड़ी' },
  { value: 'rewari', labelEn: 'Rewari', labelHi: 'रेवाड़ी' },
  { value: 'bawal', labelEn: 'Bawal', labelHi: 'बावल' },
] as const;

const NH48_CORRIDOR_PINS = [
  { id: 'gurugram', labelEn: 'Gurugram', labelHi: 'गुरुग्राम', x: 56, y: 58, labelY: 96 },
  { id: 'manesar', labelEn: 'Manesar', labelHi: 'मानेसर', x: 162, y: 58, labelY: 96 },
  { id: 'dharuhera', labelEn: 'Dharuhera', labelHi: 'धारूहेड़ा', x: 268, y: 58, labelY: 96 },
  { id: 'bhiwadi', labelEn: 'Bhiwadi', labelHi: 'भिवाड़ी', x: 374, y: 30, labelY: 16 },
  { id: 'rewari', labelEn: 'Rewari', labelHi: 'रेवाड़ी', x: 480, y: 58, labelY: 96 },
  { id: 'bawal', labelEn: 'Bawal', labelHi: 'बावल', x: 586, y: 58, labelY: 96 },
] as const;

const CORRIDOR_HUBS: Record<string, { lat: number; lng: number; label: string }> = {
  rewari: { lat: 28.192, lng: 76.6186, label: 'Rewari Corridor' },
  manesar: { lat: 28.3537, lng: 76.9388, label: 'IMT Manesar (NH-48)' },
  dharuhera: { lat: 28.2054, lng: 76.7946, label: 'Dharuhera / Bhiwadi Bypass' },
  gurugram: { lat: 28.4595, lng: 77.0266, label: 'Gurugram City Center' },
  bhiwadi: { lat: 28.2084, lng: 76.845, label: 'Bhiwadi Industrial Area' },
  bawal: { lat: 28.0786, lng: 76.5936, label: 'Bawal Industrial Area' },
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

function normalizeVehicleParam(raw: string | null): StationVehicleFilter | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (upper === 'TRUCK' || upper === 'TRUCK_BUS') return 'TRUCK';
  if (upper === 'CAR') return 'CAR';
  if (upper === 'BOOKABLE') return 'BOOKABLE';
  if (upper === 'ALL') return 'ALL';
  return null;
}

function filterStationList(
  stations: PublicStationItem[],
  search: string,
  stateVal: string,
  districtVal: string,
  area: string,
  vehicle: StationVehicleFilter
): PublicStationItem[] {
  const q = search.trim().toLowerCase();
  const s = stateVal.trim().toLowerCase();
  const d = districtVal.trim().toLowerCase();
  const a = area.trim().toLowerCase();
  return stations.filter((st) => {
    const stState = (st.state || 'Haryana').trim().toLowerCase();
    const stDistrict = (st.district || '').trim().toLowerCase();
    const matchSearch = !q || st.searchText.includes(q);
    const matchState = !s || stState === s;
    const matchDistrict = !d || stDistrict === d;
    const matchArea = !a || st.searchText.includes(a);
    const matchVehicle =
      vehicle === 'ALL' ||
      (vehicle === 'CAR' && st.supportsCars) ||
      (vehicle === 'TRUCK' && st.supportsHeavyTrucks) ||
      (vehicle === 'BOOKABLE' && st.canBookOnline);
    return matchSearch && matchState && matchDistrict && matchArea && matchVehicle;
  });
}

function mapApiStationToPublicItem(
  raw: any,
  deskPhone: string | null,
  deskWhatsapp: string | null
): PublicStationItem & { approxDistanceKm?: number | null } {
  const state = String(raw.state || 'Haryana');
  const district = String(raw.district || '');
  const cityOrHub = String(raw.city_or_hub || raw.landmark || '');
  const addressLine = String(raw.address_line || '');
  const pesoLicense =
    raw.peso_approval_no && raw.peso_approval_no !== 'PENDING_VERIFICATION'
      ? String(raw.peso_approval_no)
      : null;
  const lat = raw.lat != null ? Number(raw.lat) : null;
  const lng = raw.lng != null ? Number(raw.lng) : null;
  const googleMapsUrl =
    raw.google_maps_url ||
    (lat != null && lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}` : null);
  const reviewCount = Number(raw.review_count ?? 0);
  const avgRating = reviewCount > 0 && raw.avg_rating != null ? Number(raw.avg_rating) : null;
  const pricingDisplayMode = raw.pricing_display_mode === 'CALL_FOR_PRICE' ? 'CALL_FOR_PRICE' : 'FIXED';
  const carTariffInr =
    pricingDisplayMode === 'FIXED' && raw.car_price_inr != null ? Number(raw.car_price_inr) : null;
  const truckTariffPerCylInr =
    pricingDisplayMode === 'FIXED' && raw.truck_price_inr != null ? Number(raw.truck_price_inr) : null;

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
    contactPhone: raw.contact_phone_e164 || deskPhone,
    whatsappPhone: raw.whatsapp_phone_e164 || deskWhatsapp,
    supportsCars: Number(raw.accepts_maruti_eeco ?? 1) === 1,
    supportsHeavyTrucks: Number(raw.supports_heavy_trucks ?? 0) === 1,
    maxCylinderLengthMm: raw.max_cylinder_length_mm != null ? Number(raw.max_cylinder_length_mm) : null,
    carTariffInr,
    truckTariffPerCylInr,
    pricingDisplayMode,
    carPlatformFeeInr: Number(raw.car_platform_fee_inr ?? raw.platform_fee_inr ?? 0),
    truckPlatformFeeInr: Number(raw.truck_platform_fee_inr ?? 0),
    isSponsored: Number(raw.is_sponsored ?? 0) === 1,
    isOwnedByHsr: Number(raw.is_hsr_flagship ?? 0) === 1,
    onboardingStatus: String(raw.license_verification_badge || 'LISTED_UNCLAIMED'),
    bookingConsent: String(raw.booking_consent || 'LISTED_ONLY'),
    canBookOnline: Boolean(raw.can_book_online),
    operatingHoursNotes: raw.operating_hours_notes ? String(raw.operating_hours_notes) : null,
    nextSlotLabel: raw.next_slot_label ? String(raw.next_slot_label) : null,
    avgRating,
    reviewCount,
    searchText: [raw.station_name, state, district, cityOrHub, addressLine, pesoLicense || '']
      .join(' ')
      .toLowerCase(),
    approxDistanceKm: raw.approxDistanceKm != null ? Number(raw.approxDistanceKm) : null,
    directoryRefCode: raw.directory_ref_code ? String(raw.directory_ref_code) : null,
    corridorZone: raw.corridor_zone ? String(raw.corridor_zone) : null,
    tradeAliases: raw.trade_aliases ? String(raw.trade_aliases) : null,
    pesoDocNo: raw.peso_doc_no ? String(raw.peso_doc_no) : null,
    pesoRegistryVintage: raw.peso_registry_vintage ? String(raw.peso_registry_vintage) : null,
    verificationBadge: raw.verification_badge || null,
    operationalAlert: raw.operational_alert ? String(raw.operational_alert) : null,
    highwayLandmark: raw.highway_landmark ? String(raw.highway_landmark) : null,
    registeredOrBookingOffice: raw.registered_or_booking_office ? String(raw.registered_or_booking_office) : null,
    officePlantSeparated: Number(raw.office_plant_separated ?? 0) === 1,
    plusCode: raw.plus_code ? String(raw.plus_code) : null,
    geocodeStatus: raw.geocode_status ? String(raw.geocode_status) : 'PENDING_VERIFICATION',
    phoneSecondary: raw.phone_secondary ? String(raw.phone_secondary) : null,
    websiteUrl: raw.website_url ? String(raw.website_url) : null,
    carPriceInrMin: raw.car_price_inr_min != null ? Number(raw.car_price_inr_min) : null,
    carPriceInrMax: raw.car_price_inr_max != null ? Number(raw.car_price_inr_max) : null,
    carPriceBasis: raw.car_price_basis || null,
    commercialPriceNote: raw.commercial_price_note ? String(raw.commercial_price_note) : null,
    vehicleScopeJson: raw.vehicle_scope_json ? String(raw.vehicle_scope_json) : null,
    turnaroundTimeNote: raw.turnaround_time_note ? String(raw.turnaround_time_note) : null,
    bookingWorkflowNote: raw.booking_workflow_note ? String(raw.booking_workflow_note) : null,
    publicRatingSummary: raw.public_rating_summary ? String(raw.public_rating_summary) : null,
    lastVerifiedDate: raw.last_verified_date ? String(raw.last_verified_date) : null,
    partnerBookingMode: raw.partner_booking_mode || 'NONE',
    approvedPriceReport: raw.approved_price_report
      ? {
          reportedPriceInr: Number(raw.approved_price_report.reportedPriceInr),
          vehicleClass: String(raw.approved_price_report.vehicleClass),
          includesPlateCert: Boolean(raw.approved_price_report.includesPlateCert),
          createdAt: String(raw.approved_price_report.createdAt),
        }
      : null,
  };
}

export default function StationFinder({
  stations,
  locale = 'en',
  initialArea = '',
  initialVehicle = 'ALL',
  showSearch = false,
  showBookableFilter: _showBookableFilter = false,
  showGpsSort = false,
  enableFilterIds = false,
  deskPhone = null,
  deskWhatsapp = null,
  directoryHref,
  emptyActionHref,
  emptyActionLabel,
  showCorridorMap = true,
  enableServerPagination = showSearch || enableFilterIds,
  enableInPageBooking = false,
}: Props) {
  const hi = locale === 'hi';
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedState, setSelectedState] = useState<string>('');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('');
  const [selectedArea, setSelectedArea] = useState<string>(initialArea.toLowerCase());
  const [selectedVehicle, setSelectedVehicle] = useState<StationVehicleFilter>(initialVehicle);
  const [priceSort, setPriceSort] = useState<'recommended' | 'low' | 'high' | 'bookable'>('recommended');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [openId, setOpenId] = useState<string | null>(stations[0]?.id ?? null);
  const [bookingStation, setBookingStation] = useState<PublicStationItem | null>(null);
  const [mobileView, setMobileView] = useState<'swipe' | 'list'>('swipe');
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'locating' | 'active'>('idle');

  // Server-backed paginated results & facets (falls back cleanly to `stations` prop)
  const [hasServerSync, setHasServerSync] = useState<boolean>(false);
  const [serverLoading, setServerLoading] = useState<boolean>(false);
  const [serverRows, setServerRows] = useState<
    Array<{ station: PublicStationItem; approxKm: number | null }> | null
  >(null);
  const [serverPagination, setServerPagination] = useState<{
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  } | null>(null);
  const [serverFacets, setServerFacets] = useState<{
    states: string[];
    districtsByState: Record<string, string[]>;
  } | null>(null);

  // Non-partner Booking Assistance inline drawer state
  const [assistOpenId, setAssistOpenId] = useState<string | null>(null);
  const [assistVehicle, setAssistVehicle] = useState<'CAR' | 'TRUCK_BUS'>('CAR');
  const [assistPhone, setAssistPhone] = useState<string>('');
  const [assistSubmitting, setAssistSubmitting] = useState<boolean>(false);
  const [assistFeedback, setAssistFeedback] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});
  const [priceReportOpenId, setPriceReportOpenId] = useState<string | null>(null);
  const [priceReportPrice, setPriceReportPrice] = useState('');
  const [priceReportVehicle, setPriceReportVehicle] = useState('CAR');
  const [priceReportNote, setPriceReportNote] = useState('');
  const [priceReportFeedback, setPriceReportFeedback] = useState<Record<string, string>>({});

  const fetchSeqRef = useRef<number>(0);

  const localFacets = useMemo(() => {
    const stateSet = new Set<string>();
    const districtMap = new Map<string, Set<string>>();
    for (const st of stations) {
      const stName = (st.state || 'Haryana').trim();
      const distName = (st.district || '').trim();
      if (!stName) continue;
      stateSet.add(stName);
      if (distName) {
        if (!districtMap.has(stName)) districtMap.set(stName, new Set());
        districtMap.get(stName)!.add(distName);
      }
    }
    return {
      states: Array.from(stateSet).sort((a, b) => a.localeCompare(b)),
      districtsByState: Object.fromEntries(
        Array.from(districtMap.entries()).map(([k, v]) => [
          k,
          Array.from(v).sort((a, b) => a.localeCompare(b)),
        ])
      ),
    };
  }, [stations]);

  const activeFacets = serverFacets && serverFacets.states.length > 0 ? serverFacets : localFacets;

  const areaOptions = useMemo(() => {
    const seen = new Set<string>(DEFAULT_AREAS.map((a) => a.value));
    const extras: { value: string; labelEn: string; labelHi: string }[] = [];
    for (const st of stations) {
      const distVal = st.district.trim().toLowerCase();
      if (distVal && !seen.has(distVal)) {
        seen.add(distVal);
        extras.push({ value: distVal, labelEn: st.district.trim(), labelHi: st.district.trim() });
      }
    }
    return [...DEFAULT_AREAS, ...extras];
  }, [stations]);

  const corridorCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const pin of NH48_CORRIDOR_PINS) {
      counts[pin.id] = stations.filter((st) => st.searchText.includes(pin.id)).length;
    }
    return counts;
  }, [stations]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let nextSearch = searchQuery;
    let nextState = selectedState;
    let nextDistrict = selectedDistrict;
    let nextArea = selectedArea;
    let nextVehicle = selectedVehicle;
    let nextPage = currentPage;
    let shouldSyncServer = false;

    const params = new URLSearchParams(window.location.search);
    const paramState = (params.get('state') || '').trim();
    const paramDistrict = (params.get('district') || '').trim();
    const paramQ = (params.get('q') || '').trim();
    const paramArea = (params.get('area') || '').trim().toLowerCase();
    const paramVehicle = normalizeVehicleParam(params.get('vehicle'));
    const paramPage = Number.parseInt(params.get('page') || '', 10);

    if (paramState) {
      nextState = paramState;
      shouldSyncServer = true;
    }
    if (paramDistrict) {
      nextDistrict = paramDistrict;
      shouldSyncServer = true;
    }
    if (paramQ && showSearch) {
      nextSearch = paramQ;
      shouldSyncServer = true;
    }
    if (paramArea) {
      const hasOption = areaOptions.some((o) => o.value === paramArea);
      if (hasOption) nextArea = paramArea;
      else if (showSearch) nextSearch = paramArea;
      shouldSyncServer = true;
    }
    if (paramVehicle) {
      nextVehicle = paramVehicle;
      shouldSyncServer = true;
    }
    if (Number.isFinite(paramPage) && paramPage > 1) {
      nextPage = paramPage;
      shouldSyncServer = true;
    }

    if (enableFilterIds) {
      const domSearch = document.getElementById('st-search') as HTMLInputElement | null;
      const domState = document.getElementById('st-state') as HTMLSelectElement | null;
      const domDistrict = document.getElementById('st-district') as HTMLSelectElement | null;
      const domArea = document.getElementById('st-area') as HTMLSelectElement | null;
      const domVeh = document.getElementById('st-vehicle') as HTMLSelectElement | null;
      if (domSearch && domSearch.value) nextSearch = domSearch.value;
      if (domState && domState.value) nextState = domState.value;
      if (domDistrict && domDistrict.value) nextDistrict = domDistrict.value;
      if (domArea && domArea.value) nextArea = domArea.value.toLowerCase();
      if (domVeh && domVeh.value && domVeh.value !== selectedVehicle) {
        const parsed = normalizeVehicleParam(domVeh.value);
        if (parsed) nextVehicle = parsed;
      }
    }

    if (
      nextSearch !== searchQuery ||
      nextState !== selectedState ||
      nextDistrict !== selectedDistrict ||
      nextArea !== selectedArea ||
      nextVehicle !== selectedVehicle ||
      nextPage !== currentPage
    ) {
      setSearchQuery(nextSearch);
      setSelectedState(nextState);
      setSelectedDistrict(nextDistrict);
      setSelectedArea(nextArea);
      setSelectedVehicle(nextVehicle);
      setCurrentPage(nextPage);
      if (shouldSyncServer && enableServerPagination) {
        setHasServerSync(true);
      }
      const nextMatches = filterStationList(
        stations,
        nextSearch,
        nextState,
        nextDistrict,
        nextArea,
        nextVehicle
      );
      setOpenId(nextMatches[0]?.id ?? null);
    }
    // Run once on hydration to sync URL params & any pre-hydration DOM interaction.
  }, []);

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
        const mergedQuery = [searchQuery.trim(), selectedArea.trim()].filter(Boolean).join(' ').trim();
        if (mergedQuery) params.set('q', mergedQuery);
        if (selectedArea && CORRIDOR_HUBS[selectedArea]) {
          params.set('hub', selectedArea);
        }
        if (selectedVehicle === 'CAR') params.set('vehicle', 'CAR');
        else if (selectedVehicle === 'TRUCK') params.set('vehicle', 'TRUCK_BUS');
        else if (selectedVehicle === 'BOOKABLE') params.set('bookableOnly', '1');
        else params.set('vehicle', 'ALL');

        if (gpsCoords) {
          params.set('lat', String(gpsCoords.lat));
          params.set('lng', String(gpsCoords.lng));
          params.set('sort', 'distance');
        } else if (showGpsSort && selectedArea && CORRIDOR_HUBS[selectedArea]) {
          params.set('sort', 'distance');
        }
        params.set('page', String(currentPage));
        params.set('limit', String(PAGE_SIZE));

        const res = await fetch(`/api/public/search-cng/?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error('Search API error');
        const json = (await res.json()) as any;
        if (seq !== fetchSeqRef.current) return;
        const payload = json?.data;
        if (!payload || !Array.isArray(payload.stations)) {
          throw new Error('Malformed search response');
        }
        const mapped = payload.stations.map((raw: any) => {
          const item = mapApiStationToPublicItem(raw, deskPhone, deskWhatsapp);
          return {
            station: item,
            approxKm: item.approxDistanceKm ?? null,
          };
        });
        setServerRows(mapped);
        if (payload.pagination) {
          setServerPagination(payload.pagination);
        }
        if (payload.facets) {
          setServerFacets(payload.facets);
        }
        setOpenId((prev) =>
          mapped.some((m: { station: PublicStationItem }) => m.station.id === prev)
            ? prev
            : mapped[0]?.station.id ?? null
        );
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        // Graceful fallback to passed `stations` prop
        if (seq === fetchSeqRef.current) {
          setServerRows(null);
          setServerPagination(null);
        }
      } finally {
        if (seq === fetchSeqRef.current) {
          setServerLoading(false);
        }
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
    currentPage,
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
      selectedVehicle
    ).filter((station) => priceSort !== 'bookable' || station.canBookOnline);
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
      mapped.sort((a, b) => (a.approxKm ?? 9999) - (b.approxKm ?? 9999));
    }
    if (priceSort === 'low') {
      mapped.sort((a, b) => (a.station.carTariffInr ?? 999999) - (b.station.carTariffInr ?? 999999));
    } else if (priceSort === 'high') {
      mapped.sort((a, b) => (b.station.carTariffInr ?? 0) - (a.station.carTariffInr ?? 0));
    } else if (priceSort === 'bookable') {
      mapped.sort((a, b) => Number(b.station.canBookOnline) - Number(a.station.canBookOnline));
    }

    return mapped;
  }, [
    stations,
    searchQuery,
    selectedState,
    selectedDistrict,
    selectedArea,
    selectedVehicle,
    gpsCoords,
    showGpsSort,
    priceSort,
  ]);

  const usingServerResults = Boolean(hasServerSync && serverRows !== null);
  const totalCount = usingServerResults
    ? Number(serverPagination?.total ?? serverRows!.length)
    : localFilteredWithDistance.length;
  const totalPages = usingServerResults
    ? Number(serverPagination?.totalPages ?? (totalCount === 0 ? 0 : Math.ceil(totalCount / PAGE_SIZE)))
    : totalCount === 0
      ? 0
      : Math.ceil(totalCount / PAGE_SIZE);
  const safePage = totalPages > 0 ? Math.min(currentPage, totalPages) : 1;

  const visibleRows = useMemo(() => {
    if (usingServerResults && serverRows) return serverRows;
    const start = (safePage - 1) * PAGE_SIZE;
    return localFilteredWithDistance.slice(start, start + PAGE_SIZE);
  }, [usingServerResults, serverRows, localFilteredWithDistance, safePage]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(
      new CustomEvent('hsr:station-filter-change', {
        detail: {
          visibleCount: totalCount,
          areaQuery: (searchQuery || selectedDistrict || selectedArea || selectedState).trim(),
        },
      })
    );
  }, [totalCount, searchQuery, selectedDistrict, selectedArea, selectedState]);

  const applyFilters = (
    nextSearch: string,
    nextState: string,
    nextDistrict: string,
    nextArea: string,
    nextVehicle: StationVehicleFilter,
    nextPage = 1
  ) => {
    setSearchQuery(nextSearch);
    setSelectedState(nextState);
    setSelectedDistrict(nextDistrict);
    setSelectedArea(nextArea);
    setSelectedVehicle(nextVehicle);
    setCurrentPage(nextPage);
    if (enableServerPagination) {
      setHasServerSync(true);
    }
    const nextMatches = filterStationList(
      stations,
      nextSearch,
      nextState,
      nextDistrict,
      nextArea,
      nextVehicle
    );
    setOpenId(nextMatches[0]?.id ?? null);
  };

  const handleStateChange = (nextState: string) => {
    const validDistricts = nextState ? activeFacets.districtsByState[nextState] || [] : [];
    const nextDistrict =
      selectedDistrict && validDistricts.includes(selectedDistrict) ? selectedDistrict : '';
    applyFilters(searchQuery, nextState, nextDistrict, selectedArea, selectedVehicle, 1);
  };

  const handleCorridorPinToggle = (townId: string) => {
    const nextArea = selectedArea === townId ? '' : townId;
    applyFilters(searchQuery, selectedState, selectedDistrict, nextArea, selectedVehicle, 1);
  };

  const resetFilters = () => {
    setGpsCoords(null);
    setGpsStatus('idle');
    setServerRows(null);
    setServerPagination(null);
    setHasServerSync(false);
    applyFilters('', '', '', '', 'ALL', 1);
  };

  const handleRequestGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      alert(hi ? 'आपका ब्राउज़र GPS लोकेशन सपोर्ट नहीं करता।' : 'Geolocation is not supported by your browser.');
      return;
    }
    setGpsStatus('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: hi ? 'आपकी लाइव GPS लोकेशन' : 'your Live GPS Location',
        });
        setGpsStatus('active');
        setCurrentPage(1);
        if (enableServerPagination) {
          setHasServerSync(true);
        }
      },
      () => {
        setGpsStatus('idle');
        alert(
          hi
            ? 'लोकेशन अनुमति नहीं मिली। चयनित क्षेत्र के अनुसार केंद्र दिखाए जा रहे हैं।'
            : 'Location access denied. Displaying stations by selected corridor.'
        );
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handlePriceReportSubmit = async (e: React.FormEvent, st: PublicStationItem) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/public/station-price-report/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          stationId: st.id,
          vehicleClass: priceReportVehicle,
          reportedPriceInr: Number(priceReportPrice),
          includesPlateCert: true,
          reporterNote: priceReportNote,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error((json as any)?.error?.message || 'Price report could not be submitted');
      setPriceReportFeedback((prev) => ({
        ...prev,
        [st.id]: hi ? 'दर रिपोर्ट समीक्षा के लिए भेज दी गई।' : 'Price report submitted for review.',
      }));
      setPriceReportOpenId(null);
    } catch (err) {
      setPriceReportFeedback((prev) => ({
        ...prev,
        [st.id]: err instanceof Error ? err.message : 'Price report could not be submitted',
      }));
    }
  };

  const handleAssistanceSubmit = async (e: React.FormEvent, st: PublicStationItem) => {
    e.preventDefault();
    setAssistSubmitting(true);
    setAssistFeedback((prev) => {
      const copy = { ...prev };
      delete copy[st.id];
      return copy;
    });
    try {
      const areaTown = `${st.name} (${st.cityOrHub}, ${st.district})`;
      const res = await fetch('/api/public/station-demand/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          areaTown,
          vehicleType: assistVehicle,
          whatsappMobile: assistPhone.trim(),
          locale: hi ? 'hi' : 'en',
        }),
      });
      const json = (await res.json()) as any;
      if (!res.ok) {
        setAssistFeedback((prev) => ({
          ...prev,
          [st.id]: {
            ok: false,
            text:
              json?.error?.message ||
              (hi ? 'कृपया 10 अंकों का मान्य व्हाट्सएप नंबर दर्ज करें।' : 'Please enter a valid 10-digit WhatsApp number.'),
          },
        }));
      } else {
        setAssistFeedback((prev) => ({
          ...prev,
          [st.id]: {
            ok: true,
            text:
              json?.data?.message ||
              (hi
                ? 'आपका अनुरोध दर्ज हो गया है! हमारी टीम जल्द व्हाट्सएप पर संपर्क करेगी।'
                : 'Request recorded! Our team will coordinate your booking on WhatsApp.'),
          },
        }));
        setAssistPhone('');
      }
    } catch {
      setAssistFeedback((prev) => ({
        ...prev,
        [st.id]: {
          ok: false,
          text: hi ? 'नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।' : 'Network error. Please try again.',
        },
      }));
    } finally {
      setAssistSubmitting(false);
    }
  };

  const hasActiveFilter = Boolean(
    searchQuery.trim() || selectedState || selectedDistrict || selectedArea || selectedVehicle !== 'ALL'
  );
  const waDeskDigits = deskWhatsapp ? deskWhatsapp.replace(/\D/g, '') : '';

  return (
    <div className="hsr-finder-wrap" data-hydrated="true">
      {/* NH-48 VISUAL CORRIDOR MAP STRIP (0 KB INLINE SVG) */}
      {showCorridorMap && (
        <section
          className="hsr-corridor-card"
          aria-label={hi ? 'NH-48 सीएनजी कॉरिडोर नक्शा' : 'NH-48 CNG Testing Corridor Map'}
        >
          <div className="hsr-corridor-head">
            <div className="hsr-corridor-title-wrap">
              <span className="hsr-corridor-badge">NH-48</span>
              <div>
                <h3 className="hsr-corridor-title">
                  {hi ? 'NH-48 सीएनजी टेस्टिंग कॉरिडोर' : 'NH-48 CNG Testing Corridor'}
                </h3>
                <p className="hsr-corridor-sub">
                  {hi
                    ? 'सीधे स्टेशन देखने के लिए किसी शहर पर टैप करें'
                    : 'Tap any town pin to filter verified stations'}
                </p>
              </div>
            </div>
            {selectedArea && (
              <button
                type="button"
                className="hsr-corridor-clear"
                onClick={() =>
                  applyFilters(searchQuery, selectedState, selectedDistrict, '', selectedVehicle, 1)
                }
              >
                <RotateCcw size={12} aria-hidden="true" />
                {hi ? 'सभी शहर' : 'All Towns'}
              </button>
            )}
            {bookingStation && (
              <BookingBottomSheet
                station={bookingStation}
                locale={locale}
                initialVehicleClass={selectedVehicle === 'TRUCK' ? 'TRUCK_BUS' : 'CAR'}
                initialCylinders={selectedVehicle === 'TRUCK' ? 4 : 1}
                onClose={() => setBookingStation(null)}
              />
            )}
          </div>

          <svg
            viewBox="0 0 640 120"
            className="hsr-corridor-svg"
            role="group"
            aria-label={
              hi
                ? 'गुरुग्राम, मानेसर, धारूहेड़ा, भिवाड़ी, रेवाड़ी, बावल कॉरिडोर पिन'
                : 'Gurugram, Manesar, Dharuhera, Bhiwadi, Rewari, Bawal corridor pins'
            }
          >
            {/* Main NH-48 highway route */}
            <path
              d="M 56 58 L 268 58 L 480 58 L 586 58"
              fill="none"
              stroke="currentColor"
              className="hsr-corridor-road"
              strokeWidth="6"
              strokeLinecap="round"
            />
            <path
              d="M 56 58 L 586 58"
              fill="none"
              stroke="#ffffff"
              strokeWidth="1.5"
              strokeDasharray="6 6"
              opacity="0.7"
            />
            {/* Branch spur to Bhiwadi */}
            <path
              d="M 268 58 L 374 30 L 480 58"
              fill="none"
              stroke="currentColor"
              className="hsr-corridor-branch"
              strokeWidth="3"
              strokeDasharray="4 4"
            />

            {NH48_CORRIDOR_PINS.map((pin) => {
              const isSelected = selectedArea === pin.id;
              const count = corridorCounts[pin.id] ?? 0;
              const label = hi ? pin.labelHi : pin.labelEn;
              return (
                <g
                  key={pin.id}
                  role="button"
                  tabIndex={0}
                  className={`hsr-corridor-pin ${isSelected ? 'is-selected' : ''} ${count > 0 ? 'has-stations' : ''}`}
                  aria-pressed={isSelected}
                  aria-label={`${label}${count > 0 ? ` (${count})` : ''}`}
                  onClick={() => handleCorridorPinToggle(pin.id)}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      handleCorridorPinToggle(pin.id);
                    }
                  }}
                >
                  <circle cx={pin.x} cy={pin.y} r="28" fill="transparent" />
                  {isSelected && (
                    <circle cx={pin.x} cy={pin.y} r="17" className="hsr-pin-halo" />
                  )}
                  <circle cx={pin.x} cy={pin.y} r={isSelected ? 11 : 9} className="hsr-pin-dot" />
                  {count > 0 && (
                    <text
                      x={pin.x}
                      y={pin.y + 4}
                      textAnchor="middle"
                      className="hsr-pin-count"
                    >
                      {count}
                    </text>
                  )}
                  <text
                    x={pin.x}
                    y={pin.labelY}
                    textAnchor="middle"
                    className="hsr-pin-label"
                  >
                    {label}
                  </text>
                </g>
              );
            })}
          </svg>
        </section>
      )}

      {/* LIVE FILTER BAR */}
      <div
        className="hsr-filter-bar"
        role="search"
        aria-label={hi ? 'टेस्टिंग केंद्र फ़िल्टर करें' : 'Filter testing stations'}
      >
        <div className="hsr-filter-group">
          <label htmlFor="hsr-location-select" className="hsr-filter-label">
            <MapPin size={13} aria-hidden="true" />
            {hi ? 'स्थान (राज्य → क्षेत्र / शहर)' : 'Location (State → Region / Town)'}
          </label>
          <select
            id="hsr-location-select"
            className="hsr-select"
            value={selectedArea || (selectedState ? `state:${selectedState}` : '')}
            onChange={(e) => {
              const value = e.target.value;
              if (value === 'near-me') {
                handleRequestGps();
              } else if (value.startsWith('state:')) {
                handleStateChange(value.slice(6));
              } else if (value === 'ncr') {
                applyFilters(searchQuery, '', '', '', selectedVehicle, 1);
              } else {
                applyFilters(searchQuery, '', '', value, selectedVehicle, 1);
              }
            }}
          >
            <option value="">{hi ? 'सभी NCR' : 'All NCR'}</option>
            <option value="ncr">{hi ? 'सभी NCR' : 'All NCR'}</option>
            <optgroup label={hi ? 'हरियाणा' : 'Haryana'}>
              {['gurugram', 'manesar', 'dharuhera', 'rewari', 'bawal'].map((town) => (
                <option key={town} value={town}>
                  {DEFAULT_AREAS.find((area) => area.value === town)?.[hi ? 'labelHi' : 'labelEn'] || town}
                </option>
              ))}
            </optgroup>
            <optgroup label={hi ? 'दिल्ली' : 'Delhi'}>
              <option value="delhi">Delhi</option>
            </optgroup>
            <optgroup label={hi ? 'राजस्थान' : 'Rajasthan'}>
              <option value="bhiwadi">{hi ? 'भिवाड़ी' : 'Bhiwadi'}</option>
              <option value="alwar">Alwar</option>
            </optgroup>
            <option value="near-me">{hi ? 'Near Me (GPS)' : 'Near Me (GPS)'}</option>
          </select>
        </div>

        <div className="hsr-filter-group">
          <label htmlFor="hsr-vehicle-select" className="hsr-filter-label">
            <Truck size={13} aria-hidden="true" />
            {hi ? 'सिलेंडर / वाहन' : 'Cylinders / Vehicle'}
          </label>
          <select
            id="hsr-vehicle-select"
            className="hsr-select"
            value={selectedVehicle}
            onChange={(e) =>
              applyFilters(
                searchQuery,
                selectedState,
                selectedDistrict,
                selectedArea,
                e.target.value as StationVehicleFilter,
                1
              )
            }
          >
            <option value="ALL">{hi ? 'सभी वाहन' : 'All Vehicles'}</option>
            <option value="CAR">{hi ? '1 सिलेंडर (कार / ऑटो)' : '1 Cyl (Car / Auto)'}</option>
            <option value="TWIN_CAR" disabled>{hi ? '2 सिलेंडर (ट्विन iCNG)' : '2 Cyl (Twin iCNG)'}</option>
            <option value="TRUCK">{hi ? '4+ सिलेंडर (ट्रक / बस)' : '4+ Cyl (Truck / Bus)'}</option>
          </select>
        </div>

        <div className="hsr-filter-group">
          <label htmlFor="hsr-price-sort" className="hsr-filter-label">
            <Filter size={13} aria-hidden="true" />
            {hi ? 'दर और क्रम' : 'Price & Sort'}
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
            <option value="bookable">{hi ? 'ऑनलाइन बुक करने योग्य' : 'Online Bookable Only'}</option>
          </select>
        </div>
      </div>

      {/* STATUS BAR */}
      <div className="hsr-filter-status">
        <span className="hsr-match-count">
          <Filter size={13} aria-hidden="true" />
          {hi ? (
            <>
              <strong>{totalCount}</strong> प्रमाणित केंद्र दिखाए जा रहे हैं
            </>
          ) : (
            <>
              Showing <strong>{totalCount}</strong> verified{' '}
              {totalCount === 1 ? 'testing station' : 'testing stations'}
            </>
          )}
          {gpsCoords ? ` · ${hi ? 'क्रम:' : 'Sorted near'} ${gpsCoords.label}` : ''}
          {gpsStatus === 'locating' ? ` · ${hi ? 'GPS खोजा जा रहा है' : 'Locating GPS'}` : ''}
          {serverLoading ? ` · ${hi ? 'अपडेट हो रहा है...' : 'Updating...'}` : ''}
        </span>
        <div className="hsr-mobile-view-toggle" aria-label={hi ? 'परिणाम दृश्य' : 'Results view'}>
          <button type="button" className={mobileView === 'swipe' ? 'is-active' : ''} onClick={() => setMobileView('swipe')}>
            {hi ? 'स्वाइप' : 'Swipe'}
          </button>
          <button type="button" className={mobileView === 'list' ? 'is-active' : ''} onClick={() => setMobileView('list')}>
            {hi ? 'सभी सूची' : 'List / All'} ({totalCount})
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          {showGpsSort && (
            <span className="hsr-distance-note">
              {hi
                ? 'अनुमानित दूरी · जाने से पहले समय की पुष्टि करें'
                : 'Approximate distance only · Verify hours before travel'}
            </span>
          )}
          {hasActiveFilter && (
            <button type="button" className="hsr-reset-btn" onClick={resetFilters}>
              <RotateCcw size={13} aria-hidden="true" />
              {hi ? 'रीसेट करें' : 'Reset'}
            </button>
          )}
        </div>
      </div>

      {/* STACKED ACCORDION RESULTS */}
      {visibleRows.length === 0 ? (
        <div className="hsr-empty-state">
          <h4>
            {stations.length === 0
              ? hi
                ? 'प्रमाणित पार्टनर स्टेशन जल्द ही उपलब्ध होंगे'
                : 'Verified Partner Stations Onboarding Now'
              : hi
                ? 'इस फ़िल्टर से मेल खाने वाला कोई केंद्र नहीं मिला'
                : 'No verified testing stations matched this filter'}
          </h4>
          <p>
            {stations.length === 0
              ? hi
                ? 'हम केवल सक्रिय PESO फॉर्म GCT लाइसेंस की पुष्टि के बाद ही स्टेशन सूचीबद्ध करते हैं। तब तक आप हमारी पूरी डायरेक्टरी देख सकते हैं या हमारे डेस्क से संपर्क कर सकते हैं।'
                : 'We list stations only after verifying their active PESO Form GCT licence and contact details. Browse the full directory or contact our fleet desk for assistance.'
              : hi
                ? 'सभी केंद्र देखने के लिए फ़िल्टर रीसेट करें या जंबो-सिलेंडर / फ्लीट शेड्यूलिंग के लिए संपर्क करें।'
                : 'Reset your filters to view all verified centres, or contact our NCR Fleet Desk for bulk and commercial scheduling.'}
          </p>
          <div className="hsr-empty-actions">
            {hasActiveFilter && (
              <button type="button" className="hsr-btn-secondary" onClick={resetFilters}>
                <RotateCcw size={15} aria-hidden="true" />
                {hi ? 'सभी केंद्र दिखाएँ' : 'Show All Stations'}
              </button>
            )}
            {emptyActionHref && (
              <a href={emptyActionHref} className="hsr-btn-primary">
                {emptyActionLabel || (hi ? 'अपने क्षेत्र में केंद्र माँगें' : 'Request Centre in Your Area')}
              </a>
            )}
            {directoryHref && (
              <a href={directoryHref} className="hsr-btn-primary">
                {hi ? 'स्टेशन डायरेक्टरी देखें' : 'Browse Verified Directory'} <ArrowRight size={15} aria-hidden="true" />
              </a>
            )}
            {deskPhone && (
              <a href={`tel:${deskPhone}`} className="hsr-btn-secondary">
                <Phone size={15} aria-hidden="true" />
                {hi ? 'HSR डेस्क पर कॉल करें' : 'Call HSR Desk'}
              </a>
            )}
            {waDeskDigits && (
              <a
                href={`https://wa.me/${waDeskDigits}?text=${encodeURIComponent('Hi HSR, I need help finding a CNG cylinder hydrotesting centre.')}`}
                target="_blank"
                rel="noreferrer"
                className="hsr-btn-secondary"
              >
                <MessageCircle size={15} aria-hidden="true" />
                {hi ? 'व्हाट्सएप डेस्क' : 'WhatsApp Fleet Desk'}
              </a>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className={`hsr-station-list hsr-mobile-${mobileView}`} role="region" aria-live="polite">
            {visibleRows.map(({ station: st, approxKm }) => {
              const isOpen = openId === st.id;
              const isAssistOpen = assistOpenId === st.id;
              const feedback = assistFeedback[st.id];
              const waDigits = st.whatsappPhone ? st.whatsappPhone.replace(/\D/g, '') : '';
              const vehiclesLabel =
                st.supportsCars && st.supportsHeavyTrucks
                  ? hi
                    ? `कार / वैन एवं ट्रक / बस${st.maxCylinderLengthMm ? ` (${st.maxCylinderLengthMm} mm तक)` : ''}`
                    : `Cars, Taxis & Trucks/Buses${st.maxCylinderLengthMm ? ` (up to ${st.maxCylinderLengthMm} mm)` : ''}`
                  : st.supportsHeavyTrucks
                    ? hi
                      ? 'केवल भारी ट्रक / बस'
                      : 'Heavy Trucks / Buses'
                    : hi
                      ? 'कार / ऑटो / टैक्सी / वैन'
                      : 'Cars / Auto / Taxi / Van';

              const statusLabel = st.canBookOnline
                ? hi
                  ? 'सत्यापित HSR पार्टनर'
                  : 'Verified HSR Partner'
                : hi
                  ? 'PESO सूचीबद्ध · अभी HSR पार्टनर नहीं'
                  : 'PESO Listed · Not Yet an HSR Partner';

              const statusClass = st.canBookOnline ? 'is-live' : 'is-listed';

              return (
                <article
                  key={st.id}
                  className={`st-card hsr-station-card ${isOpen ? 'is-expanded' : ''}`}
                  data-station-id={st.id}
                >
                  {/* ZONE 1: ALWAYS VISIBLE HEADER TRIGGER */}
                  <button
                    type="button"
                    className="hsr-station-trigger"
                    onClick={() => setOpenId((prev) => (prev === st.id ? null : st.id))}
                    aria-expanded={isOpen}
                    aria-controls={`panel-${st.id}`}
                  >
                    <div className="hsr-station-primary">
                      <div className="hsr-badges-row">
                        {st.isSponsored && <span className="sp-badge">Sponsored</span>}
                        {st.verificationBadge === 'VERIFIED_ACTIVE_2027_2028' && (
                          <span className="hsr-status-pill is-live">Valid 2027–28</span>
                        )}
                        {st.verificationBadge === 'RENEWAL_CHECK_REQUIRED' && (
                          <span className="hsr-status-pill is-verified">Check Renewal (Sep 2026)</span>
                        )}
                        {st.verificationBadge === 'AUDIT_ALERT_UNLISTED_SEP2026' && (
                          <span className="hsr-status-pill is-listed">Unlisted Sep 2026 — Verify</span>
                        )}
                        <span className={`hsr-status-pill ${statusClass}`}>
                          {st.canBookOnline && <BadgeCheck size={13} aria-hidden="true" />}
                          {statusLabel}
                        </span>
                        {approxKm !== null && (
                          <span className="hsr-distance-pill">
                            {hi ? `लगभग ~${approxKm} किमी` : `~${approxKm} km approx.`}
                          </span>
                        )}
                      </div>

                      <div className="hsr-station-title-row">
                        <h3 className="hsr-station-name">{st.name}</h3>
                        <span className="hsr-corridor-pill">
                          <MapPin size={12} aria-hidden="true" />
                          {st.cityOrHub}, {st.district}
                        </span>
                      </div>
                    </div>

                    <div className="hsr-station-quick-meta">
                      {st.reviewCount > 0 && st.avgRating !== null && (
                        <span className="hsr-rating-badge">
                          <Star size={13} fill="currentColor" aria-hidden="true" />
                          <strong>{st.avgRating.toFixed(1)}</strong>
                          <span className="hsr-review-count">({st.reviewCount})</span>
                        </span>
                      )}

                      <div className="hsr-price-tag">
                        {st.carTariffInr !== null ? (
                          <>
                            <span className="hsr-price-amount">₹{st.carTariffInr}</span>
                            <span className="hsr-price-unit">{hi ? '/सिलेंडर' : '/cyl'}</span>
                          </>
                        ) : (
                          <span className="hsr-price-call">{hi ? 'कॉल पर दर' : 'Call for Price'}</span>
                        )}
                      </div>

                      <span className="hsr-chevron" aria-hidden="true">
                        <ChevronDown size={18} />
                      </span>
                    </div>
                  </button>

                  {/* ZONE 2 & 3: EXPANDED DECISION STRIP & ACTION FOOTER */}
                  <div id={`panel-${st.id}`} className="hsr-station-panel" hidden={!isOpen}>
                    <p className="hsr-address-line">
                      <strong>{st.legalEntityName || st.name}</strong> &bull; {st.addressLine}, {st.district}
                      {st.state ? `, ${st.state}` : ''}
                      {st.pincode ? ` ${st.pincode}` : ''}
                      {st.gstin || st.msmeUdyamNo ? (
                        <>
                          {' '}
                          &bull; <span className="hsr-mono">{st.gstin || st.msmeUdyamNo}</span>
                        </>
                      ) : null}
                    </p>
                    {(st.highwayLandmark || st.officePlantSeparated) && (
                      <div className="hsr-directory-notes">
                        {st.highwayLandmark && <p><strong>{hi ? 'लैंडमार्क:' : 'Landmark:'}</strong> {st.highwayLandmark}</p>}
                        {st.officePlantSeparated && (
                          <p className="hsr-office-warning">
                            {hi ? 'चेतावनी: बुकिंग कार्यालय और भौतिक टेस्टिंग प्लांट अलग हो सकते हैं। जाने से पहले दोनों पते सत्यापित करें।' : 'Warning: booking office and physical testing plant may be separated. Verify both addresses before travel.'}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="hsr-decision-grid">
                      <div className="hsr-meta-box">
                        <span className="hsr-meta-label">PESO Form GCT</span>
                        <span
                          className={`hsr-meta-val hsr-mono ${st.pesoValid ? 'hsr-verified' : 'hsr-pending'}`}
                        >
                          <ShieldCheck size={15} aria-hidden="true" />
                          {st.pesoLicense || (hi ? 'सत्यापन लंबित' : 'Verification Pending')}
                        </span>
                        <span className="hsr-meta-sub">
                          {st.pesoValidUntil
                            ? `${hi ? 'वैध:' : 'Valid until'} ${st.pesoValidUntil}`
                            : hi
                              ? 'वैधता पुष्टि लंबित'
                              : 'Validity confirmation pending'}
                        </span>
                      </div>

                      <div className="hsr-meta-box">
                        <span className="hsr-meta-label">{hi ? 'अनुमानित समय / घंटे' : 'Turnaround & Hours'}</span>
                        <span className="hsr-meta-val">
                          <Clock size={15} aria-hidden="true" />
                          {st.turnaroundTimeNote || (hi ? 'समय स्टेशन पुष्टि करेगा' : 'Timing to be confirmed by station')}
                        </span>
                        {st.operatingHoursNotes && (
                          <span className="hsr-meta-sub">{st.operatingHoursNotes}</span>
                        )}
                      </div>

                      <div className="hsr-meta-box">
                        <span className="hsr-meta-label">{hi ? 'वाहन उपयुक्तता' : 'Vehicle Suitability'}</span>
                        <span className="hsr-meta-val">
                          <Truck size={15} aria-hidden="true" />
                          {vehiclesLabel}
                        </span>
                        {st.truckTariffPerCylInr !== null && (
                          <span className="hsr-meta-sub">
                            {hi ? 'ट्रक दर:' : 'Truck tariff:'} ₹{st.truckTariffPerCylInr}/cyl
                          </span>
                        )}
                      </div>

                      <div className="hsr-meta-box">
                        <span className="hsr-meta-label">{hi ? 'बुकिंग / स्लॉट' : 'Slot Availability'}</span>
                        <span className="hsr-meta-val hsr-slot-highlight">
                          {st.canBookOnline
                            ? st.nextSlotLabel || (hi ? 'ऑनलाइन स्लॉट उपलब्ध' : 'Online Slots Open')
                            : hi
                              ? 'सहायता / सीधा संपर्क'
                              : 'Direct Contact / Assistance'}
                        </span>
                        {st.canBookOnline && (
                          <span className="hsr-meta-sub">
                            {hi
                              ? `स्टेशन गेट पर ₹${st.carTariffInr ?? '—'} · प्लेटफ़ॉर्म पास ₹${st.carPlatformFeeInr}`
                              : `Gate tariff ₹${st.carTariffInr ?? '—'} · Slot Pass ₹${st.carPlatformFeeInr}`}
                          </span>
                        )}
                      </div>
                    </div>

                    {(st.publicRatingSummary || st.vehicleScopeJson || st.commercialPriceNote) && (
                      <div className="hsr-directory-summary">
                        {st.publicRatingSummary && (
                          <p><strong>{hi ? 'सार्वजनिक डायरेक्टरी समीक्षा:' : 'Public directory summary:'}</strong> {st.publicRatingSummary}</p>
                        )}
                        {st.vehicleScopeJson && <p><strong>{hi ? 'वाहन दायरा:' : 'Vehicle scope:'}</strong> {st.vehicleScopeJson}</p>}
                        {st.commercialPriceNote && <p><strong>{hi ? 'व्यावसायिक दर नोट:' : 'Commercial price note:'}</strong> {st.commercialPriceNote}</p>}
                      </div>
                    )}

                    <button
                      type="button"
                      className="hsr-btn-secondary"
                      onClick={() => setPriceReportOpenId((prev) => prev === st.id ? null : st.id)}
                    >
                      {hi ? 'दर रिपोर्ट / अपडेट करें' : 'Report / Update Price'}
                    </button>
                    {priceReportOpenId === st.id && (
                      <form className="hsr-price-report-form" onSubmit={(e) => handlePriceReportSubmit(e, st)}>
                        <select
                          aria-label={hi ? 'वाहन श्रेणी' : 'Vehicle class'}
                          value={priceReportVehicle}
                          onChange={(e) => setPriceReportVehicle(e.target.value)}
                        >
                          <option value="CAR">Car</option>
                          <option value="AUTO">Auto</option>
                          <option value="TWIN_CAR">Twin iCNG</option>
                          <option value="LCV">LCV</option>
                          <option value="TRUCK_BUS">Truck / Bus</option>
                        </select>
                        <input
                          type="number"
                          min={300}
                          max={15000}
                          required
                          placeholder={hi ? 'दी गई दर ₹' : 'Reported price ₹'}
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
                        <button type="submit" className="hsr-btn-dark">{hi ? 'रिपोर्ट भेजें' : 'Submit Report'}</button>
                      </form>
                    )}
                    {priceReportFeedback[st.id] && (
                      <p className="hsr-assist-msg is-ok" role="status">{priceReportFeedback[st.id]}</p>
                    )}

                    <div className="hsr-station-actions">
                      <p className="hsr-inclusion-note">
                        {hi
                          ? 'इसमें 300-बार वाटर जैकेट टेस्ट, मोहरबंद पीतल की प्लेट और PESO नियम 35 प्रमाणपत्र शामिल हैं। 12 घंटे पहले तक निःशुल्क रद्दीकरण।'
                          : 'Includes 300-Bar Water Jacket Test, Stamped Brass Plate & PESO Rule 35 Certificate. 12-hr free cancellation on online slots.'}
                      </p>

                      <div className="hsr-cta-group">
                        {st.contactPhone && (
                          <a href={`tel:${st.contactPhone}`} className="hsr-btn-secondary">
                            <Phone size={15} aria-hidden="true" />
                            {hi ? 'कॉल' : 'Call'}
                          </a>
                        )}
                        {waDigits && (
                          <a
                            href={`https://wa.me/${waDigits}?text=${encodeURIComponent(`Hi, I found ${st.name} on HSR and want to enquire about CNG cylinder hydrotesting.`)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="hsr-btn-secondary"
                          >
                            <MessageCircle size={15} aria-hidden="true" />
                            WhatsApp
                          </a>
                        )}
                        {st.googleMapsUrl && (
                          <a
                            href={st.googleMapsUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="hsr-btn-secondary"
                          >
                            <ExternalLink size={15} aria-hidden="true" />
                            {hi ? 'मैप' : 'Map'}
                          </a>
                        )}
                        <a
                          href={hi ? `/stations/${st.id}/?lang=hi` : `/stations/${st.id}/`}
                          className="hsr-btn-dark"
                          onClick={() => {
                            if (hi && typeof document !== 'undefined') {
                              document.cookie = 'hsr_lang=hi; path=/; max-age=31536000; SameSite=Lax';
                            }
                          }}
                        >
                          {hi ? 'विवरण देखें' : 'Details'}
                        </a>
                        {st.canBookOnline ? (
                          enableInPageBooking ? (
                            <button
                              type="button"
                              className="hsr-btn-primary"
                              onClick={() => setBookingStation(st)}
                            >
                              {hi ? 'स्लॉट बुक करें' : 'Select & Book Slot'}
                              <ArrowRight size={16} aria-hidden="true" />
                            </button>
                          ) : (
                            <a
                              href={hi ? `/book/${st.id}/?lang=hi` : `/book/${st.id}/`}
                              className="hsr-btn-primary"
                              onClick={() => {
                                if (hi && typeof document !== 'undefined') {
                                  document.cookie = 'hsr_lang=hi; path=/; max-age=31536000; SameSite=Lax';
                                }
                              }}
                            >
                              {hi ? 'स्लॉट बुक करें' : 'Select & Book Slot'}
                              <ArrowRight size={16} aria-hidden="true" />
                            </a>
                          )
                        ) : (
                          <button
                            type="button"
                            className="hsr-btn-primary"
                            aria-expanded={isAssistOpen}
                            onClick={() => {
                              setAssistOpenId((prev) => (prev === st.id ? null : st.id));
                              setAssistVehicle(st.supportsHeavyTrucks && !st.supportsCars ? 'TRUCK_BUS' : 'CAR');
                            }}
                          >
                            {hi ? 'बुकिंग सहायता का अनुरोध करें' : 'Request Booking Assistance'}
                          </button>
                        )}
                      </div>
                    </div>

                    {!st.canBookOnline && isAssistOpen && (
                      <div className="hsr-assist-box">
                        <p className="hsr-assist-note">
                          {hi
                            ? `यह केंद्र अभी HSR पर सीधे ऑनलाइन स्लॉट स्वीकार नहीं कर रहा है। अपना WhatsApp नंबर दें — हमारी टीम ${st.name} पर बुकिंग समन्वय में मदद करेगी।`
                            : `${st.name} is PESO-listed and not yet accepting instant online slots on HSR. Share your WhatsApp number and our desk will coordinate your booking.`}
                        </p>
                        <form className="hsr-assist-form" onSubmit={(e) => handleAssistanceSubmit(e, st)}>
                          <select
                            className="hsr-select hsr-assist-input"
                            aria-label={hi ? 'वाहन प्रकार' : 'Vehicle type'}
                            value={assistVehicle}
                            onChange={(e) => setAssistVehicle(e.target.value as 'CAR' | 'TRUCK_BUS')}
                          >
                            <option value="CAR">{hi ? 'कार / टैक्सी / वैन' : 'Car / Taxi / Van'}</option>
                            <option value="TRUCK_BUS">{hi ? 'ट्रक / बस (जंबो)' : 'Truck / Bus (Commercial)'}</option>
                          </select>
                          <input
                            type="tel"
                            required
                            inputMode="numeric"
                            className="hsr-search-input hsr-assist-input"
                            placeholder={hi ? '10 अंकों का WhatsApp नंबर' : '10-digit WhatsApp number'}
                            value={assistPhone}
                            onChange={(e) => setAssistPhone(e.target.value)}
                          />
                          <button
                            type="submit"
                            className="hsr-btn-primary"
                            disabled={assistSubmitting}
                          >
                            {assistSubmitting
                              ? hi
                                ? 'भेजा जा रहा है...'
                                : 'Sending...'
                              : hi
                                ? 'सहायता अनुरोध भेजें'
                                : 'Submit Request'}
                          </button>
                        </form>
                        {feedback && (
                          <div
                            role="status"
                            className={`hsr-assist-msg ${feedback.ok ? 'is-ok' : 'is-err'}`}
                          >
                            {feedback.text}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <nav
              className="hsr-pagination"
              aria-label={hi ? 'स्टेशन पृष्ठ नेविगेशन' : 'Stations pagination'}
            >
              <button
                type="button"
                className="hsr-btn-secondary"
                disabled={safePage <= 1 || serverLoading}
                onClick={() => {
                  const target = Math.max(1, safePage - 1);
                  applyFilters(
                    searchQuery,
                    selectedState,
                    selectedDistrict,
                    selectedArea,
                    selectedVehicle,
                    target
                  );
                }}
              >
                <ChevronLeft size={15} aria-hidden="true" />
                {hi ? 'पिछला' : 'Previous'}
              </button>

              <span className="hsr-page-indicator">
                {hi
                  ? `पृष्ठ ${safePage} / ${totalPages} (${totalCount} केंद्र)`
                  : `Page ${safePage} of ${totalPages} (${totalCount} stations)`}
              </span>

              <button
                type="button"
                className="hsr-btn-secondary"
                disabled={safePage >= totalPages || serverLoading}
                onClick={() => {
                  const target = Math.min(totalPages, safePage + 1);
                  applyFilters(
                    searchQuery,
                    selectedState,
                    selectedDistrict,
                    selectedArea,
                    selectedVehicle,
                    target
                  );
                }}
              >
                {hi ? 'अगला' : 'Next'}
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
