import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { CITY_CATALOG, filterStationsForCity, isE2eFixtureStation } from '../lib/city-catalog';
import { getDb, queryAll } from '../lib/db';
import { getRuntimeEnv } from '../lib/runtime-env';

const STATIC_ENTRY_LASTMOD = '2026-12-14';

const staticPaths = [
  '/',
  '/services/',
  '/how-it-works/',
  '/book/',
  '/contact/',
  '/about/',
  '/blog/',
  '/terms/',
  '/privacy/',
  '/refund/',
  '/disclaimer/',
  '/legal/grievance/',
  '/hi/',
  '/hi/services/',
  '/hi/how-it-works/',
  '/hi/contact/',
  '/hi/about/',
  '/hi/blog/',
  '/hi/terms/',
  '/hi/privacy/',
  '/hi/refund/',
  '/hi/disclaimer/',
  '/hi/legal/grievance/',
  '/cng/',
  '/cng/cylinder-test/',
  '/stations/',
];

interface SitemapEntry {
  path: string;
  lastmod: string;
  priority: string;
}

function toIsoDate(val?: string | Date | null): string {
  if (!val) return STATIC_ENTRY_LASTMOD;
  const dt = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(dt.getTime())) return STATIC_ENTRY_LASTMOD;
  return dt.toISOString().slice(0, 10);
}

export const GET: APIRoute = async ({ url, locals, site }) => {
  const siteOrigin = site ?? new URL('https://hsrcng.app');
  const env = getRuntimeEnv(locals) as unknown as Record<string, unknown> | undefined;
  const includeE2e = env?.TEST_MODE === '1' || url.searchParams.get('includeTest') === '1';

  const entries = new Map<string, SitemapEntry>();
  const addEntry = (path: string, lastmod: string, priority: string) => {
    if (!entries.has(path)) {
      entries.set(path, { path, lastmod, priority });
    }
  };

  for (const path of staticPaths) {
    const isBook = path.includes('/book/') || path.includes('/cng/cylinder-test/') || path === '/stations/';
    const isHome = path === '/' || path === '/hi/';
    addEntry(path, STATIC_ENTRY_LASTMOD, isBook ? '1.0' : isHome ? '0.9' : '0.8');
  }

  try {
    const posts = await getCollection('blog', ({ data }) => !data.draft);
    for (const post of posts) {
      const isHi = post.data.locale === 'hi';
      const slug = post.id.replace(/^(en|hi)\//, '').replace(/\.(md|mdx)$/, '');
      const blogPath = isHi ? `/hi/blog/${slug}/` : `/blog/${slug}/`;
      addEntry(blogPath, toIsoDate(post.data.updatedDate ?? post.data.pubDate), '0.8');
    }
  } catch {
    // Graceful fallback when running outside content bundle
  }

  try {
    const db = getDb({ locals } as any);
    const rows = await queryAll<{
      id: string;
      name: string;
      district: string | null;
      city_or_hub: string | null;
      address_line: string | null;
      corridor_zone: string | null;
      highway_landmark: string | null;
      updated_at?: string | null;
      created_at?: string | null;
    }>(
      db,
      `SELECT id, name, district, city_or_hub, address_line, corridor_zone, highway_landmark, updated_at, created_at
       FROM stations
       WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')
       ORDER BY name ASC`
    );

    const eligibleStations = includeE2e ? rows : rows.filter((r) => !isE2eFixtureStation(r));

    if (eligibleStations.length > 0) {
      addEntry('/pricing/', STATIC_ENTRY_LASTMOD, '0.9');
    }

    for (const [slug, hub] of Object.entries(CITY_CATALOG)) {
      const matching = filterStationsForCity(eligibleStations, hub, includeE2e);
      if (matching.length > 0) {
        addEntry(`/cng-hydrotesting/${slug}/`, STATIC_ENTRY_LASTMOD, '0.85');
      }
    }

    for (const st of eligibleStations) {
      addEntry(`/stations/${st.id}/`, toIsoDate(st.updated_at ?? st.created_at), '0.9');
    }
  } catch {
    // Graceful fallback without D1 binding
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Array.from(entries.values())
  .map((entry) => {
    const loc = new URL(entry.path, siteOrigin).toString();
    return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${entry.lastmod}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`;
  })
  .join('\n')}
</urlset>`;

  return new Response(xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
};
