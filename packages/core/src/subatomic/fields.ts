import { hasAngstromDistances, resolveAtomicNumber } from '../frameSemantics';
import type { Frame } from '../types';
import { equalize, type EEQFailure } from './equalize';
import { ATOMIC_FITS } from './fieldParameters';

export interface ElectronField {
  /** Neutral means a reference made from neutral atoms, even for a charged input. */
  chargeModel: 'neutral' | 'monatomic' | 'equalized';
  /** Present only when 'auto' tried EEQ and fell back to neutral atoms. */
  eeqFailure?: EEQFailure;
  /** Charges in units of e for this field, in atom order. */
  charges: Float64Array;
  electronCount: number;
  /** Electron number density in e/Å³. All coordinates in Å. */
  densityAt(x: number, y: number, z: number): number;
  /** Electrostatic potential in V, zero at infinity and +∞ at a point nucleus. */
  potentialAt(x: number, y: number, z: number): number;
  /** Deterministic density samples (flat xyz in Å), not individual electrons. */
  sampleCloud(maxPoints: number): Float32Array;
}

type FieldFrame = Pick<Frame,
  'natoms' | 'types' | 'positions' | 'typeSemantics' | 'distanceSemantics' | 'chemistry' | 'periodic'
>;

export const MAX_FIELD_ATOMS = 128;
const COULOMB_V_ANGSTROM = 14.39964548; // e / (4πε₀) in V Å
const EXTENT = 16; // Å, beyond which only the net charge contributes
export { EXTENT as NEUTRAL_EXTENT_ANGSTROM };
const BINS = 2048;
const SCALE = BINS / Math.sqrt(Math.sqrt(EXTENT));

interface Profile {
  density: Float64Array;
  screening: Float64Array;
  cdf: Float64Array;
}
const profiles = new Map<number, Profile>();

/**
 * Tabulate once per element on a uniform fourth-root grid to resolve the core.
 * Lobato et al., 10.1107/S2053273326012635. Each analytic term carries
 * charge proportional to a/b. Normalize their signed sum to exactly one
 * electron before scaling by each site's population. The other two columns
 * are the same radial density integrated to obtain rV/(ke) and the enclosed
 * fraction of electrons. Accumulate in float64 as large terms can cancel.
 */
function profile(z: number): Profile {
  const cached = profiles.get(z);
  if (cached) return cached;
  const density = new Float64Array(BINS + 1);
  const screening = new Float64Array(BINS + 1);
  const cdf = new Float64Array(BINS + 1);
  const fit = Float32Array.from(ATOMIC_FITS[z]);
  let norm = 0;
  for (let i = 0; i < fit.length; i += 2) norm += fit[i] / fit[i + 1];
  for (let i = 0; i < fit.length; i += 2) {
    const weight = fit[i] / fit[i + 1] / norm;
    const decay = 2 * Math.PI / Math.sqrt(fit[i + 1]);
    const rho = decay ** 3 / (8 * Math.PI);
    const pade = i === fit.length - 2;
    for (let j = 0; j <= BINS; j++) {
      const t = decay * (j / SCALE) ** 4;
      const w = weight * Math.exp(-t);
      density[j] += rho * w * (pade ? (1 + t) / 4 : 1);
      screening[j] += w * (pade ? 1 + t * (5 + t) / 8 : 1 + t / 2);
      cdf[j] -= w * (1 + t + t*t/2 + (pade ? t*t*t/8 : 0));
    }
  }
  cdf[0] = 0;
  for (let i = 1; i < BINS; i++) cdf[i] = Math.min(1, Math.max(cdf[i - 1], 1 + cdf[i]));
  cdf[BINS] = 1;
  const result = { density, screening, cdf };
  profiles.set(z, result);
  return result;
}

function lookup(table: Float64Array, distance: number): number {
  const u = Math.sqrt(Math.sqrt(distance)) * SCALE;
  const i = Math.floor(u);
  return table[i] + (table[i + 1] - table[i]) * (u - i);
}

/**
 * Direct point reading for the supplied neutral atoms, independent of any
 * display grid. Positions and query in Å. The potential of a point nucleus
 * is +∞ there. An empty source region contributes zero to both quantities.
 */
