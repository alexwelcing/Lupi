import type { Fields, Region, Vec3 } from './data';

const SCHEMA = 'lupine.fields.v1';
export const ENDPOINT = '/v1/subatomic';
const MAX_BYTES = 5_000_000;
const MAX_CONTINUATION = 1_505_600;
export type Service = 'local' | 'hosted';
type Auth = { isOverride: boolean; user: { getIdToken(): Promise<string> } | null };
const SIGN_IN = 'This structure requires sign-in. Return to Molecule, sign in under Account, then calculate again.';

// The encrypted density belongs only to this exact in-memory solution. Never
// attach it to a frame, a view, the serializable Fields object or a CSV.
const handles = new WeakMap<Fields, { calculationId: string; continuation?: string }>();

export function hostedProfile(fields: Fields) {
  const entry = handles.get(fields);
  if (entry && entry.calculationId !== fields.calculationId) throw new Error('The solved density changed.');
  return entry;
}

function base64url(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fieldRequest(region: Region, charge: number, multiplicity: number) {
  if (!region.angstrom || region.periodic || region.isolationUnknown || region.cropped || region.volume) throw new Error('An isolated molecule in Å is required.');
  return {
    schema: SCHEMA,
    numbers: region.sites.map(s => s.protons),
    positions: region.sites.map(s => s.at),
    charge, multiplicity,
  };
}
type Request = ReturnType<typeof fieldRequest>;

function triplet(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
}

/** Validate both the envelope and its binding to this exact source geometry.
 * Header byte count and payload are little endian. Wire arrays are contiguous:
 * sample xyz in Å, potential in V, density change in e/Å³. A hosted
 * response can end with an opaque, unaligned byte string. */
export function decodeFields(bytes: ArrayBuffer, request: Request, service: Service = 'local'): Fields {
  const invalid = new Error('Rhizo returned invalid fields or a different structure.');
  if (bytes.byteLength < 4 || bytes.byteLength > MAX_BYTES) throw invalid;
  const headerBytes = new DataView(bytes).getUint32(0, true);
  if (headerBytes > 65536 || headerBytes + 4 > bytes.byteLength) throw invalid;
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, headerBytes)));
  const input = header?.input;
  if (header?.schema !== SCHEMA || input?.schema !== SCHEMA
    || input.charge !== request.charge || input.multiplicity !== request.multiplicity
    || JSON.stringify(input.numbers) !== JSON.stringify(request.numbers)
    || JSON.stringify(input.positions) !== JSON.stringify(request.positions)) throw invalid;
  const { method, energyHartree, shape, origin, step, pointCount, cached, calculationId, continuationBytes } = header;
  if (typeof method !== 'string' || !method || !Number.isFinite(energyHartree)
    || (calculationId !== undefined && (typeof calculationId !== 'string' || !/^[0-9a-f]{32}$/.test(calculationId)))
    || (continuationBytes !== undefined && (service !== 'hosted' || !calculationId
      || !Number.isInteger(continuationBytes) || continuationBytes < 1 || continuationBytes > MAX_CONTINUATION))
    || !triplet(shape) || !shape.every(v => Number.isInteger(v) && v >= 2)
    || !triplet(origin) || !Number.isFinite(step) || step <= 0
    || !Number.isInteger(pointCount) || pointCount < 1 || pointCount > 60_000 || typeof cached !== 'boolean') throw invalid;
  const count = shape[0] * shape[1] * shape[2];
  const end = 4 + headerBytes + 4 * (3 * pointCount + 2 * count);
  if (count > 250_000 || end + (continuationBytes ?? 0) !== bytes.byteLength) throw invalid;
  const values = new Float32Array(bytes.slice(4 + headerBytes, end));
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) {
    const view = new DataView(values.buffer);
    for (let i = 0; i < values.length; i++) values[i] = view.getFloat32(i * 4, true);
  }
  if (!values.every(Number.isFinite)) throw invalid;
  const split = 3 * pointCount;
  const fields: Fields = {
    method, energyHartree, cached, calculationId, points: values.subarray(0, split),
    grid: { step, origin, shape, potential: values.subarray(split, split + count), deformation: values.subarray(split + count) },
  };
  if (service === 'hosted' && calculationId) {
    const continuation = continuationBytes ? base64url(new Uint8Array(bytes, end)) : undefined;
    handles.set(fields, { calculationId, continuation });
  }
  return fields;
}

