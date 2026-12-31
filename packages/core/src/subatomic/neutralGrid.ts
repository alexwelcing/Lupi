import { ATOMIC_FITS } from './fieldParameters';

export interface NeutralGrid {
  /** Centres of the first samples in Å. C order, z varies fastest. */
  origin: [number, number, number];
  shape: [number, number, number];
  step: number;
  /** Atomic coordinate extrema x₀, x₁, y₀, y₁, z₀, z₁ in Å. */
  bounds: [number, number, number, number, number, number];
  /** One-axis RMS width of the smoothing alone, in Å. */
  smoothingSigma: number;
  /** Coarse electron number density in e/Å³ and electrostatic potential in V. */
  density: Float32Array;
  potential: Float32Array;
  atomCount: number;
  electronCount: number;
  /** Integral of the screened potential, in V·Å³. */
  integratedPotential: number;
}

const SIDE = 96;
const PAD = 4; // cubic support ±2, binomial ±1, then a zero boundary
const COULOMB_V_ANGSTROM = 14.39964548;
const volume = new Float64Array(119);
const densityVariance = new Float64Array(119);
const potentialVariance = new Float64Array(119);

/**
 * Exact zeroth and second moments of the neutral profiles in fields.ts
 * (Lobato et al., doi:10.1107/S2053273326012635). For t = decay·r, the
 * screened potential is kZ exp(−t) P(t)/r. Integrate each signed term with
 * 4πr² dr and use ⟨x²⟩ = ⟨r²⟩/3. The resulting potential volume is finite
 * because the neutral atom has no unscreened 1/r tail.
 */
function moments(z: number) {
  if (volume[z]) return;
  const fit = Float32Array.from(ATOMIC_FITS[z]);
  let sum = 0, v = 0, v2 = 0, d2 = 0;
  for (let i = 0; i < fit.length; i += 2) {
    const weight = fit[i] / fit[i+1];
    const inverseDecay2 = fit[i+1] / (4 * Math.PI ** 2);
    const pade = i === fit.length - 2;
    sum += weight;
    d2 += weight * (pade ? 6 : 4) * inverseDecay2;
    v += weight * (pade ? 3 : 2) * inverseDecay2;
    v2 += weight * (pade ? 12 : 6) * inverseDecay2 ** 2;
  }
  densityVariance[z] = d2 / sum;
  potentialVariance[z] = v2 / v;
  volume[z] = 4 * Math.PI * COULOMB_V_ANGSTROM * z * v / sum;
}

/**
 * Four cubic B-spline weights plus (atomic variance / 2h²) times their
 * second derivatives. The correction has zero mass and first moment and
 * restores the atomic second moment discarded by point deposition. With
 * h ≥ twice the largest atomic RMS width all weights stay nonnegative.
 * Interleave density and potential for the two fields' shared stencil.
 */
function weights(w: Float64Array, i: number, t: number, d: number, v: number) {
  const s = 1 - t;
  const left = s*s*s/6, right = t*t*t/6;
  const a = 2/3 - t*t + 3*right, b = 2/3 - s*s + 3*left;
  w[i]   = left + d*s;
  w[i+1] = left + v*s;
  w[i+2] = a + d*(3*t-2);
  w[i+3] = a + v*(3*t-2);
  w[i+4] = b + d*(3*s-2);
  w[i+5] = b + v*(3*s-2);
  w[i+6] = right + d*t;
  w[i+7] = right + v*t;
}

// Apply [1,2,1]/4 in place. The zero padding includes the full support.
function smooth(values: Float64Array, count: number, stride: number) {
  for (let start = 0; start < values.length; start += count * stride) {
    const end = start + (count - 1) * stride;
    for (let offset = 0; offset < stride; offset++) {
      let prev = 0;
      for (let i = start + offset; i < end; i += stride) {
        const current = values[i];
        values[i] = (prev + 2*current + values[i+stride]) * 0.25;
        prev = current;
      }
    }
  }
}

// Accumulate into one 8×8 column of the grid at a time, so an arbitrary
// ordering of the input atoms does not thrash a full volume of cache lines.
// This counting sort only reorders indices. It never samples the input.
function columnOrder(positions: Float32Array, ox: number, oy: number, step: number) {
  const columns = new Uint8Array(positions.length / 3);
  const offsets = new Uint32Array((SIDE/8)**2);
  for (let i = 0; i < columns.length; i++) {
    const x = (positions[3*i]-ox)/step, y = (positions[3*i+1]-oy)/step;
    const key = (x >> 3)*(SIDE/8) + (y >> 3);
    columns[i] = key;
    offsets[key]++;
  }
  let first = 0;
  for (let k = 0; k < offsets.length; k++) {
    const count = offsets[k];
    offsets[k] = first;
    first += count;
  }
  const order = new Uint32Array(columns.length);
  for (let i = 0; i < columns.length; i++) order[offsets[columns[i]]++] = i;
  return order;
}

