import React from 'react';
import { MapPin } from 'lucide-react';
import type { PublicStationItem } from '../../lib/stations-public';
import { checkoutPrice, isListedContact, mapEmbed } from '../../lib/stations-shared';
import SellerDetails from '../booking/SellerDetails';
import './StationDetailsView.css';

type Props = {
  station: PublicStationItem;
  hi: boolean;
  refCode: string;
  onDirections?: () => void;
  children?: React.ReactNode;
} & ({ page: true; phone?: string | null } | { page?: false; phone?: never });

export function stationRate(
  st: PublicStationItem,
  kind: 'CAR' | 'BUS' | 'TRUCK',
  count: number,
  hi: boolean,
) {
  if (!(kind === 'CAR' ? st.supportsCars : st.supportsHeavyTrucks)) return hi ? 'सेवा नहीं है' : 'Not offered';
  const rate = st.pricingSummary.classes[kind];
  if (st.priceVisibility === 'CONFIRMED' && rate.exactTotalInr != null)
    return checkoutPrice(rate, count).label;
  if (st.priceVisibility === 'INDICATIVE' && rate.primaryLabel.includes('₹')) {
    return rate.primaryLabel.replace('/cyl', '') + (hi ? ' अनुमानित प्रति सिलेंडर' : ' estimate per cylinder');
  }
  return hi ? 'शुल्क पूछें' : 'Ask for price';
}

export default function StationDetailsView({
  station: st,
  hi,
  page,
  phone,
  refCode,
  children,
  onDirections,
}: Props) {
  const address = st.addressLine || [st.cityOrHub, st.district, st.state].filter(Boolean).join(', ');
  const landmark = st.highwayLandmark?.trim();
  const coords = st.latitude != null && st.longitude != null ? st.latitude + ',' + st.longitude : null;
  const map =
    mapEmbed(st.mapsEmbedUrl) ||
    (coords ? 'https://www.google.com/maps?q=' + coords + '&output=embed' : null);
  const directions = st.directionsUrl || (st.googleMapsUrl?.startsWith('https://') ? st.googleMapsUrl : null);
  const hours = st.operatingHoursNotes?.trim();
  const note = hours?.match(/\s+\(([^()]*?(?:PESO|Justdial|verify live)[^()]*)\)\.?$/i);
  const schedule = note ? hours?.slice(0, note.index) : hours;
  const tracking = { 'data-ref-code': refCode, 'data-station-id': st.id };
  return (
    <div className="station-view">
      {page && <h1>{st.name}</h1>}
      <div className="station-links address-heading">
        <h3>{hi ? 'पता' : 'Address'}</h3>
        {directions && (
          <a
            {...tracking}
            className="slug-outbound-link"
            data-channel="DIRECTIONS"
            target="_blank"
            rel="noreferrer"
            href={directions}
            onClick={onDirections}
          >
            <MapPin size={17} aria-hidden="true" /> {hi ? 'रास्ता देखें' : 'Directions'} ↗
          </a>
        )}
      </div>
      <p className="station-address">
        {landmark && !address.toLowerCase().includes(landmark.toLowerCase()) ? landmark + ', ' : ''}
        {address}
      </p>
      {st.operationalAlert && <p role="note">{st.operationalAlert}</p>}
      <p>
        {hi ? 'समय' : 'Hours'} · {schedule || (hi ? 'समय पूछें' : 'Ask station')}
      </p>
      <h3>{hi ? 'प्रति सिलेंडर स्टेशन शुल्क' : 'Station charge per cylinder'}</h3>
      <dl>
        {(['CAR', 'TRUCK', 'BUS'] as const).map((kind, i) => (
          <div key={kind}>
            <dt>{(hi ? ['कार / ऑटो', 'ट्रक', 'बस'] : ['Car / Auto', 'Truck', 'Bus'])[i]}</dt>
            <dd>{stationRate(st, kind, 1, hi)}</dd>
          </div>
        ))}
      </dl>
      {st.priceVisibility === 'CONFIRMED' && (
        <p className="rate-note">
          {hi ? 'GST शामिल है। HSR बुकिंग शुल्क अलग है।' : 'GST included. Any HSR booking fee is separate.'}
        </p>
      )}
      {map && (
        <iframe
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          title={st.name + (hi ? ' मानचित्र' : ' map')}
          src={map}
        />
      )}
      <div className="station-links">
        {page && phone && isListedContact(st.id, st.onboardingStatus, st.bookingConsent) && (
          <a {...tracking} className="slug-outbound-link" data-channel="CALL" href={'tel:' + phone}>
            {hi ? 'स्टेशन को कॉल करें' : 'Call Station'} · {phone}
          </a>
        )}
        {!page && (
          <a href={'/stations/' + st.id + '/' + (hi ? '?lang=hi' : '')}>
            {hi ? 'समय और समीक्षाएँ' : 'Schedule & reviews'} →
          </a>
        )}
      </div>
      <SellerDetails station={st} hi={hi} hoursNote={note?.[1]} />
      {children}
    </div>
  );
}
