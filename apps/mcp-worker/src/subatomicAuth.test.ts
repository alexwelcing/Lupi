import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { handleRequest } from './index';
import { signedIn } from './subatomicAuth';

const project = 'test-project';
const now = Math.floor(Date.now() / 1000);
const claims = {
  iss: 'https://securetoken.google.com/' + project, aud: project, sub: 'signed-in-user',
  auth_time: now - 300, iat: now - 100, exp: now + 3500, firebase: { sign_in_provider: 'github.com' },
};
const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const header = { alg: 'RS256', kid: 'test-key' };
let privateKey: CryptoKey;
let publicKey: JsonWebKey;

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function token(changes = {}, headers = {}) {
  const body = [{ ...header, ...headers }, { ...claims, ...changes }]
    .map(obj => encode(new TextEncoder().encode(JSON.stringify(obj)))).join('.');
  const signature = await crypto.subtle.sign(algorithm, privateKey, new TextEncoder().encode(body));
  return 'Bearer ' + body + '.' + encode(new Uint8Array(signature));
}

function keys(maxAge = 0) {
  return Response.json({ keys: [{ ...publicKey, ...header, use: 'sig' }] },
    { headers: { 'cache-control': 'public, max-age=' + maxAge } });
}

describe('hosted field sign-in', () => {
  beforeAll(async () => {
    const pair = await crypto.subtle.generateKey({
      ...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]),
    }, true, ['sign', 'verify']);
    privateKey = pair.privateKey;
    publicKey = await crypto.subtle.exportKey('jwk', pair.publicKey);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('rejects malformed, anonymous, stale or wrong-project claims before any key lookup', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const change of [
      { aud: 'different' }, { iss: 'other' }, { sub: '' }, { sub: 'x'.repeat(129) }, { sub: 1 },
      { auth_time: undefined }, { auth_time: now + 60 }, { exp: now - 1 }, { iat: now + 60 },
      { nbf: now + 60 }, { firebase: { sign_in_provider: 'anonymous' } },
    ]) expect(await signedIn(await token(change), project)).toBe(false);
    for (const bad of [null, '', 'Bearer token', await token({}, { alg: 'none' }), await token({}, { kid: '' })]) {
      expect(await signedIn(bad, project)).toBe(false);
    }
    expect(await signedIn(await token(), undefined)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('requires a valid signature under a matching Secure Token key and fails closed on key outages', async () => {
    const fetch = vi.fn(async () => keys());
    vi.stubGlobal('fetch', fetch);
    const valid = await token();
    expect(await signedIn(await token({}, { kid: 'unknown' }), project)).toBe(false);
    const altered = valid.split('.');
    altered[1] = (await token({ sub: 'someone-else' })).split('.')[1];
    expect(await signedIn(altered.join('.'), project)).toBe(false);
    fetch.mockResolvedValueOnce(Response.redirect('https://untrusted.invalid', 302));
    expect(await signedIn(valid, project)).toBe(false);
    fetch.mockRejectedValueOnce(new Error('offline'));
    expect(await signedIn(valid, project)).toBe(false);
  });

  it('authorizes a private geometry without forwarding the viewer token or coordinates to the key provider', async () => {
    const fetch = vi.fn(async (_req: Request | string, _init?: RequestInit) =>
      new Response('fields', { headers: { 'content-type': 'application/octet-stream' } }));
    fetch.mockResolvedValueOnce(keys(300));
    vi.stubGlobal('fetch', fetch);
    const quota = { limit: async () => ({ success: true }) };
    const env = {
      FIELD_SOLVES_IP: quota, FIELD_SOLVES_TOTAL: quota, FIELD_PROBES_IP: quota, FIELD_PROBES_TOTAL: quota,
      FIREBASE_PROJECT_ID: project, RENDERER_ENDPOINT: 'https://backend.example/render', RENDERER_TOKEN: 'backend-only',
    };
    const body = {
      schema: 'lupine.fields.v1', numbers: [1, 1], positions: [[0, 0, 0], [0.791, 0, 0]], charge: 0, multiplicity: 1,
    };
    const authorization = await token();
    const result = await handleRequest(new Request('https://lupi.live/v1/subatomic', {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', origin: 'https://lupi.live', 'cf-connecting-ip': '192.0.2.1', authorization },
    }), env);
    expect(result.status).toBe(200);
    expect(fetch.mock.calls[0][0]).toBe('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
    const init = fetch.mock.calls[0][1];
    expect(init?.headers).toBeUndefined();
    expect(init?.body).toBeUndefined();
    expect(init?.redirect).toBe('manual');
    const req = fetch.mock.calls[1][0] as Request;
    expect(req.headers.get('authorization')).toBe('Bearer backend-only');
    expect(await req.json()).toEqual(body);
    expect(await signedIn(authorization, project)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    // A public signing key must not outlive its advertised lifetime.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);
    fetch.mockRejectedValueOnce(new Error('offline'));
    expect(await signedIn(authorization, project)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
