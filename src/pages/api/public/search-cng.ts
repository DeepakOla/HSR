import type { APIRoute } from 'astro';
import { getDb, queryAll } from '../../../lib/db';
import { jsonResponse } from '../../../lib/utils';

interface StationRecord {
  id: string;
  station_name: string;
  is_hsr_flagship: number;
  peso_approval_no: string;
  peso_doc_no: string;
  address_line: string;
  landmark: string;
  pincode: string;
  lat: number;
  lng: number;
  car_price_inr: number;
  price_transparency_note: string;
  median_turnaround_mins: number;
  accepts_maruti_eeco: number;
  supports_heavy_trucks: number;
  booking_mode_summary: string;
  refund_policy_summary: string;
  deduplication_and_audit_note: string;
  license_verification_badge: string;
}

const HUBS: Record<string, { lat: number; lng: number; label: string }> = {
  'gurugram-rewari': { lat: 28.3245, lng: 76.782, label: 'Pataudi / Rewari–Pataudi Highway Corridor' },
  gurugram: { lat: 28.4595, lng: 77.0266, label: 'Gurugram City (Rajiv Chowk / Sohna Rd)' },
  manesar: { lat: 28.3537, lng: 76.9388, label: 'IMT Manesar / Bilaspur Chowk (NH-48)' },
  dharuhera: { lat: 28.2054, lng: 76.7946, label: 'Dharuhera / Bhiwadi Bypass (NH-48)' },
  rewari: { lat: 28.192, lng: 76.6186, label: 'Rewari City / Mahendergarh Rd / Sec-1' },
  bahadurgarh: { lat: 28.6924, lng: 76.924, label: 'Bahadurgarh / Jhajjar' },
  faridabad: { lat: 28.4089, lng: 77.3178, label: 'Faridabad / Ballabhgarh' },
};

const FALLBACK_STATIONS: StationRecord[] = [
  {
    id: 'hsr-primary',
    station_name: 'HSR Green Energy (Rewari Corridor)',
    is_hsr_flagship: 1,
    peso_approval_no: 'SETUP_REQUIRED',
    peso_doc_no: 'FORM-GCT',
    address_line: 'Rewari Industrial Corridor (NH-48), Rewari, Haryana 123401',
    landmark: 'Near NH-48 Express Exit & Toll Plaza',
    pincode: '123401',
    lat: 28.195,
    lng: 76.625,
    car_price_inr: 2950,
    price_transparency_note: 'Direct slot booking with transparent gate vs online breakdown',
    median_turnaround_mins: 120,
    accepts_maruti_eeco: 1,
    supports_heavy_trucks: 1,
    booking_mode_summary: 'Online appointment slot or phone/WhatsApp coordination',
    refund_policy_summary: '12-hour free cancellation window; full refund on station fault',
    deduplication_and_audit_note: 'Corridor hub awaiting final facility PESO license activation.',
    license_verification_badge: 'PRE_LAUNCH_PENDING',
  },
];

const FEEDER_WARNINGS = [
  {
    business_name: 'Unregistered Roadside Retrofit Garages',
    claimed_location: 'Highway Bypasses & Unlisted Workshops',
    consumer_risk_explanation: 'Garages without an active PESO Form GCT hydrotesting plant often outsource cylinder transport for a markup and add 24–48 hours of vehicle downtime.',
  },
  {
    business_name: 'Unverified Compliance Plates Without Form C',
    claimed_location: 'Verify Always via online.peso.gov.in',
    consumer_risk_explanation: 'Ensure every tested cylinder receives an official PESO Form C / digital endorsement traceable to an active Form GCT plant license.',
  },
];

function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  // Multiply by road winding curvature factor (approx 1.28x straight line)
  return Math.round(R * c * 1.28 * 10) / 10;
}

