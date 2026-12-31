import { DISTANCE_RECIPE_ID } from '@atlas/core/bonds';
import { ELEMENT_DATA, hexToRgb } from '@atlas/core/elements';
import { resolveTypeColor, resolveTypeDisplayRadius } from '@atlas/core';
import type { Trajectory } from '@atlas/core/types';
import { artifactDistanceBondSnapshot } from '@atlas/scene/artifactDistanceBonds';
import { resolveFrameRecipe } from '../bonds/perceivedBonds';
import type { DirectStructure, DirectStyle } from './model';

/** Reuse parsed coordinates and the viewer’s bounded distance kernel. An
 * inferred stick is never inserted into the file's source bond array. */
export function localStructure(trajectory: Trajectory, tolerance: number): DirectStructure | null {
  const { frames: [frame], globalBounds: { min, max } } = trajectory;
  if (!frame || trajectory.totalFrames !== 1 || trajectory.frames.length !== 1) return null;
  const recipe = resolveFrameRecipe(frame, { profile: 'auto', frameCount: trajectory.totalFrames });
  if (recipe !== DISTANCE_RECIPE_ID) return null;
  const graph = artifactDistanceBondSnapshot(frame, tolerance);
  if (!graph) return null;

  const styles: DirectStyle[] = [];
  const slots = new Uint8Array(frame.natoms);
  const palette = new Map<number, number>();
  const bondRadius = 0.12;
  for (let i = 0; i < frame.natoms; i++) {
    const z = frame.types[i];
    let slot = palette.get(z);
    if (slot === undefined) {
      const element = ELEMENT_DATA[z];
      const radius = resolveTypeDisplayRadius(frame, z);
      if (!element || radius < bondRadius) return null;
      slot = styles.length;
      palette.set(z, slot);
      styles.push({ z, element, symbol: element.symbol, color: hexToRgb(resolveTypeColor(frame, z)), radius });
    }
    slots[i] = slot;
  }
  const diagonal = Math.hypot(max[0]-min[0], max[1]-min[1], max[2]-min[2]);
  return {
    frame, positions: frame.positions, slots, styles, bonds: graph.pairs, bondRadius,
    center: [(min[0]+max[0])/2, (min[1]+max[1])/2, (min[2]+max[2])/2],
    radius: diagonal/2 + Math.max(...styles.map(style => style.radius)), diagonal,
    timestep: frame.timestep,
  };
}
