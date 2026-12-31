import type { AppState } from '../store';

/** Only local, single-frame XYZ files with a scene the direct canvas can
 * reproduce. In particular it has no cell, axes, custom layers or sidecars. */
export function localMolecule(state: AppState) {
  const { file } = state;
  if (!file || file.sourceUrl || file.thermo || file.profiles?.length || file.science ||
      !/\.(?:ext)?xyz$/i.test(file.name) || state.activeCardId || state.showCell || state.showAxes ||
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
