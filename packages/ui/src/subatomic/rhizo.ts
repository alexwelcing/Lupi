import type { Fields, Region, Vec3 } from './data';

const SCHEMA = 'lupine.fields.v1';
export const ENDPOINT = '/v1/subatomic';
const MAX_BYTES = 5_000_000;

export function fieldRequest(region: Region, charge: number, multiplicity: number) {
  if (!region.angstrom || region.periodic || region.isolationUnknown || region.cropped) throw new Error('An isolated molecule in Å is required.');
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
 * sample xyz in Å, potential in V, density change in e/Å³. */
export function decodeFields(bytes: ArrayBuffer, request: Request): Fields {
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
  const { method, energyHartree, shape, origin, step, pointCount, cached, calculationId } = header;
  if (typeof method !== 'string' || !method || !Number.isFinite(energyHartree)
    || (calculationId !== undefined && (typeof calculationId !== 'string' || !/^[0-9a-f]{32}$/.test(calculationId)))
    || !triplet(shape) || !shape.every(v => Number.isInteger(v) && v >= 2)
    || !triplet(origin) || !Number.isFinite(step) || step <= 0
    || !Number.isInteger(pointCount) || pointCount < 1 || pointCount > 60_000 || typeof cached !== 'boolean') throw invalid;
  const count = shape[0] * shape[1] * shape[2];
  if (count > 250_000 || 4 + headerBytes + 4 * (3 * pointCount + 2 * count) !== bytes.byteLength) throw invalid;
  const values = new Float32Array(bytes.slice(4 + headerBytes));
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) {
    const view = new DataView(values.buffer);
    for (let i = 0; i < values.length; i++) values[i] = view.getFloat32(i * 4, true);
  }
  if (!values.every(Number.isFinite)) throw invalid;
  const split = 3 * pointCount;
  return {
    method, energyHartree, cached, calculationId, points: values.subarray(0, split),
    grid: { step, origin, shape, potential: values.subarray(split, split + count), deformation: values.subarray(split + count) },
  };
}

export async function rhizoAvailable(signal: AbortSignal) {
  const response = await fetch(ENDPOINT, { signal, redirect: 'error', cache: 'no-store' });
  return response.ok && (await response.json()).schema === SCHEMA;
}

export async function calculate(request: Request, signal: AbortSignal) {
  const response = await fetch(ENDPOINT, {
    method: 'POST', signal, redirect: 'error', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.error === 'string' ? error.error : 'Rhizo calculation failed. Try again.');
  }
  if (response.headers.get('content-type')?.split(';')[0] !== 'application/octet-stream'
    || Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Unexpected Rhizo response.');
  return decodeFields(await response.arrayBuffer(), request);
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
