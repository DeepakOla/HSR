import { errorResponse } from './utils';

/**
 * Browser-facing write APIs accept same-origin requests only.
 * Comparing with request.url works for production custom domains and Workers previews.
 */
export function validateOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return errorResponse('Missing request origin', 403, 'INVALID_ORIGIN');

  let requestOrigin: string;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    return errorResponse('Invalid request URL', 400, 'INVALID_ORIGIN');
  }

  if (origin !== requestOrigin) return errorResponse('Invalid origin', 403, 'INVALID_ORIGIN');
  return null;
}

/**
 * Only permit relative internal app paths starting with a single forward slash.
 * Rejects protocol-relative URLs (//evil.com), backslashes (/\\evil.com), and external schemes.
 */
export function sanitizeInternalRedirect(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '';
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return '';
  }
  try {
    const parsed = new URL(trimmed, 'https://hsrcng.app');
    if (parsed.origin !== 'https://hsrcng.app') return '';
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return '';
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '';
  }
}
