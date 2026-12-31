import { readStreamBounded } from './body';
import type { Env } from './index';
import { isPublicField, signedIn } from './subatomicAuth';

export const SUBATOMIC_PATH = '/v1/subatomic';
const SCHEMA = 'lupine.fields.v1';
const MAX_REQUEST = 65_536;
const MAX_HOSTED_PROFILE = 2_100_000;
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

function validPositions(points: unknown, max: number) {
  return Array.isArray(points) && points.length > 0 && points.length <= max
    && points.every(p => Array.isArray(p) && p.length === 3
      && p.every(v => Number.isFinite(v) && Math.abs(v) <= 10_000));
}

async function checkQuota(request: Request, env: Env, profile: boolean) {
  const ip = request.headers.get('cf-connecting-ip');
  const client = profile ? env.FIELD_PROBES_IP : env.FIELD_SOLVES_IP;
  const shared = profile ? env.FIELD_PROBES_TOTAL : env.FIELD_SOLVES_TOTAL;
  if (!ip || !client || !shared) return error(503, ERRORS[503]);
  try {
    if ((await client.limit({ key: ip })).success && (await shared.limit({ key: 'all' })).success) return;
    return error(429, 'Too many field requests. Try again in a minute.', { 'retry-after': '60' });
  } catch {
    return error(503, ERRORS[503]);
  }
}

export async function handleSubatomic(request: Request, env: Env, hosted?: string): Promise<Response> {
  const service = env.RHIZO_FIELDS;
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  const post = request.method === 'POST';
  if ((origin !== null && origin !== new URL(request.url).origin)
    || (hosted && post && (!origin || site === 'none'))
    || (site !== null && site !== 'same-origin' && site !== 'none')) {
    return error(403, 'Same-origin requests only.');
  }
  if (!post && request.method !== 'GET') return error(405, 'Method not allowed.', { allow: 'GET, POST' });
  if (!service && (!hosted || !env.FIELD_SOLVES_IP || !env.FIELD_SOLVES_TOTAL
    || !env.FIELD_PROBES_IP || !env.FIELD_PROBES_TOTAL)) {
    return post ? error(503, 'Rhizo is not configured.')
      : Response.json({ configured: false }, { headers: HEADERS });
  }
  // Checking the UI's capabilities should never start a hosted instance.
  if (hosted && !post) return Response.json({ schema: SCHEMA, hosted: true }, { headers: HEADERS });

  let body: Uint8Array<ArrayBuffer> | undefined;
  let profile = false;
  if (post) {
    if (contentType(request) !== JSON_TYPE || request.headers.has('content-encoding')) {
      return error(415, ERRORS[415]);
    }
    try {
      body = await bounded(request, hosted ? MAX_HOSTED_PROFILE : MAX_REQUEST);
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
      profile = data?.schema === 'lupine.probes.v1';
      if (!profile && body.byteLength > MAX_REQUEST) throw new TooLarge();
      if (profile) {
        if (Object.keys(data).length !== (hosted ? 4 : 3) || typeof data.calculationId !== 'string'
          || !/^[0-9a-f]{32}$/.test(data.calculationId)
          || !validPositions(data.probes, 64)
          || (hosted && (typeof data.continuation !== 'string' || data.continuation.length % 4 === 1
            || !/^[A-Za-z0-9_-]+$/.test(data.continuation)))) return error(400, ERRORS[400]);
      } else if (data?.schema !== SCHEMA || Object.keys(data).length !== 5
        || !Array.isArray(data.numbers) || !validPositions(data.positions, 96)
        || data.numbers.length !== data.positions.length
        || !data.numbers.every((z: number) => Number.isInteger(z) && z >= 1 && z <= 53)
        || !Number.isInteger(data.charge) || Math.abs(data.charge) > 8
        || !Number.isInteger(data.multiplicity) || data.multiplicity < 1 || data.multiplicity > 17) {
        return error(400, ERRORS[400]);
      }
      if (hosted) {
        const denied = await checkQuota(request, env, profile);
        if (denied) return denied;
        // A profile can only measure a state sealed by the backend. A solve
        // requires the exact public geometry and state, or a Firebase user.
        if (!profile && !await isPublicField(data.numbers, data.positions, data.charge, data.multiplicity)
          && !await signedIn(request.headers.get('authorization'), env.FIREBASE_PROJECT_ID)) {
          return error(401, 'Sign in to calculate this structure. Selected gallery examples work without signing in.');
        }
        // Forward only the parsed, validated object, so duplicate JSON keys
        // cannot change the authorized input. Private adapters check raw bytes.
        body = new TextEncoder().encode(JSON.stringify(data));
        if (body.byteLength > (profile ? MAX_HOSTED_PROFILE : MAX_REQUEST)) throw new TooLarge();
      }
    } catch (cause) {
      return cause instanceof TooLarge ? error(413, ERRORS[413]) : error(400, ERRORS[400]);
    }
  }

  try {
    const headers = new Headers();
    if (post) headers.set('content-type', JSON_TYPE);
    if (hosted) headers.set('authorization', 'Bearer ' + env.RENDERER_TOKEN);
    const outgoing = new Request(hosted ?? 'https://rhizo-fields' + SUBATOMIC_PATH, {
      method: request.method, credentials: 'omit', redirect: 'manual', signal: request.signal,
      headers, body,
    });
    const upstream = service ? await service.fetch(outgoing) : await fetch(outgoing);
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
