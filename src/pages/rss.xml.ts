import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

function cleanBlogUrl(id: string, locale: string, siteOrigin: URL): string {
  const isHi = locale === 'hi';
  const slug = id.replace(/^(en|hi)\//, '').replace(/\.(md|mdx)$/, '');
  return new URL(isHi ? `/hi/blog/${slug}/` : `/blog/${slug}/`, siteOrigin).toString();
}

export const GET: APIRoute = async ({ site }) => {
  const siteOrigin = site ?? new URL('https://hsrcng.app');
  const allPosts = await getCollection('blog', ({ data }) => !data.draft);
  allPosts.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());

  const itemsXml = allPosts
    .map((post) => {
      const postUrl = cleanBlogUrl(post.id, post.data.locale, siteOrigin);
      const pubDate = (post.data.updatedDate ?? post.data.pubDate).toUTCString();
      return `
    <item>
      <title><![CDATA[${post.data.title}]]></title>
      <link>${postUrl}</link>
      <guid>${postUrl}</guid>
      <description><![CDATA[${post.data.description || ''}]]></description>
      <pubDate>${pubDate}</pubDate>
    </item>`;
    })
    .join('');

  const channelLink = new URL('/', siteOrigin).toString();
  const selfLink = new URL('/rss.xml', siteOrigin).toString();

  const rss = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>HSR — CNG Testing Network</title>
    <link>${channelLink}</link>
    <description>PESO Form GCT CNG cylinder hydrostatic testing rules, Delhi NCR directory coverage, and safety guides.</description>
    <language>en-in</language>
    <atom:link href="${selfLink}" rel="self" type="application/rss+xml" />
    ${itemsXml}
  </channel>
</rss>`;

  return new Response(rss, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
