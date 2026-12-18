import React from 'react';
import type { PublicStationItem } from '../../lib/stations-public';

type Seller = Pick<
  PublicStationItem,
  | 'name'
  | 'legalEntityName'
  | 'pesoLicense'
  | 'pesoValidUntil'
  | 'gstin'
  | 'registeredAddress'
  | 'contactPhone'
>;
export default function SellerDetails({ station, hi, hoursNote }: { station: Seller; hi: boolean; hoursNote?: string }) {
  return (
    <details className="seller-details">
      <summary>{hi ? 'विक्रेता और PESO विवरण' : 'View Seller & PESO Details'}</summary>
      <strong>{hi ? 'विक्रेता और PESO लाइसेंस' : 'Seller & PESO License Disclosure'} (G.S.R. 789(E))</strong>
      <div>{station.legalEntityName || station.name}</div>
      <div>
        {hi ? 'PESO लाइसेंस' : 'PESO Licence'}: {station.pesoLicense || (hi ? 'लंबित' : 'Pending')} ·{' '}
        {hi ? 'वैधता' : 'Valid until'}: {station.pesoValidUntil || (hi ? 'लंबित' : 'Pending')}
      </div>
      {hoursNote && <p>{hoursNote}</p>}
      <div>GSTIN: {station.gstin || (hi ? 'उपलब्ध नहीं' : 'Not supplied')}</div>
      <div>
        {hi ? 'पंजीकृत पता · जाँच स्थल अलग हो सकता है' : 'Registered address · testing site may differ'}: {station.registeredAddress}
      </div>
      {station.contactPhone && (
        <div>
          {hi ? 'फ़ोन' : 'Phone'}: {station.contactPhone}
        </div>
      )}
    </details>
  );
}
