// @vitest-environment node
import { describe, expect, it } from 'vitest';
import gallery from '../gallery-data.json';
import { hasMoleculePageEntry, MOLECULE_PAGE_IDS } from './pages';
import { moleculePageIdFor } from './pageLookup';

describe('molecule page lookup', () => {
  it('keeps the ordered ink tile IDs and gallery file links in agreement', () => {
    expect(MOLECULE_PAGE_IDS.join(' ').split(' ')).toEqual(MOLECULE_PAGE_IDS);
    for (const entry of gallery) {
      const id = hasMoleculePageEntry(entry) ? entry.id : null;
      expect(moleculePageIdFor(entry.id)).toBe(id);
      expect(moleculePageIdFor(null, `/${entry.file}`)).toBe(id);
    }
  });

  it('prefers the active card, then a decoded source path from a shared view', () => {
    const source = 'https://lupi.live/gallery/curated/popular/%63affeine.xyz?view=1';
    expect(moleculePageIdFor('water', source)).toBe('water');
    expect(moleculePageIdFor(null, source)).toBe('caffeine');
    expect(moleculePageIdFor('unknown', '/gallery/%zz.xyz')).toBeNull();
  });
});
