import { hasAngstromDistances } from '@atlas/core/frameSemantics';
import type { Frame } from '@atlas/core/types';
import { MAX_FIELD_ATOMS, nucleusForAtom, type Nucleus } from '@atlas/core/subatomic';

export type Vec3 = [number, number, number];
/** Starting pose only. Exploring a field never moves the molecule behind it. */
export interface InspectionPose {
  cameraPosition: Vec3;
  cameraTarget: Vec3;
  selectedAtom?: number | null;
}

export interface Site extends Nucleus {
  index: number;
  at: Vec3;
}
export type Layer = 'cloud' | 'potential' | 'deformation' | 'density' | 'nucleus';

export interface Grid {
  origin: Vec3;
  shape: Vec3;
  step: number;
  potential: Float32Array;
  density?: Float32Array;
  atomCount?: number;
  deformation?: Float32Array;
}

export interface Fields {
  method: string;
  points: Float32Array;
  grid?: Grid;
  energyHartree?: number;
  cached?: boolean;
  calculationId?: string;
}

export interface Region {
  sites: Site[];
  center: Vec3;
  radius: number;
  cropped: boolean;
  /** A whole-frame volume with only the active marker in sites. */
  volume?: boolean;
  angstrom: boolean;
  periodic: boolean;
  isolationUnknown: boolean;
}

/** Bound work and memory for large files. Keep the nearest *displayed*
 * neighbours of the inspected atom, without periodic copies or a sort of
 * the entire trajectory. No anonymous particle type becomes an element. */
export function regionFor(frame: Frame, focus: number): Region | null {
  const { natoms: count, positions: p } = frame;
  if (!Number.isSafeInteger(count) || count < 1 || p.length < 3 * count
    || !Number.isInteger(focus) || focus < 0 || focus >= count) return null;
  const cropped = count > MAX_FIELD_ATOMS;
  const indices: number[] = [];
  const distances: number[] = [];
  for (let i = 0; i < count; i++) {
    if (!cropped) {
      indices.push(i);
      continue;
    }
    const dx = p[3*i] - p[3*focus], dy = p[3*i+1] - p[3*focus+1], dz = p[3*i+2] - p[3*focus+2];
    const d = i === focus ? -1 : dx*dx + dy*dy + dz*dz;
    if (!Number.isFinite(d)) return null;
    let j = indices.length;
    if (j === MAX_FIELD_ATOMS && d >= distances[j-1]) continue;
    while (j > 0 && d < distances[j-1]) {
      distances[j] = distances[j-1];
      indices[j] = indices[j-1];
      j--;
    }
    distances[j] = d;
    indices[j] = i;
    if (indices.length > MAX_FIELD_ATOMS) indices.length = distances.length = MAX_FIELD_ATOMS;
  }
  const sites: Site[] = [];
  const center: Vec3 = [0, 0, 0];
  for (const index of indices) {
    const atom = nucleusForAtom(frame, index);
    const at: Vec3 = [p[3*index], p[3*index+1], p[3*index+2]];
    if (!atom || !at.every(Number.isFinite)) return null;
    sites.push({ ...atom, index, at });
  }
  for (const axis of [0, 1, 2]) {
    const coord = sites.map(s => s.at[axis]);
    center[axis] = (Math.max(...coord) + Math.min(...coord)) / 2;
  }
  const radius = Math.max(...sites.map(({ at }) =>
    Math.hypot(at[0] - center[0], at[1] - center[1], at[2] - center[2])));
  // The MLIP loader carries cells in its box bounds but drops boundary flags.
  // Do not treat a crystal unit cell as a verified isolated molecule.
  const source = frame.typeSemantics?.provenance;
  const isolationUnknown = source === 'mlip-symbol' || source === 'mlip-material-id-inferred';
  return { sites, center, radius, cropped, angstrom: hasAngstromDistances(frame), periodic: !!frame.periodic, isolationUnknown };
}

/** C-order x, y, z. Outside the sampled volume there is no data. */
export function interpolate(grid: Grid, values: Float32Array, x: number, y: number, z: number) {
  const { step, origin, shape: [nx, ny, nz] } = grid;
  x = (x - origin[0]) / step;
  y = (y - origin[1]) / step;
  z = (z - origin[2]) / step;
  if (x < 0 || x > nx-1 || y < 0 || y > ny-1 || z < 0 || z > nz-1) return NaN;
  const i = Math.min(nx-2, Math.floor(x)), j = Math.min(ny-2, Math.floor(y)), k = Math.min(nz-2, Math.floor(z));
  x -= i; y -= j; z -= k;
  const a = (i*ny+j)*nz+k, b = a + ny*nz;
  return (1-x) * ((1-y) * ((1-z)*values[a] + z*values[a+1]) + y * ((1-z)*values[a+nz] + z*values[a+nz+1]))
    + x * ((1-y) * ((1-z)*values[b] + z*values[b+1]) + y * ((1-z)*values[b+nz] + z*values[b+nz+1]));
}