export function neutralValuesAt(
  positions: Float32Array, numbers: Uint8Array, x: number, y: number, z: number,
): { density: number; potential: number } | null {
  if (positions.length !== 3 * numbers.length
    || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  let density = 0, potential = 0;
  let previous = 0, atom: Profile | undefined;
  for (let i = 0; i < numbers.length; i++) {
    const n = numbers[i];
    const dx = positions[3*i] - x, dy = positions[3*i+1] - y, dz = positions[3*i+2] - z;
    const squared = dx*dx + dy*dy + dz*dz;
    if (n < 1 || n > 118 || !Number.isFinite(squared)) return null;
    if (squared >= EXTENT*EXTENT) continue;
    if (!atom || n !== previous) {
      atom = profile(n);
      previous = n;
    }
    const r = Math.sqrt(squared);
    density += n * lookup(atom.density, r);
    potential += n * lookup(atom.screening, r) / r;
  }
  return { density, potential: potential * COULOMB_V_ANGSTROM };
}

type Axis = readonly [number, number, number];

/**
 * Direct, row-major section of the neutral reference. Pixel centres are
 * center + (x + ½ − width/2)·step·right + (height/2 − y − ½)·step·up.
 * A sphere test excludes distant atoms. Intersect each remaining 16 Å
 * support sphere with each scanline to bound the exact lookup work.
 * Return null on excess work, never a section missing contributions.
 */
export function neutralSection(
  positions: Float32Array, numbers: Uint8Array,
  center: Axis, right: Axis, up: Axis, width: number, height: number, step: number,
): { density: Float32Array; potential: Float32Array } | null {
  if (positions.length !== 3*numbers.length || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 1 || height < 1 || width > 256 || height > 256
    || !Number.isFinite(step) || step <= 0 || !center.every(Number.isFinite)
    || !right.every(Number.isFinite) || !up.every(Number.isFinite)) return null;
  const [rx, ry, rz] = right, [ux, uy, uz] = up;
  const length = Math.hypot(rx, ry, rz), vertical = Math.hypot(ux, uy, uz);
  const dot = Math.abs(rx*ux+ry*uy+rz*uz);
  if (Math.abs(length-1) > 1e-5 || Math.abs(vertical-1) > 1e-5 || dot > 1e-5) return null;
  const [cx, cy, cz] = center;
  const midX = (width-1)/2, midY = (height-1)/2;
  const corner = step * Math.sqrt((midX*length)**2 + (midY*vertical)**2 + 2*midX*midY*dot);
  if (!Number.isFinite(corner)) return null;
  const reach = EXTENT + corner;
  const count = width * height;
  let budget = 80_000_000;
  // Detect pathological overlaps before performing millions of radial lookups.
  // every atom inside this inscribed sphere reaches every pixel.
  if (corner < EXTENT && numbers.length * count > budget) {
    let remaining = budget;
    const full = (EXTENT-corner)**2;
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i]-cx, y = positions[i+1]-cy, z = positions[i+2]-cz;
      if (x*x + y*y + z*z < full) remaining -= count;
      if (remaining < 0) return null;
    }
  }
  const px = new Float64Array(count), py = new Float64Array(count), pz = new Float64Array(count);
  for (let y = 0; y < height; y++) {
    const v = (midY-y)*step;
    for (let x = 0; x < width; x++) {
      const u = (x-midX)*step, p = y*width+x;
      px[p] = cx + u*rx + v*ux;
      py[p] = cy + u*ry + v*uy;
      pz[p] = cz + u*rz + v*uz;
    }
  }
  const density = new Float64Array(count), potential = new Float64Array(count);
  for (let i = 0; i < numbers.length; i++) {
    const ax = positions[3*i], ay = positions[3*i+1], az = positions[3*i+2];
    const n = numbers[i], x = ax-cx, y = ay-cy, z = az-cz;
    const r2 = x*x + y*y + z*z;
    if (n < 1 || n > 118 || !Number.isFinite(r2)) return null;
    if (r2 > reach*reach) continue;
    budget -= height;
    if (budget < 0) return null;
    const atom = profile(n);
    const rho = atom.density, screen = atom.screening;
    for (let row = 0; row < height; row++) {
      const v = (midY-row)*step;
      const ex = x-v*ux, ey = y-v*uy, ez = z-v*uz;
      const along = (rx*ex+ry*ey+rz*ez)/length;
      const radius2 = EXTENT*EXTENT - (ex*ex+ey*ey+ez*ez-along*along);
      if (radius2 <= 0) continue;
      const radius = Math.sqrt(radius2);
      const start = Math.max(0, Math.ceil(midX + (along-radius)/(step*length)));
      const end = Math.min(width-1, Math.floor(midX + (along+radius)/(step*length)));
      if (start > end) continue;
      budget -= end-start+1;
      if (budget < 0) return null;
      for (let p = row*width + start; p <= row*width + end; p++) {
        const dx = px[p]-ax, dy = py[p]-ay, dz = pz[p]-az;
        const r = Math.sqrt(dx*dx + dy*dy + dz*dz);
        if (r >= EXTENT) continue;
        const u = Math.sqrt(Math.sqrt(r)) * SCALE;
        const j = Math.min(BINS-1, Math.floor(u)), t = u-j;
        density[p] += n * (rho[j] + t*(rho[j+1]-rho[j]));
        potential[p] += n * (screen[j] + t*(screen[j+1]-screen[j])) / r;
      }
    }
  }
  for (let p = 0; p < count; p++) potential[p] *= COULOMB_V_ANGSTROM;
  return { density: new Float32Array(density), potential: new Float32Array(potential) };
}

