import { ELEMENT_IDENTITY } from './elementIdentity';
import type { AtomTypeSemantics, DistanceSemantics, Frame } from './types';

export const LEGACY_ATOM_TYPE_SEMANTICS: AtomTypeSemantics = Object.freeze({
  kind: 'opaque',
  provenance: 'legacy-unknown',
});

export const LEGACY_DISTANCE_SEMANTICS: DistanceSemantics = Object.freeze({
  kind: 'unknown',
  provenance: 'legacy-unknown',
});

export function normalizeAtomTypeSemantics(
  semantics: AtomTypeSemantics | null | undefined,
): AtomTypeSemantics {
  return semantics ?? LEGACY_ATOM_TYPE_SEMANTICS;
}

export function normalizeDistanceSemantics(
  semantics: DistanceSemantics | null | undefined,
): DistanceSemantics {
  return semantics ?? LEGACY_DISTANCE_SEMANTICS;
}

// The element table is static. Avoid a hasOwnProperty call per site
// whenever the renderer, bond recipes or field worker check a large frame.
const KNOWN_ELEMENTS = new Uint8Array(119);
for (const z of Object.keys(ELEMENT_IDENTITY)) KNOWN_ELEMENTS[Number(z)] = 1;

function isKnownAtomicNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && KNOWN_ELEMENTS[value] === 1;
}

function resolveAtomicNumberFromSemantics(
  semantics: AtomTypeSemantics,
  rawType: number,
): number | undefined {
  let candidate: unknown;

  if (semantics.kind === 'atomic-number') {
    candidate = rawType;
  } else if (semantics.kind === 'explicit-element-map') {
    candidate = Object.prototype.hasOwnProperty.call(semantics.elementMap, rawType)
      ? semantics.elementMap[rawType]
      : undefined;
  } else {
    return undefined;
  }

  return isKnownAtomicNumber(candidate) ? candidate : undefined;
}

/**
 * Resolve a raw frame type to an atomic number only when the frame declares
 * element semantics and Lupi has a real periodic-table entry for the result.
 */
export function resolveAtomicNumber(
  frame: Pick<Frame, 'typeSemantics'>,
  rawType: number,
): number | undefined {
  const semantics = normalizeAtomTypeSemantics(frame.typeSemantics);
  return resolveAtomicNumberFromSemantics(semantics, rawType);
}

/** Whether every atom type actually used by the frame maps to a known element. */
export function hasCompleteElementMapping(
  frame: Pick<Frame, 'natoms' | 'types' | 'typeSemantics'>,
): boolean {
  if (!Number.isSafeInteger(frame.natoms) || frame.natoms < 0 || frame.types.length < frame.natoms) {
    return false;
  }
  const semantics = normalizeAtomTypeSemantics(frame.typeSemantics);
  if (semantics.kind === 'opaque') return false;

  if (semantics.kind === 'atomic-number') {
    for (let i = 0; i < frame.natoms; i++) {
      if (KNOWN_ELEMENTS[frame.types[i]] !== 1) return false;
    }
    return true;
  }
  for (let i = 0; i < frame.natoms; i++) {
    if (resolveAtomicNumberFromSemantics(semantics, frame.types[i]) === undefined) return false;
  }
  return true;
}

export function resolveTypeLabel(
  frame: Pick<Frame, 'typeSemantics'>,
  rawType: number,
): string {
  const atomicNumber = resolveAtomicNumber(frame, rawType);
  return atomicNumber === undefined ? `Type ${rawType}` : ELEMENT_IDENTITY[atomicNumber][0];
}

export function hasAngstromDistances(frame: Pick<Frame, 'distanceSemantics'>): boolean {
  return normalizeDistanceSemantics(frame.distanceSemantics).kind === 'angstrom';
}

/** Covalent-radius inference is valid only for known elements in Ångström. */
export function canInferCovalentBonds(
  frame: Pick<Frame, 'natoms' | 'types' | 'typeSemantics' | 'distanceSemantics'>,
): boolean {
  return hasAngstromDistances(frame) && hasCompleteElementMapping(frame);
}
