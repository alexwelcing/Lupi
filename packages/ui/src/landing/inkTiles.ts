/** Gallery drawings and the geometry used to turn them while the viewer loads. */
import { getElementSpecBySymbol } from '@atlas/core/elements';
import { hasMoleculePage, MOLECULE_PAGE_IDS, moleculeInkPath } from '../moleculePage/pages';
import { inkViewDir, type InkModel, type InkPose } from '../moleculePage/ink';
import { fetchInkModel, inkModelFor } from './inkModels';

export { inkModelFor, inkModelPath } from './inkModels';

export interface InkTile {
  /** The drawing's opening pose (radians). */
  pose: InkPose;
  /** Largest distance from the centre to a drawn atom's surface (Å): the drawing's scale. */
  inkRadius: number;
  /** The viewer's content radius before padding (Å): bounds half-diagonal + largest atom. */
  fit: number;
}

// Use the page generator's exact values, even before a tile is visible.
// Alternate hosts without the web build plugin can use a loaded model.
declare const __LUPI_INK_TILES__: [number, number, number, number][];
const tiles = typeof __LUPI_INK_TILES__ === 'undefined' ? undefined : __LUPI_INK_TILES__;

export function inkTileFor(id: string): InkTile | null {
  const entry = tiles?.[MOLECULE_PAGE_IDS.indexOf(id)];
  if (entry) {
    const [azimuth, elevation, inkRadius, fit] = entry;
    return { pose: { azimuth, elevation }, inkRadius, fit };
  }
  const model = inkModelFor(id);
  return model ? inkTileFromModel(model) : null;
}

/** The ink drawing a tile shows, or null when the molecule has no page (and so no drawing). */
export function inkTileSrc(id: string): string | null {
  return hasMoleculePage(id) ? moleculeInkPath(id) : null;
}

/** The baton's view direction (normalize(camera − target)) for a tile's pose. */
export function inkTileViewDir(tile: InkTile): [number, number, number] {
  return inkViewDir(tile.pose);
}

/** Previews can trust their build-generated id. Arbitrary gallery picks may have no page. */
export function loadInkModel(id: string): Promise<InkModel | null> {
  return hasMoleculePage(id) ? fetchInkModel(id) : Promise.resolve(null);
}

/** Start fetching a tile's model (a finger or pointer reached it). */
export function prefetchInkModel(id: string): void {
  void loadInkModel(id);
}

/**
 * The model also carries its opening pose, drawn radius, and fit radius
 * (bounds half-diagonal plus the largest ball-and-stick radius present).
 */
export function inkTileFromModel(model: InkModel): InkTile {
  let hx = 0;
  let hy = 0;
  let hz = 0;
  for (let i = 0; i < model.p.length; i += 3) {
    hx = Math.max(hx, Math.abs(model.p[i]));
    hy = Math.max(hy, Math.abs(model.p[i + 1]));
    hz = Math.max(hz, Math.abs(model.p[i + 2]));
  }
  let atom = 0;
  for (const kind of model.kinds) atom = Math.max(atom, getElementSpecBySymbol(kind.s)?.displayRadius ?? kind.r);
  return { pose: { ...model.opening }, inkRadius: model.radius, fit: Math.hypot(hx, hy, hz) + atom };
}
