export interface TurnstileGlobal {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      theme?: 'light' | 'dark' | 'auto';
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove?: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileGlobal;
  }
}

let cachedSiteKey: string | null | undefined = undefined;
let inflightSiteKeyPromise: Promise<string | null> | null = null;
let inflightScriptPromise: Promise<TurnstileGlobal | null> | null = null;

export async function resolvePublicTurnstileSiteKey(
  explicitSiteKey?: string | null
): Promise<string | null> {
  if (typeof explicitSiteKey === 'string') {
    const clean = explicitSiteKey.trim() || null;
    cachedSiteKey = clean;
    return clean;
  }
  if (cachedSiteKey !== undefined) {
    return cachedSiteKey;
  }
  if (typeof window === 'undefined') return null;

  if (!inflightSiteKeyPromise) {
    inflightSiteKeyPromise = fetch('/api/public/config/')
      .then((res) => (res.ok ? res.json() : null))
      .then((json: any) => {
        const key = String(json?.data?.publicTurnstileSiteKey || json?.publicTurnstileSiteKey || '').trim() || null;
        cachedSiteKey = key;
        return key;
      })
      .catch(() => {
        cachedSiteKey = null;
        return null;
      })
      .finally(() => {
        inflightSiteKeyPromise = null;
      });
  }
  return inflightSiteKeyPromise;
}

export function loadTurnstileScript(): Promise<TurnstileGlobal | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (inflightScriptPromise) {
    return inflightScriptPromise;
  }

  inflightScriptPromise = new Promise<TurnstileGlobal | null>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]'
    );
    const waitForReady = () => {
      let attempts = 0;
      const poll = window.setInterval(() => {
        attempts += 1;
        if (window.turnstile) {
          window.clearInterval(poll);
          resolve(window.turnstile);
        } else if (attempts >= 50) {
          window.clearInterval(poll);
          resolve(null);
        }
      }, 100);
    };

    if (existing) {
      waitForReady();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = waitForReady;
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  }).finally(() => {
    inflightScriptPromise = null;
  });

  return inflightScriptPromise;
}

export interface MountedTurnstileHandle {
  active: boolean;
  getToken: () => string | null;
  reset: () => void;
  destroy: () => void;
}

export async function mountTurnstileWidget(
  container: HTMLElement | null,
  options: {
    siteKey?: string | null;
    action: string;
    onTokenChange?: (token: string | null) => void;
  }
): Promise<MountedTurnstileHandle> {
  let token: string | null = null;
  let widgetId: string | null = null;

  const setToken = (next: string | null) => {
    token = next;
    options.onTokenChange?.(next);
  };

  if (!container) {
    return { active: false, getToken: () => null, reset: () => {}, destroy: () => {} };
  }

  const siteKey = await resolvePublicTurnstileSiteKey(options.siteKey);
  if (!siteKey) {
    return { active: false, getToken: () => null, reset: () => {}, destroy: () => {} };
  }

  const api = await loadTurnstileScript();
  if (!api || !container.isConnected) {
    return { active: true, getToken: () => token, reset: () => {}, destroy: () => {} };
  }

  widgetId = api.render(container, {
    sitekey: siteKey,
    action: options.action,
    callback: (nextToken: string) => setToken(nextToken || null),
    'expired-callback': () => setToken(null),
    'error-callback': () => setToken(null),
  });

  return {
    active: true,
    getToken: () => token,
    reset: () => {
      setToken(null);
      if (widgetId && window.turnstile) {
        try {
          window.turnstile.reset(widgetId);
        } catch {
          // ignore
        }
      }
    },
    destroy: () => {
      if (widgetId && window.turnstile?.remove) {
        try {
          window.turnstile.remove(widgetId);
        } catch {
          // ignore
        }
      }
      widgetId = null;
    },
  };
}
