/** Gallery drawings and the geometry used to turn them while the viewer loads. */
import { getElementSpecBySymbol } from '@atlas/core';
import { hasMoleculePage, MOLECULE_PAGE_IDS, moleculeInkPath } from '../moleculePage/pages';
import { inkViewDir, type InkModel, type InkPose } from '../moleculePage/ink';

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

// ─── The drawing's model ─────────────────────────────────────────────

const models = new Map<string, InkModel>();
const modelPending = new Map<string, Promise<InkModel | null>>();

/** Only the homepage imports the question drawings. They are visible on first paint. */
export function primeInkModels(entries: [string, InkModel][]) {
  for (const [id, model] of entries) models.set(id, model);
}

/** `/og/m/<id>-ink.json`: the drawing's model. */
export function inkModelPath(id: string): string {
  return `/og/m/${encodeURIComponent(id)}-ink.json`;
}

function isInkModel(raw: unknown): raw is InkModel {
  const m = raw as Partial<InkModel> | null;
  if (!m || !Array.isArray(m.p) || !Array.isArray(m.k) || !Array.isArray(m.kinds) ||
      !Array.isArray(m.b) || !Array.isArray(m.detents)) return false;
  const { p, k, kinds, b, bk, radius, opening } = m;
  const indices = (values: number[], limit: number) =>
    values.every(i => Number.isInteger(i) && i >= 0 && i < limit);

  // Both the static image and the turntable dereference these arrays.
  return k.length > 0 && p.length === k.length * 3 && p.every(Number.isFinite)
    && indices(k, kinds.length) && b.length % 2 === 0 && indices(b, k.length)
    && (bk === undefined || (Array.isArray(bk) && bk.length * 2 === b.length && indices(bk, 3)))
    && kinds.every(kind => /^[A-Z][a-z]?$/.test(kind?.s) && /^#[a-f0-9]{6}$/i.test(kind?.c)
      && Number.isFinite(kind.r) && kind.r > 0)
    && typeof radius === 'number' && Number.isFinite(radius) && radius > 0
    && Number.isFinite(opening?.azimuth) && Number.isFinite(opening?.elevation)
    && m.detents.every(d => Number.isFinite(d?.azimuth) && Number.isFinite(d?.elevation) && typeof d.label === 'string');
}

/** Fetch a molecule's drawing model once (null when it has no page or the fetch fails). */
export function loadInkModel(id: string): Promise<InkModel | null> {
  const known = models.get(id);
  if (known) return Promise.resolve(known);
  const inFlight = modelPending.get(id);
  if (inFlight) return inFlight;
  if (!hasMoleculePage(id) || typeof fetch === 'undefined') return Promise.resolve(null);
  const request = fetch(inkModelPath(id), { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : null))
    .then((raw) => {
      if (!isInkModel(raw)) return null;
      models.set(id, raw);
      return raw;
    })
    .catch(() => null)
    .finally(() => modelPending.delete(id));
  modelPending.set(id, request);
  return request;
}

/** Start fetching a tile's model (a finger or pointer reached it). */
export function prefetchInkModel(id: string): void {
  void loadInkModel(id);
}

/** The drawing model when it has arrived. */
export function inkModelFor(id: string): InkModel | null {
  return models.get(id) ?? null;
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
