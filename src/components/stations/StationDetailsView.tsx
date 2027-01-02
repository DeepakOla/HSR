import React from 'react';
import { MapPin } from 'lucide-react';
import type { PublicStationItem } from '../../lib/stations-public';
import { checkoutPrice, licenceLabel, mapEmbed } from '../../lib/stations-shared';
import SellerDetails from '../booking/SellerDetails';
import './StationDetailsView.css';

type Props = {
  station: PublicStationItem;
  hi: boolean;
  refCode: string;
  onDirections?: () => void;
  children?: React.ReactNode;
  page?: boolean;
  vehicle?: string;
  count?: number;
};

export function stationRate(
  st: PublicStationItem,
  kind: 'CAR' | 'BUS' | 'TRUCK',
  count: number,
  hi: boolean,
) {
  if (!(kind === 'CAR' ? st.supportsCars : st.supportsHeavyTrucks)) return hi ? 'सेवा नहीं है' : 'Not offered';
  const rate = st.pricingSummary.classes[kind];
  if (st.priceVisibility === 'CONFIRMED' && rate.exactTotalInr != null)
    return checkoutPrice(rate, count).compactLabel!;
  if (st.priceVisibility === 'INDICATIVE' && rate.primaryLabel.includes('₹')) {
    return rate.primaryLabel.replace('/cyl', '') + (hi ? ' अनुमानित प्रति सिलेंडर' : ' estimate per cylinder');
  }
  return hi ? 'शुल्क पूछें' : 'Ask for price';
}

export default function StationDetailsView({
  station: st,
  hi,
  page,
  vehicle = 'CAR',
  count = 1,
  refCode,
  children,
  onDirections,
}: Props) {
  const address = st.addressLine || [st.cityOrHub, st.district, st.state].filter(Boolean).join(', ');
  const licence = licenceLabel(st, hi);
  const coords = st.latitude != null && st.longitude != null ? st.latitude + ',' + st.longitude : null;
  const map =
    mapEmbed(st.mapsEmbedUrl) ||
    (coords || address
      ? 'https://www.google.com/maps?q=' + encodeURIComponent(coords || address) + '&output=embed'
      : null);
  const directions = st.directionsUrl || (st.googleMapsUrl?.startsWith('https://') ? st.googleMapsUrl : null);
  const hours = st.operatingHoursNotes?.trim();
  const note = hours?.match(/\s+\(([^()]*?(?:PESO|Justdial|verify live)[^()]*)\)\.?$/i);
  const schedule = note ? hours?.slice(0, note.index) : hours;
  const tracking = { 'data-ref-code': refCode, 'data-station-id': st.id };
  return (
    <div className="station-view">
      {page && <h1>{st.name}</h1>}
      <p className="licence-line">
        PESO · {licence.code} · {licence.status}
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
      {children}
      <div className="station-links address-heading">
        <h3>{hi ? 'जाँच केंद्र का पता' : 'Workshop Address'}</h3>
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
            <MapPin size={17} aria-hidden="true" /> {hi ? 'रास्ता देखें' : 'Get Directions'} ↗
          </a>
        )}
      </div>
      <p className="station-address">{address}</p>
      {!coords && st.geocodeStatus !== 'VERIFIED_PLACE' && (
        <p className="rate-note">
          {hi
            ? 'अनुमानित स्थान · आने से पहले जाँच स्थल की पुष्टि करें।'
            : 'Approximate location · Confirm the testing entrance before travel.'}
        </p>
      )}
      <p>
        {hi ? 'समय' : 'Hours'} ·{' '}
        {st.closureReported
          ? hi
            ? 'अस्थायी बंद की सूचना · पहले कॉल करें'
            : 'Temporary closure reported · call before travel'
          : !st.canBookOnline
            ? (hi ? 'फ़ोन पर पुष्टि करें' : 'Call to confirm')
            : hi ? 'बुकिंग में उपलब्ध समय देखें' : schedule || 'Check available slots'}
      </p>
      {map && (
        <details className="station-map-disclosure">
          <summary>{hi ? 'नक्शा देखें' : 'Show map'}</summary>
        <iframe
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          title={st.name + (hi ? ' मानचित्र' : ' map')}
          src={map}
        />
        </details>
      )}
      <div className="station-links">
        {!page && (
          <a
            href={
              '/stations/' + st.id + '/?vehicle=' + vehicle + '&cylinders=' + count + (hi ? '&lang=hi' : '')
            }
          >
            {hi ? 'केंद्र का पूरा विवरण' : 'Full station details'} →
          </a>
        )}
      </div>
      <SellerDetails station={st} hi={hi} hoursNote={/^PESO daylight testing applies\.?$/i.test(note?.[1] ?? '') ? (hi ? 'दिन के उजाले में जाँच का नियम लागू है' : 'PESO daylight testing applies') : undefined} />
    </div>
  );
}
