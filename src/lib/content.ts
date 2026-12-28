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
