import type { Locale } from './constants';
import { getBusinessSettings } from './db';

export const DEFAULT_NCR_SEO = {
  enTitle: 'CNG Cylinder Hydrotesting in Delhi NCR & NH-48 | HSR Network',
  enDescription:
    'Compare PESO Form GCT CNG cylinder hydrotesting centres in Delhi NCR and along NH-48 (Gurugram, Manesar, Dharuhera, Rewari, Bhiwadi). Compare published rates and estimates, check 3-year due dates, and book slots.',
  hiTitle: 'Delhi NCR व NH-48 में CNG Cylinder Hydro Testing | HSR नेटवर्क',
  hiDescription:
    'दिल्ली-NCR और NH-48 पर PESO Form GCT CNG सिलेंडर टेस्टिंग केंद्र खोजें, प्रति सिलेंडर दरों की तुलना करें और उपलब्ध स्लॉट बुक करें।',
} as const;

function isLegacySinglePlantSeoString(value: string | null | undefined): boolean {
  const s = (value || '').trim();
  if (!s || s === 'SETUP_REQUIRED') return true;
  if (s.includes('[City]') || s.includes('[शहर]')) return true;
  if (s.includes('CNG Cylinder Hydro Testing Rewari | PESO Certified 3-Year Retest Station')) return true;
  if (s.includes('Official PESO-certified CNG cylinder hydrostatic testing facility in Rewari, Haryana')) return true;
  if (s.includes('रेवाड़ी में पीईएसओ प्रमाणित सीएनजी सिलेंडर हाइड्रो टेस्टिंग केंद्र')) return true;
  if (s.includes('सीएनजी सिलेंडर हाइड्रो टेस्टिंग रेवाड़ी')) return true;
  if (s.includes('pending owner setup')) return true;
  return false;
}

export interface ContentSection {
  heading?: string;
  subheading?: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface StructuredPageContent {
  summary?: string;
  sections?: ContentSection[];
}

export interface ParsedPageContent {
  isStructured: boolean;
  isConfigured: boolean;
  summary?: string;
  sections: ContentSection[];
  paragraphs: string[];
}

export function parsePageContent(rawBody: string): ParsedPageContent {
  const trimmed = (rawBody || '').trim();
  const isConfigured = trimmed !== '' && trimmed !== 'SETUP_REQUIRED';

  if (!isConfigured) {
    return {
      isStructured: false,
      isConfigured: false,
      sections: [],
      paragraphs: [],
    };
  }

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as StructuredPageContent;
      if (parsed && (Array.isArray(parsed.sections) || typeof parsed.summary === 'string')) {
        return {
          isStructured: true,
          isConfigured: true,
          summary: typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : undefined,
          sections: Array.isArray(parsed.sections)
            ? parsed.sections.map((sec) => ({
                heading: typeof sec.heading === 'string' && sec.heading.trim() ? sec.heading.trim() : undefined,
                subheading: typeof sec.subheading === 'string' && sec.subheading.trim() ? sec.subheading.trim() : undefined,
                paragraphs: Array.isArray(sec.paragraphs) ? sec.paragraphs.filter((p) => typeof p === 'string' && p.trim()) : undefined,
                bullets: Array.isArray(sec.bullets) ? sec.bullets.filter((b) => typeof b === 'string' && b.trim()) : undefined,
              }))
            : [],
          paragraphs: [],
        };
      }
    } catch {
      // JSON parse failed; fall back to plain text
    }
  }

  // Plain text fallback: split on double newlines for paragraph segmentation
  const paragraphs = trimmed
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  return {
    isStructured: false,
    isConfigured: true,
    sections: [],
    paragraphs: paragraphs.length > 0 ? paragraphs : [trimmed],
  };
}

