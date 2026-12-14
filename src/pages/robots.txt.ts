import type { APIRoute } from 'astro';

export const GET: APIRoute = async ({ site }) => {
  const siteOrigin = site ?? new URL('https://hsrcng.app');
  const body = `User-agent: *
Allow: /
Disallow: /admin/
Disallow: /api/
Disallow: /staff/
Disallow: /app/
Disallow: /user/
Disallow: /login/
Disallow: /partner/
Disallow: /booking-status/

Sitemap: ${new URL('/sitemap.xml', siteOrigin).toString()}
`;
  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
};
