import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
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
  Star,
  Truck,
} from 'lucide-react';
import type { PublicStationItem } from '../../lib/stations-public';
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
}

const DEFAULT_AREAS = [
  { value: 'rewari', labelEn: 'Rewari', labelHi: 'रेवाड़ी' },
  { value: 'dharuhera', labelEn: 'Dharuhera', labelHi: 'धारूहेड़ा' },
  { value: 'manesar', labelEn: 'Manesar', labelHi: 'मानेसर' },
  { value: 'gurugram', labelEn: 'Gurugram', labelHi: 'गुरुग्राम' },
  { value: 'bhiwadi', labelEn: 'Bhiwadi', labelHi: 'भिवाड़ी' },
] as const;

const CORRIDOR_HUBS: Record<string, { lat: number; lng: number; label: string }> = {
  rewari: { lat: 28.192, lng: 76.6186, label: 'Rewari Corridor' },
  manesar: { lat: 28.3537, lng: 76.9388, label: 'IMT Manesar (NH-48)' },
  dharuhera: { lat: 28.2054, lng: 76.7946, label: 'Dharuhera / Bhiwadi Bypass' },
  gurugram: { lat: 28.4595, lng: 77.0266, label: 'Gurugram City Center' },
  bhiwadi: { lat: 28.2084, lng: 76.845, label: 'Bhiwadi Industrial Area' },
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
  area: string,
  vehicle: StationVehicleFilter
): PublicStationItem[] {
  const q = search.trim().toLowerCase();
  const a = area.trim().toLowerCase();
  return stations.filter((st) => {
    const matchSearch = !q || st.searchText.includes(q);
    const matchArea = !a || st.searchText.includes(a);
    const matchVehicle =
      vehicle === 'ALL' ||
      (vehicle === 'CAR' && st.supportsCars) ||
      (vehicle === 'TRUCK' && st.supportsHeavyTrucks) ||
      (vehicle === 'BOOKABLE' && st.canBookOnline);
    return matchSearch && matchArea && matchVehicle;
  });
}

