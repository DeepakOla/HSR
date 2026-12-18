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

export function locationKey(value: string) {
  let key = value
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/gurgaon|गुड़गाँव|गुड़गांव|गुरुग्राम/gu, 'gurugram')
    .replaceAll('हरियाणा', 'haryana')
    .replaceAll('राजस्थान', 'rajasthan')
    .replaceAll('दिल्ली', 'delhi');
  for (const hub of Object.values(CITY_CATALOG)) {
    key = key.replaceAll(hub.nameHi.normalize('NFC'), hub.name.toLowerCase());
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
      | 'peso_doc_no',
      string | null
    >
  >,
) {
  return [
    row.name,
    row.trade_aliases,
    row.corridor_zone,
    row.state,
    row.district,
    row.city_or_hub,
    row.address_line,
    row.display_address,
    row.peso_license_no,
    row.peso_doc_no,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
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
  const text = locationKey(station.searchText);
  const district = locationKey(filter.district);
  const area = locationKey(filter.area);
  const town = ncrTowns.some((name) => name.toLowerCase() === district);
  return (
    (!filter.state || locationKey(station.state || '') === locationKey(filter.state)) &&
    (!district ||
      (town ? text.includes(district) : district === locationKey(station.district || ''))) &&
    (!area || area === 'all' || area === 'ncr' || text.includes(area)) &&
    locationKey(filter.query)
      .split(/\s+/)
      .every((word) => text.includes(word))
  );
}
