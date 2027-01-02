import { readApiJson } from '../../lib/client-api';
import { csvCell } from '../../lib/csv';
import { useCallback, useEffect, useState } from 'react';
import '../../styles/admin.css';

type Locale = 'en' | 'hi';
type Profile = {
  business_name_en:string; business_name_hi:string; city:string; address_line:string; map_url:string;
  contact_phone:string; whatsapp_number:string; contact_email:string; vpa_id:string; vpa_payee_name:string;
  hold_minutes:number; flat_advance_paise?:number; hide_pricing_until_vehicle_details?:number; enable_public_reminders?:number;
  whatsapp_mode?:'STANDARD'|'CLOUD_API'; whatsapp_api_key?:string; whatsapp_phone_number_id?:string; whatsapp_template_name?:string;
  show_floating_whatsapp?:number;
  social_facebook?:string; social_instagram?:string; social_youtube?:string; social_twitter?:string;
  show_social_media?:number;
  voucher_amount_paise?:number; voucher_enabled?:number;
  brand_logo_url?:string;
  google_place_id?:string|null; google_maps_url?:string|null; google_review_url?:string|null;
  facility_street?:string|null; facility_pincode?:string|null; geo_latitude?:number|null; geo_longitude?:number|null;
  grievance_officer_name?:string|null; grievance_officer_email?:string|null; grievance_officer_phone?:string|null;
  promo_code?:string; promo_discount_type?:'FLAT'|'PERCENT'; promo_discount_value?:number; promo_banner_text?:string; promo_banner_active?:number; promo_auto_apply?:number;
  seo_title_en:string; seo_title_hi:string; seo_desc_en:string; seo_desc_hi:string;
};
type RetestReminder = {
  id: number;
  vehicle_registration: string;
  mobile: string;
  last_test_date: string | null;
  due_date: string;
  reminder_channel: string;
  status: 'PENDING' | 'SENT' | 'CANCELLED' | 'BOOKED';
  locale: string;
  created_at: string;
};
type Category = {
  code:string; sortOrder:number; nameEn:string; nameHi:string; cylinderCount:number;
  basePricePaise:number; gstRateBps:number; advancePaise:number|null; isActive:boolean;
};
type Schedule = {
  workingDays:number[];openTime:string;closeTime:string;breakStart:string|null;breakEnd:string|null;
  slotIntervalMinutes:15|20;extendedHoursEnabled:boolean;extendedHoursPublic:boolean;extendedMinutes:number;
  standardSlotCount:number;extendedSlotCount:number;
};
type ContentRecord = {
  id?: number;
  locale: 'en' | 'hi';
  page_key: string;
  title: string;
  body: string;
  updated_at?: string;
};

