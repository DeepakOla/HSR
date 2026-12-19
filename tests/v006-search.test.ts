import {it, expect} from 'vitest';
import {stationSearchText,matchesLocation} from '../src/lib/station-location';
const station = {
  district:'Rewari', state:'Haryana',
  searchText:stationSearchText({
    name:'AXN Motors',city_or_hub:'Dharuhera',district:'Rewari',
    display_address:'Near RPS School, Kapriwas 123106',pincode:'122001',
    trade_aliases:'Internal: private',address_line:'Office Delhi 122001',
    peso_license_no:'A/G/NC/HN/GCT/048',corridor_zone:'Delhi',
  })
};
const matches=(query:string,district='',area='')=>matchesLocation(station,{query,district,area,state:''});
it.each(['AXN 123106','Rewadi धारूहेड़ा','धारुहेड़ा','Dharuheda','रेवाड़ी','१२३१०६','Form GCT 48','gct-048','A/G/NC/HN/GCT/48','Kapriwas'] )('matches %s',q=>expect(matches(q)).toBe(true));
it('excludes partial licences, private notes, conflicting registered PINs and corridor-only matches',()=>{
  for(const q of ['GCT/4','122001','private','Delhi','Office'])expect(matches(q)).toBe(false);
  expect(matches('axn','Gurgaon')).toBe(false);
  expect(matches('axn','रेवाड़ी','Dharuheda')).toBe(true);
  expect(stationSearchText({pincode:'123401'})).toBe('123401');
});
