import type { EntryFacts, FacetId } from '../packages/core/src/index';

// Scientific review of the gallery examples (docs/library-facts.md). Remove
// unsupported predictions before caching, including below-threshold scores
// used in fuzzy ranking. Removal means insufficient evidence, not safety.
const diamond: FacetId[] = ['ceramic', 'fuel', 'high_melting', 'conducts', 'demo', 'synthetic'];
const omit: Record<string, FacetId[]> = {
  // Neither the biological role of free alanine nor its bulk properties
  // follow from a conformer with both ends capped.
  alanine_dipeptide: ['in_body', 'in_food', 'from_plants', 'solid_rt', 'liquid_rt', 'gas_rt', 'water_soluble'],
  // Combustibility is not fuel use. A sterilizing agent is not a drug.
  benzaldehyde: ['fuel', 'flammable', 'toxic', 'sweet', 'bitter', 'water_soluble'],
  ethylene_oxide: ['medicine', 'psychoactive', 'fuel', 'cooling', 'sweet'],
  hfc_r32_research: ['psychoactive', 'water_soluble', 'toxic'],
  hfc_r125_research: ['psychoactive', 'water_soluble', 'toxic', 'flammable'],
  sodium_chloride: ['small_molecule', 'conducts', 'in_body', 'energy_storage'],
  water_cluster_64: ['energy_storage', 'small_molecule'],
  this_is_water: ['energy_storage', 'small_molecule'],

  // A normal melting point cannot be inferred from sublimation or thermal
  // stability. The ribbon includes 16 H atoms and its band gap depends on width.
  diamond_crystal: diamond,
  brilliant_diamond_macro: diamond,
  rough_octahedron_diamond: diamond,
  graphene_ribbon: ['carbon_form', 'ceramic', 'conducts', 'fuel', 'flammable', 'high_melting', 'hard', 'floats'],
  cnt_6_6: ['ceramic', 'framework', 'small_molecule', 'fuel', 'flammable', 'toxic', 'high_melting', 'floats'],
  c60_buckyball: ['ceramic', 'fuel', 'flammable', 'high_melting', 'conducts'],

  // Distinguish elemental crystals from biological ions, powders, carbides,
  // and alloys. A schematic lattice alone cannot establish an application.
  massive_1m: ['liquid_rt', 'gas_rt', 'floats'],
  research_fe: ['in_body', 'hard'],
  sand_w_cascade: ['hard'],
  mlip_mg_slip_playthrough: ['flammable', 'fuel'],
  mlip_lifepo4_li_channel: ['small_molecule', 'conducts', 'magnetic', 'high_melting'],
  curtin_hea_dislocation: ['construction', 'electronics', 'hard', 'magnetic', 'high_melting'],
  cuzr_melt: ['construction', 'electronics', 'hard', 'high_melting'],
};

export function reviewedScores(id: string, scores: EntryFacts['facts']): EntryFacts['facts'] {
  const reviewed = { ...scores };
  for (const facet of omit[id] ?? []) delete reviewed[facet];
  return reviewed;
}
