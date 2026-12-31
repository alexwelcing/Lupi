import { hasAngstromDistances, resolveAtomicNumber, type Frame } from '@atlas/core';
import { nucleusForAtom, type NeutralGrid, type ParticleTotals } from '@atlas/core/subatomic';
import type { Region, Site, Vec3 } from './data';

export interface VolumeInput {
  positions: Float32Array;
  types: Int32Array;
  typeSemantics: Frame['typeSemantics'];
  chemistry: Frame['chemistry'];
  isotope?: Float32Array;
}
export interface VolumeInfo {
  grid: NeutralGrid;
  totals: ParticleTotals;
  middle: number;
}
export interface Reading {
  at: Vec3;
  nearest: number;
  density: number;
  potential: number;
}
export interface SectionPlane {
  center: Vec3;
  right: Vec3;
  up: Vec3;
  width: number;
  height: number;
  step: number;
}
export interface Section extends SectionPlane {
  potential: Float32Array;
  density: Float32Array;
}
export type VolumeRequest =
  | { kind: 'build'; frame: VolumeInput }
  | { kind: 'section'; plane: SectionPlane; id: number }
  | { kind: 'probe'; at: Vec3; id: number };
export type VolumeReply =
  | { kind: 'volume'; info: VolumeInfo }
  | { kind: 'section'; section: Section | null; id: number }
  | { kind: 'reading'; reading: Reading; id: number }
  | { kind: 'error'; message: string };

// Transfer only the arrays needed for this frame. The trajectory stays live
// in the viewer and no oversized backing store crosses the worker boundary.
export function snapshot(frame: Frame): VolumeInput | null {
  const { natoms, positions, types, typeSemantics, chemistry, properties } = frame;
  const isotope = properties.get('isotope') ?? properties.get('mass_number');
  if (!hasAngstromDistances(frame) || !Number.isSafeInteger(natoms) || natoms < 1 ||
      positions.length < 3*natoms || types.length < natoms || (isotope && isotope.length < natoms) ||
      !typeSemantics || typeSemantics.kind === 'opaque') return null;
  return { positions: positions.slice(0, 3*natoms), types: types.slice(0, natoms),
    typeSemantics, chemistry, isotope: isotope?.slice(0, natoms) };
}

export function atomicNumbers(source: VolumeInput) {
  const { types } = source;
  const numbers = new Uint8Array(types.length);
  const cache = new Map<number, number>();
  for (let i = 0; i < types.length; ++i) {
    const type = types[i];
    let z = cache.get(type);
    if (z === undefined) {
      z = resolveAtomicNumber(source, type);
      if (!z) return null;
      cache.set(type, z);
    }
    numbers[i] = z;
  }
  return numbers;
}

export function nearest(xyz: Float32Array, [x,y,z]: Vec3) {
  let index = -1, best = Infinity;
  for (let i = 0; i < xyz.length; i += 3) {
    const a = xyz[i]-x, b = xyz[i+1]-y, c = xyz[i+2]-z;
    const d = a*a + b*b + c*c;
    if (d < best) { best = d; index = i/3; }
  }
  return index;
}

export function centerOf(grid: NeutralGrid): Vec3 {
  const b = grid.bounds;
  return [(b[0]+b[1])/2, (b[2]+b[3])/2, (b[4]+b[5])/2];
}

// Marker geometry and field coverage are independent. Only the focused
// nucleus is labeled. The two scalar arrays contain the entire frame.
export function volumeRegion(frame: Frame, grid: NeutralGrid, index: number): Region | null {
  const nucleus = nucleusForAtom(frame, index);
  if (!nucleus) return null;
  const p = frame.positions;
  const site: Site = { ...nucleus, index, at: [p[3*index],p[3*index+1],p[3*index+2]] };
  const center = centerOf(grid);
  const b = grid.bounds;
  const radius = Math.hypot(b[1]-b[0], b[3]-b[2], b[5]-b[4])/2 + grid.step;
  return { center, radius, sites: [site], cropped: false, volume: true, angstrom: true, periodic: !!frame.periodic,
    isolationUnknown: frame.typeSemantics?.provenance === 'mlip-symbol' ||
      frame.typeSemantics?.provenance === 'mlip-material-id-inferred' };
}
