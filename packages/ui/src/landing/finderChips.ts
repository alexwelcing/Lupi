import { FACT_THRESHOLD } from '@atlas/core';
import gallery from '../gallery-data.json';
import { factsFor } from '../library/libraryFacts';

// The web build evaluates this projection once. The finder only needs the
// qualifying IDs, while the Library still shows the full property evidence.
export const CHIPS = ([
  { id: 'carbon_form', label: 'Pure carbon' },
  { id: 'amino_acid', label: 'Amino acids & peptides' },
  { id: 'floats', label: 'Can float on water' },
] as const).map(chip => ({
  ...chip,
  matches: gallery
    .filter(({ id }) => (factsFor(`gallery:${id}`)?.[chip.id] ?? 0) >= FACT_THRESHOLD)
    .map(({ id }) => id),
}));
