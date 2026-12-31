import type { Frame } from '@atlas/core/types';
import type { DirectStructure } from '@atlas/ui/direct/model';

// One frame per live structure lets the inspector share the field worker.
// direct-models.mts verifies this plain XYZ contract against the full parser
// for every published model, including the padded box and provenance.
const frames = new WeakMap<DirectStructure, Frame>();
export function directFrame(structure: DirectStructure): Frame {
  if (structure.frame) return structure.frame;
  const existing = frames.get(structure);
  if (existing) return existing;
  const { positions, slots, styles, timestep = 0 } = structure;
  const natoms = slots.length;
  const ids = new Int32Array(natoms);
  const types = new Int32Array(natoms);
  const boxBounds = new Float64Array([Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]);
  for (let i = 0; i < natoms; i++) {
    ids[i] = i + 1;
    types[i] = styles[slots[i]].z;
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[3*i + axis];
      const j = 2*axis;
      boxBounds[j] = Math.min(boxBounds[j], value - 2);
      boxBounds[j + 1] = Math.max(boxBounds[j + 1], value + 2);
    }
  }
  const frame: Frame = {
    timestep, natoms, positions, ids, types, boxBounds,
    boxTilt: new Float64Array(3), triclinic: false, periodic: false,
    columns: ['id', 'type', 'x', 'y', 'z'],
    // The surface's distance-inferred sticks are not source bonds.
    bonds: new Int32Array(0), properties: new Map(),
    identity: { kind: 'synthetic-row', unique: true },
    typeSemantics: { kind: 'atomic-number', provenance: 'xyz-element-token' },
    distanceSemantics: { kind: 'angstrom', provenance: 'format-convention' },
  };
  frames.set(structure, frame);
  return frame;
}
