import { boundedRequest } from './request-limits';

// Per-isolate ceiling also applies when the optional edge binding is missing or unavailable.
export function createMcpLimiter() {
  const windows = new Map<string, { start: number; count: number }>();
  return async (key: string, binding?: Env['MCP_LIMIT']) => {
    const now = Date.now();
    let window = windows.get(key);
    if (!window || now - window.start >= 60_000) {
      if (windows.size >= 4096) {
        for (const [id, value] of windows) {
          if (now - value.start < 60_000) break;
          windows.delete(id);
        }
        if (windows.size >= 4096) return false;
      }
      windows.delete(key);
      window = { start: now, count: 0 };
      windows.set(key, window);
    }
    if (++window.count > 30) return false;
    if (!binding) return true;
    try { return (await binding.limit({ key })).success === true; }
    catch { return true; }
  };
}
const allow = createMcpLimiter();

export async function mcpEndpoint(request: Request, env: Env, ctx: ExecutionContext) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== url.origin) return new Response('Forbidden', { status: 403 });
  if (url.hostname !== 'hsrcng.app' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      !(env.HSR_ENVIRONMENT === 'preview' && url.hostname.endsWith('.workers.dev'))) {
    return new Response('Forbidden', { status: 403 });
  }
  if (!await allow(request.headers.get('CF-Connecting-IP') || 'unknown', env.MCP_LIMIT)) {
    return new Response('Rate limited', { status: 429, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' } });
  }
  const checked = await boundedRequest(request);
  if (checked instanceof Response) return checked;
  const { serveMarketplace } = await import('./mcp-marketplace');
  url.pathname = '/mcp';
  const response = await serveMarketplace(new Request(url, checked), env, ctx);
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(response.body, { status: response.status, headers });
}