export default function StationFinder({
  stations,
  locale = 'en',
  initialArea = '',
  initialVehicle = 'ALL',
  showSearch = false,
  showBookableFilter = false,
  showGpsSort = false,
  enableFilterIds = false,
  deskPhone = null,
  deskWhatsapp = null,
  directoryHref,
  emptyActionHref,
  emptyActionLabel,
}: Props) {
  const hi = locale === 'hi';
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedArea, setSelectedArea] = useState<string>(initialArea.toLowerCase());
  const [selectedVehicle, setSelectedVehicle] = useState<StationVehicleFilter>(initialVehicle);
  const [openId, setOpenId] = useState<string | null>(stations[0]?.id ?? null);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'locating' | 'active'>('idle');

  const areaOptions = useMemo(() => {
    const seen = new Set(DEFAULT_AREAS.map((a) => a.value));
    const extras: { value: string; labelEn: string; labelHi: string }[] = [];
    for (const st of stations) {
      const distVal = st.district.trim().toLowerCase();
      if (distVal && !seen.has(distVal as any)) {
        seen.add(distVal as any);
        extras.push({ value: distVal, labelEn: st.district.trim(), labelHi: st.district.trim() });
      }
    }
    return [...DEFAULT_AREAS, ...extras];
  }, [stations]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let nextSearch = searchQuery;
    let nextArea = selectedArea;
    let nextVehicle = selectedVehicle;

    const params = new URLSearchParams(window.location.search);
    const paramArea = (params.get('area') || '').trim().toLowerCase();
    const paramVehicle = normalizeVehicleParam(params.get('vehicle'));

    if (paramArea) {
      const hasOption = areaOptions.some((o) => o.value === paramArea);
      if (hasOption) nextArea = paramArea;
      else if (showSearch) nextSearch = paramArea;
    }
    if (paramVehicle) {
      nextVehicle = paramVehicle;
    }

    if (enableFilterIds) {
      const domSearch = document.getElementById('st-search') as HTMLInputElement | null;
      const domArea = document.getElementById('st-area') as HTMLSelectElement | null;
      const domVeh = document.getElementById('st-vehicle') as HTMLSelectElement | null;
      if (domSearch && domSearch.value) nextSearch = domSearch.value;
      if (domArea && domArea.value) nextArea = domArea.value.toLowerCase();
      if (domVeh && domVeh.value && domVeh.value !== selectedVehicle) {
        const parsed = normalizeVehicleParam(domVeh.value);
        if (parsed) nextVehicle = parsed;
      }
    }

    if (nextSearch !== searchQuery || nextArea !== selectedArea || nextVehicle !== selectedVehicle) {
      setSearchQuery(nextSearch);
      setSelectedArea(nextArea);
      setSelectedVehicle(nextVehicle);
      const nextMatches = filterStationList(stations, nextSearch, nextArea, nextVehicle);
      setOpenId(nextMatches[0]?.id ?? null);
    }
    // Run once on hydration to sync URL params & any pre-hydration DOM interaction.
  }, []);

  const filteredWithDistance = useMemo(() => {
    const matched = filterStationList(stations, searchQuery, selectedArea, selectedVehicle);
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

    return mapped;
  }, [stations, searchQuery, selectedArea, selectedVehicle, gpsCoords, showGpsSort]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(
      new CustomEvent('hsr:station-filter-change', {
        detail: {
          visibleCount: filteredWithDistance.length,
          areaQuery: (searchQuery || selectedArea).trim(),
        },
      })
    );
  }, [filteredWithDistance.length, searchQuery, selectedArea]);

  const applyFilters = (nextSearch: string, nextArea: string, nextVehicle: StationVehicleFilter) => {
    setSearchQuery(nextSearch);
    setSelectedArea(nextArea);
    setSelectedVehicle(nextVehicle);
    const nextMatches = filterStationList(stations, nextSearch, nextArea, nextVehicle);
    setOpenId(nextMatches[0]?.id ?? null);
  };

  const resetFilters = () => {
    setGpsCoords(null);
    setGpsStatus('idle');
    applyFilters('', '', 'ALL');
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

  const hasActiveFilter = Boolean(searchQuery.trim() || selectedArea || selectedVehicle !== 'ALL');
  const waDeskDigits = deskWhatsapp ? deskWhatsapp.replace(/\D/g, '') : '';

  return (
    <div className="hsr-finder-wrap" data-hydrated="true">
      {/* LIVE FILTER BAR */}
      <div
        className="hsr-filter-bar"
        role="search"
        aria-label={hi ? 'टेस्टिंग केंद्र फ़िल्टर करें' : 'Filter testing stations'}
      >
        {showSearch && (
          <div className="hsr-filter-group">
            <label htmlFor={enableFilterIds ? 'st-search' : 'hsr-st-search'} className="hsr-filter-label">
              <Search size={13} aria-hidden="true" />
              {hi ? 'केंद्र या PESO नंबर खोजें' : 'Search Centre / PESO'}
            </label>
            <input
              type="search"
              id={enableFilterIds ? 'st-search' : 'hsr-st-search'}
              className="hsr-search-input"
              value={searchQuery}
              placeholder={hi ? 'शहर, जिला, PESO लाइसेंस...' : 'Search city, district, PESO license...'}
              onChange={(e) => applyFilters(e.target.value, selectedArea, selectedVehicle)}
            />
          </div>
        )}

        <div className="hsr-filter-group">
          <label htmlFor={enableFilterIds ? 'st-area' : 'hsr-corridor-select'} className="hsr-filter-label">
            <MapPin size={13} aria-hidden="true" />
            {hi ? 'क्षेत्र / कॉरिडोर' : 'Area / Corridor'}
          </label>
          <select
            id={enableFilterIds ? 'st-area' : 'hsr-corridor-select'}
            className="hsr-select"
            value={selectedArea}
            onChange={(e) => applyFilters(searchQuery, e.target.value, selectedVehicle)}
          >
            <option value="">{hi ? 'सभी क्षेत्र (हरियाणा / NCR)' : 'All Areas (Haryana / NCR)'}</option>
            {areaOptions.map((area) => (
              <option key={area.value} value={area.value}>
                {hi ? area.labelHi : area.labelEn}
              </option>
            ))}
          </select>
        </div>

        <div className="hsr-filter-group">
          <label htmlFor={enableFilterIds ? 'st-vehicle' : 'hsr-vehicle-select'} className="hsr-filter-label">
            <Truck size={13} aria-hidden="true" />
            {hi ? 'वाहन श्रेणी' : 'Vehicle Type'}
          </label>
          <select
            id={enableFilterIds ? 'st-vehicle' : 'hsr-vehicle-select'}
            className="hsr-select"
            value={selectedVehicle}
            onChange={(e) => applyFilters(searchQuery, selectedArea, e.target.value as StationVehicleFilter)}
          >
            <option value="ALL">{hi ? 'सभी वाहन' : 'All Vehicles'}</option>
            <option value="CAR">{hi ? 'कार / टैक्सी / वैन' : 'Cars / Taxis / Vans'}</option>
            <option value="TRUCK">{hi ? 'भारी ट्रक / बस (जंबो सिलेंडर)' : 'Heavy Trucks / Buses (Jumbo Cylinders)'}</option>
            {showBookableFilter && (
              <option value="BOOKABLE">{hi ? 'ऑनलाइन स्लॉट उपलब्ध' : 'Live Bookable Now Only'}</option>
            )}
          </select>
        </div>

        {showGpsSort && (
          <div className="hsr-filter-group">
            <span className="hsr-filter-label">
              <Navigation size={13} aria-hidden="true" />
              {hi ? 'GPS दूरी क्रम' : 'Proximity Sort'}
            </span>
            <button
              type="button"
              id="station-gps-btn"
              className={`hsr-gps-btn ${gpsStatus === 'active' ? 'is-active' : ''}`}
              onClick={handleRequestGps}
            >
              <Navigation size={15} aria-hidden="true" />
              {gpsStatus === 'locating'
                ? hi
                  ? 'लोकेशन खोजी जा रही है...'
                  : 'Locating...'
                : gpsStatus === 'active'
                  ? hi
                    ? 'GPS सक्रिय'
                    : 'GPS Active'
                  : hi
                    ? 'लाइव GPS उपयोग करें'
                    : 'Use Live GPS'}
            </button>
          </div>
        )}
      </div>

      {/* STATUS BAR */}
      <div className="hsr-filter-status">
        <span className="hsr-match-count">
          <Filter size={13} aria-hidden="true" />
          {hi ? (
            <>
              <strong>{filteredWithDistance.length}</strong> प्रमाणित केंद्र दिखाए जा रहे हैं
            </>
          ) : (
            <>
              Showing <strong>{filteredWithDistance.length}</strong> verified{' '}
              {filteredWithDistance.length === 1 ? 'testing station' : 'testing stations'}
            </>
          )}
          {gpsCoords ? ` · ${hi ? 'क्रम:' : 'Sorted near'} ${gpsCoords.label}` : ''}
        </span>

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
      {filteredWithDistance.length === 0 ? (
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
        <div className="hsr-station-list" role="region" aria-live="polite">
          {filteredWithDistance.map(({ station: st, approxKm }) => {
            const isOpen = openId === st.id;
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
                ? 'ऑनलाइन स्लॉट बुकिंग'
                : 'Live Slot Booking'
              : st.pesoValid
                ? hi
                  ? 'प्रमाणित · कॉल / व्हाट्सएप'
                  : 'Verified · Call / WhatsApp'
                : hi
                  ? 'डायरेक्टरी सूची'
                  : 'Directory Listing';

            const statusClass = st.canBookOnline
              ? 'is-live'
              : st.pesoValid
                ? 'is-verified'
                : 'is-listed';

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
                      <span className={`hsr-status-pill ${statusClass}`}>{statusLabel}</span>
                      {approxKm !== null && (
                        <span className="hsr-distance-pill">~{approxKm} km approx.</span>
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
                          <span className="hsr-price-unit">{hi ? '/सिलेंडर' : '/car'}</span>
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
                    {st.pincode ? ` ${st.pincode}` : ''}
                    {st.gstin || st.msmeUdyamNo ? (
                      <>
                        {' '}
                        &bull; <span className="hsr-mono">{st.gstin || st.msmeUdyamNo}</span>
                      </>
                    ) : null}
                  </p>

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
                        {hi ? '2–3 घंटे (300 बार टेस्ट)' : '2–3 Hrs (300 Bar Test)'}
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
                            ? 'सीधा फ़ोन / व्हाट्सएप'
                            : 'Direct Phone / WhatsApp'}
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

                  <div className="hsr-station-actions">
                    <p className="hsr-inclusion-note">
                      {hi
                        ? 'इसमें 300-बार वाटर जैकेट टेस्ट, मोहरबंद पीतल की प्लेट और PESO फॉर्म C प्रमाणपत्र शामिल हैं। 12 घंटे पहले तक निःशुल्क रद्दीकरण।'
                        : 'Includes 300-Bar Water Jacket Test, Stamped Brass Plate & Form C Certificate. 12-hr free cancellation on online slots.'}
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
                      <a href={`/stations/${st.id}/`} className="hsr-btn-dark">
                        {hi ? 'विवरण देखें' : 'Details'}
                      </a>
                      {st.canBookOnline && (
                        <a href={`/book/${st.id}/`} className="hsr-btn-primary">
                          {hi ? 'स्लॉट बुक करें' : 'Select & Book Slot'}
                          <ArrowRight size={16} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
