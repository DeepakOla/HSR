export interface CityHubEntry {
  slug: string;
  name: string;
  nameHi: string;
  district: string;
  state: string;
  corridor: string;
  filterTerms: readonly string[];
  summary: string;
  summaryHi: string;
  localGuidance: string;
  localGuidanceHi: string;
}

export const CITY_CATALOG: Readonly<Record<string, CityHubEntry>> = {
  gurugram: {
    slug: 'gurugram',
    name: 'Gurugram',
    nameHi: 'गुरुग्राम',
    district: 'Gurugram',
    state: 'Haryana',
    corridor: 'NH-48 / Gurugram – Sohna Corridor',
    filterTerms: ['gurugram', 'gurgaon', 'kherki', 'kadipur', 'rajiv chowk', 'pataudi road'],
    summary:
      'Authorized PESO Form GCT CNG cylinder hydrotesting stations serving Gurugram, Kherki Daula, Kadipur, and NH-48 passenger cab and fleet routes.',
    summaryHi:
      'गुरुग्राम, खेड़की दौला, कादीपुर और NH-48 टैक्सी/कार फ्लीट के लिए PESO Form GCT प्रमाणित CNG सिलेंडर हाइड्रोटेस्टिंग केंद्र।',
    localGuidance:
      'Private cars, CNG cabs, and Eeco vans across Gurugram sectors can compare per-cylinder gate tariffs before driving toward NH-48 testing clusters.',
    localGuidanceHi:
      'गुरुग्राम से NH-48 के केंद्रों पर जाने से पहले अपनी कार या कैब श्रेणी का प्रति सिलेंडर गेट रेट पहले से देख लें।',
  },
  'imt-manesar': {
    slug: 'imt-manesar',
    name: 'IMT Manesar',
    nameHi: 'IMT मानेसर',
    district: 'Gurugram',
    state: 'Haryana',
    corridor: 'NH-48 / IMT Manesar Industrial Zone',
    filterTerms: ['manesar', 'imt manesar', 'bilaspur', 'pachgaon'],
    summary:
      'Rule 35 CNG cylinder hydrotesting stations serving IMT Manesar, Bilaspur Chowk, and commercial logistics fleets on NH-48.',
    summaryHi:
      'IMT मानेसर, बिलासपुर चौक और NH-48 कमर्शियल फ्लीट के लिए Rule 35 CNG सिलेंडर हाइड्रोटेस्टिंग स्टेशन।',
    localGuidance:
      'Check jumbo cylinder length support (mm) when scheduling LCV tempos, staff buses, or industrial transporters in IMT Manesar sectors.',
    localGuidanceHi:
      'IMT मानेसर में टेम्पो, स्टाफ बस या बड़े ट्रक के लिए जाने से पहले सिलेंडर लंबाई (mm) सपोर्ट ज़रूर जांचें।',
  },
  dharuhera: {
    slug: 'dharuhera',
    name: 'Dharuhera',
    nameHi: 'धारूहेड़ा',
    district: 'Rewari',
    state: 'Haryana',
    corridor: 'NH-48 / Dharuhera – Bhiwadi Belt',
    filterTerms: ['dharuhera', 'banipur', 'kapriwas', 'malpura'],
    summary:
      'Authorized 300-bar CNG hydrotesting slots for passenger cabs, Maruti Eeco vans, and industrial logistics fleets around Dharuhera.',
    summaryHi:
      'धारूहेड़ा के आसपास कार, टैक्सी, Eeco वैन और कमर्शियल गाड़ियों के लिए 300-बार CNG हाइड्रोटेस्टिंग विकल्प।',
    localGuidance:
      'Stations along the Dharuhera NH-48 belt serve both Haryana private vehicles and border logistics corridors with Mon–Fri daytime testing slots.',
    localGuidanceHi:
      'धारूहेड़ा NH-48 बेल्ट के केंद्र सोम–शुक्र दिन के समय में कार व कमर्शियल दोनों गाड़ियों की टेस्टिंग करते हैं।',
  },
  'imt-bawal': {
    slug: 'imt-bawal',
    name: 'IMT Bawal',
    nameHi: 'IMT बावल',
    district: 'Rewari',
    state: 'Haryana',
    corridor: 'NH-48 / Bawal Industrial Estate',
    filterTerms: ['bawal', 'imt bawal'],
    summary:
      'Book fixed Mon–Fri testing slots for trucks, buses, and fleet cars near IMT Bawal and Rewari industrial sectors.',
    summaryHi:
      'IMT बावल और रेवाड़ी इंडस्ट्रियल एस्टेट के पास कार, बस और ट्रक के लिए Mon–Fri CNG टेस्टिंग विकल्प।',
    localGuidance:
      'Commercial operators serving Bawal industrial units should arrive near-empty on CNG (switch to petrol for the final 5 km) for safe degassing.',
    localGuidanceHi:
      'बावल औद्योगिक क्षेत्र से आने वाली गाड़ियाँ डिगैसिंग सुरक्षा के लिए टैंक में कम CNG के साथ पहुँचें।',
  },
  rewari: {
    slug: 'rewari',
    name: 'Rewari',
    nameHi: 'रेवाड़ी',
    district: 'Rewari',
    state: 'Haryana',
    corridor: 'Rewari – Pataudi – Narnaul Corridor',
    filterTerms: ['rewari', 'khol', 'pataudi', 'garhi bolni'],
    summary:
      'Authorized PESO Form GCT CNG hydrotesting access and 3-year compliance verification across Rewari district and adjoining hubs.',
    summaryHi:
      'रेवाड़ी ज़िले और आसपास के क्षेत्रों में PESO Form GCT CNG हाइड्रोटेस्टिंग केंद्र व 3-साल अनुपालन जांच।',
    localGuidance:
      'Carry your original RC and previous stamped brass plate / Form C details to complete check-in smoothly during weekday hours.',
    localGuidanceHi:
      'स्टेशन पर चेक-इन के लिए मूल RC और पिछली ब्रास प्लेट / Form C जानकारी साथ लाएं।',
  },
  bhiwadi: {
    slug: 'bhiwadi',
    name: 'Bhiwadi',
    nameHi: 'भिवाड़ी',
    district: 'Khairthal-Tijara',
    state: 'Rajasthan',
    corridor: 'Bhiwadi – Tapukara – Khushkhera Corridor',
    filterTerms: ['bhiwadi', 'khushkhera', 'tapukara', 'tijara'],
    summary:
      'Cross-border NCR hydrotesting options near Bhiwadi industrial clusters, Tapukara, Khushkhera, and Dharuhera bypass.',
    summaryHi:
      'भिवाड़ी, टपूकड़ा, खुशखेड़ा और धारूहेड़ा बाईपास के पास PESO CNG हाइड्रोटेस्टिंग केंद्र।',
    localGuidance:
      'PESO Form C certificates and stamped brass plates issued by active Form GCT stations are valid across CGD fuel pumps nationwide.',
    localGuidanceHi:
      'सक्रिय Form GCT स्टेशन से जारी Form C प्रमाणपत्र और ब्रास प्लेट देशभर के CNG पंपों पर मान्य हैं।',
  },
  behror: {
    slug: 'behror',
    name: 'Behror',
    nameHi: 'बहरोड़',
    district: 'Kotputli-Behror',
    state: 'Rajasthan',
    corridor: 'NH-48 Delhi – Jaipur Highway',
    filterTerms: ['behror', 'kotputli', 'neemrana'],
    summary:
      'Heavy highway CNG truck, cascade, and cab cylinder retesting access along the Behror – Neemrana NH-48 stretch.',
    summaryHi:
      'बहरोड़ और नीमराना NH-48 हाईवे पर भारी CNG ट्रक, कैस्केड और कैब सिलेंडर रीटेस्टिंग केंद्र।',
    localGuidance:
      'Confirm multi-cylinder truck pricing per cylinder and crane/rig availability before scheduling long-haul NH-48 highway vehicles.',
    localGuidanceHi:
      'लंबे हाईवे ट्रकों के लिए प्रति सिलेंडर रेट और भारी सिलेंडर रिग सुविधा की पहले पुष्टि कर लें।',
  },
  faridabad: {
    slug: 'faridabad',
    name: 'Faridabad',
    nameHi: 'फरीदाबाद',
    district: 'Faridabad',
    state: 'Haryana',
    corridor: 'Delhi – Mathura Road (NH-19) / Ballabhgarh',
    filterTerms: ['faridabad', 'ballabhgarh', 'badarpur', 'sikri'],
    summary:
      'CNG cylinder Rule 35 hydrostatic testing directory coverage for Faridabad, Ballabhgarh, and NH-19 commercial transport hubs.',
    summaryHi:
      'फरीदाबाद, बल्लभगढ़ और NH-19 कॉरिडोर के वाहनों के लिए Rule 35 CNG सिलेंडर टेस्टिंग नेटवर्क।',
    localGuidance:
      'Compare confirmed PESO Form GCT listings serving Faridabad & southern NCR routes and verify weekday slot timings.',
    localGuidanceHi:
      'फरीदाबाद व दक्षिणी NCR मार्गों के सक्रिय PESO केंद्रों की उपलब्धता और रेट तुलना करें।',
  },
  bahadurgarh: {
    slug: 'bahadurgarh',
    name: 'Bahadurgarh',
    nameHi: 'बहादुरगढ़',
    district: 'Jhajjar',
    state: 'Haryana',
    corridor: 'Delhi – Bahadurgarh – Rohtak (NH-9)',
    filterTerms: ['bahadurgarh', 'jhajjar', 'tikri', 'rohtak road'],
    summary:
      'CNG cylinder 3-year hydrotesting coverage along the Bahadurgarh – Jhajjar – Rohtak NH-9 industrial and commuter belt.',
    summaryHi:
      'बहादुरगढ़, झज्जर और रोहतक NH-9 कॉरिडोर के लिए 3-साल CNG सिलेंडर हाइड्रोटेस्टिंग गाइड व केंद्र।',
    localGuidance:
      'Always confirm active PESO licence validity (Form GCT) and brass plate stamping turnaround before dropping off commercial fleets.',
    localGuidanceHi:
      'कमर्शियल वाहन भेजने से पहले सक्रिय PESO Form GCT लाइसेंस और समय सीमा की जांच करें।',
  },
  dwarka: {
    slug: 'dwarka',
    name: 'Dwarka',
    nameHi: 'द्वारका',
    district: 'South West Delhi',
    state: 'Delhi',
    corridor: 'Dwarka Expressway – UER-II – Kapashera',
    filterTerms: ['dwarka', 'bijwasan', 'kapashera', 'palam', 'najafgarh'],
    summary:
      'CNG cylinder hydrotesting options near Dwarka, Bijwasan, Kapashera, and Dwarka Expressway connecting toward Gurugram NH-48.',
    summaryHi:
      'द्वारका, कापसहेड़ा, बिजवासन और द्वारका एक्सप्रेसवे के पास CNG सिलेंडर हाइड्रोटेस्टिंग नेटवर्क।',
    localGuidance:
      'Drivers along Dwarka Expressway frequently compare stations across South-West Delhi border and Gurugram NH-48 for quick turnaround.',
    localGuidanceHi:
      'द्वारका एक्सप्रेसवे से जुड़े वाहन चालक दिल्ली-गुरुग्राम बॉर्डर के नज़दीकी केंद्रों के रेट और समय की तुलना कर सकते हैं।',
  },
  delhi: {
    slug: 'delhi',
    name: 'Delhi',
    nameHi: 'दिल्ली',
    district: 'Delhi',
    state: 'Delhi',
    corridor: 'Delhi NCR Ring Road & Highway Gateways',
    filterTerms: ['delhi', 'samalka', 'kapashera', 'dwarka', 'okhla', 'rohini', 'najafgarh', 'nangloi', 'mundka', 'shantipath'],
    summary:
      'Rule 35 CNG cylinder hydrotesting stations and NCR access hubs for Delhi private cars, cabs, autos, and commercial goods fleets.',
    summaryHi:
      'दिल्ली की कार, ऑटो, कैब और कमर्शियल गाड़ियों के लिए Rule 35 CNG सिलेंडर हाइड्रोटेस्टिंग केंद्र व नेटवर्क।',
    localGuidance:
      'With digital ANPR pump audits expanding in Delhi NCR, verify your RC hydrotest due date and stamped brass plate well before expiry.',
    localGuidanceHi:
      'दिल्ली-NCR में डिजिटल पंप जाँच के बीच एक्सपायरी से पहले ही अपना Hydro Test और ब्रास प्लेट अपडेट कराएं।',
  },
  sohna: {
    slug: 'sohna',
    name: 'Sohna',
    nameHi: 'सोहना',
    district: 'Gurugram',
    state: 'Haryana',
    corridor: 'Sohna Road – Delhi-Mumbai Expressway (NE-4)',
    filterTerms: ['sohna', 'badshahpur', 'bhondsi', 'roz ka meo'],
    summary:
      'Verified CNG hydrotesting network access near Sohna Road, IMT Sohna, and the Delhi-Mumbai Expressway (NE-4) link.',
    summaryHi:
      'सोहना रोड, IMT सोहना और दिल्ली-मुंबई एक्सप्रेसवे लिंक के पास CNG हाइड्रोटेस्टिंग केंद्र जानकारी।',
    localGuidance:
      'Vehicles commuting between Sohna, Gurugram, and Palwal corridors can compare nearby active stations or request area demand alerts.',
    localGuidanceHi:
      'सोहना, गुरुग्राम और पलवल रूट के वाहन नजदीकी सक्रिय केंद्र या WhatsApp अलर्ट विकल्प चुन सकते हैं।',
  },
  palwal: {
    slug: 'palwal',
    name: 'Palwal',
    nameHi: 'पलवल',
    district: 'Palwal',
    state: 'Haryana',
    corridor: 'NH-19 Palwal – Hodal – KMP Expressway',
    filterTerms: ['palwal', 'hathin', 'hodal'],
    summary:
      'CNG cylinder hydrotesting coverage and demand waitlist for Palwal, KMP Southern Periphery, and NH-19 passenger and goods vehicles.',
    summaryHi:
      'पलवल, KMP पेरिफेरल और NH-19 मार्ग के CNG वाहनों के लिए टेस्टिंग जानकारी व स्टेशन नेटवर्क।',
    localGuidance:
      'Where local Palwal partner stations are still onboarding, search verified southern NCR hubs or register for WhatsApp availability updates.',
    localGuidanceHi:
      'पलवल में नए केंद्र जुड़ने तक नज़दीकी सक्रिय NCR केंद्र देखें या WhatsApp अपडेट के लिए शहर दर्ज करें।',
  },
};

export function isE2eFixtureStation(station: { id?: string | null; name?: string | null }): boolean {
  const id = String(station.id || '').trim().toLowerCase();
  const name = String(station.name || '').trim().toLowerCase();
  return id.startsWith('e2e-') || name.startsWith('e2e ');
}

export function filterStationsForCity<
  T extends {
    id?: string | null;
    name?: string | null;
    district?: string | null;
    city_or_hub?: string | null;
    address_line?: string | null;
    corridor_zone?: string | null;
    highway_landmark?: string | null;
  }
>(stations: T[], hub: CityHubEntry, includeTest = false): T[] {
  return stations.filter((s) => {
    if (!includeTest && isE2eFixtureStation(s)) return false;
    const hay = [
      s.name,
      s.district,
      s.city_or_hub,
      s.address_line,
      s.corridor_zone,
      s.highway_landmark,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hub.filterTerms.some((term) => hay.includes(term.toLowerCase()));
  });
}
