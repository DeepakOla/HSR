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
  [/\b(gurgaon|gurugram|gurgoan)\b/i, 'gurgaon gurugram gurgoan'],
  [/\b(bhiwadi|bhiwari)\b/i, 'bhiwadi bhiwari'],
  [/\b(chalan|challan)\b/i, 'chalan challan fine'],
  [/\b(rewadi|rewari|rewa|rew|req)\b/i, 'rewari rewadi rewa'],
  [/\b(manesar)\b/i, 'manesar imt manesar'],
  [/\b(dharuhera|dharuheda)\b/i, 'dharuhera bhiwadi'],
  [/\b(truck|heavy|commercial)\b/i, 'truck bus commercial cascade'],
  [/\b(car|auto|eeco)\b/i, 'car auto taxi'],
  [/\b(gct|peso|form)\b/i, 'gct form gct peso plate retest'],
  [/\b(hydro|retest|due|expiry|plate|cascade)\b/i, 'retest plate cascade hydrotest due date'],
  [/\b(price|rate|tariff|cost|fee|charges)\b/i, 'price tariff rate fee cost pricing chart'],
];

const QUERY_CANONICAL_MAP: Readonly<Record<string, string>> = {
  gurgaon: 'gurugram',
  gurgoan: 'gurugram',
  grg: 'gurugram',
  bhiwari: 'bhiwadi',
  rewadi: 'rewari',
  rewa: 'rewari',
  rew: 'rewari',
  req: 'rewari',
  dharuheda: 'dharuhera',
  chalan: 'challan',
  tariff: 'price',
  rate: 'price',
  rates: 'price',
  cost: 'price',
  fee: 'price',
  fees: 'price',
  expiry: 'due date',
};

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

export function normalizeHeaderSearchQuery(rawQuery: string): string {
  return rawQuery
    .trim()
    .split(/\s+/)
    .map((tok) => QUERY_CANONICAL_MAP[tok.toLowerCase()] ?? tok)
    .join(' ');
}

export type HeaderSearchFuse = {
  items: HeaderSearchItem[];
  fuse: Fuse<HeaderSearchItem>;
};

export function createHeaderSearchFuse(items: HeaderSearchItem[]): HeaderSearchFuse {
  const enriched = items.map((item) => ({
    ...item,
    tags: expandHeaderSearchText(`${item.title} ${item.town} ${item.corridor} ${item.pesoDoc} ${item.tags}`),
  }));

  const fuse = new Fuse(enriched, {
    keys: [
      { name: 'title', weight: 0.45 },
      { name: 'town', weight: 0.25 },
      { name: 'corridor', weight: 0.12 },
      { name: 'pesoDoc', weight: 0.08 },
      { name: 'tags', weight: 0.1 },
    ],
    threshold: 0.34,
    ignoreLocation: true,
    minMatchCharLength: 2,
  });

  return { items, fuse };
}

function rankTier(item: HeaderSearchItem, normLower: string, rawLower: string): number | null {
  const titleLower = item.title.toLowerCase();
  const townLower = item.town.toLowerCase();
  const corridorLower = item.corridor.toLowerCase();
  const tagsLower = item.tags.toLowerCase();
  const qTokens = normLower.split(/\s+/).filter(Boolean);

  // Tier 1: Exact station title match or exact station token phrase match
  if (item.kind === 'station' && (titleLower === normLower || titleLower === rawLower || titleLower.startsWith(`${normLower} `))) {
    return 1;
  }
  if (item.kind === 'station' && qTokens.every((t) => titleLower.split(/[\s()·,-]+/).includes(t))) {
    return 1;
  }

  // Tier 2: Exact city/alias match (e.g. req/rew/rewa -> Rewari, gurgoan -> Gurugram, axn, sugam)
  const cityTokens = townLower.split(/[\s,·/-]+/).filter(Boolean);
  if (
    item.kind === 'station' &&
    qTokens.every((t) => cityTokens.includes(t) || titleLower.includes(t))
  ) {
    return 2;
  }

  // Tier 3: Prefix match on title or town (stations first, then guides)
  const words = `${titleLower} ${townLower}`.split(/[\s,·()/:-]+/).filter(Boolean);
  if (qTokens.every((t) => words.some((w) => w.startsWith(t)))) {
    return item.kind === 'station' ? 3 : 5;
  }

  // Tier 4: Corridor match
  if (corridorLower && qTokens.every((t) => corridorLower.includes(t))) {
    return 4;
  }

  // Tier 6: Guides / Tools exact or tag match (price, due date, etc.)
  if (
    item.kind === 'guide' &&
    (titleLower.includes(normLower) ||
      titleLower.includes(rawLower) ||
      qTokens.every((t) => titleLower.includes(t) || tagsLower.includes(t)))
  ) {
    return 6;
  }

  return null;
}

export function runHeaderSearch(
  searchInstance: HeaderSearchFuse | Fuse<HeaderSearchItem>,
  rawQuery: string,
  limit = 6
): HeaderSearchItem[] {
  const clean = rawQuery.trim();
  if (clean.length < 2) return [];

  const canonical = normalizeHeaderSearchQuery(clean);
  const normLower = canonical.toLowerCase();
  const rawLower = clean.toLowerCase();

  const items: HeaderSearchItem[] =
    'items' in searchInstance && Array.isArray(searchInstance.items)
      ? searchInstance.items
      : [];
  const fuse: Fuse<HeaderSearchItem> =
    'fuse' in searchInstance ? searchInstance.fuse : searchInstance;

  const ranked = new Map<string, { item: HeaderSearchItem; tier: number; fuseIdx: number }>();

  items.forEach((item, idx) => {
    const tier = rankTier(item, normLower, rawLower);
    if (tier !== null) {
      ranked.set(item.href, { item, tier, fuseIdx: idx });
    }
  });

  const fuseMatches = [
    ...fuse.search(canonical, { limit: limit * 2 }),
    ...(normLower !== rawLower ? fuse.search(clean, { limit: limit * 2 }) : []),
  ];

  fuseMatches.forEach((m, idx) => {
    if (!ranked.has(m.item.href)) {
      ranked.set(m.item.href, {
        item: m.item,
        tier: m.item.kind === 'station' ? 5 : 6,
        fuseIdx: 1000 + idx,
      });
    }
  });

  return Array.from(ranked.values())
    .sort((a, b) => a.tier - b.tier || a.fuseIdx - b.fuseIdx)
    .slice(0, limit)
    .map((x) => x.item);
}