export async function rhizoAvailable(signal: AbortSignal): Promise<Service | false> {
  const response = await fetch(ENDPOINT, { signal, redirect: 'error', cache: 'no-store', credentials: 'omit' });
  if (!response.ok) return false;
  const status = await response.json();
  if (status?.schema !== SCHEMA) return false;
  return status.hosted === true ? 'hosted' : 'local';
}

export async function calculate(request: Request, signal: AbortSignal, service: Service = 'local', auth?: Auth) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (service === 'hosted') {
    if (auth?.user && !auth.isOverride) {
      const token = await auth.user.getIdToken().catch(() => null);
      if (!token) throw new Error(SIGN_IN);
      headers.Authorization = 'Bearer ' + token;
    }
    signal = AbortSignal.any([signal, AbortSignal.timeout(80_000)]);
  }
  signal.throwIfAborted();
  const response = await fetch(ENDPOINT, {
    method: 'POST', signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
    mode: 'same-origin', headers, body: JSON.stringify(request),
  });
  if (response.status === 401 && service === 'hosted') throw new Error(SIGN_IN);
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.error === 'string' ? error.error : 'Rhizo calculation failed. Try again.');
  }
  if (response.headers.get('content-type')?.split(';')[0] !== 'application/octet-stream'
    || Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Unexpected Rhizo response.');
  return decodeFields(await response.arrayBuffer(), request, service);
}

export function eligibility(region: Region) {
  if (!region.angstrom) return 'Fields require coordinates in ångströms.';
  if (region.isolationUnknown) return 'This trajectory has unverified boundary conditions. Rhizo requires an isolated molecule.';
  if (region.periodic) return 'This calculation requires an isolated molecule. The reference omits periodic copies.';
  if (region.volume || region.cropped || region.sites.length > 96) return 'Rhizo accepts whole molecules up to 96 atoms.';
  if (region.sites.some(site => site.protons > 53)) return 'The orbital basis covers hydrogen through iodine.';
  if (orbitalCount(region) > 300) return 'Rhizo supports up to 300 STO-3G orbitals per calculation.';
  for (const [i, { at }] of region.sites.entries()) {
    if (at.some(v => Math.abs(v) > 10_000)) return 'Coordinates must be within ±10,000 Å.';
    for (let j = 0; j < i; j++) {
      const [x,y,z] = region.sites[j].at;
      if (Math.hypot(at[0]-x, at[1]-y, at[2]-z) < .25) return 'Nuclei must be at least 0.25 Å apart.';
    }
  }
  for (const axis of [0,1,2]) {
    const values = region.sites.map(s => s.at[axis]);
    if (Math.max(...values) - Math.min(...values) > 24) return 'Rhizo supports structures spanning up to 24 Å per axis.';
  }
  return null;
}

/** Spherical STO-3G orbital counts. The service rechecks these and the
 * in-memory auxiliary tensor allocation before the integrals are built. */
export function orbitalCount(region: Region) {
  return region.sites.reduce((count, { protons: z }) =>
    count + (z <= 2 ? 1 : z <= 10 ? 5 : z <= 18 ? 9 : z <= 20 ? 13 : z <= 36 ? 18 : z <= 38 ? 22 : 27), 0);
}

export function spinFits(electrons: number, multiplicity: number, orbitals: number) {
  return Number.isInteger(multiplicity) && multiplicity >= 1 && multiplicity <= 17
    && electrons > 0 && multiplicity <= electrons + 1 && (electrons + multiplicity) % 2 === 1
    && (electrons + multiplicity - 1) / 2 <= orbitals;
}

// 2S+1 from neutral atomic ground terms, H–I. NIST Atomic Spectra Database.
// Index 0 is unused. These defaults are suggestions, never source metadata.
const NEUTRAL_SPIN = [
  0, 2,1,
  2,1,2,3,4,3,2,1,
  2,1,2,3,4,3,2,1,
  2,1,2,3,4,7,6,5,4,3,2,1,2,3,4,3,2,1,
  2,1,2,3,6,7,6,5,4,1,2,1,2,3,4,3,2,
];

export function suggestedSpin(region: Region | null, charge: number, electrons: number) {
  if (region && charge === 0 && !region.periodic) {
    if (region.sites.length === 1) {
      const value = NEUTRAL_SPIN[region.sites[0].protons];
      if (value) return { value, note: 'Atomic ground term assumed.' };
    }
    if (region.sites.length === 2 && region.sites.every(site => site.protons === 8)) {
      return { value: 3, note: 'Triplet O₂ assumed.' };
    }
  }
  return { value: electrons % 2 === 0 ? 1 : 2, note: 'Lowest spin assumed.' };
}