/**
 * Coarse whole-frame reference from independent spherical neutral atoms.
 * Every supplied atom contributes once, irrespective of selection, net
 * charge or periodic metadata. No image atoms or bond polarization.
 *
 * Cubic assignment suppresses lattice aliases and has variance h²/3 for
 * every subcell phase. A final binomial pass removes Nyquist oscillations,
 * adding h²/2. Thus the grid conserves each field's integral and centroid,
 * with the physical variance plus 5h²/6. These are smoothed averages, not
 * point values. Use neutralValuesAt for local structure and core readings.
 */
export function createNeutralGrid(positions: Float32Array, numbers: Uint8Array): NeutralGrid | null {
  const atomCount = numbers.length;
  if (!atomCount || positions.length !== 3*atomCount) return null;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const counts = new Uint32Array(119);
  for (let i = 0; i < atomCount; i++) {
    const x = positions[3*i], y = positions[3*i+1], z = positions[3*i+2];
    const n = numbers[i];
    if (n < 1 || n > 118 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    counts[n]++;
  }
  let electronCount = 0, integratedPotential = 0, variance = 0;
  for (let n = 1; n <= 118; n++) {
    if (!counts[n]) continue;
    moments(n);
    variance = Math.max(variance, densityVariance[n], potentialVariance[n]);
    electronCount += counts[n] * n;
    integratedPotential += counts[n] * volume[n];
  }
  const step = Math.max(2*Math.sqrt(variance), Math.max(x1-x0, y1-y0, z1-z0)/(SIDE-2*PAD-1));
  const size = (span: number) => Math.min(SIDE, Math.ceil(span/step) + 2*PAD + 1);
  const nx = size(x1-x0), ny = size(y1-y0), nz = size(z1-z0);
  const ox = (x0+x1 - (nx-1)*step)/2;
  const oy = (y0+y1 - (ny-1)*step)/2;
  const oz = (z0+z1 - (nz-1)*step)/2;
  // Reject coordinate scales where neighbouring centres become identical
  // or a unit electron volume would vanish on narrowing to float32.
  const scale = 1 / step**3;
  if (ox + step === ox || oy + step === oy || oz + step === oz || !Math.fround(scale)) return null;
  const values = new Float64Array(2*nx*ny*nz);
  const w = new Float64Array(24);
  const factor = 0.5 / (step*step);
  const order = columnOrder(positions, ox, oy, step);
  for (let k = 0; k < atomCount; k++) {
    const i = order[k];
    const n = numbers[i];
    const d = densityVariance[n]*factor, v = potentialVariance[n]*factor;
    const x = (positions[3*i]-ox)/step, y = (positions[3*i+1]-oy)/step, z = (positions[3*i+2]-oz)/step;
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    weights(w, 0, x-ix, d, v);
    weights(w, 8, y-iy, d, v);
    weights(w, 16, z-iz, d, v);
    let plane = 2 * (((ix-1)*ny + iy-1)*nz + iz-1);
    for (let a = 0; a < 8; a += 2, plane += 2*ny*nz) {
      const electrons = n*w[a], volts = volume[n]*w[a+1];
      let j = plane;
      for (let b = 8; b < 16; b += 2, j += 2*nz) {
        const mass = electrons*w[b], total = volts*w[b+1];
        values[j] += mass*w[16];   values[j+1] += total*w[17];
        values[j+2] += mass*w[18]; values[j+3] += total*w[19];
        values[j+4] += mass*w[20]; values[j+5] += total*w[21];
        values[j+6] += mass*w[22]; values[j+7] += total*w[23];
      }
    }
  }
  smooth(values, nx, 2*ny*nz);
  smooth(values, ny, 2*nz);
  smooth(values, nz, 2);
  const density = new Float32Array(nx*ny*nz), potential = new Float32Array(nx*ny*nz);
  for (let i = 0; i < density.length; i++) {
    density[i] = values[2*i]*scale;
    potential[i] = values[2*i+1]*scale;
  }
  return {
    origin: [ox, oy, oz], shape: [nx, ny, nz], step, bounds: [x0, x1, y0, y1, z0, z1],
    density, potential, atomCount, electronCount, integratedPotential, smoothingSigma: Math.sqrt(5/6)*step,
  };
}
