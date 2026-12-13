export interface TurnstileVerificationResult {
  ok: boolean;
  bypassed: boolean;
  status?: number;
  error?: string;
  codes?: string[];
}

interface SiteverifyPayload {
  success?: boolean;
  action?: string;
  hostname?: string;
  'error-codes'?: string[];
}

export async function verifyTurnstileRequest(params: {
  request: Request;
  env?: { TURNSTILE_SECRET_KEY?: string; TURNSTILE_HOSTNAMES?: string } | null;
  token?: string | null;
  expectedAction?: string;
}): Promise<TurnstileVerificationResult> {
  const secret = String(params.env?.TURNSTILE_SECRET_KEY || '').trim();
  if (!secret) {
    return { ok: true, bypassed: true };
  }

  const token = String(params.token || '').trim();
  if (!token || token.length > 2048) {
    return {
      ok: false,
      bypassed: false,
      status: 403,
      error: 'Human verification check is required. Please complete the check and retry.',
      codes: ['missing-input-response'],
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const remoteip = params.request.headers.get('cf-connecting-ip')?.trim() || undefined;
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret,
        response: token,
        ...(remoteip ? { remoteip } : {}),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!response.ok) {
      return {
        ok: false,
        bypassed: false,
        status: 503,
        error: 'Human verification service is temporarily unavailable. Please try again.',
        codes: [`http-${response.status}`],
      };
    }

    const outcome = (await response.json()) as SiteverifyPayload;
    if (!outcome.success) {
      return {
        ok: false,
        bypassed: false,
        status: 403,
        error: 'Security check failed. Please refresh and try again.',
        codes: outcome['error-codes'] || ['verification-failed'],
      };
    }

    if (params.expectedAction && outcome.action && outcome.action !== params.expectedAction) {
      return {
        ok: false,
        bypassed: false,
        status: 403,
        error: 'Verification context mismatch. Please reload the page and retry.',
        codes: ['action-mismatch'],
      };
    }

    const allowedHostsRaw = String(params.env?.TURNSTILE_HOSTNAMES || '').trim();
    if (allowedHostsRaw && outcome.hostname) {
      const allowedHosts = allowedHostsRaw
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      if (allowedHosts.length > 0 && !allowedHosts.includes(outcome.hostname.toLowerCase())) {
        return {
          ok: false,
          bypassed: false,
          status: 403,
          error: 'Verification hostname mismatch.',
          codes: ['hostname-mismatch'],
        };
      }
    }

    return { ok: true, bypassed: false };
  } catch {
    return {
      ok: false,
      bypassed: false,
      status: 503,
      error: 'Unable to verify security challenge. Please retry in a moment.',
      codes: ['siteverify-network-error'],
    };
  }
}
