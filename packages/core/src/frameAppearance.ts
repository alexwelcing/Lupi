import { ELEMENT_DATA } from './elements';
import { hasAngstromDistances, resolveAtomicNumber } from './frameSemantics';
import type { Frame } from './types';

/** A coordinate-space-neutral radius used when Ångström scale is not known. */
export const NEUTRAL_TYPE_DISPLAY_RADIUS = 0.5;

const OPAQUE_TYPE_COLORS = Object.freeze([
  '#4e79a7',
  '#f28e2b',
  '#e15759',
  '#76b7b2',
  '#59a14f',
  '#edc948',
  '#b07aa1',
  '#ff9da7',
  '#9c755f',
  '#bab0ab',
]);

/** Stable categorical color for an opaque raw type ID; no chemistry implied. */
export function stableCategoricalColor(rawType: number): string {
  const integer = Number.isFinite(rawType) ? Math.trunc(rawType) : 0;
  const index = ((integer % OPAQUE_TYPE_COLORS.length) + OPAQUE_TYPE_COLORS.length)
    % OPAQUE_TYPE_COLORS.length;
  return OPAQUE_TYPE_COLORS[index];
}

export function resolveTypeColor(
  frame: Pick<Frame, 'typeSemantics'>,
  rawType: number,
): string {
  const atomicNumber = resolveAtomicNumber(frame, rawType);
  return atomicNumber === undefined
    ? stableCategoricalColor(rawType)
    : ELEMENT_DATA[atomicNumber].color;
}

/**
 * Resolve a display radius without applying Ångström-valued element radii to
 * coordinates whose physical scale is unknown.
 */
export function resolveTypeDisplayRadius(
  frame: Pick<Frame, 'typeSemantics' | 'distanceSemantics'>,
  rawType: number,
): number {
  if (!hasAngstromDistances(frame)) return NEUTRAL_TYPE_DISPLAY_RADIUS;
  const atomicNumber = resolveAtomicNumber(frame, rawType);
  return atomicNumber === undefined
    ? NEUTRAL_TYPE_DISPLAY_RADIUS
    : ELEMENT_DATA[atomicNumber].displayRadius;
}
