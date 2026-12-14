import type { Locale } from './constants';

const copy = {
  en: {
    nav: {
      home: 'Home',
      services: 'Services',
      how: 'How it works',
      expiry: 'Check expiry',
      book: 'Book',
      pricing: 'Price Chart',
      contact: 'Contact',
      about: 'About',
      blog: 'Blog',
      guides: 'Guides',
      findCng: 'Find Nearby CNG',
      customerPortal: 'Sign In',
    },
    actions: {
      book: 'Book Now',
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
      pricing: 'रेट चार्ट',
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

export const BLOG_EN_TO_HI: Readonly<Record<string, string>> = {
  'cng-cylinder-moisture-rust-danger': 'cng-cylinder-pani-jung-suraksha',
  'cng-cylinder-testing-rules-frequency-peso': 'cng-cylinder-hydro-testing-niyam-samay-seemaye',
  'cng-expired-plate-fines-insurance-risk': 'cng-expired-plate-jurmana-insurance-risk',
  'fake-cng-plates-digital-anpr-checks': 'nakli-cng-plate-digital-anpr-jaanch',
  'what-happens-during-cng-hydro-testing': 'cng-hydro-testing-prakriya-jankari',
  'why-was-my-cng-vehicle-refused-at-the-pump': 'cng-pump-par-gas-bharne-se-mana-kyon-karte-hain',
};

export const BLOG_HI_TO_EN: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(BLOG_EN_TO_HI).map(([enSlug, hiSlug]) => [hiSlug, enSlug])
);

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

const INTERACTIVE_COOKIE_LOCALE_PREFIXES = [
  '/book',
  '/status',
  '/hsr-plant',
  '/user',
  '/login',
  '/partner',
  '/admin',
  '/staff',
  '/booking-status',
] as const;

export function isInteractiveCookieLocalePath(pathname: string): boolean {
  const normalized = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return INTERACTIVE_COOKIE_LOCALE_PREFIXES.some(
    (prefix) => normalized === `${prefix}/` || normalized.startsWith(`${prefix}/`)
  );
}

/**
 * Resolves request locale without flipping indexable English-only canonical pages via hsr_lang cookie.
 */
export function resolveRequestLocale(
  url: URL,
  cookies: { get(name: string): { value: string } | undefined }
): Locale {
  const param = url.searchParams.get('lang');
  if (param === 'hi' || param === 'en') return param;
  if (url.pathname === '/hi' || url.pathname.startsWith('/hi/')) return 'hi';
  if (isInteractiveCookieLocalePath(url.pathname)) {
    return cookies.get('hsr_lang')?.value === 'hi' ? 'hi' : 'en';
  }
  return 'en';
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

  if (cleanRoot.startsWith('/blog/') && cleanRoot.length > '/blog/'.length) {
    const slugPart = cleanRoot.slice('/blog/'.length, -1);
    const isHiSource = normalized.startsWith('/hi/blog/');
    if (to === 'hi') {
      const targetSlug = isHiSource ? slugPart : BLOG_EN_TO_HI[slugPart];
      return `${targetSlug ? `/hi/blog/${targetSlug}/` : '/hi/blog/'}${hashSuffix}`;
    }
    const targetSlug = isHiSource ? BLOG_HI_TO_EN[slugPart] : slugPart;
    return `${targetSlug ? `/blog/${targetSlug}/` : '/blog/'}${hashSuffix}`;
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
