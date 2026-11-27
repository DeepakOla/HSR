import type { APIRoute } from 'astro';
import { getDb, queryAll } from '../../../lib/db';
import { todayInIndia } from '../../../lib/expiry';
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
  lat: number | null;
  lng: number | null;
  car_price_inr: number | null;
  pricing_display_mode: string;
  pricing_label: string;
  price_transparency_note: string;
  accepts_maruti_eeco: number;
  supports_heavy_trucks: number;
  max_cylinder_length_mm: number | null;
  booking_consent: string;
  can_book_online: boolean;
  contact_phone_e164: string | null;
  whatsapp_phone_e164: string | null;
  google_maps_url: string | null;
  operating_hours_notes: string | null;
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
  bhiwadi: { lat: 28.2084, lng: 76.845, label: 'Bhiwadi Industrial Area' },
  bahadurgarh: { lat: 28.6924, lng: 76.924, label: 'Bahadurgarh / Jhajjar' },
  faridabad: { lat: 28.4089, lng: 77.3178, label: 'Faridabad / Ballabhgarh' },
};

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

// Approximate straight-line Haversine * 1.28 curvature estimate — NOT actual road routing or live drive time.
function calculateApproxDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 1.28 * 10) / 10;
}

export const GET: APIRoute = async ({ url, locals }) => {
  const hubParam = url.searchParams.get('hub') || 'gurugram-rewari';
  const vehicleFilter = url.searchParams.get('vehicle') || 'ALL';
  const latParam = url.searchParams.get('lat');
  const lngParam = url.searchParams.get('lng');
  const todayIst = todayInIndia();

  let liveStations: StationRecord[] = [];
  try {
    const db = getDb({ locals } as any);
    const dbRows = await queryAll<any>(
      db,
      `SELECT id, name, peso_license_no, address_line, district, city_or_hub, pincode,
              latitude, longitude, car_station_tariff_inr, pricing_display_mode,
              supports_cars, supports_heavy_trucks_buses, max_cylinder_length_mm,
              onboarding_status, booking_consent, contact_phone_e164, whatsapp_phone_e164,
              google_maps_url, operating_hours_notes, is_owned_by_hsr, peso_valid_until
       FROM stations
       WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
       ORDER BY CASE WHEN onboarding_status = 'PARTNER_ACTIVE' THEN 0 ELSE 1 END ASC, avg_rating DESC, name ASC`
    );
    liveStations = dbRows.map((row) => {
      const pesoValid = Boolean(row.peso_license_no && row.peso_valid_until && String(row.peso_valid_until) >= todayIst);
      const canBookOnline = row.onboarding_status === 'PARTNER_ACTIVE' && pesoValid && row.booking_consent === 'BOOKING_ENABLED';
      const pricingMode = row.pricing_display_mode === 'CALL_FOR_PRICE' || !row.car_station_tariff_inr ? 'CALL_FOR_PRICE' : 'FIXED';
      const carPrice = pricingMode === 'FIXED' ? Number(row.car_station_tariff_inr) : null;
      return {
        id: row.id,
        station_name: row.name,
        is_hsr_flagship: Number(row.is_owned_by_hsr ?? 0),
        peso_approval_no: row.peso_license_no || 'PENDING_VERIFICATION',
        peso_doc_no: 'FORM-GCT',
        address_line: row.address_line,
        landmark: `${row.city_or_hub}, ${row.district}`,
        pincode: row.pincode || '',
        lat: row.latitude != null ? Number(row.latitude) : null,
        lng: row.longitude != null ? Number(row.longitude) : null,
        car_price_inr: carPrice,
        pricing_display_mode: pricingMode,
        pricing_label: carPrice != null ? `₹${carPrice}` : 'Call for Price',
        price_transparency_note: 'Station gate tariff shown separately from any platform booking fee',
        accepts_maruti_eeco: Number(row.supports_cars ?? 1),
        supports_heavy_trucks: Number(row.supports_heavy_trucks_buses ?? 0),
        max_cylinder_length_mm: row.max_cylinder_length_mm != null ? Number(row.max_cylinder_length_mm) : null,
        booking_consent: row.booking_consent || 'LISTED_ONLY',
        can_book_online: canBookOnline,
        contact_phone_e164: row.contact_phone_e164 || null,
        whatsapp_phone_e164: row.whatsapp_phone_e164 || null,
        google_maps_url: row.google_maps_url || null,
        operating_hours_notes: row.operating_hours_notes || null,
        booking_mode_summary: canBookOnline ? 'Online slot booking enabled' : 'Verified station · Call or WhatsApp',
        refund_policy_summary: '12-hour free cancellation; full refund if station cancels',
        deduplication_and_audit_note: row.peso_valid_until ? `PESO License Valid Until ${row.peso_valid_until}` : 'PESO verification in progress',
        license_verification_badge: row.onboarding_status,
      };
    });
  } catch {
    // Return empty list honestly when DB is unavailable
    liveStations = [];
  }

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

  const filtered = liveStations.filter((s) => {
    if (vehicleFilter === 'EECO' || vehicleFilter === 'CAR') {
      return s.accepts_maruti_eeco === 1;
    }
    if (vehicleFilter === 'TRUCK_BUS') {
      return s.supports_heavy_trucks === 1;
    }
    return true;
  });

  const enriched = filtered.map((st) => {
    const approxDistanceKm =
      st.lat != null && st.lng != null
        ? calculateApproxDistanceKm(originLat, originLng, st.lat, st.lng)
        : null;
    return {
      ...st,
      approxDistanceKm,
    };
  });

  enriched.sort((a, b) => {
    if (a.can_book_online !== b.can_book_online) return a.can_book_online ? -1 : 1;
    if (a.approxDistanceKm == null && b.approxDistanceKm == null) return 0;
    if (a.approxDistanceKm == null) return 1;
    if (b.approxDistanceKm == null) return -1;
    return a.approxDistanceKm - b.approxDistanceKm;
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
    distanceDisclaimer: 'Distances shown are approximate estimates, not live road routing.',
    stations: enriched,
    feederWarnings: FEEDER_WARNINGS,
  });
};
