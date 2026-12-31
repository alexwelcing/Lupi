import { describe, expect, it, vi } from 'vitest';
import { handleRequest } from './index';

const URL = 'https://lupi.live/v1/subatomic?private=never-forward';
const schema = 'lupine.fields.v1';
const geometry = { schema, numbers: [1, 1], positions: [[0, 0, 0], [0.74, 0, 0]], charge: 0, multiplicity: 1 };
const payload = JSON.stringify(geometry);
const binary = { 'content-type': 'application/octet-stream' };

function post(body: BodyInit = payload, headers: Record<string, string> = {}) {
  return new Request(URL, {
    method: 'POST', body, headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    duplex: 'half',
  } as RequestInit);
}

function privateResponse(response: Response) {
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  for (const name of ['set-cookie', 'access-control-allow-origin', 'location', 'authorization']) {
    expect(response.headers.has(name)).toBe(false);
  }
}

describe('same-origin molecular fields', () => {
  it('reports an unconfigured binding without falling through to assets or the network', async () => {
    const fetch = vi.fn();
    const status = await handleRequest(new Request(URL), { WEB_ASSETS: { fetch } });
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ configured: false });
    privateResponse(status);
    const unavailable = await handleRequest(post(), { WEB_ASSETS: { fetch } });
    expect(unavailable.status).toBe(503);
    privateResponse(unavailable);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns only the status schema and forwards no credentials or query', async () => {
    const fetch = vi.fn(async (_req: Request) => Response.json({ schema, internal: 'hidden' }));
    const status = await handleRequest(new Request(URL, { headers: { cookie: 'id=secret' } }), { RHIZO_FIELDS: { fetch } });
    expect(status.status).toBe(200);
    privateResponse(status);
    expect(await status.json()).toEqual({ schema });
    const req = fetch.mock.calls[0][0];
    expect(req.url).toBe('https://rhizo-fields/v1/subatomic');
    expect(req.method).toBe('GET');
    expect(req.headers.has('cookie')).toBe(false);
  });

  it('passes through geometry and binary bytes without forwarding private headers in either direction', async () => {
    const bytes = Uint8Array.of(1, 2, 0, 255, 0, 4);
    const fetch = vi.fn(async (_req: Request) => new Response(bytes, {
      headers: { ...binary, 'set-cookie': 'id=secret', 'access-control-allow-origin': '*', location: 'https://private.invalid' },
    }));
    const result = await handleRequest(post(payload, {
      origin: 'https://lupi.live', 'sec-fetch-site': 'same-origin', authorization: 'Bearer secret',
      cookie: 'id=private', referer: 'https://private.invalid', 'x-client-id': 'secret',
    }), { RHIZO_FIELDS: { fetch } });
    expect(result.status).toBe(200);
    expect(result.headers.get('content-type')).toBe('application/octet-stream');
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
    privateResponse(result);
    const req = fetch.mock.calls[0][0];
    expect(req.url).toBe('https://rhizo-fields/v1/subatomic');
    expect(req.redirect).toBe('manual');
    expect(req.credentials).toBe('omit');
    expect(req.method).toBe('POST');
    const names: string[] = [];
    req.headers.forEach((_, name) => names.push(name));
    expect(names).toEqual(['content-type']);
    expect(req.headers.get('content-type')).toBe('application/json');
    expect(await req.text()).toBe(payload);
  });

  it('checks origin and method before the general CORS handler or upstream fetch', async () => {
    const fetch = vi.fn();
    const env = { RHIZO_FIELDS: { fetch } };
    for (const origin of ['https://www.lupi.live', 'null', 'https://lupi.live.evil.invalid', '']) {
      const res = await handleRequest(post(payload, { origin }), env);
      expect(res.status).toBe(403);
      privateResponse(res);
    }
    expect((await handleRequest(post(payload, { 'sec-fetch-site': 'cross-site' }), env)).status).toBe(403);
    for (const method of ['OPTIONS', 'PUT', 'HEAD']) {
      const res = await handleRequest(new Request(URL, { method }), env);
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('GET, POST');
      privateResponse(res);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('bounds declared and streamed input and accepts only uncompressed JSON geometry', async () => {
    const fetch = vi.fn();
    const env = { RHIZO_FIELDS: { fetch } };
    const cancel = vi.fn();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(32768));
        controller.enqueue(new Uint8Array(32769));
      },
      cancel,
    });
    expect((await handleRequest(post(stream), env)).status).toBe(413);
    expect(cancel).toHaveBeenCalled();
    expect((await handleRequest(post(payload, { 'content-length': '65537' }), env)).status).toBe(413);
    expect((await handleRequest(post(payload, { 'content-type': 'text/plain' }), env)).status).toBe(415);
    expect((await handleRequest(post(payload, { 'content-encoding': 'gzip' }), env)).status).toBe(415);
    for (const body of ['{', '{}', 'null', JSON.stringify({ ...geometry, metadata: 'extra' })]) {
      expect((await handleRequest(post(body), env)).status).toBe(400);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects incompatible status, redirects, transport failures, wrong types and oversized responses', async () => {
    const env = { RHIZO_FIELDS: { fetch: async () => Response.json({ schema: 'other' }) } };
    expect((await handleRequest(new Request(URL), env)).status).toBe(502);
    for (const fetch of [
      async () => { throw new Error('private diagnostics'); },
      async () => Response.redirect('https://private.invalid', 307),
      async () => new Response('private text'),
      async () => new Response('private length', { headers: { ...binary, 'content-length': '5000001' } }),
      async () => new Response(new Uint8Array(5_000_001), { headers: binary }),
    ]) {
      const response = await handleRequest(post(), { RHIZO_FIELDS: { fetch } });
      expect(response.status).toBe(502);
      expect(await response.text()).not.toContain('private');
      privateResponse(response);
    }
  });

  it('keeps solver failure statuses and only exposes fixed messages', async () => {
    for (const status of [422, 429, 503, 504]) {
      const fetch = async () => Response.json({ error: 'private geometry' }, { status });
      const response = await handleRequest(post(), { RHIZO_FIELDS: { fetch } });
      expect(response.status).toBe(status);
      expect(await response.text()).not.toContain('private');
      privateResponse(response);
    }
  });
});

