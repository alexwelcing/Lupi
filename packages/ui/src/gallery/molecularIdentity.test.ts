import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getElementSpec } from '@atlas/core/elements';
import { formulaCounts } from '@atlas/core/jev';
import { parseXyzText } from '@atlas/parsers';
import { GALLERY_NOMENCLATURE } from '../galleryNomenclature';
import { FUNCTIONAL_GROUPS } from '../organicFunctionalGroups';
import { EXAMPLES } from './catalog';
import previews from './previews.json';

const read = (file: string) => readFileSync(resolve('../../apps/web/public', file), 'utf8');
function model(id: string) {
  const example = EXAMPLES.find((entry) => entry.id === id)!;
  const frame = parseXyzText(read(example.file)).frames[0];
  expect(frame.natoms).toBe(Number(example.atoms.replaceAll(',', '')));
  return frame;
}

describe('gallery molecular identity', () => {
  it('keeps every gallery preview tied to the current title and coordinates', () => {
    for (const id of previews.ids) {
      const entry = EXAMPLES.find((example) => example.id === id)!;
      const svg = read(`learn/${id}.svg`);
      const source = read(entry.file).replace(/\r\n/g, '\n');
      expect(svg, id).toContain(`<title>${entry.title.replace(/[<>&]/g, '')}</title>`);
      expect(svg, id).toContain(createHash('sha256').update(source).digest('hex'));
    }
  });

  // A matching atom count alone cannot distinguish one compound from another.
  it.each(Object.keys(GALLERY_NOMENCLATURE))('%s matches its formula and has distinct atom positions', (id) => {
    const { types, positions } = model(id);
    const counts = new Map<string, number>();
    for (const type of types) {
      const symbol = getElementSpec(type).symbol;
      counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
    }
    expect(counts).toEqual(formulaCounts(GALLERY_NOMENCLATURE[id].molecularFormula!));
    expect(positions.every(Number.isFinite)).toBe(true);
    // Even H₂ has a bond length above 0.5 Å. Catch collapsed disconnected fragments.
    for (let i = 0; i < positions.length; i += 3) {
      for (let j = 0; j < i; j += 3) {
        const d = Math.hypot(positions[i] - positions[j], positions[i + 1] - positions[j + 1], positions[i + 2] - positions[j + 2]);
        if (d < 0.5) throw new Error(`Atoms ${i / 3 + 1} and ${j / 3 + 1} are only ${d} Å apart`);
      }
    }
  });

  it('keeps both links to capped L-alanine on the same molecule with no free amine', () => {
    const id = 'alanine_dipeptide';
    expect(GALLERY_NOMENCLATURE[id]).toMatchObject({ pubchemCid: 5484387, molecularFormula: 'C6H12N2O2' });
    expect(read('gallery/ala_dipeptide.lammpstrj')).toBe(read(EXAMPLES.find((entry) => entry.id === id)!.file));
    const groups = FUNCTIONAL_GROUPS.filter((group) => group.exampleIds.includes(id)).map((group) => group.id);
    expect(groups).toContain('amide');
    expect(groups).not.toContain('amine');
  });

  it('uses the NIST equilibrium separation for the isolated NaCl pair', () => {
    const { positions: p } = model('sodium_chloride');
    expect(Math.hypot(p[0] - p[3], p[1] - p[4], p[2] - p[5])).toBeCloseTo(2.360795, 6);
  });
});
