import { readStreamBounded } from './body';
import type { Env } from './index';

export const SUBATOMIC_PATH = '/v1/subatomic';
const SCHEMA = 'lupine.fields.v1';
const MAX_REQUEST = 65_536;
const MAX_RESPONSE = 5_000_000;
const HEADERS = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
const JSON_TYPE = 'application/json';
const FIELD_TYPE = 'application/octet-stream';

function error(status: number, message: string, headers: Record<string, string> = {}) {
  return Response.json({ error: message }, { status, headers: { ...HEADERS, ...headers } });
}

function contentType(message: Request | Response) {
  return message.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
}

class TooLarge extends Error {}

async function bounded(message: Request | Response, limit: number) {
  if (Number(message.headers.get('content-length')) > limit) {
    void message.body?.cancel().catch(() => undefined);
    throw new TooLarge();
  }
  if (!message.body) throw new Error('Missing body');
  return readStreamBounded(message.body, limit, () => new TooLarge());
}

// Do not relay diagnostic text, tracebacks or molecular inputs in errors.
const ERRORS: Record<number, string> = {
  400: 'Invalid molecular field request.',
  410: 'This calculation expired. Calculate again to measure a new profile.',
  413: 'Molecular field request is too large.',
  415: 'Send uncompressed application/json.',
  422: 'Unsupported geometry, elements, charge or spin.',
  429: 'The field solver is busy. Try again later.',
  503: 'The field solver is unavailable.',
  504: 'The field calculation timed out.',
};

/** The service binding is the only route to Rhizo. No external URL fallback. */
export async function handleSubatomic(request: Request, service: Env['RHIZO_FIELDS']): Promise<Response> {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if ((origin !== null && origin !== new URL(request.url).origin)
    || (site !== null && site !== 'same-origin' && site !== 'none')) {
    return error(403, 'Same-origin requests only.');
  }
  const post = request.method === 'POST';
  if (!post && request.method !== 'GET') return error(405, 'Method not allowed.', { allow: 'GET, POST' });
  if (!service) {
    return post ? error(503, 'Rhizo is not configured.')
      : Response.json({ configured: false }, { headers: HEADERS });
  }

  let body: Uint8Array<ArrayBuffer> | undefined;
  let profile = false;
  if (post) {
    if (contentType(request) !== JSON_TYPE || request.headers.has('content-encoding')) {
      return error(415, ERRORS[415]);
    }
    try {
      body = await bounded(request, MAX_REQUEST);
      // Preserve the original bytes so Rhizo can reject duplicate JSON keys.
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
      if (data?.schema === 'lupine.probes.v1') {
        profile = true;
        if (Object.keys(data).length !== 3 || typeof data.calculationId !== 'string'
          || !/^[0-9a-f]{32}$/.test(data.calculationId)
          || !Array.isArray(data.probes) || !data.probes.length || data.probes.length > 64
          || !data.probes.every((p: unknown) => Array.isArray(p) && p.length === 3
            && p.every(v => Number.isFinite(v) && Math.abs(v) <= 10_000))) return error(400, ERRORS[400]);
      } else if (data?.schema !== SCHEMA || Object.keys(data).length !== 5
        || !Array.isArray(data.numbers) || !Array.isArray(data.positions)
        || !Number.isInteger(data.charge) || !Number.isInteger(data.multiplicity)) {
        return error(400, ERRORS[400]);
      }
    } catch (cause) {
      return cause instanceof TooLarge ? error(413, ERRORS[413]) : error(400, ERRORS[400]);
    }
  }

  try {
    const upstream = await service.fetch(new Request('https://rhizo-fields' + SUBATOMIC_PATH, {
      method: request.method, credentials: 'omit', redirect: 'manual', signal: request.signal,
      headers: post ? { 'content-type': JSON_TYPE } : {}, body,
    }));
    const type = post && !profile ? FIELD_TYPE : JSON_TYPE;
    if (upstream.redirected || upstream.status !== 200 || contentType(upstream) !== type) {
      void upstream.body?.cancel().catch(() => undefined);
      if (!upstream.redirected && ERRORS[upstream.status]) return error(upstream.status, ERRORS[upstream.status]);
      return error(502, 'Invalid Rhizo response.');
    }
    const bytes = await bounded(upstream, profile ? 16_384 : post ? MAX_RESPONSE : 4096);
    if (post) {
      // The viewer binds each response to its geometry or exact probe batch.
      return new Response(bytes, { headers: { ...HEADERS, 'content-type': type } });
    }
    const status = JSON.parse(new TextDecoder().decode(bytes));
    if (status?.schema !== SCHEMA) return error(502, 'Incompatible Rhizo service.');
    return Response.json({ schema: SCHEMA }, { headers: HEADERS });
  } catch {
    return error(502, 'Rhizo did not return a valid response.');
  }
}
