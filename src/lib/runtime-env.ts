import { env as workerEnv } from 'cloudflare:workers';

declare const __HSR_E2E_TEST_MODE__: string | undefined;

export function getRuntimeEnv(locals?: App.Locals): Env {
  try {
    const fromLocals = locals?.runtime?.env;
    if (fromLocals) return fromLocals;
  } catch {
    // Astro v6+ Cloudflare removes direct locals runtime env access.
  }
  return workerEnv as Env;
}

export function isIsolatedTestMode(env?: Env | Record<string, unknown> | null): boolean {
  const rec = env as Record<string, unknown> | null | undefined;
  if (rec && (rec.TEST_MODE === '1' || rec.E2E_TEST_MODE === '1')) {
    return true;
  }
  if (typeof __HSR_E2E_TEST_MODE__ !== 'undefined' && __HSR_E2E_TEST_MODE__ === '1') {
    return true;
  }
  if (typeof process !== 'undefined' && process.env) {
    if (process.env.TEST_MODE === '1' || process.env.E2E_TEST_MODE === '1') {
      return true;
    }
  }
  return false;
}
