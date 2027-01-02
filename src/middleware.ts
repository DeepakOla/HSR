import type { MiddlewareHandler } from 'astro';
import { getCustomerSessionFromCookie } from './lib/customer-auth';
import { getStaffContext } from './lib/auth';
import { STATIC_PAIRED_PATHS } from './lib/i18n';
import { getRuntimeEnv } from './lib/runtime-env';

export const onRequest: MiddlewareHandler = async (context, next) => {
  const { pathname, hostname } = context.url;
  if (hostname === 'www.hsrcng.app' && ['GET','HEAD'].includes(context.request.method)) {
    const canonical = new URL(context.url);
    canonical.host = 'hsrcng.app';
    canonical.protocol = 'https:';
    return context.redirect(canonical.href,301);
  }
  if (pathname === '/favicon.ico') return context.redirect('/images/hsr-avatar.svg', 301);

  // Single-hop permanent 301 redirects for legacy /en, /Searchcng, /customer, /app/*, /directory/*
  const normalizeLegacyTarget = (rawPath: string): string | null => {
    const clean = rawPath.toLowerCase();
    if (clean === '/searchcng' || clean === '/searchcng/' || clean === '/search-cng' || clean === '/search-cng/') {
      return '/stations/';
    }
    if (clean === '/customer' || clean === '/customer/') {
      return '/user/';
    }
    if (clean === '/portal' || clean === '/portal/') {
      return '/login/';
    }
    if (clean === '/admin/login' || clean === '/admin/login/') {
      return '/login/?role=admin';
    }
    if (clean === '/directory' || clean.startsWith('/directory/')) {
      return '/stations/';
    }
    if (clean === '/app' || clean.startsWith('/app/')) {
      const rest = rawPath.slice(4).replace(/^\/+|\/+$/g, '');
      return rest ? `/user/${rest}/` : '/user/';
    }
    return null;
  };

  if (pathname === '/en' || pathname.startsWith('/en/')) {
    const stripped = pathname === '/en' || pathname === '/en/' ? '/' : '/' + pathname.slice(3).replace(/^\/+/, '');
    const isCheckExpiry = stripped === '/check-expiry' || stripped === '/check-expiry/';
    const isRss = stripped === '/rss.xml';
    const consolidated = normalizeLegacyTarget(stripped);
    const targetPath = isCheckExpiry
      ? '/cng/cylinder-test/?action=check-due-date#retest-checker'
      : isRss
        ? '/rss.xml'
        : consolidated
          ? consolidated
          : stripped.endsWith('/') || stripped.includes('.')
            ? stripped
            : `${stripped}/`;
    context.cookies.set('hsr_lang', 'en', { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' });
    const hasOwnQuery = targetPath.includes('?');
    return context.redirect(
      `${targetPath}${isCheckExpiry || hasOwnQuery ? '' : context.url.search}`,
      301
    );
  }

  const directConsolidated = normalizeLegacyTarget(pathname);
  if (directConsolidated) {
    const hasQuery = directConsolidated.includes('?');
    return context.redirect(`${directConsolidated}${hasQuery ? '' : context.url.search}`, 301);
  }

  // Legacy /check-expiry/ & removed dynamic /hi/* duplicate redirects
  if (pathname === '/check-expiry' || pathname === '/check-expiry/') {
    return context.redirect('/cng/cylinder-test/?action=check-due-date#retest-checker', 301);
  }
  if (pathname === '/hi/check-expiry' || pathname === '/hi/check-expiry/') {
    context.cookies.set('hsr_lang', 'hi', { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' });
    return context.redirect('/cng/cylinder-test/?lang=hi&action=check-due-date#retest-checker', 301);
  }
  if (pathname === '/hi/rss.xml') {
    return context.redirect('/rss.xml', 301);
  }
  if (
    /^\/hi\/(?:stations|book)(?:\/[a-z0-9_-]+)?\/?$/i.test(pathname) ||
    pathname === '/hi/pricing' ||
    pathname === '/hi/pricing/' ||
    pathname === '/hi/book' ||
    pathname === '/hi/book/' ||
    pathname === '/hi/hsr-plant' ||
    pathname === '/hi/hsr-plant/' ||
    pathname === '/hi/status' ||
    pathname === '/hi/status/'
  ) {
    const cleanRoot = pathname.slice(3).endsWith('/') ? pathname.slice(3) : `${pathname.slice(3)}/`;
    const params = new URLSearchParams(context.url.search);
    params.set('lang', 'hi');
    context.cookies.set('hsr_lang', 'hi', { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' });
    return context.redirect(`${cleanRoot}?${params.toString()}`, 301);
  }

  // Persist language choice via hsr_lang cookie (?lang= override takes precedence over /hi/ prefix)
  const langParam = context.url.searchParams.get('lang');
  if (langParam === 'hi' || langParam === 'en') {
    context.cookies.set('hsr_lang', langParam, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' });
  } else if (pathname === '/hi' || pathname.startsWith('/hi/')) {
    context.cookies.set('hsr_lang', 'hi', { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' });
  } else {
    const norm = pathname.endsWith('/') ? pathname : `${pathname}/`;
    const referer = context.request.headers.get('referer') || '';
    if (STATIC_PAIRED_PATHS.has(norm) && referer.includes('/hi/')) {
      context.cookies.set('hsr_lang', 'en', { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' });
    }
  }

  if (pathname === '/tools/cng-expiry-checker' || pathname.startsWith('/tools/cng-expiry-checker/')) {
    return context.redirect('/cng/cylinder-test/?action=check-due-date#retest-checker', 301);
  }

  if (pathname === '/website-guide' || pathname.startsWith('/website-guide/')) {
    return context.redirect('/cng/cylinder-test/#guide-steps', 301);
  }

  // Authentication guards for workspace routes
  const env = getRuntimeEnv(context.locals);

  // 1. Customer Workspace Guard (/user/*) — allow customers OR an authenticated OWNER previewing Customer View
  if (pathname === '/user' || pathname.startsWith('/user/')) {
    if (!env?.DB) {
      return new Response('Service Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    const customerSession = await getCustomerSessionFromCookie(context.request, env);
    if (!customerSession) {
      const ownerPreview = await getStaffContext(context.request, env);
      if (!ownerPreview || ownerPreview.role !== 'OWNER' || ownerPreview.accountScope === 'PARTNER') {
        const redirectUrl = `/login/?role=customer&redirect=${encodeURIComponent(pathname + context.url.search)}`;
        return new Response(null, {status: 302, headers: {
          Location: redirectUrl, 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store'
        }});
      }
    }
  }

  // 2. Staff Workspace Guard (/staff/*) — internal HSR staff only (CF Access JWT / HMAC cookie)
  if (pathname === '/staff' || pathname.startsWith('/staff/')) {
    if (!env?.DB) {
      return new Response('Service Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    const staffSession = await getStaffContext(context.request, env);
    if (!staffSession) {
      const redirectUrl = `/login/?role=staff&redirect=${encodeURIComponent(pathname + context.url.search)}`;
      return new Response(null, {status: 302, headers: {
          Location: redirectUrl, 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store'
        }});
    }
    if (staffSession.accountScope === 'PARTNER') {
      return new Response('Forbidden: HSR internal staff access only', {
        status: 403,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
  }

  // 3. Partner Workspace Guard (/partner and /partner/*, excluding /partner/invite*)
  const isPartnerInvitePath = pathname === '/partner/invite' || pathname.startsWith('/partner/invite/');
  if ((pathname === '/partner' || pathname.startsWith('/partner/')) && !isPartnerInvitePath) {
    if (!env?.DB) {
      return new Response('Service Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    const staffSession = await getStaffContext(context.request, env);
    if (!staffSession) {
      const redirectUrl = `/login/?role=partner&redirect=${encodeURIComponent(pathname + context.url.search)}`;
      return new Response(null, {status: 302, headers: {
          Location: redirectUrl, 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store'
        }});
    }
  }

  // 4. Admin Workspace Guard (/admin/*, excluding /admin/login)
  if ((pathname === '/admin' || pathname.startsWith('/admin/')) && !pathname.startsWith('/admin/login')) {
    if (!env?.DB) {
      return new Response('Service Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    const staffSession = await getStaffContext(context.request, env);
    if (!staffSession) {
      const redirectUrl = `/login/?role=admin&redirect=${encodeURIComponent(pathname + context.url.search)}`;
      return new Response(null, {status: 302, headers: {
          Location: redirectUrl, 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store'
        }});
    }
    if (staffSession.accountScope === 'PARTNER') {
      return new Response('Forbidden: HSR internal access only', {
        status: 403,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
  }

  const response = await next();

  // Create response with security headers
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');

  const isPrivatePortalPath =
    pathname === '/login' ||
    pathname.startsWith('/login/') ||
    pathname === '/user' ||
    pathname.startsWith('/user/') ||
    pathname === '/staff' ||
    pathname.startsWith('/staff/') ||
    pathname === '/partner' ||
    pathname.startsWith('/partner/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/booking-status' ||
    pathname.startsWith('/booking-status/');

  // SSR HTML varies by language cookie, live rates and session. Never share it at the edge.
  if (headers.get('content-type')?.includes('text/html')) {
    headers.set('Cache-Control', 'private, no-store');
  }
  if (isPrivatePortalPath) {
    const isBookingStatus = pathname === '/booking-status' || pathname.startsWith('/booking-status/');
    headers.set('Cache-Control', isBookingStatus ? 'no-store' : 'private, no-store');
    headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }

  if (pathname.startsWith('/booking-status/')) {
    headers.set('Referrer-Policy', 'no-referrer');
  }

  if (pathname.startsWith('/api/') && !headers.has('Cache-Control')) {
    headers.set('Cache-Control', 'no-store');
  }

  let configuredProdHost = '';
  try {
    configuredProdHost = env?.APP_BASE_URL ? new URL(env.APP_BASE_URL).hostname.toLowerCase() : '';
  } catch {
    configuredProdHost = '';
  }
  const normalizedHost = hostname.toLowerCase();
  const isExplicitProdHost =
    Boolean(configuredProdHost) &&
    !configuredProdHost.includes('example') &&
    !configuredProdHost.includes('preview') &&
    !configuredProdHost.startsWith('copilot-build-') &&
    normalizedHost === configuredProdHost;

  // Preview environment isolation: block search engine indexing on *.workers.dev, previews & local dev
  const isWorkersDev = normalizedHost.endsWith('.workers.dev');
  const isPreview =
    !isExplicitProdHost &&
    (isWorkersDev ||
      normalizedHost.includes('preview') ||
      normalizedHost.includes('localhost') ||
      normalizedHost === '127.0.0.1' ||
      Boolean(env?.APP_BASE_URL && env.APP_BASE_URL.includes('example')));

  if (isPreview) {
    headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }

  if (pathname.startsWith('/_astro/')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