const labels = {
  en: {
    title:'Owner settings', intro:'Manage the public business identity, customer prices, operating schedule and page content.',
    profile:'Business profile',vehicles:'Cylinder-count prices',schedule:'Operating hours and appointment intervals',
    nameEn:'Business name (English)',nameHi:'Business name (Hindi)',city:'City / district',address:'Full address',
    map:'Google Maps directions URL',phone:'Call number',whatsapp:'WhatsApp number',email:'Contact email',
    vpa:'Merchant UPI ID',payee:'UPI payee name',hold:'Unpaid hold duration (minutes)',
    seoEn:'English SEO title',seoHi:'Hindi SEO title',descEn:'English meta description',descHi:'Hindi meta description',
    saveProfile:'Save profile',saveCategories:'Save cylinder pricing',
    categoryCode:'Internal code',displayEn:'Display name (English)',displayHi:'Display name (Hindi)',
    cylinders:'CNG cylinder count',base:'Total base price for this count (₹)',gst:'GST (fixed at 18%)',advance:'Advance amount (₹)',active:'Available for bookings',
    open:'Opening time',close:'Closing time',interval:'Appointment interval (minutes)',extended:'Enable one additional operating hour',extendedPublic:'Show extra-hour units to customers online',
    breakStart:'Break starts (optional)',breakEnd:'Break ends (optional)',workingDays:'Working days',
    slots:'Slot windows',slotCapacity:'Cylinders',saveSchedule:'Save schedule',
    note:'Each cylinder reserves one continuous appointment unit. At a 20-minute interval, a six-cylinder vehicle needs two consecutive hours. The extra hour adds three 20-minute units or four 15-minute units. Existing bookings keep their original times and prices.',
    profileSaved:'Business profile saved.',categoriesSaved:'Cylinder pricing saved.',scheduleSaved:'Schedule saved.',contentSaved:'Page content saved successfully.',
    effective:'New schedule applies from',loading:'Loading owner settings…',error:'Could not load owner settings.',
    saveError:'Could not save changes.',lang:'हिंदी',r2:'Payment screenshot upload is disabled until a private R2 bucket is configured and tested.',
    capacityTotal:'Capacity total',invalidCapacity:'Slot capacities must add up to the daily capacity.',
    noSlots:'No slots were generated. Check the opening/closing times and duration.',
    setup:'SETUP_REQUIRED',
    days:['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'],
    contentSection:'Website content (CMS)',
    contentIntro:'Edit public informational pages in English and Hindi. Content supports structured sections and bullet points.',
    selectPage:'Select page',
    contentLang:'Content language',
    pageTitle:'Page title',
    pageBody:'Page content (Structured JSON or clean plain text)',
    saveContent:'Save page content',
    insertTemplate:'Insert structured JSON template',
    preview:'Live preview',
    pages:{
      about:'About',
      services:'Services',
      'how-it-works':'How It Works',
      contact:'Contact',
    },
    remindersSection: 'Retest Reminders & Notifications',
    remindersIntro: 'Manage customer cylinder retest reminder subscriptions, view due dates, and control public checker alert sign-up.',
    enableReminders: 'Enable public retest reminder alert form on website',
    remindersTotal: 'Total alerts',
    remindersPending: 'Pending',
    remindersSent: 'Sent',
    regNum: 'Vehicle Registration',
    mobileNum: 'Mobile',
    dueDate: 'Retest Due Date',
    channel: 'Channel',
    status: 'Status',
    markSent: 'Mark Sent',
    markBooked: 'Mark Booked',
    exportCsv: 'Export Reminders CSV',
    noReminders: 'No customer retest reminder requests found yet.',
    whatsappConfig: 'WhatsApp Communications & Dispatch',
    whatsappMode: 'WhatsApp Dispatch Mode',
    standardWa: 'Standard WhatsApp (Direct wa.me link — Free)',
    cloudApiWa: 'Official WhatsApp Business Cloud API (Meta / AiSensy)',
    waApiKey: 'Meta / AiSensy API Key / Token',
    waPhoneId: 'Phone Number ID',
    waTemplate: 'Pre-Approved Template Name',
    waHelpText: 'Standard mode opens chat links directly in your phone or browser with zero setup costs or third-party fees. Cloud API mode enables background dispatches once you configure API credentials.',
    promotions: 'Promotions, Discounts & Homepage Marquee',
    promoCode: 'Promotional Coupon Code (e.g. HSRFESTIVE)',
    discountType: 'Discount Type',
    flatInr: 'Flat ₹ Discount',
    percent: 'Percentage (%) Off',
    discountVal: 'Discount Value',
    bannerText: 'Moving Top Announcement Text',
    bannerActive: 'Display Announcement Ticker on Public Website',
    tableCyl: 'Cylinders',
    tableCode: 'Code',
    tableNameEn: 'Name (EN)',
    tableNameHi: 'Name (HI)',
    tableBase: 'Base Price (₹)',
    tableGst: 'GST (18%)',
    tableTotal: 'Total (₹)',
    tableAdvance: 'Online Advance (₹)',
    tableStatus: 'Status',
    activeLabel: 'Active',
    inactiveLabel: 'Off',
  },
  hi: {
    title:'मालिक की सेटिंग्स',intro:'व्यवसाय की जानकारी, ग्राहक कीमतें, कार्य समय और वेबसाइट सामग्री बदलें।',
    profile:'व्यवसाय प्रोफ़ाइल',vehicles:'सिलेंडर संख्या के अनुसार कीमत',schedule:'कार्य समय और अपॉइंटमेंट अंतराल',
    nameEn:'व्यवसाय का नाम (अंग्रेज़ी)',nameHi:'व्यवसाय का नाम (हिंदी)',city:'शहर / ज़िला',address:'पूरा पता',
    map:'Google Maps दिशा URL',phone:'कॉल नंबर',whatsapp:'WhatsApp नंबर',email:'संपर्क ईमेल',
    vpa:'मर्चेंट UPI ID',payee:'UPI प्राप्तकर्ता नाम',hold:'बिना भुगतान होल्ड अवधि (मिनट)',
    seoEn:'अंग्रेज़ी SEO शीर्षक',seoHi:'हिंदी SEO शीर्षक',descEn:'अंग्रेज़ी विवरण',descHi:'हिंदी विवरण',
    saveProfile:'प्रोफ़ाइल सेव करें',saveCategories:'सिलेंडर की कीमतें सेव करें',
    categoryCode:'आंतरिक कोड',displayEn:'दिखने वाला नाम (अंग्रेज़ी)',displayHi:'दिखने वाला नाम (हिंदी)',
    cylinders:'CNG सिलेंडर की संख्या',base:'इस संख्या के लिए कुल मूल कीमत (₹)',gst:'GST (18% निश्चित)',advance:'अग्रिम राशि (₹)',active:'बुकिंग के लिए उपलब्ध',
    open:'खुलने का समय',close:'बंद होने का समय',interval:'अपॉइंटमेंट अंतराल (मिनट)',extended:'एक अतिरिक्त कार्य घंटा सक्षम करें',extendedPublic:'अतिरिक्त समय ऑनलाइन ग्राहकों को दिखाएँ',
    breakStart:'ब्रेक शुरू (वैकल्पिक)',breakEnd:'ब्रेक समाप्त (वैकल्पिक)',workingDays:'कार्य दिवस',
    slots:'समय स्लॉट',slotCapacity:'सिलेंडर',saveSchedule:'समय सेव करें',
    note:'हर CNG सिलेंडर के लिए लगातार एक समय इकाई आरक्षित होती है। 20 मिनट के अंतराल पर छह सिलेंडर के लिए लगातार दो घंटे चाहिए। अतिरिक्त घंटे में 20-मिनट अंतराल पर तीन या 15-मिनट अंतराल पर चार इकाइयाँ जुड़ती हैं। पुरानी बुकिंग का समय और कीमत नहीं बदलेंगे।',
    profileSaved:'व्यवसाय प्रोफ़ाइल सेव हो गई।',categoriesSaved:'सिलेंडर की कीमतें सेव हो गईं।',scheduleSaved:'कार्य समय सेव हो गया।',contentSaved:'पृष्ठ सामग्री सफलतापूर्वक सेव हो गई।',
    effective:'नया समय लागू होगा',loading:'मालिक सेटिंग्स लोड हो रही हैं…',error:'मालिक सेटिंग्स लोड नहीं हो सकीं।',
    saveError:'बदलाव सेव नहीं हो सके।',lang:'English',r2:'निजी R2 बकेट कॉन्फ़िगर और जांचे जाने तक भुगतान स्क्रीनशॉट अपलोड बंद रहेगा।',
    capacityTotal:'कुल क्षमता',invalidCapacity:'सभी स्लॉट की क्षमता का योग दैनिक क्षमता के बराबर होना चाहिए।',
    noSlots:'कोई स्लॉट नहीं बना। खुलने/बंद होने का समय और अवधि जांचें।',
    setup:'SETUP_REQUIRED',
    days:['रविवार','सोमवार','मंगलवार','बुधवार','गुरुवार','शुक्रवार','शनिवार'],
    contentSection:'वेबसाइट सामग्री (CMS)',
    contentIntro:'अंग्रेज़ी और हिंदी में सार्वजनिक सूचना पृष्ठ संपादित करें। सामग्री संरचित अनुभागों और बुलेट बिंदुओं का समर्थन करती है।',
    selectPage:'पृष्ठ चुनें',
    contentLang:'सामग्री भाषा',
    pageTitle:'पृष्ठ शीर्षक',
    pageBody:'पृष्ठ सामग्री (संरचित JSON या सादा पाठ)',
    saveContent:'पृष्ठ सामग्री सेव करें',
    insertTemplate:'संरचित JSON खाका डालें',
    preview:'लाइव पूर्वावलोकन',
    pages:{
      about:'परिचय (About)',
      services:'सेवाएँ (Services)',
      'how-it-works':'प्रक्रिया (How It Works)',
      contact:'संपर्क (Contact)',
    },
    remindersSection: 'रीटेस्ट रिमाइंडर और सूचनाएँ',
    remindersIntro: 'ग्राहक सीएनजी सिलेंडर रीटेस्ट रिमाइंडर सदस्यता देखें और प्रबंधित करें।',
    enableReminders: 'वेबसाइट पर सार्वजनिक रीटेस्ट रिमाइंडर फ़ॉर्म सक्षम करें',
    remindersTotal: 'कुल अलर्ट',
    remindersPending: 'लंबित',
    remindersSent: 'भेजे गए',
    regNum: 'वाहन रजिस्ट्रेशन',
    mobileNum: 'मोबाइल',
    dueDate: 'रीटेस्ट देय तिथि',
    channel: 'माध्यम',
    status: 'स्थिति',
    markSent: 'भेजा गया चिह्नित करें',
    markBooked: 'बुक हुआ चिह्नित करें',
    exportCsv: 'CSV डाउनलोड करें',
    noReminders: 'अभी तक कोई रीटेस्ट रिमाइंडर अनुरोध नहीं मिला है।',
    whatsappConfig: 'व्हाट्सएप संचार और प्रेषण',
    whatsappMode: 'व्हाट्सएप प्रेषण मोड',
    standardWa: 'सामान्य व्हाट्सएप (सीधा wa.me लिंक — निःशुल्क)',
    cloudApiWa: 'आधिकारिक व्हाट्सएप बिजनेस क्लाउड एपीआई (मेटा / AiSensy)',
    waApiKey: 'मेटा / AiSensy एपीआई कुंजी / टोकन',
    waPhoneId: 'फ़ोन नंबर आईडी',
    waTemplate: 'स्वीकृत टेम्प्लेट नाम',
    waHelpText: 'सामान्य मोड बिना किसी अतिरिक्त शुल्क के सीधे फोन या ब्राउज़र में लिंक खोलता है। क्लाउड एपीआई मोड क्रेडेंशियल सेट करने पर पृष्ठभूमि में संदेश भेजता है।',
    promotions: 'प्रचार, छूट और शीर्ष घोषणा बैनर',
    promoCode: 'प्रोमो कूपन कोड (उदा. HSRFESTIVE)',
    discountType: 'छूट का प्रकार',
    flatInr: 'निश्चित ₹ छूट',
    percent: 'प्रतिशत (%) छूट',
    discountVal: 'छूट राशि',
    bannerText: 'चलती शीर्ष घोषणा सूचना',
    bannerActive: 'सार्वजनिक वेबसाइट पर घोषणा टिकर दिखाएँ',
    tableCyl: 'सिलेंडर',
    tableCode: 'कोड',
    tableNameEn: 'नाम (अंग्रेज़ी)',
    tableNameHi: 'नाम (हिंदी)',
    tableBase: 'मूल्य (₹)',
    tableGst: 'जीएसटी (18%)',
    tableTotal: 'कुल (₹)',
    tableAdvance: 'ऑनलाइन अग्रिम (₹)',
    tableStatus: 'स्थिति',
    activeLabel: 'सक्रिय',
    inactiveLabel: 'निष्क्रिय',
  }
};

