import { ALL_EXAMPLES, publicAssetUrl } from '../landing/shared';
import type { AppState } from '../store';

/** Only a single-frame XYZ scene the direct canvas can reproduce. */
function compatibleMolecule(state: AppState) {
  const { file } = state;
  if (!file || file.thermo || file.profiles?.length || file.science || state.showCell || state.showAxes ||
      state.selectedAtoms.length || state.measurement || state.measurementTool || state.annotations.length ||
      state.knowledgeLabels.length || state.ghostFile || !state.showScaleBar || state.filterShellShape !== 'off' || state.bondColorMode !== 'type' ||
      !state.showBonds || state.bondProfile !== 'auto' || state.bondCutoff !== 3.2 ||
      state.inkStyle !== 'off' || state.atomScale !== 1 || state.colorMode !== 'type' ||
      state.atomColorSource !== 'element' || state.hiddenAtomTypes.size ||
      Object.keys(state.elementColorOverrides).length || Object.keys(state.atomTypeScales).length) return null;
  const { totalFrames, frames } = file.trajectory;
  const frame = frames[0];
  if (totalFrames !== 1 || frames.length !== 1 || !frame?.natoms || frame.periodic !== false ||
      frame.chemistry || frame.sourceRecord || frame.properties.size || frame.bonds.length ||
      frame.identity?.kind !== 'synthetic-row' || frame.typeSemantics?.provenance !== 'xyz-element-token' ||
      frame.distanceSemantics?.kind !== 'angstrom') return null;
  return file;
}

export function localMolecule(state: AppState) {
  const { file } = state;
  if (!file || file.sourceUrl || state.activeCardId || !/\.(?:ext)?xyz$/i.test(file.name)) return null;
  return compatibleMolecule(state);
}

/** The caller checks the build's direct-model index. Match the actual
 * loaded asset too, as gallery files carry a display title, not a filename. */
export function galleryMolecule(state: AppState, id: string | null | undefined) {
  const { file } = state;
  if (!id || state.activeCardId !== id || !file?.sourceUrl || state.activeSavedView) return null;
  const entry = ALL_EXAMPLES.find(item => item.id === id);
  if (!entry || !entry.file.endsWith('.xyz') || entry.file.includes('://') ||
      file.sourceUrl !== publicAssetUrl(entry.file)) return null;
  return compatibleMolecule(state);
}
