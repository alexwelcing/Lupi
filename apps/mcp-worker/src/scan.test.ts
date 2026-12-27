import { describe, expect, it } from 'vitest';
import type { SwitchCandidate } from './jev';
import { matchMolecules, normalizeIdentification } from './scan';

function matches(name: string, formula: string, candidates: SwitchCandidate[]) {
  const identification = normalizeIdentification({
    subject: 'Sample',
    materials: [{ name: 'Sample', molecules: [{ name, formula }] }],
  });
  return matchMolecules(identification!, candidates);
}

describe('scan gallery matches', () => {
  const sulfur = [
    { key: 'ethanethiol', title: 'Ethanethiol', formula: 'C2H6S', source: 'gallery' },
    { key: 'dimethyl_sulfide', title: 'Dimethyl Sulfide', formula: 'C₂H₆S', source: 'gallery' },
  ];
  const cannabinoids = [
    { key: 'thc', title: 'THC', formula: 'C21H30O2', source: 'gallery' },
    { key: 'cbd', title: 'CBD', formula: 'C21H30O2', source: 'gallery' },
  ];

  it('leaves a shared formula unresolved in either gallery order', () => {
    expect(matches('sulfur compound', 'C2H6S', sulfur)).toEqual([]);
    expect(matches('sulfur compound', 'C₂H₆S', [...sulfur].reverse())).toEqual([]);
    expect(matches('cannabinoid', 'C21H30O2', cannabinoids)).toEqual([]);
  });

  it('uses an exact name or name alias to distinguish isomers', () => {
    expect(matches('dimethyl sulfide', 'C2H6S', sulfur)).toMatchObject([{ key: 'dimethyl_sulfide', matchedBy: 'title' }]);
    expect(matches('cannabidiol', 'C21H30O2', cannabinoids)).toMatchObject([{ key: 'cbd', matchedBy: 'title' }]);
  });

  it('keeps the formula fallback for a single candidate', () => {
    expect(matches('sulfur compound', 'C₂H₆S', [sulfur[0]])).toMatchObject([{ key: 'ethanethiol', matchedBy: 'formula' }]);
  });

  it('does not use a formula alias to choose between two candidates', () => {
    const candidates = [
      { key: 'water', title: 'Water', formula: 'H2O', source: 'gallery' },
      { key: 'ice', title: 'Ice', formula: 'H₂O', source: 'gallery' },
    ];
    expect(matches('unknown', 'H2O', candidates)).toEqual([]);
    expect(matches('H₂O', 'H2O', candidates)).toEqual([]);
    expect(matches('dihydrogen monoxide', 'H2O', candidates)).toMatchObject([{ key: 'water' }]);
  });

  it('does not alias ice to a water grid or quartz to amorphous silica', () => {
    const candidates = [
      { key: 'water_cluster_64', title: 'Ice/Water Cluster', source: 'gallery' },
      { key: 'sio2_glass', title: 'SiO₂ Amorphous Silica', source: 'gallery' },
    ];
    expect(matches('ice', 'H2O', candidates)).toEqual([]);
    expect(matches('quartz', 'SiO2', candidates)).toEqual([]);
    expect(matches('glass', 'SiO2', candidates)).toMatchObject([{ key: 'sio2_glass' }]);
  });
});
