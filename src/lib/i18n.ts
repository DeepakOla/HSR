import type { Locale } from './constants';

const copy = {
  en: {
    nav: {
      home: 'Home',
      services: 'Services',
      how: 'How it works',
      expiry: 'Check expiry',
      book: 'Book',
      contact: 'Contact',
      about: 'About',
      blog: 'Blog',
      guides: 'Guides',
      findCng: 'Find Nearby CNG',
      customerPortal: 'Sign In',
    },
    actions: {
      book: 'Book Appointment',
      call: 'Call',
      directions: 'Directions',
    },
    booking: {
      title: 'Book CNG Cylinder Hydro Testing',
    },
  },
  hi: {
    nav: {
      home: 'होम',
      services: 'सर्विस',
      how: 'कैसे होता है',
      expiry: 'Due Date चेक',
      book: 'Slot बुक करें',
      contact: 'संपर्क',
      about: 'हमारे बारे में',
      blog: 'ब्लॉग',
      guides: 'गाइड',
      findCng: 'नज़दीकी CNG सेंटर',
      customerPortal: 'साइन इन',
    },
    actions: {
      book: 'Slot Book करें',
      call: 'कॉल करें',
      directions: 'रास्ता देखें',
    },
    booking: {
      title: 'CNG Cylinder Hydro Test Slot Book करें',
    },
  },
} as const;

export function t(locale: Locale) {
  return copy[locale];
}

export function otherLocale(locale: Locale): Locale {
  return locale === 'en' ? 'hi' : 'en';
}

export const STATIC_PAIRED_PATHS = new Set<string>([
  '/',
  '/how-it-works/',
  '/services/',
  '/about/',
  '/contact/',
  '/terms/',
  '/privacy/',
  '/refund/',
  '/disclaimer/',
  '/legal/grievance/',
  '/blog/',
]);

export function isStaticPairedPath(pathname: string): boolean {
  const clean = pathname.split('?')[0].split('#')[0];
  const normalized = clean.endsWith('/') ? clean : `${clean}/`;
  if (STATIC_PAIRED_PATHS.has(normalized)) return true;
  if (normalized.startsWith('/hi/')) {
    const stripped = normalized === '/hi/' ? '/' : normalized.slice(3);
    return STATIC_PAIRED_PATHS.has(stripped);
  }
  return false;
}

export function resolveRequestLocale(
  url: URL,
  cookies: { get(name: string): { value: string } | undefined }
): Locale {
  const param = url.searchParams.get('lang');
  if (param === 'hi' || param === 'en') return param;
  if (url.pathname === '/hi' || url.pathname.startsWith('/hi/')) return 'hi';
  return cookies.get('hsr_lang')?.value === 'hi' ? 'hi' : 'en';
}

export function localizePath(pathname: string, to: Locale): string {
  const [withoutHash, rawHash] = pathname.split('#');
  const [rawPath, rawQuery] = withoutHash.split('?');
  const normalized = rawPath === '' || rawPath === '/' ? '/' : rawPath.endsWith('/') ? rawPath : `${rawPath}/`;
  const cleanRoot =
    normalized === '/en/'
      ? '/'
      : normalized.startsWith('/en/')
        ? normalized.slice(3)
        : normalized === '/hi/'
          ? '/'
          : normalized.startsWith('/hi/')
            ? normalized.slice(3)
            : normalized;
  const hashSuffix = rawHash ? `#${rawHash}` : '';

  if (STATIC_PAIRED_PATHS.has(cleanRoot)) {
    const targetPath = to === 'hi' ? (cleanRoot === '/' ? '/hi/' : `/hi${cleanRoot}`) : cleanRoot;
    const params = new URLSearchParams(rawQuery || '');
    params.delete('lang');
    const qs = params.toString();
    return `${targetPath}${qs ? `?${qs}` : ''}${hashSuffix}`;
  }

  if (cleanRoot.startsWith('/blog/')) {
    return `${to === 'hi' ? '/hi/blog/' : '/blog/'}${hashSuffix}`;
  }

  const params = new URLSearchParams(rawQuery || '');
  params.set('lang', to);
  return `${cleanRoot}?${params.toString()}${hashSuffix}`;
}

export function localeHref(pathname: string, locale: Locale): string {
  const [withoutHash, rawHash] = pathname.split('#');
  const [rawPath, rawQuery] = withoutHash.split('?');
  const normalized = rawPath === '' || rawPath === '/' ? '/' : rawPath.endsWith('/') ? rawPath : `${rawPath}/`;
  const cleanRoot =
    normalized === '/en/'
      ? '/'
      : normalized.startsWith('/en/')
        ? normalized.slice(3)
        : normalized === '/hi/'
          ? '/'
          : normalized.startsWith('/hi/')
            ? normalized.slice(3)
            : normalized;
  const hashSuffix = rawHash ? `#${rawHash}` : '';

  if (locale === 'en') {
    const params = new URLSearchParams(rawQuery || '');
    params.delete('lang');
    const qs = params.toString();
    return `${cleanRoot}${qs ? `?${qs}` : ''}${hashSuffix}`;
  }

  return localizePath(pathname, 'hi');
}
