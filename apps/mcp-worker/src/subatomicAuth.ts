import { PUBLIC_FIELDS } from './publicFields';

// Only this ordered, complete electronic state may bypass sign-in.
export async function isPublicField(numbers: number[], positions: number[][], charge: number, multiplicity: number) {
  const state = JSON.stringify([numbers, positions, charge, multiplicity]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state));
  return PUBLIC_FIELDS.has(Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join(''));
}

// Firebase Secure Token's published RSA keys in JWK form. Only these public
// keys survive between requests. Never use a key or key URL from a token.
const KEYS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
type SigningKey = JsonWebKey & { kid: string };
let keySet: { keys: SigningKey[]; expires: number } | undefined;

async function signingKey(kid: string) {
  if (!keySet || Date.now() >= keySet.expires) {
    keySet = undefined;
    const response = await fetch(KEYS, {
      credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(5000),
    });
    if (response.status !== 200 || response.redirected) return;
    const { keys } = await response.json() as { keys: SigningKey[] };
    if (!Array.isArray(keys)) return;
    const seconds = Number(response.headers.get('cache-control')?.match(/\bmax-age=(\d+)/i)?.[1] ?? 0);
    const age = Number(response.headers.get('age') ?? 0);
    const ttl = Number.isFinite(seconds - age) ? Math.max(0, seconds - age) : 0;
    keySet = { keys, expires: Date.now() + ttl * 1000 };
  }
  return keySet.keys.find(k => k.kid === kid && k.kty === 'RSA' && k.use === 'sig' && k.alg === 'RS256');
}

function decode(part: string) {
  const raw = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

// https://firebase.google.com/docs/auth/admin/verify-id-tokens
export async function signedIn(authorization: string | null, project: string | undefined): Promise<boolean> {
  if (!project || !authorization || authorization.length > 16_384) return false;
  const jwt = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(authorization);
  if (!jwt) return false;
  try {
    const [, header, payload, signature] = jwt;
    const utf8 = new TextDecoder('utf-8', { fatal: true });
    const { alg, kid } = JSON.parse(utf8.decode(decode(header)));
    if (alg !== 'RS256' || typeof kid !== 'string' || !kid) return false;
    const token = JSON.parse(utf8.decode(decode(payload)));
    const now = Date.now() / 1000;
    if (token.iss !== 'https://securetoken.google.com/' + project || token.aud !== project
      || typeof token.sub !== 'string' || !token.sub.length || token.sub.length > 128
      || token.firebase?.sign_in_provider === 'anonymous'
      || !Number.isSafeInteger(token.exp) || token.exp <= now
      || !Number.isSafeInteger(token.iat) || token.iat <= 0 || token.iat > now
      || !Number.isSafeInteger(token.auth_time) || token.auth_time <= 0 || token.auth_time > token.iat
      || (token.nbf !== undefined && (!Number.isSafeInteger(token.nbf) || token.nbf > now))) return false;
    const jwk = await signingKey(kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', jwk, RSA, false, ['verify']);
    return await crypto.subtle.verify(RSA, key, decode(signature), new TextEncoder().encode(header + '.' + payload));
  } catch {
    return false;
  }
}