export async function getPageContent(db: D1Database, locale: Locale, key: string): Promise<{ title: string; body: string }> {
  try {
    const row = await db
      .prepare('SELECT title, body FROM localized_content WHERE locale = ? AND page_key = ?')
      .bind(locale, key)
      .first<{ title: string; body: string }>();

    if (row) {
      // Retire specific legacy seed phrases on read, preserving owner-authored sections and stored records.
      if (!['about', 'services', 'how-it-works', 'contact'].includes(key)) return row;
      const current = (text: string) => text
        .replaceAll('Verified PESO Form GCT Network', 'Independent testing centres')
        .replaceAll('Verified PESO Form GCT नेटवर्क', 'स्वतंत्र जाँच केंद्र')
        .replaceAll('Verified PESO Form GCT हाइड्रोटेस्टिंग केंद्रों', 'स्वतंत्र सीएनजी जाँच केंद्रों')
        .replaceAll('Rewari Flagship Hub & NH-48 Corridor', 'Testing near Rewari')
        .replaceAll('Expanding verified capacity across NCR highways', 'Confirm the testing address before travel')
        .replaceAll('Alongside partner testing stations in Gurugram, Manesar, Dharuhera, Bhiwadi, Delhi, and Bawal, HSR is setting up its upcoming Rewari Flagship Hub on NH-48 (opening soon).', 'HSR helps you compare independent centres. The selected centre tests your cylinder and issues the certificate. HSR does not currently operate a testing plant.')
        .replaceAll('रेवाड़ी फ्लैगशिप हब (जल्द आ रहा है)', 'रेवाड़ी के पास जाँच')
        .replaceAll('NH-48 कॉरिडोर पर बेहतर टेस्टिंग सुविधा', 'जाने से पहले जाँच स्थल की पुष्टि करें')
        .replaceAll('गुरुग्राम, मानेसर, धारूहेड़ा, भिवाड़ी, दिल्ली और बावल के पार्टनर केंद्रों के साथ रेवाड़ी NH-48 पर HSR का अपना फ्लैगशिप हब जल्द शुरू होने जा रहा है।', 'एचएसआर स्वतंत्र केंद्रों की तुलना करने में मदद करता है। चुना गया केंद्र जाँच करता है और प्रमाणपत्र जारी करता है। एचएसआर का अपना संयंत्र अभी चालू नहीं है।')
        .replaceAll('Coverage: Gurugram, Manesar, Dharuhera, Bhiwadi, Delhi, Rewari & Bawal', 'Check the directory for current listings near you.')
        .replaceAll('कवरेज क्षेत्र: गुरुग्राम, मानेसर, धारूहेड़ा, भिवाड़ी, दिल्ली, रेवाड़ी और बावल', 'अपने पास के जाँच केंद्र सूची में देखें।')
        .replaceAll('संपर्क समय: सोमवार से शुक्रवार, सुबह 09:00 से शाम 06:00 बजे','जाने से पहले केंद्र का समय पूछें।')
        .replaceAll('Book a verified centre or verify your PESO record', 'Ask the selected centre about your test record')
        .replaceAll('Due Date जांच, नज़दीकी Verified केंद्र बुकिंग या फ्लीट सहायता के लिए संपर्क करें।', 'अगली जाँच की तारीख, बुकिंग या कई वाहनों की जाँच के लिए सहायता लें।')
        .replaceAll('तुरंत Verified टेस्टिंग केंद्र खोजें','नज़दीकी जाँच केंद्र खोजें')
        .replace(/Mon–Fri testing slots/g, 'published schedules where available')
        .replaceAll('Mon–Fri स्लॉट', 'उपलब्ध समय')
        .replaceAll('Standard Testing Turnaround: 2 to 3 Hours', 'Ask the selected centre about turnaround time')
        .replaceAll('सामान्य समय: 2 से 3 घंटे', 'समय की पुष्टि केंद्र से करें')
        .replaceAll('Operating Support Hours: Monday to Friday, 09:00 AM – 06:00 PM IST', 'Station hours vary. Confirm before travelling.')
        .replace(/verified (?=PESO|hydrostatic|centres?|testing|केंद्र|केंद्रों)/gi, '')
        .replaceAll('प्रमाणित केंद्रों', 'सूचीबद्ध केंद्रों');
      return { title: current(row.title), body: current(row.body) };
    }
  } catch {
    // Safe fallback if table or row missing
  }

  // Safe fallback when a page key record has not been inserted
  return {
    title: key.charAt(0).toUpperCase() + key.slice(1).replace(/-/g, ' '),
    body: 'SETUP_REQUIRED',
  };
}

export async function getSeoMeta(db: D1Database, locale: Locale) {
  const settings = await getBusinessSettings(db);
  const rawTitle = locale === 'hi' ? settings.seo_title_hi : settings.seo_title_en;
  const rawDesc = locale === 'hi' ? settings.seo_desc_hi : settings.seo_desc_en;
  const rawBizName = locale === 'hi' ? settings.business_name_hi : settings.business_name_en;

  const title = isLegacySinglePlantSeoString(rawTitle)
    ? locale === 'hi'
      ? DEFAULT_NCR_SEO.hiTitle
      : DEFAULT_NCR_SEO.enTitle
    : rawTitle;
  const description = isLegacySinglePlantSeoString(rawDesc)
    ? locale === 'hi'
      ? DEFAULT_NCR_SEO.hiDescription
      : DEFAULT_NCR_SEO.enDescription
    : rawDesc;

  return {
    title,
    description,
    businessName: rawBizName && rawBizName !== 'SETUP_REQUIRED' ? rawBizName : 'HSR — CNG Testing Network',
    city: settings.city,
  };
}