// Inverse-transform stratified samples of total electron mass. The radial
// quantile increases monotonically within each atom, so a single cursor
// suffices. R2 low-discrepancy directions keep the cloud stable on redraw.
function cloud(
  xyz: Float32Array, atoms: Profile[], populations: number[], electrons: number, maxPoints: number,
): Float32Array {
  if (!electrons || !Number.isFinite(maxPoints) || maxPoints < 1) return new Float32Array();
  const count = Math.min(100_000, Math.floor(maxPoints));
  const points = new Float32Array(count * 3);
  let cursor = 0;
  let start = 0;
  for (let i = 0; i < atoms.length; i++) {
    const { cdf } = atoms[i];
    const end = start + populations[i];
    let bin = 1;
    while (cursor < count) {
      const mass = (cursor + 0.5) * electrons / count;
      if (mass >= end) break;
      const p = (mass - start) / populations[i];
      while (bin < BINS && cdf[bin] <= p) bin++;
      const fraction = (p - cdf[bin - 1]) / (cdf[bin] - cdf[bin - 1]);
      const r = ((bin - 1 + fraction) / SCALE) ** 4;
      const h = 2 * (((cursor + 1) * 0.7548776662466927) % 1) - 1;
      const phi = 2 * Math.PI * (((cursor + 1) * 0.5698402909980532) % 1);
      const radial = r * Math.sqrt(1 - h * h);
      points[3*cursor] = xyz[3*i] + radial * Math.cos(phi);
      points[3*cursor+1] = xyz[3*i+1] + radial * Math.sin(phi);
      points[3*cursor+2] = xyz[3*i+2] + r * h;
      cursor++;
    }
    start = end;
  }
  return points;
}

/**
 * Instant independent-atom reference. 'auto' scales each free-atom profile
 * by (Z−q)/Z, using EEQ partial charges for isolated molecules. This preserves
 * positivity and electron count, but cannot predict bonding orbitals, ionic
 * relaxation, spin or charge redistribution within a site. Use 'neutral' for
 * cropped regions and comparisons with electronic structure calculations.
 * Failed charge fits retain the neutral reference for existing callers.
 * Check eeqFailure before comparing fields across geometries.
 */
export function createElectronField(
  frame: FieldFrame,
  mode: 'auto' | 'neutral' = 'auto',
): ElectronField | null {
  const n = frame.natoms;
  if (!Number.isInteger(n) || n < 1 || n > MAX_FIELD_ATOMS || !hasAngstromDistances(frame)
    || frame.positions.length < 3*n || frame.types.length < n) return null;
  const xyz = frame.positions.slice(0, 3*n);
  if (!xyz.every(Number.isFinite)) return null;
  const numbers: number[] = [];
  let protons = 0;
  for (let i = 0; i < n; i++) {
    const z = resolveAtomicNumber(frame, frame.types[i]);
    if (z === undefined) return null;
    numbers.push(z);
    protons += z;
  }

  const total = frame.chemistry?.totalCharge ?? 0;
  let chargeModel: ElectronField['chargeModel'] = 'neutral';
  let eeqFailure: EEQFailure | undefined;
  const q = new Float64Array(n);
  if (mode === 'auto' && !frame.periodic && Number.isSafeInteger(total) && total <= protons) {
    if (n === 1 && total !== 0) {
      q[0] = total;
      chargeModel = 'monatomic';
    } else if (n > 1) {
      const fit = equalize(numbers, xyz, total);
      if (typeof fit === 'string') {
        eeqFailure = fit;
      } else {
        q.set(fit);
        chargeModel = 'equalized';
      }
    }
  }
  const electronCount = protons - (chargeModel === 'neutral' ? 0 : total);
  const populations = numbers.map((z, i) => z - q[i]);
  const atoms = numbers.map(profile);

  // Screen the neutral part of each site. Keeping q/r separate preserves
  // the correct monopole at long range and avoids cancellation of 1/r terms.
  function evaluate(x: number, y: number, z: number, potential: boolean): number {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const dx = x - xyz[3*i], dy = y - xyz[3*i+1], dz = z - xyz[3*i+2];
      const r = Math.sqrt(dx*dx + dy*dy + dz*dz);
      if (potential) {
        if (r === 0) return Infinity;
        const screened = r < EXTENT ? populations[i] * lookup(atoms[i].screening, r) : 0;
        sum += (q[i] + screened) / r;
      } else if (r < EXTENT) {
        sum += populations[i] * lookup(atoms[i].density, r);
      }
    }
    return potential ? sum * COULOMB_V_ANGSTROM : sum;
  }
  return {
    chargeModel, eeqFailure, charges: q.slice(), electronCount,
    densityAt: (x, y, z) => evaluate(x, y, z, false),
    potentialAt: (x, y, z) => evaluate(x, y, z, true),
    sampleCloud: maxPoints => cloud(xyz, atoms, populations, electronCount, maxPoints),
  };
}
