import { describe, expect, it } from 'vitest';
import { facetsOf, factsFor, isDerivedFact } from './libraryFacts';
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

describe('reviewed gallery judgments', () => {
  const tags = (id: string) => facetsOf(`gallery:${id}`).map((facet) => facet.id);

  it('distinguishes the capped peptide, industrial epoxide and aromatic aldehyde', () => {
    const peptide = tags('alanine_dipeptide');
    expect(peptide).toEqual(expect.arrayContaining(['amino_acid', 'small_molecule', 'synthetic']));
    for (const tag of ['in_body', 'in_food', 'water_soluble', 'solid_rt']) expect(peptide).not.toContain(tag);
    const epoxide = tags('ethylene_oxide');
    expect(epoxide).toEqual(expect.arrayContaining(['gas_rt', 'flammable', 'toxic', 'industrial_chemical']));
    for (const tag of ['medicine', 'psychoactive', 'fuel']) expect(epoxide).not.toContain(tag);
    expect(tags('benzaldehyde')).toContain('aromatic_ring');
    expect(tags('benzaldehyde')).not.toContain('fuel');
  });

  it('keeps the two refrigerants distinct and classifies salt by the bulk reference', () => {
    for (const id of ['hfc_r32_research', 'hfc_r125_research']) {
      expect(tags(id)).toEqual(expect.arrayContaining(['gas_rt', 'cooling', 'simulation']));
      for (const tag of ['floats', 'psychoactive', 'water_soluble']) expect(tags(id)).not.toContain(tag);
    }
    expect(tags('hfc_r32_research')).toContain('flammable');
    expect(tags('hfc_r125_research')).not.toContain('flammable');
    expect(tags('sodium_chloride')).toEqual(expect.arrayContaining(['ceramic', 'solid_rt', 'water_soluble']));
    expect(tags('sodium_chloride')).not.toContain('small_molecule');
  });

  it('does not turn thermal stability into a measured melting point or overlook edge hydrogen', () => {
    const pure = ['diamond_crystal', 'brilliant_diamond_macro', 'rough_octahedron_diamond', 'c60_buckyball', 'cnt_6_6'];
    for (const id of pure) {
      expect(tags(id)).toContain('carbon_form');
      expect(tags(id)).not.toContain('high_melting');
      expect(tags(id)).not.toContain('fuel');
    }
    expect(tags('graphene_ribbon')).not.toContain('carbon_form');
    expect(tags('massive_1m')).toContain('high_melting');
    expect(tags('mlip_mg_slip_playthrough')).not.toContain('floats');
  });
});
