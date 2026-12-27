import { derivedFacts, mergeFacts, parseFacetMap, type EntryFacts, type FacetId, type PropertyEvidence } from '@atlas/core';

interface GallerySubject {
  id: string;
  domain: string;
  frames?: string;
  sciencePathIndex?: number;
}

/** Apply the current reference sheet and the kind of model actually shown,
 * even when the offline judgments predate a gallery correction. */
export function galleryFacts(
  entry: GallerySubject,
  stored: EntryFacts | undefined,
  evidence: PropertyEvidence | undefined,
): Pick<EntryFacts, 'facts' | 'derived'> {
  const judged = parseFacetMap(stored?.facts);
  // A removed property must also disappear from a previously merged cache.
  for (const facet of stored?.derived ?? []) delete judged[facet];
  const derived = derivedFacts(evidence);

  // These scenes depict layouts and motion, with no bulk substance to rank.
  if (entry.domain === 'Atomized Media' || (entry.domain === 'Methods' && !evidence) || entry.id === 'oscillation_timeseries') {
    return { facts: { demo: 1 }, derived: ['demo', 'simulation'] };
  }
  // A reaction path does not establish the sample's conductivity or phase.
  if (entry.sciencePathIndex != null) return { facts: { simulation: 1 }, derived: ['simulation'] };

  // The scale scene models FCC copper. Keep it out of numeric property
  // rankings while matching the bulk Cu tags of the other lattice examples.
  if (entry.id === 'massive_1m') {
    derived.solid_rt = 1;
    derived.high_melting = 1;
  }
  if (entry.id === 'alanine_dipeptide') derived.synthetic = 1;
  if (entry.id === 'cuzr_melt') derived.synthetic = 1;
  if (entry.id === 'water_cluster_64' || entry.id === 'this_is_water') derived.cooling = 1;

  if (entry.frames === '1' || ['research_cu', 'research_fe', 'this_is_water'].includes(entry.id)) {
    derived.simulation = 0;
  }
  return { facts: mergeFacts(judged, derived), derived: Object.keys(derived) as FacetId[] };
}
