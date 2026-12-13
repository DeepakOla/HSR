import Fuse from 'fuse.js';

export interface HeaderSearchItem {
  kind: 'station' | 'guide';
  title: string;
  subtitle: string;
  town: string;
  corridor: string;
  pesoDoc: string;
  tags: string;
  href: string;
}

const SEARCH_SYNONYMS: ReadonlyArray<[RegExp, string]> = [
  [/\b(gurgaon|gurugram)\b/i, 'gurgaon gurugram'],
  [/\b(bhiwadi|bhiwari)\b/i, 'bhiwadi bhiwari'],
  [/\b(chalan|challan)\b/i, 'chalan challan fine'],
  [/\b(rewadi|rewari)\b/i, 'rewari rewadi'],
  [/\b(manesar)\b/i, 'manesar imt manesar'],
  [/\b(dharuhera)\b/i, 'dharuhera bhiwadi'],
  [/\b(truck|heavy|commercial)\b/i, 'truck bus commercial cascade'],
  [/\b(car|auto|eeco)\b/i, 'car auto taxi'],
  [/\b(gct|peso|form)\b/i, 'gct form gct peso plate retest'],
  [/\b(hydro|retest|due|expiry|plate|cascade)\b/i, 'retest plate cascade hydrotest'],
];

export function expandHeaderSearchText(raw: string): string {
  const base = raw.trim();
  if (!base) return '';
  const extras = new Set<string>();
  for (const [pattern, expansion] of SEARCH_SYNONYMS) {
    if (pattern.test(base)) {
      for (const word of expansion.split(/\s+/)) {
        extras.add(word);
      }
    }
  }
  if (extras.size === 0) return base;
  return `${base} ${Array.from(extras).join(' ')}`;
}

const QUERY_CANONICAL_MAP: Readonly<Record<string, string>> = {
  gurgaon: 'gurugram',
  bhiwari: 'bhiwadi',
  rewadi: 'rewari',
  chalan: 'challan',
};

export function normalizeHeaderSearchQuery(rawQuery: string): string {
  return rawQuery
    .trim()
    .split(/\s+/)
    .map((tok) => QUERY_CANONICAL_MAP[tok.toLowerCase()] ?? tok)
    .join(' ');
}

export function createHeaderSearchFuse(items: HeaderSearchItem[]): Fuse<HeaderSearchItem> {
  const enriched = items.map((item) => ({
    ...item,
    tags: expandHeaderSearchText(`${item.title} ${item.town} ${item.corridor} ${item.pesoDoc} ${item.tags}`),
  }));

  return new Fuse(enriched, {
    keys: [
      { name: 'title', weight: 0.4 },
      { name: 'town', weight: 0.25 },
      { name: 'corridor', weight: 0.15 },
      { name: 'pesoDoc', weight: 0.1 },
      { name: 'tags', weight: 0.15 },
    ],
    threshold: 0.38,
    ignoreLocation: true,
    minMatchCharLength: 2,
  });
}

export function runHeaderSearch(
  fuse: Fuse<HeaderSearchItem>,
  rawQuery: string,
  limit = 6
): HeaderSearchItem[] {
  const clean = rawQuery.trim();
  if (clean.length < 2) return [];
  const direct = fuse.search(clean, { limit });
  if (direct.length > 0) return direct.map((m) => m.item);
  const canonical = normalizeHeaderSearchQuery(clean);
  if (canonical.toLowerCase() !== clean.toLowerCase()) {
    return fuse.search(canonical, { limit }).map((m) => m.item);
  }
  return [];
}
