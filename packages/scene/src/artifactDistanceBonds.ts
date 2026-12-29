import { canInferCovalentBonds, getElementSpec, resolveAtomicNumber } from '@atlas/core';
import type { Frame } from '@atlas/core/types';
import { detectBondsCpu } from './bondDetectCpu';

export const ARTIFACT_BOND_MAX_ATOMS = 2000;
export const ARTIFACT_BOND_MAX_PAIRS = 10000;

/** Same cell-width policy as the viewer's distance worker. */
export function distanceBondCutoff(maxRadius: number, tolerance: number): number {
  return Math.min(6, 2 * (maxRadius || 1.4) + tolerance + 0.5);
}

/** Bounded deterministic, non-periodic distance guides. The normal viewer
 * remains asynchronous; only the artifact builds this synchronous snapshot.
 * Never return a truncated graph or promote the inference to source bonds. */
export function artifactDistanceBondSnapshot(frame: Frame, tolerance: number) {
  if (frame.periodic !== false || frame.bonds.length || frame.natoms > ARTIFACT_BOND_MAX_ATOMS
    || frame.natoms < 1 || !canInferCovalentBonds(frame)) return null;
  const types = new Int32Array(frame.natoms);
  const radii = new Float32Array(119);
  let maxRadius = 0;
  for (let i = 0; i < frame.natoms; i++) {
    const z = resolveAtomicNumber(frame, frame.types[i]);
    if (z === undefined || z <= 0 || z >= radii.length) return null;
    const radius = getElementSpec(z).radius;
    types[i] = z;
    radii[z] = radius;
    maxRadius = Math.max(maxRadius, radius);
  }
  try {
    const out = detectBondsCpu({
      positions: frame.positions, types, natoms: frame.natoms,
      maxBondLength: distanceBondCutoff(maxRadius, tolerance),
      covalentRadii: radii, tolerance,
    });
    if (out.truncated || out.count > ARTIFACT_BOND_MAX_PAIRS) return null;
    return { pairs: out.bondPairs, distances: out.distances };
  } catch {
    // A work-limit failure is not an empty graph.
    return null;
  }
}

/** GPU and CPU may emit equivalent undirected pairs in a different order.
 * Compare full membership, not just count. Duplicate or malformed pairs fail. */
export function sameArtifactBondPairs(a: Int32Array, b: Int32Array, natoms: number): boolean {
  if (a.length !== b.length || a.length % 2 || a.length / 2 > ARTIFACT_BOND_MAX_PAIRS) return false;
  const keys = (pairs: Int32Array) => {
    const result = new Set<number>();
    for (let k = 0; k < pairs.length; k += 2) {
      const i = pairs[k], j = pairs[k + 1];
      if (i < 0 || j < 0 || i >= natoms || j >= natoms || i === j) return null;
      result.add(Math.min(i, j) * natoms + Math.max(i, j));
    }
    return result.size === pairs.length / 2 ? result : null;
  };
  const x = keys(a), y = keys(b);
  return x !== null && y !== null && [...x].every(key => y.has(key));
}
