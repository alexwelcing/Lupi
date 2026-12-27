import { describe, expect, it } from 'vitest';
import { factsFor, isDerivedFact } from './libraryFacts';
import { galleryFacts } from './galleryFacts';

describe('gallery search evidence', () => {
  it('uses the room-temperature water reference for the grid', () => {
    const key = 'gallery:water_cluster_64';
    expect(factsFor(key)?.liquid_rt).toBe(factsFor('gallery:water')?.liquid_rt);
    expect(factsFor(key)?.solid_rt).toBeUndefined();
    expect(factsFor(key)?.floats).toBeUndefined();
    expect(isDerivedFact(key, 'floats')).toBe(true);
    expect(factsFor('gallery:limonene')?.floats).toBeGreaterThan(0.5);
  });

  it('removes stale derived values even after a reference is withdrawn', () => {
    const stored = { inputHash: 'old', facts: { metal: 0.9, solid_rt: 0.99 }, derived: ['solid_rt' as const] };
    const entry = { id: 'sample', domain: 'Metals & Alloys', frames: '1' };
    expect(galleryFacts(entry, stored, undefined).facts).toEqual({ metal: 0.9 });
    expect(stored.facts.solid_rt).toBe(0.99);
  });

  it.each(['ceder_llzo_diffusion', 'coudert_mof_flexibility', 'elliott_gst_crystallization', 'lupi_live_qr_atomized'])(
    'keeps the %s demonstration out of substance rankings',
    (id) => expect(factsFor(`gallery:${id}`)).toEqual({ demo: 1 }),
  );

  it('distinguishes simulations from snapshots, animations and illustrative errors', () => {
    for (const id of ['alanine_dipeptide', 'diamond_crystal', 'this_is_water', 'research_cu', 'research_fe', 'oscillation_timeseries']) {
      expect(factsFor(`gallery:${id}`)?.simulation).toBeUndefined();
    }
    for (const id of ['hfc_r32_research', 'cu_sinter', 'mlip_ni_vacancy_playthrough', 'z1_science_path_0']) {
      expect(factsFor(`gallery:${id}`)?.simulation).toBeGreaterThan(0.5);
    }
    expect(factsFor('gallery:z1_science_path_0')?.conducts).toBeUndefined();
    expect(factsFor('gallery:alanine_dipeptide')?.amino_acid).toBeGreaterThan(0.5);
  });
});