describe('same-origin direct profiles', () => {
  const request = { schema: 'lupine.probes.v1', calculationId: '1'.repeat(32), probes: [[0.37, 0, 0]] };
  const result = { ...request, potential: [2.5], deformation: [-0.1] };

  it('bounds the batch and preserves the private JSON contract', async () => {
    const fetch = vi.fn(async (_req: Request) => Response.json(result));
    const env = { RHIZO_FIELDS: { fetch } };
    for (const change of [{ probes: [] }, { probes: Array(65).fill([0,0,0]) }, { probes: [[0, 0, null]] },
      { calculationId: 'bad' }, { positions: [] }]) {
      expect((await handleRequest(post(JSON.stringify({ ...request, ...change })), env)).status).toBe(400);
    }
    expect(fetch).not.toHaveBeenCalled();
    const response = await handleRequest(post(JSON.stringify(request), { cookie: 'private' }), env);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
    privateResponse(response);
    expect(fetch.mock.calls[0][0].headers.has('cookie')).toBe(false);
    expect(await fetch.mock.calls[0][0].json()).toEqual(request);
  });

  it('handles eviction and never accepts oversized or binary profile responses', async () => {
    for (const [upstream, status] of [
      [Response.json({ error: 'private' }, { status: 410 }), 410],
      [Response.json({ ...result, extra: 'private'.repeat(10000) }), 502],
      [new Response('private', { headers: binary }), 502],
    ] as const) {
      const response = await handleRequest(post(JSON.stringify(request)), { RHIZO_FIELDS: { fetch: async () => upstream } });
      expect(response.status).toBe(status);
      expect(await response.text()).not.toContain('private');
    }
  });
});
