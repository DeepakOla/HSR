import fs from 'node:fs/promises';
import path from 'node:path';

export interface MockBlogEntry {
  id: string;
  data: {
    title: string;
    description: string;
    pubDate: Date;
    locale: 'en' | 'hi';
    draft: boolean;
    translationSlug?: string;
    tags: string[];
  };
}

function parseFrontmatter(raw: string): Record<string, string> {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const map: Record<string, string> = {};
  if (!m) return map;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
    if (kv) {
      map[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
    }
  }
  return map;
}

export async function getCollection(
  collection: string,
  filter?: (entry: MockBlogEntry) => boolean
): Promise<MockBlogEntry[]> {
  if (collection !== 'blog') return [];
  const blogDir = path.resolve(process.cwd(), 'src/content/blog');
  const entries: MockBlogEntry[] = [];
  for (const loc of ['en', 'hi'] as const) {
    const dir = path.join(blogDir, loc);
    let files: string[] = [];
    try {
      files = await fs.readdir(dir);
    } catch {
      files = [];
    }
    for (const file of files) {
      if (!file.endsWith('.md') && !file.endsWith('.mdx')) continue;
      const raw = await fs.readFile(path.join(dir, file), 'utf8');
      const fm = parseFrontmatter(raw);
      const entry: MockBlogEntry = {
        id: `${loc}/${file}`,
        data: {
          title: fm.title || file,
          description: fm.description || '',
          pubDate: new Date(fm.pubDate || '2026-01-01'),
          locale: fm.locale === 'hi' ? 'hi' : 'en',
          draft: fm.draft === 'true',
          translationSlug: fm.translationSlug,
          tags: [],
        },
      };
      if (!filter || filter(entry)) entries.push(entry);
    }
  }
  return entries;
}