export const GET: APIRoute = async ({ url, locals }) => {
  const hubParam = url.searchParams.get('hub') || 'gurugram-rewari';
  const vehicleFilter = url.searchParams.get('vehicle') || 'ALL';
  const latParam = url.searchParams.get('lat');
  const lngParam = url.searchParams.get('lng');

  let liveStations: StationRecord[] = [];
  try {
    const db = getDb({ locals } as any);
    const dbRows = await queryAll<any>(
      db,
      `SELECT id, name, peso_license_no, address_line, district, city_or_hub, pincode,
              latitude, longitude, car_station_tariff_inr, supports_cars,
              supports_heavy_trucks_buses, onboarding_status, is_owned_by_hsr, peso_valid_until
       FROM stations
       WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
       ORDER BY is_owned_by_hsr DESC, avg_rating DESC`
    );
    liveStations = dbRows.map((row) => ({
      id: row.id,
      station_name: row.name,
      is_hsr_flagship: Number(row.is_owned_by_hsr ?? 0),
      peso_approval_no: row.peso_license_no || 'PENDING_VERIFICATION',
      peso_doc_no: 'FORM-GCT',
      address_line: row.address_line,
      landmark: `${row.city_or_hub}, ${row.district}`,
      pincode: row.pincode || '123401',
      lat: Number(row.latitude ?? 28.195),
      lng: Number(row.longitude ?? 76.625),
      car_price_inr: Number(row.car_station_tariff_inr ?? 1800),
      price_transparency_note: 'Station gate tariff shown separately from any platform booking fee',
      median_turnaround_mins: 120,
      accepts_maruti_eeco: Number(row.supports_cars ?? 1),
      supports_heavy_trucks: Number(row.supports_heavy_trucks_buses ?? 0),
      booking_mode_summary: row.onboarding_status === 'PARTNER_ACTIVE' ? 'Instant Mon-Fri slot reservation' : 'Directory listing only',
      refund_policy_summary: '12-hour free cancellation; full refund if station cancels',
      deduplication_and_audit_note: row.peso_valid_until ? `PESO License Valid Until ${row.peso_valid_until}` : 'PESO verification in progress',
      license_verification_badge: row.onboarding_status,
    }));
  } catch {
    // Fallback below if stations table is unavailable
  }

  const sourceStations = liveStations.length > 0 ? liveStations : FALLBACK_STATIONS;

  let originLat: number;
  let originLng: number;
  let originLabel: string;

  if (latParam && lngParam && !isNaN(Number(latParam)) && !isNaN(Number(lngParam))) {
    originLat = Number(latParam);
    originLng = Number(lngParam);
    originLabel = 'Your Current GPS Location';
  } else {
    const hub = HUBS[hubParam] || HUBS['gurugram-rewari'];
    originLat = hub.lat;
    originLng = hub.lng;
    originLabel = hub.label;
  }

  // Filter stations based on vehicle type
  const filtered = sourceStations.filter((s) => {
    if (vehicleFilter === 'EECO') {
      return s.accepts_maruti_eeco === 1;
    }
    if (vehicleFilter === 'TRUCK_BUS') {
      return s.supports_heavy_trucks === 1;
    }
    return true;
  });

  // Calculate road distance and drive time
  const enriched = filtered.map((st) => {
    const roadDistanceKm = calculateDistanceKm(originLat, originLng, st.lat, st.lng);
    // Estimated drive speed ~42 km/h average in Haryana NCR corridors
    const estimatedDriveMins = Math.max(12, Math.round((roadDistanceKm / 42) * 60));
    return {
      ...st,
      roadDistanceKm,
      estimatedDriveMins,
    };
  });

  // Sort: HSR flagship first, then by ascending road distance
  enriched.sort((a, b) => {
    if (a.is_hsr_flagship && !b.is_hsr_flagship) return -1;
    if (!a.is_hsr_flagship && b.is_hsr_flagship) return 1;
    return a.roadDistanceKm - b.roadDistanceKm;
  });

  return jsonResponse({
    origin: {
      lat: originLat,
      lng: originLng,
      label: originLabel,
    },
    filter: {
      hub: hubParam,
      vehicle: vehicleFilter,
    },
    stations: enriched,
    feederWarnings: FEEDER_WARNINGS,
  });
};
