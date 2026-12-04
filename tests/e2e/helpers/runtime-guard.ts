import { expect, type Page } from '@playwright/test';

export interface AllowedErrorStatusRule {
  urlPattern: RegExp;
  statuses: number[];
}

export interface PlaywrightRuntimeGuard {
  allowStatus: (urlPattern: RegExp, statuses: number[]) => void;
  assertClean: () => void;
}

/**
 * Shared Playwright runtime guard that fails any test encountering uncaught
 * page errors, console errors, or unexpected 4xx/5xx HTTP responses.
 */
export function attachStrictRuntimeGuard(
  page: Page,
  initialRules: AllowedErrorStatusRule[] = []
): PlaywrightRuntimeGuard {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const badResponses: string[] = [];
  const rules: AllowedErrorStatusRule[] = [...initialRules];

  page.on('pageerror', (err) => {
    pageErrors.push(err?.message || String(err));
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore benign Chromium 404 favicon probes and explicitly expected 4xx fetch noise
      if (text.includes('favicon.ico')) return;
      if (
        text.startsWith('Failed to load resource: the server responded with a status of 4') &&
        rules.some((r) => r.statuses.some((s) => text.includes(`status of ${s}`)))
      ) {
        return;
      }
      consoleErrors.push(text);
    }
  });

  page.on('response', (res) => {
    const status = res.status();
    if (status < 400) return;
    const url = res.url();
    if (url.endsWith('/favicon.ico')) return;
    if (status < 500 && rules.some((r) => r.urlPattern.test(url) && r.statuses.includes(status))) {
      return;
    }
    badResponses.push(`${status} ${res.request().method()} ${url}`);
  });

  return {
    allowStatus(urlPattern: RegExp, statuses: number[]) {
      rules.push({ urlPattern, statuses });
    },
    assertClean() {
      expect(pageErrors, `Unexpected pageerror(s): ${pageErrors.join(' | ')}`).toEqual([]);
      expect(badResponses, `Unexpected 4xx/5xx response(s): ${badResponses.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Unexpected console.error(s): ${consoleErrors.join(' | ')}`).toEqual([]);
    },
  };
}
