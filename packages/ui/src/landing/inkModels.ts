import type { InkModel } from '../moleculePage/ink';

const models = new Map<string, InkModel>();
const modelPending = new Map<string, Promise<InkModel | null>>();

/** Both the model and native drawing are generated under /og/m/. */
export function inkModelPath(id: string, format: 'json' | 'svg' = 'json'): string {
  return `/og/m/${encodeURIComponent(id)}-ink.${format}`;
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

/** Share the gallery's in-flight and validated models with static previews and the relay. */
export function fetchInkModel(id: string): Promise<InkModel | null> {
  const known = models.get(id);
  if (known) return Promise.resolve(known);
  const inFlight = modelPending.get(id);
  if (inFlight) return inFlight;
  if (typeof fetch === 'undefined') return Promise.resolve(null);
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

/** The drawing model when it has arrived. */
export function inkModelFor(id: string): InkModel | null {
  return models.get(id) ?? null;
}
