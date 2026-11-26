import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { getDb, queryAll } from '../lib/db';

const staticPaths = [
  '/en/',
  '/en/services/',
  '/en/how-it-works/',
  '/en/book/',
  '/en/contact/',
  '/en/about/',
  '/en/blog/',
  '/en/terms/',
  '/en/privacy/',
  '/en/refund/',
  '/en/disclaimer/',
  '/en/legal/grievance/',
  '/hi/',
  '/hi/services/',
  '/hi/how-it-works/',
  '/hi/book/',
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
  '/cng-hydrotesting/imt-manesar/',
  '/cng-hydrotesting/dharuhera/',
  '/cng-hydrotesting/imt-bawal/',
  '/cng-hydrotesting/rewari/',
  '/cng-hydrotesting/bhiwadi/',
  '/cng-hydrotesting/behror/',
];

export const GET: APIRoute = async ({ url, locals }) => {
  let blogPaths: string[] = [];
  try {
    const posts = await getCollection('blog', ({ data }) => !data.draft);
    blogPaths = posts.map((post) => {
      const isHi = post.data.locale === 'hi';
      const slug = post.id.replace(/^(en|hi)\//, '').replace(/\.(md|mdx)$/, '');
      return isHi ? `/hi/blog/${slug}/` : `/en/blog/${slug}/`;
    });
  } catch {
    // fallback
  }

  let stationPaths: string[] = [];
  try {
    const db = getDb({ locals } as any);
    const rows = await queryAll<{ id: string }>(
      db,
      `SELECT id FROM stations WHERE onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')`
    );
    stationPaths = rows.map((r) => `/stations/${r.id}/`);
  } catch {
    // fallback when prerendering without D1 binding
  }

  const allPaths = Array.from(new Set([...staticPaths, ...blogPaths, ...stationPaths]));

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.w3.org/2005/09">
${allPaths
  .map((path) => {
    const loc = new URL(path, url.origin).toString();
    const isBook = path.includes('/book/') || path.includes('/cng/cylinder-test/') || path.startsWith('/stations/');
    const isHome = path === '/en/' || path === '/hi/';
    const priority = isBook ? '1.0' : isHome ? '0.9' : '0.8';
    return `  <url>\n    <loc>${loc}</loc>\n    <changefreq>daily</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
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
