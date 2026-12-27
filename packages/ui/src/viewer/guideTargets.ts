import { MOLECULAR_RECIPE_ID } from '@atlas/core/bonds';
import type { Frame } from '@atlas/core/types';
import { frameAtomicNumbers, getPerceivedBonds } from '../bonds/perceivedBonds';
import { captureMeasurement, resolveMolecularMeasurement, type MolecularMeasurement } from '../measurements';
import type { HomeGuideId } from './homeGuide';

export interface GuideTargets {
  id: HomeGuideId;
  atoms: number[];
  paths: MolecularMeasurement[];
  answer: string;
}

/** Check the opened model before placing any marks. Find atoms by element
 * and connectivity so reordering an XYZ cannot move an answer to a neighbor. */
export function guideTargets(id: HomeGuideId, frame: Frame): GuideTargets | null {
  const z = frameAtomicNumbers(frame);
  if (!z) return null;
  const indices = Array.from(z.keys());
  const nitrogens = indices.filter(i => z[i] === 7);

  if (id === 'water') {
    const [a, b] = indices.filter(i => z[i] === 1);
    const oxygen = z.indexOf(8);
    if (frame.natoms !== 3 || b == null || oxygen < 0) return null;
    const angle = captureMeasurement(frame, 0, 'angle', [a, oxygen, b]);
    const value = resolveMolecularMeasurement(frame, 0, angle)?.value;
    if (value == null) return null;
    return {
      id, atoms: [], paths: [angle],
      answer: `Bent! The H–O–H angle in this model is ${value.toFixed(1)}°. Rotate it edge-on and it can look straight.`,
    };
  }

  if (id === 'caffeine') {
    if (frame.natoms !== 24 || nitrogens.length !== 4) return null;
    return {
      id, atoms: nitrogens, paths: [],
      answer: 'Four! Each ring contains two nitrogen atoms. Spin the molecule to follow the circles.',
    };
  }

  // Ace–L-Ala–NMe (CID 5484387) has two oxygens, both in carbonyls.
  // In this molecule each amide carbon is bonded to both an O and an N.
  if (frame.natoms !== 22 || nitrogens.length !== 2 || z.filter(n => n === 8).length !== 2) return null;
  const bonds = getPerceivedBonds(frame, { recipe: MOLECULAR_RECIPE_ID, tolerance: 0.45 });
  if (!bonds) return null;
  const neighbors = indices.map(() => [] as number[]);
  for (let i = 0; i < bonds.pairs.length; i += 2) {
    const a = bonds.pairs[i], b = bonds.pairs[i + 1];
    neighbors[a].push(b);
    neighbors[b].push(a);
  }
  const paths: MolecularMeasurement[] = [];
  for (const n of nitrogens) {
    const carbonyls = neighbors[n].filter(c => z[c] === 6 && neighbors[c].some(o => z[o] === 8));
    if (carbonyls.length !== 1) return null;
    paths.push(captureMeasurement(frame, 0, 'distance', [n, carbonyls[0]]));
  }
  return {
    id, atoms: [], paths,
    answer: 'One on each side of the alanine residue. Each highlighted C–N bond joins nitrogen to a carbonyl carbon (C=O).',
  };
}
