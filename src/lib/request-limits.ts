const MiB = 1_048_576;

export function evidenceByteLimit(configured?: string) {
  const value = Number(configured ?? MiB);
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, MiB) : 0;
}

// Bound bytes before Astro parses JSON, multipart or webhook data. Preserve the
// exact signed payload, including whitespace. File limits apply separately.
export async function boundedRequest(request: Request): Promise<Request | Response> {
  if (!request.body) return request;
  const path = new URL(request.url).pathname;
  if (path === '/mcp' || path === '/mcp/' || /^\/api\/webhooks\/telegram\/?$/.test(path)) {
    return readBounded(request, 16 * 1024);
  }
  if (!path.startsWith('/api/')) return request;
  const limit = /^\/api\/staff\/(certificates\/upload|testing\/readings)\/?$/.test(path)
    ? 1.5 * MiB // base64 plus metadata
    : /^\/api\/(booking\/upload-evidence|admin\/import-fleet-intake)\/?$/.test(path)
      ? MiB + 65536 : MiB;
  return readBounded(request, limit);
}

async function readBounded(request: Request, limit: number) {
  if (!request.body) return request;
  const reject = () => Response.json({ success: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request too large' } },
    { status: 413, headers: { 'cache-control': 'no-store' } });
  if (Number(request.headers.get('content-length')) > limit) return reject();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        void reader.cancel().catch(() => {});
        return reject();
      }
      chunks.push(value);
    }
  } catch {
    return new Response('Incomplete body', { status: 400 });
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new Request(request, { body: bytes });
}
