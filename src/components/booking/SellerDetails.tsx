import React from 'react';
import type { PublicStationItem } from '../../lib/stations-public';

type Seller = Pick<
  PublicStationItem,
  'name' | 'legalEntityName' | 'pesoLicense' | 'pesoValidUntil' | 'gstin' | 'registeredAddress' | 'contactPhone'
>;
export default function SellerDetails({ station, hi }: { station: Seller; hi: boolean }) {
  return (
    <details className="seller-details">
      <summary>{hi ? 'विक्रेता और PESO विवरण' : 'View Seller & PESO Details'}</summary>
      <strong>Seller &amp; PESO License Disclosure (G.S.R. 789(E))</strong>
      <div>{station.legalEntityName || station.name}</div>
      <div>
        PESO Licence: {station.pesoLicense || 'Pending'} · Valid until: {station.pesoValidUntil || 'Pending'}
      </div>
      <div>GSTIN: {station.gstin || 'Not supplied'}</div>
      <div>Registered address: {station.registeredAddress}</div>
      <div>Phone: {station.contactPhone || 'Not supplied'}</div>
    </details>
  );
}
