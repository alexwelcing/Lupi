/** Two companion geometries. The raw research directory also holds trajectories
 * and external studies, so only these exact file/id pairs qualify for records. */
export const FCC_CONTROLS = [
  { id: 'fcc_alloy_01_random', label: 'Random', unlike: 332, signatures: 13, cobaltPerPlane: [8, 9, 10, 10, 9, 8] },
  { id: 'fcc_alloy_01_layered', label: 'Layered', unlike: 432, signatures: 2, cobaltPerPlane: [18, 0, 18, 0, 18, 0] },
] as const;
export const FCC_DIRECTORY = 'gallery/research/fcc-alloy-01/';
export const FCC_PROVENANCE = '/' + FCC_DIRECTORY + 'provenance.json';

export function isFccControl(id: string, file: string) {
  return FCC_CONTROLS.some(control => control.id === id) && file === FCC_DIRECTORY + id + '.xyz';
}