function asMinutesSafe(value:string){const [hours,minutes]=value.split(':').map(Number);return hours*60+minutes;}
function inr(value:number|null){return value==null?'':String(value/100);}
function paise(value:string){if(!value.trim())return null;const amount=Number(value);return Number.isFinite(amount)&&amount>=0?Math.round(amount*100):null;}

export default function OwnerSettings(){
  const [locale,setLocale]=useState<Locale>('en');
  const t=labels[locale];
  const [profile,setProfile]=useState<Profile|null>(null);
  const [categories,setCategories]=useState<Category[]>([]);
  const [schedule,setSchedule]=useState<Schedule|null>(null);
  const [contentItems,setContentItems]=useState<ContentRecord[]>([]);
  const [selectedPage,setSelectedPage]=useState<string>('about');
  const [contentLang,setContentLang]=useState<Locale>('en');
  const [reminders,setReminders]=useState<RetestReminder[]>([]);
  const [remindersSummary,setRemindersSummary]=useState<{total:number;pending:number;sent:number;booked:number}>({total:0,pending:0,sent:0,booked:0});

  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [effectiveFrom,setEffectiveFrom]=useState('');

  const load=useCallback(async()=>{
    setLoading(true);setError('');
    try{
      const [pr,cr,sr,ctr,remr]=await Promise.all([
        fetch('/api/admin/settings/'),
        fetch('/api/admin/categories/'),
        fetch('/api/admin/schedule/'),
        fetch('/api/admin/content/'),
        fetch('/api/admin/reminders/').catch(()=>null),
      ]);
      const [p,c,s,ct]=await Promise.all([readApiJson(pr),readApiJson(cr),readApiJson(sr),readApiJson(ctr)]) as any[];
      if(!pr.ok||!cr.ok||!sr.ok||!ctr.ok)throw new Error(p.error?.message??c.error?.message??s.error?.message??ct.error?.message??t.error);
      setProfile(p.data.settings);
      setCategories((c.data.categories??[]).map((x:any)=>({...x,isActive:x.isActive===1||x.isActive===true})));
      setSchedule({...s.data,breakStart:s.data.breakStart??'',breakEnd:s.data.breakEnd??'',slotIntervalMinutes:s.data.slotIntervalMinutes===15?15:20,extendedHoursEnabled:!!s.data.extendedHoursEnabled,extendedHoursPublic:!!s.data.extendedHoursPublic,extendedMinutes:60});
      setContentItems(ct.data?.content??[]);

      if(remr&&remr.ok){
        const remData:any=await readApiJson(remr);
        setReminders(remData.data?.reminders??[]);
        setRemindersSummary(remData.data?.summary??{total:0,pending:0,sent:0,booked:0});
      }
    }catch(e){setError(e instanceof Error?e.message:t.error);}
    finally{setLoading(false);}
  },[]);

  useEffect(()=>{void load();},[load]);
  const setField = <K extends keyof Profile>(key: K, value: Profile[K]) =>
    setProfile((p) => (p ? { ...p, [key]: value, ...(String(key).startsWith('social_') ? { show_social_media: 0 } : {}) } : p));

  const saveProfile=async()=>{
    if(!profile)return;
    setBusy(true);setError('');setMessage('');
    try{
      const { id: _id, created_at: _c, updated_at: _u, ...editableProfile } = profile as any;
      const r = await fetch('/api/admin/settings/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...editableProfile,
          hold_minutes: Number(profile.hold_minutes || 15),
          google_place_id: profile.google_place_id?.trim() || null,
          google_maps_url: profile.google_maps_url?.trim() || null,
          google_review_url: profile.google_review_url?.trim() || null,
          facility_street: profile.facility_street?.trim() || null,
          facility_pincode: profile.facility_pincode?.trim() || null,
          geo_latitude: profile.geo_latitude != null && String(profile.geo_latitude) !== '' ? Number(profile.geo_latitude) : null,
          geo_longitude: profile.geo_longitude != null && String(profile.geo_longitude) !== '' ? Number(profile.geo_longitude) : null,
          hide_pricing_until_vehicle_details: profile.hide_pricing_until_vehicle_details ? 1 : 0,
          enable_public_reminders: profile.enable_public_reminders ? 1 : 0,
          show_floating_whatsapp: profile.show_floating_whatsapp ? 1 : 0,
          promo_banner_active: profile.promo_banner_active ? 1 : 0,
          promo_auto_apply: profile.promo_auto_apply ? 1 : 0,
        }),
      });
      const data:any=await readApiJson(r);if(!r.ok)throw new Error(data.error?.message??t.saveError);
      setMessage(t.profileSaved);
    }catch(e){setError(e instanceof Error?e.message:t.saveError);}
    finally{setBusy(false);}
  };

  const updateReminderStatus = async (id: number, newStatus: string) => {
    try {
      const res = await fetch('/api/admin/reminders/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_STATUS', id, status: newStatus }),
      });
      if (res.ok) {
        setReminders((prev) => prev.map((r) => (r.id === id ? { ...r, status: newStatus as any } : r)));
        setMessage(`${t.remindersSection}: ${newStatus}`);
      }
    } catch {
      // ignore
    }
  };

  const exportRemindersCsv = () => {
    if (!reminders.length) return;
    const headers = ['Vehicle Registration', 'Mobile', 'Last Test Date', 'Due Date', 'Channel', 'Status', 'Registered At'];
    const rows = reminders.map((r) => [
      r.vehicle_registration,
      r.mobile,
      r.last_test_date || '',
      r.due_date,
      r.reminder_channel,
      r.status,
      r.created_at,
    ]);
    const csvLines = [
      headers.map((h) => csvCell(h)).join(','),
      ...rows.map((r) => r.map((cell) => csvCell(cell)).join(',')),
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', blobUrl);
    link.setAttribute('download', `hsr_retest_reminders_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  };

  const saveCategories=async()=>{
    if(!categories.length)return;
    setBusy(true);setError('');setMessage('');
    try{
      const r=await fetch('/api/admin/categories/',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({categories})});
      const data:any=await readApiJson(r);if(!r.ok)throw new Error(data.error?.message??t.saveError);
      setMessage(t.categoriesSaved);await load();
    }catch(e){setError(e instanceof Error?e.message:t.saveError);}
    finally{setBusy(false);}
  };

  const editCategory=(index:number,patch:Partial<Category>)=>setCategories((items)=>items.map((item,i)=>i===index?{...item,...patch}:item));

  const changeSchedule=(patch:Partial<Schedule>)=>setSchedule((current)=>current?({...current,...patch}):current);

  const saveSchedule=async()=>{
    if(!schedule)return;
    setBusy(true);setError('');setMessage('');
    try{
      const payload={workingDays:schedule.workingDays,openTime:schedule.openTime,closeTime:schedule.closeTime,
        breakStart:schedule.breakStart||null,breakEnd:schedule.breakEnd||null,
        slotIntervalMinutes:Number(schedule.slotIntervalMinutes),extendedHoursEnabled:schedule.extendedHoursEnabled,
        extendedHoursPublic:schedule.extendedHoursEnabled&&schedule.extendedHoursPublic};
      const r=await fetch('/api/admin/schedule/',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
      const data:any=await readApiJson(r);if(!r.ok)throw new Error(data.error?.message??t.saveError);
      setEffectiveFrom(data.data.effectiveFrom??'');setMessage(t.scheduleSaved);await load();
    }catch(e){setError(e instanceof Error?e.message:t.saveError);}
    finally{setBusy(false);}
  };

  const currentContentItem: ContentRecord = contentItems.find(
    (c) => c.page_key === selectedPage && c.locale === contentLang
  ) ?? {
    page_key: selectedPage,
    locale: contentLang,
    title: labels[contentLang].pages[selectedPage as keyof typeof labels['en']['pages']] ?? selectedPage,
    body: JSON.stringify({
      summary: contentLang === 'en'
        ? `Official ${selectedPage.toUpperCase()} details for HSR Green Energy Rewari.`
        : `एचएसआर ग्रीन एनर्जी रेवाड़ी के लिए आधिकारिक ${selectedPage} विवरण।`,
      sections: [
        {
          heading: contentLang === 'en' ? 'Statutory Standards' : 'वैधानिक मानक',
          subheading: contentLang === 'en' ? 'Rule 35 Hydro Testing Compliance' : 'नियम 35 हाइड्रो टेस्टिंग अनुपालन',
          paragraphs: [
            contentLang === 'en'
              ? 'Our facility conducts high-precision 300-bar hydrostatic testing, digital endoscopic examination, and instant brass compliance plate riveting in Rewari.'
              : 'हमारा स्टेशन रेवाड़ी में 300-बार हाइड्रोस्टेटिक टेस्टिंग, डिजिटल एंडोस्कोपिक जांच और तत्काल पीतल अनुपालन प्लेट फिटिंग प्रदान करता है।'
          ],
          bullets: [
            contentLang === 'en' ? 'Calibrated 300-bar hydrostatic testing equipment' : '300-बार कैलिब्रेटेड हाइड्रोस्टेटिक टेस्टिंग उपकरण',
            contentLang === 'en' ? 'Confirm timing with the selected centre' : 'चुने गए केंद्र से समय की पुष्टि करें',
            contentLang === 'en' ? 'Digital WhatsApp certificate on spot' : 'व्हाट्सएप पर तुरंत डिजिटल प्रमाणपत्र'
          ]
        }
      ]
    }, null, 2),
  };

  const updateCurrentContent = (patch: Partial<ContentRecord>) => {
    setContentItems((prev) => {
      const idx = prev.findIndex((c) => c.page_key === selectedPage && c.locale === contentLang);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...patch };
        return next;
      }
      return [...prev, { ...currentContentItem, ...patch }];
    });
  };

  const saveContent = async () => {
    if (!currentContentItem) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const r = await fetch('/api/admin/content/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          pageKey: selectedPage,
          locale: contentLang,
          title: currentContentItem.title,
          body: currentContentItem.body,
        }),
      });
      const data: any = await readApiJson(r);
      if (!r.ok) throw new Error(data.error?.message ?? t.saveError);
      setMessage(t.contentSaved);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t.saveError);
    } finally {
      setBusy(false);
    }
  };

  const insertTemplate = () => {
    const template = {
      summary: contentLang === 'en'
        ? 'Professional CNG cylinder hydro-testing and PESO compliance verification.'
        : 'पेशेवर सीएनजी सिलेंडर हाइड्रो-परीक्षण और पीईएसओ अनुपालन सत्यापन।',
      sections: [
        {
          heading: contentLang === 'en' ? 'Quality & Safety Standards' : 'गुणवत्ता और सुरक्षा मानक',
          subheading: contentLang === 'en' ? 'Rigorous 5-Step Process' : 'कठोर 5-चरणीय प्रक्रिया',
          paragraphs: [
            contentLang === 'en'
              ? 'Our hydro-testing station operates calibrated electronic hydrostatic equipment tested to 300 bar pressure.'
              : 'हमारा हाइड्रो-परीक्षण स्टेशन 300 बार दबाव तक कैलिब्रेटेड इलेक्ट्रॉनिक हाइड्रोस्टेटिक उपकरणों का उपयोग करता है।',
          ],
          bullets: [
            contentLang === 'en' ? 'Hydrostatic stretch testing to regulatory pressure' : 'नियामक दबाव तक हाइड्रोस्टेटिक खिंचाव परीक्षण',
            contentLang === 'en' ? 'Internal ultrasonic flaw inspection' : 'आंतरिक अल्ट्रासोनिक दोष निरीक्षण',
            contentLang === 'en' ? 'Digital tare & water-capacity weight check' : 'डिजिटल टेयर और जल-क्षमता भार जांच',
            contentLang === 'en' ? 'Official compliance certificate generation' : 'आधिकारिक अनुपालन प्रमाणपत्र जारी करना',
          ],
        },
      ],
    };
    updateCurrentContent({ body: JSON.stringify(template, null, 2) });
  };

  // Safe preview parser
  const renderPreview = () => {
    const raw = currentContentItem.body.trim();
    if (raw === 'SETUP_REQUIRED' || !raw) {
      return (
        <div style={{ padding: '1rem', background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: '8px', textAlign: 'center' }}>
          <p style={{ color: '#64748b', fontSize: '0.85rem', marginBottom: '0.5rem' }}>No custom content published for this page yet.</p>
          <button type="button" onClick={insertTemplate} className="admin-button secondary" style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}>
            Insert Verified Safety Template
          </button>
        </div>
      );
    }
    if (raw.startsWith('{') && raw.endsWith('}')) {
      try {
        const parsed = JSON.parse(raw);
        return (
          <div>
            {parsed.summary && <p style={{ fontWeight: 600, color: '#374151', marginBottom: '1rem' }}>{parsed.summary}</p>}
            {Array.isArray(parsed.sections) && parsed.sections.map((sec: any, idx: number) => (
              <div key={idx} style={{ marginTop: '1rem' }}>
                {sec.heading && <h3 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '0.5rem 0' }}>{sec.heading}</h3>}
                {sec.subheading && <h4 style={{ fontSize: '0.95rem', fontWeight: 600, color: '#4b5563', margin: '0.25rem 0' }}>{sec.subheading}</h4>}
                {Array.isArray(sec.paragraphs) && sec.paragraphs.map((p: string, pIdx: number) => (
                  <p key={pIdx} style={{ margin: '0.5rem 0', lineHeight: 1.5 }}>{p}</p>
                ))}
                {Array.isArray(sec.bullets) && (
                  <ul style={{ paddingLeft: '1.25rem', margin: '0.5rem 0' }}>
                    {sec.bullets.map((b: string, bIdx: number) => (
                      <li key={bIdx} style={{ margin: '0.25rem 0' }}>{b}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        );
      } catch {
        // Fall back to plain text
      }
    }
    return (
      <div>
        {raw.split(/\n\s*\n/).map((para, idx) => (
          <p key={idx} style={{ margin: '0.5rem 0', lineHeight: 1.5 }}>{para}</p>
        ))}
      </div>
    );
  };

  if(loading&&!profile)return <div className="admin-loading">{t.loading}</div>;

  return <div className="admin-app" lang={locale}>
    <div className="admin-heading">
      <div><p className="admin-eyebrow">OWNER / CONFIGURATION</p><h1>{t.title}</h1><p className="admin-subtitle">{t.intro}</p></div>
      <button className="admin-lang" onClick={()=>setLocale(locale==='en'?'hi':'en')}>{t.lang}</button>
    </div>

    <div className="owner-anchor-nav">
      <a href="#profile" className="owner-anchor-link">01 / PROFILE</a>
      <a href="#commercials" className="owner-anchor-link">02 / COMMERCIALS</a>
      <a href="#schedule" className="owner-anchor-link">03 / OPERATIONS</a>
      <a href="#cms-content" className="owner-anchor-link">04 / CONTENT (CMS)</a>
      <a href="#retest-reminders" className="owner-anchor-link">05 / RETEST REMINDERS</a>
    </div>

    {error&&<div className="admin-alert error" role="alert">{error}</div>}
    {message&&<div className="admin-alert" role="status">{message} {effectiveFrom&&<strong>{t.effective}: {effectiveFrom}</strong>}</div>}

    {profile&&<section id="profile" className="admin-card owner-section">
      <div className="owner-section-head"><div><p className="admin-eyebrow">01 / PROFILE</p><h2 className="admin-section-title">{t.profile}</h2></div><button className="admin-button" disabled={busy} onClick={saveProfile}>{t.saveProfile}</button></div>
      <div className="owner-grid">
        <label className="admin-field">{t.nameEn}<input className="admin-input" value={profile.business_name_en} onChange={e=>setField('business_name_en',e.target.value)}/></label>
        <label className="admin-field">{t.nameHi}<input className="admin-input" value={profile.business_name_hi} onChange={e=>setField('business_name_hi',e.target.value)}/></label>
        <label className="admin-field">{t.city}<input className="admin-input" value={profile.city} onChange={e=>setField('city',e.target.value)}/></label>
        <label className="admin-field">{t.address}<input className="admin-input" value={profile.address_line} onChange={e=>setField('address_line',e.target.value)}/></label>
        <label className="admin-field">{t.map}<input className="admin-input" value={profile.map_url} onChange={e=>setField('map_url',e.target.value)}/></label>
        <label className="admin-field">{t.phone}<input className="admin-input" value={profile.contact_phone} onChange={e=>setField('contact_phone',e.target.value)}/></label>
        <label className="admin-field">{t.whatsapp}<input className="admin-input" value={profile.whatsapp_number} onChange={e=>setField('whatsapp_number',e.target.value)}/></label>
        <label className="admin-field">{t.email}<input className="admin-input" value={profile.contact_email} onChange={e=>setField('contact_email',e.target.value)}/></label>
        <label className="admin-field">{t.vpa}<input className="admin-input" value={profile.vpa_id} onChange={e=>setField('vpa_id',e.target.value)}/></label>
        <label className="admin-field">{t.payee}<input className="admin-input" value={profile.vpa_payee_name} onChange={e=>setField('vpa_payee_name',e.target.value)}/></label>
        <label className="admin-field">
          {locale === 'hi' ? 'ब्रांड लोगो URL (Brand Logo URL)' : 'Brand Logo URL'}
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
            <input
              className="admin-input"
              style={{ flex: 1 }}
              value={profile.brand_logo_url || '/images/hsr-gauge-logo.jpg'}
              onChange={e => setField('brand_logo_url', e.target.value)}
              placeholder="/images/hsr-gauge-logo.jpg or https://..."
            />
            <img
              src={profile.brand_logo_url || '/images/hsr-gauge-logo.jpg'}
              alt="Logo Preview"
              style={{ width: '38px', height: '38px', borderRadius: '8px', objectFit: 'cover', border: '1px solid #cbd5e1' }}
              onError={(e) => { (e.target as HTMLImageElement).src = '/images/hsr-gauge-logo.jpg'; }}
            />
          </div>
        </label>
        <label className="admin-field">{t.hold}<input className="admin-input" type="number" min="5" max="120" value={profile.hold_minutes} onChange={e=>setProfile(p=>p?({...p,hold_minutes:Number(e.target.value)}):p)}/></label>
        <div className="admin-field" style={{ gridColumn: '1 / -1', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.65rem 0.85rem', fontSize: '0.82rem', color: '#334155' }}>
          <strong>{locale === 'hi' ? 'अग्रिम राशि नियंत्रण (3-State Advance Authority):' : 'Per-Category Advance Authority:'}</strong>{' '}
          {locale === 'hi'
            ? 'प्रत्येक सिलेंडर श्रेणी की अग्रिम राशि नीचे "02 / COMMERCIALS" तालिका से नियंत्रित होती है (> ₹0 = UPI अग्रिम, ₹0 = मुफ़्त बुकिंग, खाली = ऑनलाइन बंद)।'
            : 'Online advance amounts are controlled strictly per vehicle category in "02 / COMMERCIALS" below (> ₹0 = UPI advance, 0 = Free counter-pay slot, blank = Online disabled).'}
        </div>
      </div>

      <div style={{ marginTop: '1.25rem', paddingTop: '1.25rem', borderTop: '1px solid #e2e8f0' }}>
        <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 0.25rem', color: '#0a1128' }}>
          {locale === 'hi' ? 'Google Business Profile एवं शिकायत अधिकारी (Grievance Officer)' : 'Google Business Profile & Statutory Grievance Officer'}
        </h3>
        <p className="admin-subtitle" style={{ margin: '0 0 0.75rem', fontSize: '0.82rem' }}>
          Leave Google Place ID / URLs blank prior to facility verification. Filling them activates rich LocalBusiness maps & review links automatically.
        </p>
        <div className="owner-grid">
          <label className="admin-field">
            Google Place ID (Optional until GBP verified)
            <input className="admin-input font-mono" placeholder="e.g. ChIJ..." value={profile.google_place_id || ''} onChange={e => setField('google_place_id', e.target.value)} />
          </label>
          <label className="admin-field">
            Google Maps Share URL (HTTPS)
            <input className="admin-input" placeholder="https://maps.google.com/..." value={profile.google_maps_url || ''} onChange={e => setField('google_maps_url', e.target.value)} />
          </label>
          <label className="admin-field">
            Google Review Link (HTTPS)
            <input className="admin-input" placeholder="https://g.page/r/.../review" value={profile.google_review_url || ''} onChange={e => setField('google_review_url', e.target.value)} />
          </label>
          <label className="admin-field">
            Street / Khasra Address (Published only when ready)
            <input className="admin-input" placeholder="Plot / Khasra No., Sector / Village" value={profile.facility_street || ''} onChange={e => setField('facility_street', e.target.value)} />
          </label>
          <label className="admin-field">
            Pincode (6 Digits)
            <input className="admin-input font-mono" maxLength={6} placeholder="123401" value={profile.facility_pincode || ''} onChange={e => setField('facility_pincode', e.target.value)} />
          </label>
          <label className="admin-field">
            Latitude / Longitude
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              <input className="admin-input" type="number" step="0.0001" placeholder="28.1920" value={profile.geo_latitude ?? ''} onChange={e => setField('geo_latitude', e.target.value === '' ? null : Number(e.target.value))} />
              <input className="admin-input" type="number" step="0.0001" placeholder="76.6180" value={profile.geo_longitude ?? ''} onChange={e => setField('geo_longitude', e.target.value === '' ? null : Number(e.target.value))} />
            </div>
          </label>
          <label className="admin-field">
            Grievance Officer Name (E-Commerce Rules 2026)
            <input className="admin-input" placeholder="Deepak Ola" value={profile.grievance_officer_name || ''} onChange={e => setField('grievance_officer_name', e.target.value)} />
          </label>
          <label className="admin-field">
            Grievance Officer Email
            <input className="admin-input" placeholder="contact@hsrcng.app" value={profile.grievance_officer_email || ''} onChange={e => setField('grievance_officer_email', e.target.value)} />
          </label>
          <label className="admin-field">
            Grievance Officer Phone
            <input className="admin-input" placeholder="+919910055355" value={profile.grievance_officer_phone || ''} onChange={e => setField('grievance_officer_phone', e.target.value)} />
          </label>
        </div>
      </div>

      <div style={{ marginTop: '0.85rem', padding: '0.85rem 1rem', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
        <label className="admin-check" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={Number(profile.hide_pricing_until_vehicle_details ?? 0) === 1}
            onChange={e => setField('hide_pricing_until_vehicle_details', e.target.checked ? 1 : 0)}
          />
          <span style={{ fontSize: '0.85rem', fontWeight: 600, color: '#0f172a' }}>
            {locale === 'hi'
              ? 'ग्राहक द्वारा मान्य वाहन नंबर दर्ज करने तक दरें छिपाएं (Lean Step-by-Step Flow)'
              : 'Hide cylinder test rates on booking step 1 until customer enters a valid vehicle registration number'}
          </span>
        </label>
      </div>

      <div style={{ marginTop: '1.25rem', paddingTop: '1.25rem', borderTop: '1px solid #e2e8f0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.35rem' }}>
          <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, color: '#0a1128' }}>{t.whatsappConfig}</h3>
          <label className="admin-check">
            <input
              type="checkbox"
              checked={Number(profile.show_floating_whatsapp ?? 1) === 1}
              onChange={e => setField('show_floating_whatsapp', e.target.checked ? 1 : 0)}
            />
            <span style={{ fontSize: '0.82rem' }}>Floating WhatsApp Quick-Chat on Public Website</span>
          </label>
        </div>
        <p className="admin-subtitle" style={{ marginBottom: '1rem', fontSize: '0.82rem' }}>{t.waHelpText}</p>
        <div className="owner-grid">
          <label className="admin-field">
            {t.whatsappMode}
            <select
              className="admin-select"
              value={profile.whatsapp_mode || 'STANDARD'}
              onChange={e => setField('whatsapp_mode', e.target.value as 'STANDARD' | 'CLOUD_API')}
            >
              <option value="STANDARD">{t.standardWa}</option>
              <option value="CLOUD_API">{t.cloudApiWa}</option>
            </select>
          </label>
          {profile.whatsapp_mode === 'CLOUD_API' && (
            <>
              <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
                <div style={{ fontSize: '0.82rem', color: '#475569', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '0.65rem 0.85rem' }}>
                  <strong>Cloudflare Worker Secrets Required:</strong> <code>WHATSAPP_ACCESS_TOKEN</code>,{' '}
                  <code>WHATSAPP_VERIFY_TOKEN</code>, and <code>WHATSAPP_APP_SECRET</code> must be set via{' '}
                  <code>wrangler secret put</code> (never stored in D1).
                </div>
              </div>
              <label className="admin-field">
                {t.waPhoneId}
                <input
                  className="admin-input"
                  placeholder="e.g. 106543219876543"
                  value={profile.whatsapp_phone_number_id || ''}
                  onChange={e => setField('whatsapp_phone_number_id', e.target.value)}
                />
              </label>
              <label className="admin-field">
                {t.waTemplate}
                <input
                  className="admin-input"
                  placeholder="e.g. hsr_hydro_compliance_v1"
                  value={profile.whatsapp_template_name || ''}
                  onChange={e => setField('whatsapp_template_name', e.target.value)}
                />
              </label>
            </>
          )}
        </div>
      </div>

      <div style={{ marginTop: '1.25rem', paddingTop: '1.25rem', borderTop: '1px solid #e2e8f0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
          <div>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, color: '#0a1128' }}>{t.promotions}</h3>
            <p className="admin-subtitle" style={{ margin: '0.2rem 0 0', fontSize: '0.82rem' }}>Configure promotional discount codes, auto-apply discounts on checkout, and manage the live announcement ticker.</p>
          </div>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <label className="admin-check">
              <input
                type="checkbox"
                checked={Number(profile.promo_auto_apply ?? 1) === 1}
                onChange={e => setField('promo_auto_apply', e.target.checked ? 1 : 0)}
              />
              <span style={{ fontSize: '0.82rem' }}>Auto-apply discount at checkout</span>
            </label>
            <label className="admin-check">
              <input
                type="checkbox"
                checked={Number(profile.promo_banner_active ?? 1) === 1}
                onChange={e => setField('promo_banner_active', e.target.checked ? 1 : 0)}
              />
              <span style={{ fontSize: '0.82rem' }}>{t.bannerActive}</span>
            </label>
          </div>
        </div>

        <div className="owner-grid">
          <label className="admin-field">
            {t.promoCode}
            <input
              className="admin-input font-mono"
              placeholder="e.g. HSRFESTIVE"
              value={profile.promo_code || ''}
              onChange={e => setField('promo_code', e.target.value.toUpperCase())}
            />
          </label>
          <label className="admin-field">
            {t.discountType}
            <select
              className="admin-select"
              value={profile.promo_discount_type || 'FLAT'}
              onChange={e => setField('promo_discount_type', e.target.value as 'FLAT' | 'PERCENT')}
            >
              <option value="FLAT">{t.flatInr}</option>
              <option value="PERCENT">{t.percent}</option>
            </select>
          </label>
          <label className="admin-field">
            {t.discountVal}
            <input
              className="admin-input"
              type="number"
              min="0"
              placeholder="e.g. 200 or 10"
              value={profile.promo_discount_value ?? ''}
              onChange={e => setField('promo_discount_value', Number(e.target.value))}
            />
          </label>
          <label className="admin-field" style={{ gridColumn: '1 / -1' }}>
            {t.bannerText}
            <input
              className="admin-input"
              placeholder="e.g. ⚡ Book Verified CNG Cylinder Hydrotesting Slots Online • Transparent Tariffs"
              value={profile.promo_banner_text || ''}
              onChange={e => setField('promo_banner_text', e.target.value)}
            />
          </label>
        </div>
      </div>

      {/* SOCIAL MEDIA & LOYALTY VOUCHER SECTION */}
      <div style={{ marginTop: '1.25rem', paddingTop: '1.25rem', borderTop: '1px solid #e2e8f0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
          <div>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, color: '#0a1128' }}>
              {locale === 'hi' ? 'सोशल मीडिया एवं ₹200 ग्राहक लॉयल्टी वाउचर' : 'Social Media & ₹200 Customer Loyalty Voucher'}
            </h3>
            <p className="admin-subtitle" style={{ margin: '0.2rem 0 0', fontSize: '0.82rem' }}>
              Configure social profile URLs for homepage & footer, and manage the ₹200 discount voucher awarded on retest reminders.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <label className="admin-check">
              <input
                type="checkbox"
                checked={profile.show_social_media === 2}
                onChange={e => setField('show_social_media', e.target.checked ? 2 : 0)}
              />
              <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>I verified all profiles below. Publish them on the website and in search metadata. Clear any unused links.</span>
            </label>
            <label className="admin-check">
              <input
                type="checkbox"
                checked={Number(profile.voucher_enabled ?? 1) === 1}
                onChange={e => setField('voucher_enabled', e.target.checked ? 1 : 0)}
              />
              <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>Enable ₹200 Retest Voucher Offer</span>
            </label>
          </div>
        </div>

        <div className="owner-grid">
          <label className="admin-field">
            Facebook Page URL
            <input
              className="admin-input"
              placeholder="https://facebook.com/hsrgreenenergy"
              value={profile.social_facebook || ''}
              onChange={e => setField('social_facebook', e.target.value)}
            />
          </label>
          <label className="admin-field">
            Instagram Profile URL
            <input
              className="admin-input"
              placeholder="https://instagram.com/hsrgreenenergy"
              value={profile.social_instagram || ''}
              onChange={e => setField('social_instagram', e.target.value)}
            />
          </label>
          <label className="admin-field">
            YouTube Channel URL
            <input
              className="admin-input"
              placeholder="https://youtube.com/@hsrgreenenergy"
              value={profile.social_youtube || ''}
              onChange={e => setField('social_youtube', e.target.value)}
            />
          </label>
          <label className="admin-field">
            Twitter / X Profile URL
            <input
              className="admin-input"
              placeholder="https://twitter.com/hsrgreenenergy"
              value={profile.social_twitter || ''}
              onChange={e => setField('social_twitter', e.target.value)}
            />
          </label>
          <label className="admin-field">
            {locale === 'hi' ? 'वाउचर छूट राशि (₹)' : 'Retest Voucher Discount (₹)'}
            <input
              className="admin-input"
              type="number"
              min="0"
              step="50"
              value={Math.round((profile.voucher_amount_paise ?? 20000) / 100)}
              onChange={e => setField('voucher_amount_paise', Math.max(0, Number(e.target.value) * 100))}
            />
          </label>
        </div>
      </div>

      <details className="owner-seo" style={{ marginTop: '1.25rem' }}><summary>SEO metadata / खोज मेटाडेटा</summary><div className="owner-grid">
        <label className="admin-field">{t.seoEn}<input className="admin-input" value={profile.seo_title_en} onChange={e=>setField('seo_title_en',e.target.value)}/></label>
        <label className="admin-field">{t.seoHi}<input className="admin-input" value={profile.seo_title_hi} onChange={e=>setField('seo_title_hi',e.target.value)}/></label>
        <label className="admin-field">{t.descEn}<textarea className="admin-textarea" value={profile.seo_desc_en} onChange={e=>setField('seo_desc_en',e.target.value)}/></label>
        <label className="admin-field">{t.descHi}<textarea className="admin-textarea" value={profile.seo_desc_hi} onChange={e=>setField('seo_desc_hi',e.target.value)}/></label>
      </div></details>
      <p className="admin-note">{t.r2}</p>
    </section>}

    <section id="commercials" className="admin-card owner-section">
      <div className="owner-section-head">
        <div>
          <p className="admin-eyebrow">02 / COMMERCIALS</p>
          <h2 className="admin-section-title">{t.vehicles}</h2>
        </div>
        <button className="admin-button" disabled={busy} onClick={saveCategories}>{t.saveCategories}</button>
      </div>

      <div className="commercials-table-container">
        <table className="commercials-table">
          <thead>
            <tr>
              <th>{t.tableCyl}</th>
              <th>{t.tableCode}</th>
              <th>{t.tableNameEn}</th>
              <th>{t.tableNameHi}</th>
              <th>{t.tableBase}</th>
              <th>{t.tableGst}</th>
              <th>{t.tableTotal}</th>
              <th>{t.tableAdvance}</th>
              <th>{t.tableStatus}</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((item, index) => {
              const base = item.basePricePaise / 100;
              const gst = (item.basePricePaise * 0.18) / 100;
              const total = base + gst;
              return (
                <tr key={item.code} className={item.isActive ? 'row-active' : 'row-inactive'}>
                  <td className="cell-cylinders"><strong>{item.cylinderCount} Cyl</strong></td>
                  <td className="cell-code"><code>{item.code}</code></td>
                  <td>
                    <input
                      className="table-input"
                      value={item.nameEn}
                      onChange={e => editCategory(index, { nameEn: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      className="table-input"
                      value={item.nameHi}
                      onChange={e => editCategory(index, { nameHi: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      className="table-input num-input"
                      type="number"
                      min="0"
                      step="1"
                      value={inr(item.basePricePaise)}
                      onChange={e => editCategory(index, { basePricePaise: paise(e.target.value) ?? 0 })}
                    />
                  </td>
                  <td className="cell-calc text-muted">₹{gst.toFixed(2)}</td>
                  <td className="cell-calc font-bold text-navy">₹{total.toFixed(2)}</td>
                  <td>
                    <input
                      className="table-input num-input"
                      type="number"
                      min="0"
                      step="1"
                      placeholder="Disabled if blank"
                      value={inr(item.advancePaise)}
                      onChange={e => editCategory(index, { advancePaise: paise(e.target.value) })}
                    />
                    <span style={{ display: 'block', fontSize: '0.68rem', color: item.advancePaise === null ? '#b45309' : item.advancePaise === 0 ? '#15803d' : '#0369a1', marginTop: '2px', fontWeight: 600 }}>
                      {item.advancePaise === null ? 'Offline / Call Only' : item.advancePaise === 0 ? 'Free (Pay at Station)' : 'UPI Advance'}
                    </span>
                  </td>
                  <td className="cell-toggle">
                    <label className="admin-check compact-check">
                      <input
                        type="checkbox"
                        checked={item.isActive}
                        onChange={e => editCategory(index, { isActive: e.target.checked })}
                      />
                      <span>{item.isActive ? t.activeLabel : t.inactiveLabel}</span>
                    </label>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="admin-note">
        All 12 cylinder-count tiers displayed in one high-density matrix. 18% GST and Total are dynamically calculated. Set an Advance &gt; ₹0 for UPI hold, <strong>0</strong> for Free Online Booking (Pay at Station), or leave <strong>blank</strong> to disable online self-service for that tier.
      </p>
    </section>

    {schedule&&<section id="schedule" className="admin-card owner-section">
      <div className="owner-section-head"><div><p className="admin-eyebrow">03 / OPERATIONS</p><h2 className="admin-section-title">{t.schedule}</h2></div><button className="admin-button" disabled={busy} onClick={saveSchedule}>{t.saveSchedule}</button></div>
      <div className="owner-grid owner-schedule-grid">
        <label className="admin-field">{t.open}<input className="admin-input" type="time" value={schedule.openTime} onChange={e=>changeSchedule({openTime:e.target.value})}/></label>
        <label className="admin-field">{t.close}<input className="admin-input" type="time" value={schedule.closeTime} onChange={e=>changeSchedule({closeTime:e.target.value})}/></label>
        <label className="admin-field">{t.interval}<select className="admin-select" value={schedule.slotIntervalMinutes} onChange={e=>changeSchedule({slotIntervalMinutes:Number(e.target.value) as 15|20})}><option value={20}>20 minutes</option><option value={15}>15 minutes</option></select></label>
        <label className="admin-field">{t.breakStart}<input className="admin-input" type="time" value={schedule.breakStart??""} onChange={e=>changeSchedule({breakStart:e.target.value||null})}/></label>
        <label className="admin-field">{t.breakEnd}<input className="admin-input" type="time" value={schedule.breakEnd??""} onChange={e=>changeSchedule({breakEnd:e.target.value||null})}/></label>
      </div>
      <div className="owner-days"><strong>{t.workingDays}</strong><div className="owner-day-list">{t.days.map((day,index)=><label key={day} className="admin-check"><input type="checkbox" checked={schedule.workingDays.includes(index)} onChange={e=>setSchedule(s=>s?({...s,workingDays:e.target.checked?[...s.workingDays,index]:s.workingDays.filter(x=>x!==index)}):s)}/>{day}</label>)}</div></div>
      <div style={{display:"grid",gap:".65rem",marginTop:"1rem"}}>
        <label className="admin-check"><input type="checkbox" checked={schedule.extendedHoursEnabled} onChange={e=>changeSchedule({extendedHoursEnabled:e.target.checked,extendedHoursPublic:e.target.checked?schedule.extendedHoursPublic:false})}/>{t.extended}</label>
        <label className="admin-check"><input type="checkbox" checked={schedule.extendedHoursPublic} disabled={!schedule.extendedHoursEnabled} onChange={e=>changeSchedule({extendedHoursPublic:e.target.checked})}/>{t.extendedPublic}</label>
      </div>
      <div className="admin-card" style={{marginTop:"1rem",padding:"1rem"}}>
        <strong>Appointment capacity preview</strong>
        <p>{schedule.openTime} to {schedule.closeTime} · {schedule.slotIntervalMinutes}-minute units</p>
        <p>Standard operating hours: {Math.floor((asMinutesSafe(schedule.closeTime)-asMinutesSafe(schedule.openTime))/schedule.slotIntervalMinutes)} units before break adjustments.</p>
        <p>Extra hour: {schedule.extendedHoursEnabled?60/schedule.slotIntervalMinutes+" additional units":"disabled"} · {schedule.extendedHoursEnabled?(schedule.extendedHoursPublic?"visible to online customers":"staff-only"):"not available"}</p>
        <p className="admin-note">A booking for N cylinders occupies N consecutive available units. Six cylinders occupy 120 minutes at a 20-minute interval, or 90 minutes at a 15-minute interval. Hidden extra-hour units can be booked by reception staff.</p>
      </div>
      <p className="admin-note">{t.note}</p>
    </section>}

    <section id="cms-content" className="admin-card owner-section">
      <div className="owner-section-head">
        <div>
          <p className="admin-eyebrow">04 / CONTENT (CMS)</p>
          <h2 className="admin-section-title">{t.contentSection}</h2>
          <p className="admin-subtitle" style={{ margin: '4px 0 0 0', fontSize: '13px' }}>{t.contentIntro}</p>
        </div>
        <button className="admin-button" disabled={busy} onClick={saveContent}>{t.saveContent}</button>
      </div>

      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center', margin: '0.5rem 0' }}>
        <div>
          <span style={{ fontSize: '12px', fontWeight: 700, display: 'block', marginBottom: '4px', color: '#4b5563' }}>{t.selectPage}</span>
          <div className="owner-tabs">
            {['about', 'services', 'how-it-works', 'contact'].map((pKey) => (
              <button
                key={pKey}
                type="button"
                className={`owner-tab ${selectedPage === pKey ? 'active' : ''}`}
                onClick={() => setSelectedPage(pKey)}
              >
                {t.pages[pKey as keyof typeof t.pages] ?? pKey}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span style={{ fontSize: '12px', fontWeight: 700, display: 'block', marginBottom: '4px', color: '#4b5563' }}>{t.contentLang}</span>
          <div className="owner-tabs">
            <button
              type="button"
              className={`owner-tab ${contentLang === 'en' ? 'active' : ''}`}
              onClick={() => setContentLang('en')}
            >
              English
            </button>
            <button
              type="button"
              className={`owner-tab ${contentLang === 'hi' ? 'active' : ''}`}
              onClick={() => setContentLang('hi')}
            >
              हिंदी (Hindi)
            </button>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gap: '12px' }}>
        <label className="admin-field">
          {t.pageTitle}
          <input
            className="admin-input"
            value={currentContentItem.title}
            onChange={(e) => updateCurrentContent({ title: e.target.value })}
          />
        </label>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>{t.pageBody}</span>
            <button
              type="button"
              onClick={insertTemplate}
              style={{
                background: 'none',
                border: '1px solid #1e40af',
                color: '#1e40af',
                borderRadius: '4px',
                padding: '2px 8px',
                fontSize: '12px',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              {t.insertTemplate}
            </button>
          </div>
          <textarea
            className="admin-textarea"
            style={{ minHeight: '160px', fontFamily: 'monospace', fontSize: '13px' }}
            value={currentContentItem.body}
            onChange={(e) => updateCurrentContent({ body: e.target.value })}
          />
        </div>
      </div>

      <div className="owner-preview-box">
        <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6b7280', marginBottom: '6px' }}>
          {t.preview} ({selectedPage} · {contentLang.toUpperCase()})
        </div>
        <h3 className="owner-preview-title">{currentContentItem.title || 'Untitled Page'}</h3>
        <div className="owner-preview-body">{renderPreview()}</div>
      </div>
    </section>

    <section id="retest-reminders" className="admin-card owner-section">
      <div className="owner-section-head">
        <div>
          <p className="admin-eyebrow">05 / RETEST REMINDERS</p>
          <h2 className="admin-section-title">{t.remindersSection}</h2>
          <p className="admin-subtitle" style={{ margin: '4px 0 0 0', fontSize: '13px' }}>{t.remindersIntro}</p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button className="admin-button secondary" disabled={!reminders.length} onClick={exportRemindersCsv}>{t.exportCsv}</button>
          <button className="admin-button" disabled={busy} onClick={saveProfile}>{t.saveProfile}</button>
        </div>
      </div>

      <div style={{ margin: '1rem 0' }}>
        <label className="admin-check" style={{ fontSize: '14px', fontWeight: 600 }}>
          <input
            type="checkbox"
            checked={profile?.enable_public_reminders !== 0}
            onChange={(e) => setProfile((p) => p ? ({ ...p, enable_public_reminders: e.target.checked ? 1 : 0 }) : p)}
          />
          {t.enableReminders}
        </label>
      </div>

      <div className="admin-metrics" style={{ margin: '1rem 0' }}>
        <div className="admin-card">
          <div className="admin-metric-label">{t.remindersTotal}</div>
          <div className="admin-metric-value">{remindersSummary.total}</div>
        </div>
        <div className="admin-card">
          <div className="admin-metric-label">{t.remindersPending}</div>
          <div className="admin-metric-value">{remindersSummary.pending}</div>
        </div>
        <div className="admin-card">
          <div className="admin-metric-label">{t.remindersSent}</div>
          <div className="admin-metric-value">{remindersSummary.sent}</div>
        </div>
      </div>

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>{t.regNum}</th>
              <th>{t.mobileNum}</th>
              <th>{t.dueDate}</th>
              <th>{t.channel}</th>
              <th>{t.status}</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {reminders.length ? reminders.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.vehicle_registration}</strong></td>
                <td>{r.mobile}</td>
                <td>{r.due_date}</td>
                <td><span className="admin-tag">{r.reminder_channel}</span></td>
                <td>
                  <span className={`admin-status ${r.status === 'PENDING' ? 'pending' : ''}`}>
                    {r.status}
                  </span>
                </td>
                <td>
                  <div className="admin-row-actions">
                    {r.status === 'PENDING' && (
                      <button className="admin-button secondary" onClick={() => void updateReminderStatus(r.id, 'SENT')}>
                        {t.markSent}
                      </button>
                    )}
                    {r.status !== 'BOOKED' && (
                      <button className="admin-button" onClick={() => void updateReminderStatus(r.id, 'BOOKED')}>
                        {t.markBooked}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            )) : (
              <tr>
                <td colSpan={6} className="admin-empty">{t.noReminders}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  </div>;
}
