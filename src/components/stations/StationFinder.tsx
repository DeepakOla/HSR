import { locationKey, matchesLocation, ncrTowns } from '../../lib/station-location';
import { isListedContact, stationRank } from '../../lib/stations-shared';
import StationDetailsView, { stationRate } from './StationDetailsView';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  MessageCircle,
  ExternalLink,
  Navigation,
  Phone,
  X,
  SlidersHorizontal,
} from 'lucide-react';
import { buildStationWhatsAppEnquiryMessage, generateEnquiryRefCode } from '../../lib/crm-refs';
import { validateCylinderRateRange } from '../../lib/station-pricing';
import {
  DEFAULT_TILE_CONFIG,
  formatAreaDistrictLabel,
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
  enableInPageBooking?: boolean;
  tileConfig?: StationTileConfig;
  turnstileSiteKey?: string | null;
}

function stationPath(st: PublicStationItem, hi: boolean) {
  return `/stations/${st.id}/` + (hi ? '?lang=hi' : '');
}

function MobileDetails({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      id="hsr-station-detail-drawer"
      className="station-sheet"
      aria-labelledby="hsr-drawer-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {children}
    </dialog>
  );
}

const SSR_WA_REF_FALLBACK = 'HSR-01Jan-234';
const HIGHWAY_CORRIDORS = [
  {
    id: 'nh48-delhi-jaipur',
    labelEn: 'NH-48 Delhi – Jaipur',
    labelHi: 'NH-48 दिल्ली – जयपुर',
    stops: ['Rewari', 'Dharuhera', 'Gurugram', 'Delhi', 'Manesar', 'Bawal', 'Neemrana', 'Behror'],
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
  corridorId: string = '',
): PublicStationItem[] {
  const corridor = HIGHWAY_CORRIDORS.find((c) => c.id === corridorId);

  return stations.filter((st) => {
    if (
      !matchesLocation(st, {
        state: stateVal,
        district: districtVal,
        area,
        query: search,
      })
    )
      return false;
    const matchCorridor =
      !corridor || corridor.stops.some((stop) => locationKey(st.searchText).includes(stop.toLowerCase()));
    const matchVehicle =
      vehicle === 'ALL' ||
      (vehicle === 'CAR' && st.supportsCars) ||
      ((vehicle === 'TRUCK' || vehicle === 'BUS') && st.supportsHeavyTrucks) ||
      (vehicle === 'BOOKABLE' && st.canBookOnline);
    return matchCorridor && matchVehicle;
  });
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
  const results = useRef<HTMLDivElement>(null);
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
  const [gpsCoords, setGpsCoords] = useState<{
    lat: number;
    lng: number;
    label: string;
  } | null>(null);
  const [waRefByStation, setWaRefByStation] = useState<Record<string, string>>({});

  const availableStates = useMemo(() => {
    const preferred = ['Haryana', 'Delhi', 'Rajasthan'];
    const found = new Set(stations.map((s) => (s.state || '').trim()).filter(Boolean));
    const extras = Array.from(found)
      .filter((st) => !preferred.includes(st))
      .sort((a, b) => a.localeCompare(b));
    return [
      ...preferred.filter((st) => found.has(st) || st === 'Haryana' || st === 'Delhi' || st === 'Rajasthan'),
      ...extras,
    ];
  }, [stations]);

  const availableDistrictOptions = useMemo(() => {
    const set = new Set<string>();
    stations.forEach((st) => {
      const stState = (st.state || '').trim().toLowerCase();
      if (selectedState && stState !== selectedState.trim().toLowerCase()) return;
      if (st.district) set.add(st.district.trim());
      const haystack = `${st.cityOrHub || ''} ${st.addressLine || ''}`.toLowerCase();
      ncrTowns.forEach((town) => {
        if (haystack.includes(town.toLowerCase())) set.add(town);
      });
    });
    return Array.from(set).sort((a, b) => stationRank(a) - stationRank(b) || a.localeCompare(b));
  }, [stations, selectedState]);

  useEffect(() => {
    setWaRefByStation((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const st of stations) {
        if (!next[st.id]) {
          next[st.id] = generateEnquiryRefCode();
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [stations]);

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
    const corridor = params.get('corridor');
    if (corridor && HIGHWAY_CORRIDORS.some((item) => item.id === corridor)) setSelectedCorridor(corridor);
    const qUrl = params.get('q') || '';
    const areaUrl = params.get('area') || params.get('town') || '';
    const stateUrl = params.get('state') || '';
    const distUrl = params.get('district') || '';
    const vUrl = (params.get('vehicle') || '').toUpperCase();
    setBookableOnly(['1', 'true'].includes(params.get('bookableOnly') || '') || vUrl === 'BOOKABLE');
    const count = Number(params.get('cylinders'));
    const mappedV: StationVehicleFilter =
      vUrl === 'CAR' || vUrl === 'TRUCK' || vUrl === 'BUS' || vUrl === 'BOOKABLE'
        ? (vUrl as StationVehicleFilter)
        : vUrl === 'TRUCK_BUS'
          ? 'TRUCK'
          : initialVehicle;

    setSelectedCylinders(
      Number.isInteger(count) && count >= 1 && count <= 12
        ? count
        : mappedV === 'TRUCK' || mappedV === 'BUS'
          ? 4
          : 1,
    );

    if (qUrl || areaUrl || stateUrl || distUrl || vUrl) {
      setSearchQuery(qUrl);
      if (areaUrl) setSelectedArea(areaUrl);
      if (stateUrl) setSelectedState(stateUrl);
      if (distUrl)
        setSelectedDistrict(
          stations.find((st) => locationKey(st.district) === locationKey(distUrl))?.district || distUrl,
        );
      setSelectedVehicle(mappedV === 'BOOKABLE' ? 'ALL' : mappedV);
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

  const localFilteredWithDistance = useMemo(() => {
    const matched = filterStationList(
      stations,
      searchQuery,
      selectedState,
      selectedDistrict,
      selectedArea,
      selectedVehicle,
      selectedCorridor,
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
          : selectedVehicle === 'TRUCK' || !st.supportsCars
            ? st.pricingSummary.classes.TRUCK
            : st.pricingSummary.classes.CAR;
      return cls.exactTotalInr ?? cls.baseInr ?? null;
    };
    if (priceSort === 'low') {
      mapped.sort(
        (a, b) => (resolveSortTariff(a.station) ?? 999999) - (resolveSortTariff(b.station) ?? 999999),
      );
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

  const allRows = localFilteredWithDistance;
  const activeDetailRow = openId ? (allRows.find((r) => r.station.id === openId) ?? null) : null;

  useEffect(() => {
    if (openId && !activeDetailRow) setOpenId(null);
  }, [openId, activeDetailRow]);

  // A disclosure or anti-bot token belongs to one station, even when switching in the split view.
  useEffect(() => {
    setPriceReportOpenId(null);
    setAssistOpenId(null);
    setAssistTurnstileToken(null);
    setPriceTurnstileToken(null);
    setPriceReportPrice('');
    setPriceReportNote('');
  }, [openId]);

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
    window.dispatchEvent(
      new CustomEvent('hsr:overlay-change', {
        detail: { open: Boolean(openId || bookingStation) },
      }),
    );
  }, [openId, bookingStation]);

  useEffect(() => {
    if (!openId || !isDesktopViewport || bookingStation) return;
    drawerCloseBtnRef.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeDetailDrawer();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [openId, isDesktopViewport, bookingStation]);
  const totalCount = allRows.length;
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('hsr:station-filter-change', {
        detail: {
          visibleCount: totalCount,
          areaQuery: searchQuery || selectedArea || selectedDistrict,
        },
      }),
    );
  }, [totalCount, searchQuery, selectedArea, selectedDistrict]);

  const resetFilters = () => {
    setBookableOnly(false);
    setPriceSort('recommended');
    setSelectedCylinders(1);
    setGpsCoords(null);
    setGpsStatus('idle');
    setGpsNotice('');
    applyFilters('', '', '', '', 'ALL', '');
  };
  const initialLimit = isMobileViewport ? 6 : 10;
  const visibleRows = showAllCards ? allRows : allRows.slice(0, initialLimit);
  const hasMoreCards = !showAllCards && totalCount > initialLimit;

  const applyFilters = (
    nextSearch: string,
    nextState: string,
    nextDist: string,
    nextArea: string,
    nextVehicle: StationVehicleFilter,
    nextCorridor: string = selectedCorridor,
  ) => {
    setOpenId(null);
    setSearchQuery(nextSearch);
    setSelectedState(nextState);
    setSelectedDistrict(nextDist);
    setSelectedArea(nextArea);
    setSelectedVehicle(nextVehicle);
    setSelectedCorridor(nextCorridor);
    setShowAllCards(false);
  };

  const handleUseMyLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsNotice(
        hi ? 'लोकेशन बंद है — नीचे राज्य और ज़िला चुनें।' : 'Location off — pick your State & District below.',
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
      },
      () => {
        setGpsStatus('idle');
        setGpsNotice(
          hi ? 'लोकेशन बंद है — नीचे राज्य और ज़िला चुनें।' : 'Location off — pick your State & District below.',
        );
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const trackOutboundClick = (
    stationId: string,
    channel: 'WHATSAPP' | 'CALL' | 'DIRECTIONS' | 'BOOK_NOW',
    refCode: string,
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
        navigator.sendBeacon(
          '/api/public/track-outbound/',
          new Blob([payload], { type: 'application/json' }),
        );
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
          text: hi ? 'कृपया आगे बढ़ने से पहले सहमति चेकबॉक्स चुनें।' : 'Please tick the consent box before submitting.',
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
            text:
              json?.error?.message ||
              (hi
                ? 'कृपया 10 अंकों का मान्य WhatsApp नंबर दर्ज करें।'
                : 'Please enter a valid 10-digit WhatsApp number.'),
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
                ? 'अनुरोध दर्ज हो गया! HSR टीम जल्द संपर्क करेगी।'
                : 'Request recorded! HSR will coordinate on WhatsApp.'),
          },
        }));
        setAssistPhone('');
        setAssistConsentById((prev) => ({ ...prev, [st.id]: false }));
      }
    } catch {
      setAssistFeedback((prev) => ({
        ...prev,
        [st.id]: {
          ok: false,
          text: hi ? 'नेटवर्क त्रुटि। पुनः प्रयास करें।' : 'Network error. Please try again.',
        },
      }));
    } finally {
      setAssistSubmitting(false);
    }
  };

  const activeCorridorObj = HIGHWAY_CORRIDORS.find((c) => c.id === selectedCorridor);
  const hasActiveFilter = Boolean(
    searchQuery.trim() ||
    selectedState ||
    selectedDistrict ||
    selectedArea ||
    selectedCorridor ||
    selectedVehicle !== 'ALL' ||
    bookableOnly ||
    gpsCoords ||
    priceSort !== 'recommended' ||
    selectedCylinders !== 1,
  );
  const waDeskDigits = deskWhatsapp ? deskWhatsapp.replace(/\D/g, '') : '919910055355';
  const helplinePhone = deskPhone || '+919910055355';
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
  const extraSsrRows = allRows;

  const kindFor = (st: PublicStationItem) =>
    selectedVehicle === 'BUS'
      ? 'BUS'
      : selectedVehicle === 'TRUCK' || (selectedVehicle === 'ALL' && !st.supportsCars)
        ? 'TRUCK'
        : 'CAR';
  const reference = (st: PublicStationItem) => (hydrated && waRefByStation[st.id]) || SSR_WA_REF_FALLBACK;
  const detail = activeDetailRow?.station;
  const listedId =
    detail && isListedContact(detail.id, detail.onboardingStatus, detail.bookingConsent) ? detail.id : null;
  const [contact, setContact] = useState<{
    id: string;
    phone: string;
    whatsapp: string;
  } | null>(null);
  useEffect(() => {
    setContact(null);
    if (!listedId) return;
    const controller = new AbortController();
    fetch('/api/public/station-contact/?id=' + encodeURIComponent(listedId), {
      signal: controller.signal,
    })
      .then(async (response) =>
        response.ok ? (response.json() as Promise<{ phone: string; whatsapp: string }>) : null,
      )
      .then((data) => {
        if (!controller.signal.aborted)
          setContact({
            id: listedId,
            phone: data?.phone || '',
            whatsapp: data?.whatsapp || '',
          });
      })
      .catch(() => {
        if (!controller.signal.aborted) setContact({ id: listedId, phone: '', whatsapp: '' });
      });
    return () => controller.abort();
  }, [listedId]);

  const primaryAction = (st: PublicStationItem) => {
    if (!st.canBookOnline || selectedCylinders > 6)
      return (
        <a
          href={'tel:' + helplinePhone}
          className="desk-link"
          onClick={() => trackOutboundClick(st.id, 'CALL', reference(st))}
        >
          {hi ? 'HSR से पूछें' : 'HSR Desk'}
        </a>
      );
    const label = hi ? 'स्लॉट बुक करें' : 'Book Slot';
    if (!enableInPageBooking) {
      const params = new URLSearchParams(bookContextQs);
      params.set('vehicle', kindFor(st));
      return (
        <a className="hsr-btn-book" href={`/book/${st.id}/?${params}`}>
          {label}
        </a>
      );
    }
    return (
      <button
        className="hsr-btn-book"
        type="button"
        onClick={() => {
          trackOutboundClick(st.id, 'BOOK_NOW', reference(st));
          setBookingStation(st);
        }}
      >
        {label}
      </button>
    );
  };
  const renderDetails = (st: PublicStationItem) => {
    const direct = contact?.id === st.id ? contact : null;
    const isAssistOpen = assistOpenId === st.id;
    const feedback = assistFeedback[st.id];
    const message = buildStationWhatsAppEnquiryMessage({
      stationName: st.name,
      townOrArea: st.cityOrHub,
      pesoLicenseNo: st.pesoLicense,
      vehicleLabel: kindFor(st),
      refCode: reference(st),
      hindi: hi,
    });
    return (
      <>
        <header className="pane-head">
          {!isDesktopViewport && (
            <button type="button" onClick={() => closeDetailDrawer()}>
              {hi ? '← वापस' : '← Back'}
            </button>
          )}
          <h2 id="hsr-drawer-title">{st.name}</h2>
          <button
            type="button"
            className="hsr-drawer-close"
            ref={drawerCloseBtnRef}
            aria-label={hi ? 'विवरण बंद करें' : 'Close station details'}
            onClick={() => closeDetailDrawer()}
          >
            <X size={21} />
          </button>
        </header>
        <div className="pane-body">
          <StationDetailsView
            station={st}
            hi={hi}
            refCode={reference(st)}
            onDirections={() => trackOutboundClick(st.id, 'DIRECTIONS', reference(st))}
          />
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
          </div>

          {priceReportOpenId === st.id && (
            <form className="hsr-price-report-form" onSubmit={(e) => handlePriceReportSubmit(e, st)}>
              <label
                className="hsr-price-report-label"
                style={{
                  gridColumn: '1 / -1',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                }}
              >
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
            <p className="hsr-assist-msg is-ok" role="status">
              {priceReportFeedback[st.id]}
            </p>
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
        </div>
        <footer className="pane-actions">
          {listedId && !direct ? (
            <span role="status">{hi ? 'संपर्क लोड हो रहा है…' : 'Loading contact…'}</span>
          ) : (
            <>
              <a
                href={
                  'https://wa.me/' +
                  (direct?.whatsapp || waDeskDigits) +
                  '?text=' +
                  encodeURIComponent(message)
                }
                target="_blank"
                rel="noreferrer"
                onClick={() => {
                  trackOutboundClick(st.id, 'WHATSAPP', reference(st));
                  setWaRefByStation((prev) => ({
                    ...prev,
                    [st.id]: generateEnquiryRefCode(),
                  }));
                }}
              >
                {direct?.whatsapp ? 'WhatsApp' : hi ? 'HSR को संदेश' : 'WhatsApp HSR Desk'}
              </a>
              {listedId
                ? direct?.phone && (
                    <a
                      href={'tel:' + direct.phone}
                      onClick={() => trackOutboundClick(st.id, 'CALL', reference(st))}
                    >
                      {hi ? 'कॉल करें' : 'Call station'}
                    </a>
                  )
                : primaryAction(st)}
            </>
          )}
        </footer>
      </>
    );
  };

  return (
    <div className="hsr-finder-wrap" data-hydrated={hydrated ? 'true' : 'false'}>
      {bookingStation && (
        <BookingBottomSheet
          stations={stations}
          initialStationId={bookingStation.id}
          locale={locale}
          initialVehicleClass={kindFor(bookingStation)}
          stationPhone={helplinePhone}
          initialCylinders={selectedCylinders}
          onClose={() => setBookingStation(null)}
        />
      )}

      {showSearch && (
        <form
          className="search-dock"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setOpenId(null);
            setMoreFiltersOpen(false);
            results.current?.focus({ preventScroll: true });
            results.current?.scrollIntoView({ block: 'start' });
          }}
        >
          <div className="location-field">
            <label>
              {hi ? 'स्थान' : 'Location'}
              <input
                type="search"
                id={enableFilterIds ? 'hsr-search-input' : undefined}
                placeholder={hi ? 'शहर, ज़िला या स्टेशन' : 'Town, district or station'}
                value={searchQuery}
                onChange={(e) =>
                  applyFilters(e.target.value, selectedState, selectedDistrict, selectedArea, selectedVehicle)
                }
              />
            </label>{' '}
            <button
              type="button"
              id={enableFilterIds ? 'hsr-gps-btn' : undefined}
              onClick={handleUseMyLocation}
              disabled={gpsStatus === 'locating'}
            >
              <Navigation size={16} />
              {gpsStatus === 'locating' ? '…' : hi ? 'मेरे पास' : 'Near me'}
            </button>
          </div>
          <label>
            {hi ? 'वाहन' : 'Vehicle'}
            <select
              id="hsr-vehicle-select"
              value={selectedVehicle}
              onChange={(e) => {
                const kind = e.target.value as StationVehicleFilter;
                setSelectedCylinders(kind === 'BUS' || kind === 'TRUCK' ? 4 : 1);
                applyFilters(searchQuery, selectedState, selectedDistrict, selectedArea, kind);
              }}
            >
              <option value="ALL">{hi ? 'सभी वाहन' : 'All vehicles'}</option>
              <option value="CAR">{hi ? 'कार / ऑटो' : 'Car / Auto'}</option>
              <option value="TRUCK">{hi ? 'ट्रक' : 'Truck'}</option>
              <option value="BUS">{hi ? 'बस' : 'Bus'}</option>
            </select>
          </label>
          <label>
            {hi ? 'सिलेंडर' : 'Cylinders'}
            <select value={selectedCylinders} onChange={(e) => setSelectedCylinders(Number(e.target.value))}>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                  {i >= 6 ? (hi ? ' · फ्लीट' : ' · Fleet') : ''}
                </option>
              ))}
            </select>
          </label>
          <button className="hsr-btn-book" type="submit">
            {hi ? 'केंद्र खोजें' : 'Find centres'}
          </button>
        </form>
      )}
      <div className="finder-tools">
        <button
          type="button"
          id="hsr-more-filters-btn"
          aria-controls="hsr-more-filters-panel"
          aria-expanded={moreFiltersOpen}
          onClick={() => setMoreFiltersOpen(!moreFiltersOpen)}
        >
          <SlidersHorizontal size={16} />
          {hi ? 'फ़िल्टर' : 'Filters'}
        </button>
        {hasActiveFilter && (
          <button type="button" onClick={resetFilters}>
            {hi ? 'हटाएँ' : 'Reset'}
          </button>
        )}
      </div>
      {gpsNotice && <p role="status">{gpsNotice}</p>}
      <div className="finder-filters" id="hsr-more-filters-panel" hidden={!moreFiltersOpen}>
        <label className="hsr-rural-control" htmlFor={enableFilterIds ? 'hsr-state-select' : undefined}>
          <span className="hsr-rural-label">{hi ? 'राज्य (State)' : 'State'}</span>
          <select
            id={enableFilterIds ? 'hsr-state-select' : undefined}
            className="hsr-select"
            value={selectedState}
            onChange={(e) =>
              applyFilters(searchQuery, e.target.value, '', '', selectedVehicle, selectedCorridor)
            }
          >
            <option value="">{hi ? 'सभी NCR' : 'All NCR'}</option>
            {availableStates.map((stName) => (
              <option key={stName} value={stName}>
                {stName}
              </option>
            ))}
          </select>
        </label>

        <label className="hsr-rural-control" htmlFor={enableFilterIds ? 'hsr-district-select' : undefined}>
          <span className="hsr-rural-label">{hi ? 'ज़िला / शहर (District)' : 'District / Town'}</span>
          <select
            id={enableFilterIds ? 'hsr-district-select' : undefined}
            className="hsr-select"
            value={selectedDistrict}
            onChange={(e) =>
              applyFilters(searchQuery, selectedState, e.target.value, '', selectedVehicle, selectedCorridor)
            }
          >
            <option value="">{hi ? 'सभी शहर / ज़िले' : 'All Districts / Towns'}</option>
            {availableDistrictOptions.map((dist) => (
              <option key={dist} value={dist}>
                {dist}
              </option>
            ))}
          </select>
        </label>

        <label>
          {hi ? 'मार्ग' : 'Route'}
          <select
            value={selectedCorridor}
            onChange={(e) =>
              applyFilters(searchQuery, selectedState, selectedDistrict, '', selectedVehicle, e.target.value)
            }
          >
            <option value="">{hi ? 'सभी मार्ग' : 'All routes'}</option>
            {HIGHWAY_CORRIDORS.map((c) => (
              <option value={c.id} key={c.id}>
                {hi ? c.labelHi : c.labelEn}
              </option>
            ))}
          </select>
        </label>
        <label>
          {hi ? 'क्रम' : 'Sort by'}
          <select
            id="hsr-price-sort"
            value={priceSort}
            onChange={(e) => setPriceSort(e.target.value as typeof priceSort)}
          >
            <option value="recommended">{hi ? 'अनुशंसित' : 'Recommended'}</option>
            <option value="low">{hi ? 'कम शुल्क पहले' : 'Lowest price'}</option>
            <option value="high">{hi ? 'अधिक शुल्क पहले' : 'Highest price'}</option>
          </select>
        </label>
      </div>
      <div className="finder-count" ref={results} tabIndex={-1}>
        <span role="status">
          {totalCount + (hi ? ' केंद्र' : totalCount === 1 ? ' centre' : ' centres')}
          {gpsCoords && (hi ? ' · दूरी के अनुसार' : ' · nearest first')}
        </span>
        <label>
          <input type="checkbox" checked={bookableOnly} onChange={(e) => setBookableOnly(e.target.checked)} />
          {hi ? 'ऑनलाइन बुकिंग' : 'Book online only'}
        </label>
      </div>
      {selectedArea && (
        <button
          className="town-reset"
          onClick={() => applyFilters(searchQuery, selectedState, selectedDistrict, '', selectedVehicle)}
        >
          {selectedArea} ×
        </button>
      )}
      {/* EMPTY STATE OR RESPONSIVE PROGRESSIVE GRID */}
      {totalCount === 0 ? (
        <div className="hsr-empty-box">
          <h3>
            {hi
              ? 'यहाँ अभी कोई स्टेशन सूचीबद्ध नहीं है'
              : 'No stations listed here yet — Call HSR or Suggest a Station'}
          </h3>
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
                  : `Hi HSR, please suggest a CNG hydrotesting station near ${selectedArea || activeCorridorObj?.labelEn || 'my town'}.`,
              )}`}
              target="_blank"
              rel="noreferrer"
              className="hsr-btn-primary"
            >
              <MessageCircle size={15} aria-hidden="true" />
              {hi ? 'स्टेशन सुझाएँ (WhatsApp)' : 'Suggest a Station'}
            </a>
            {hasActiveFilter && (
              <button type="button" className="hsr-btn-secondary" onClick={resetFilters}>
                {hi ? 'सभी NCR केंद्र देखें' : 'Show All NCR Stations'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className={activeDetailRow && isDesktopViewport ? 'station-split has-pane' : 'station-split'}>
            <div className="hsr-station-list hsr-stations-grid">
              {visibleRows.map(({ station: st, approxKm }) => {
                const open = openId === st.id;
                const kind = kindFor(st);
                const priced =
                  st.priceVisibility === 'CONFIRMED' && st.pricingSummary.classes[kind].exactTotalInr != null;
                const rate =
                  selectedCylinders > 6
                    ? hi
                      ? 'फ्लीट शुल्क पूछें'
                      : 'Ask for fleet price'
                    : stationRate(st, kind, selectedCylinders, hi);
                return (
                  <article key={st.id} className="st-card hsr-station-card" data-station-id={st.id}>
                    <h3>
                      <button
                        className="hsr-station-trigger"
                        type="button"
                        aria-expanded={open}
                        aria-controls={open ? 'hsr-station-detail-drawer' : undefined}
                        onClick={(e) => {
                          lastDetailTriggerRef.current = e.currentTarget;
                          setOpenId(open ? null : st.id);
                        }}
                      >
                        {st.name} <ChevronRight size={17} aria-hidden="true" />
                      </button>
                    </h3>
                    <span className="row-meta">
                      {formatAreaDistrictLabel(st.cityOrHub, st.district, st.state)}
                      {approxKm != null && ' · ' + approxKm + ' km'}
                      {st.isSponsored && (hi ? ' · प्रायोजित' : ' · Sponsored')}
                      {st.reviewCount >= 3 && st.avgRating != null && ' · ★ ' + st.avgRating.toFixed(1)}
                      {!st.pesoValid && (hi ? ' · लाइसेंस जाँचें' : ' · Check licence')}
                    </span>
                    <span className="row-price">
                      {tileConfig.showPrice && (
                        <>
                          <strong>{rate}</strong>
                          {priced && selectedCylinders <= 6 && (
                            <small>
                              {
                                (hi
                                  ? { CAR: 'कार', BUS: 'बस', TRUCK: 'ट्रक' }
                                  : { CAR: 'Car', TRUCK: 'Truck', BUS: 'Bus' })[kind]
                              }{' '}
                              · {selectedCylinders}{' '}
                              {hi ? 'सिलेंडर' : selectedCylinders === 1 ? 'cylinder' : 'cylinders'} ·{' '}
                              {hi ? 'GST सहित' : 'incl. GST'}
                            </small>
                          )}
                        </>
                      )}
                    </span>
                    <div className="row-action">
                      {isListedContact(st.id, st.onboardingStatus, st.bookingConsent) ? (
                        <span>{hi ? 'संपर्क' : 'Contact'} →</span>
                      ) : (
                        primaryAction(st)
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
            {activeDetailRow &&
              (isDesktopViewport ? (
                <aside
                  key={activeDetailRow.station.id}
                  id="hsr-station-detail-drawer"
                  aria-labelledby="hsr-drawer-title"
                  className="station-pane"
                >
                  {renderDetails(activeDetailRow.station)}
                </aside>
              ) : (
                <MobileDetails key={activeDetailRow.station.id} onClose={() => closeDetailDrawer()}>
                  {renderDetails(activeDetailRow.station)}
                </MobileDetails>
              ))}
          </div>
          <div className="hsr-show-all-wrap">
            {hasMoreCards && (
              <button type="button" className="hsr-show-all-btn" onClick={() => setShowAllCards(true)}>
                {hi ? `सभी (${totalCount}) स्टेशन देखें` : `Show All (${totalCount}) Stations`}
              </button>
            )}
            <a href={`/pricing/${pricingContextQs ? `?${pricingContextQs}` : ''}`} className="hsr-dir-link">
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
                <a tabIndex={-1} key={extraSt.id} href={stationPath(extraSt, hi)}>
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
