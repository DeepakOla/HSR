const INLINE_SAFE_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export function sanitizeDownloadFilename(raw: string | null | undefined, fallback = 'document'): string {
  const cleaned = Array.from(String(raw || ''))
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f && ch !== '"' && ch !== '\\';
    })
    .join('')
    .trim();
  return cleaned || fallback;
}

export function buildSafeDownloadHeaders(
  mimeType: string | null | undefined,
  fileName: string | null | undefined,
  fallbackName = 'document'
): Record<string, string> {
  const normalizedMime = String(mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const isSafeInline = INLINE_SAFE_MIMES.has(normalizedMime);
  const safeName = sanitizeDownloadFilename(fileName, fallbackName);

  return {
    'content-type': isSafeInline ? normalizedMime : 'application/octet-stream',
    'content-disposition': `${isSafeInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, no-store',
  };
}
