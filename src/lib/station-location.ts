import { publicCopy } from './stations-shared';
import { CITY_CATALOG } from './city-catalog';

export const districts: Record<string, string[]> = {
  Delhi: [
    'Central Delhi',
    'East Delhi',
    'New Delhi',
    'North Delhi',
    'North East Delhi',
    'North West Delhi',
    'Shahdara',
    'South Delhi',
    'South East Delhi',
    'South West Delhi',
    'West Delhi',
  ],
  Haryana: [
    'Ambala',
    'Bhiwani',
    'Charkhi Dadri',
    'Faridabad',
    'Fatehabad',
    'Gurugram',
    'Hisar',
    'Jhajjar',
    'Jind',
    'Kaithal',
    'Karnal',
    'Kurukshetra',
    'Mahendragarh',
    'Nuh',
    'Palwal',
    'Panchkula',
    'Panipat',
    'Rewari',
    'Rohtak',
    'Sirsa',
    'Sonipat',
    'Yamunanagar',
  ],
  Rajasthan: [
    'Alwar',
    'Jaipur',
    'Khairthal-Tijara',
    'Kotputli-Behror',
    'Bharatpur',
    'Sikar',
    'Neem Ka Thana',
  ],
  'Uttar Pradesh': [
    'Gautam Buddha Nagar',
    'Ghaziabad',
    'Meerut',
    'Hapur',
    'Bulandshahr',
    'Baghpat',
    'Mathura',
    'Agra',
  ],
  Punjab: ['Ludhiana', 'Amritsar', 'Patiala', 'Sahibzada Ajit Singh Nagar'],
  Chandigarh: ['Chandigarh'],
};

const hubAliases = Object.values(CITY_CATALOG).map(hub => [hub.nameHi.normalize('NFC'), hub.name.toLowerCase()] as const);

export function locationKey(value: string) {
  if (!value) return '';
  let key = value
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/gurgaon|gurgoan|gurugarm|gurguram|गुड़गाँव|गुड़गांव|गुरुग्राम/gu, 'gurugram')
    .replace(/[०-९]/gu, d => String(d.charCodeAt(0) - 0x966))
    .replace(/धारूहेड़ा|धारुहेड़ा|धारूहेडा|dharuheda|dharuhera|dharuera/gu, 'dharuhera')
    .replace(/रेवाड़ी|रेवाडी|rewadi|rewrai/gu, 'rewari')
    .replaceAll('मानेसर', 'manesar')
    .replaceAll('बावल', 'bawal')
    .replaceAll('हरियाणा', 'haryana')
    .replaceAll('राजस्थान', 'rajasthan')
    .replaceAll('दिल्ली', 'delhi');
  if (/[\u0900-\u097f]/u.test(key)) {
    for (const [hi, en] of hubAliases) key = key.replaceAll(hi, en);
  }
  return key;
}

export const ncrTowns = [
  'Manesar',
  'Dharuhera',
  'Sohna',
  'Behror',
  'Neemrana',
  'Dwarka',
  'Samalka',
  'Chhatarpur',
  'Bahadurgarh',
  'Ballabhgarh',
  'Bawal',
];

export const quickCities = [
  { en: 'Rewari', hi: 'रेवाड़ी' },
  { en: 'Dharuhera', hi: 'धारूहेड़ा' },
  { en: 'Gurugram', hi: 'गुरुग्राम' },
] as const;

function searchKey(raw: string) {
  return locationKey(raw)
    .replace(/\bform\s+(?=gct)/g, '')
    .replace(/gct[\s/._-]*0*(\d+)/g, 'gct$1')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
}

export function stationSearchText(
  row: Partial<
    Record<
      | 'name'
      | 'trade_aliases'
      | 'corridor_zone'
      | 'state'
      | 'district'
      | 'city_or_hub'
      | 'address_line'
      | 'display_address'
      | 'peso_license_no'
      | 'pincode'
      | 'peso_doc_no',
      string | null
    >
  >,
) {
  const display = publicCopy(row.display_address);
  const pin = display?.match(/\b[1-9]\d{5}\b/)?.[0] || (!display ? row.pincode : null);
  // Never index staff notes, corridor group names or a conflicting registered PIN.
  return searchKey([
    row.name, publicCopy(row.trade_aliases), row.state, row.district, row.city_or_hub,
    display || publicCopy(row.address_line), pin, row.peso_license_no, row.peso_doc_no,
  ].filter(Boolean).join(' '));
}

export function matchesLocation(
  station: {
    state?: string;
    district?: string;
    cityOrHub?: string;
    addressLine?: string;
    searchText: string;
  },
  filter: { state: string; district: string; area: string; query: string },
) {
  const text = station.searchText;
  const district = locationKey(filter.district);
  const area = searchKey(filter.area);
  const town = ncrTowns.some((name) => name.toLowerCase() === district);
  return (
    (!filter.state || locationKey(station.state || '') === locationKey(filter.state)) &&
    (!district ||
      (town ? text.includes(district) : district === locationKey(station.district || ''))) &&
    (!area || area === 'all' || area === 'ncr' || text.includes(area)) &&
    searchKey(filter.query).split(/\s+/).every(word =>
      /^(?:gct\d+|\d{6})$/.test(word) ? text.split(' ').includes(word) : text.includes(word)
    )
  );
}
