import type { FilterShellShape } from './store';

// Storage shape under `lupi:settings:v1` (the version lives in the key):
//   { "persist": boolean, "delta": Record<string, unknown> }
// `delta` uses the exact short-key vocabulary of the shareable-URL `?s=`
// parameter (buildStateDelta / applyStateDelta), so on-device persistence and
// share links can never drift apart. Off deletes this record. A separate
// flag survives resets and old tabs writing the original key.
export const SETTINGS_STORAGE_KEY = 'lupi:settings:v1';
export const SETTINGS_OFF_KEY = 'lupi:settings:off:v1';

export function readSettingsStorage(): { persist: boolean; delta: Record<string, unknown> } | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    if (window.localStorage.getItem(SETTINGS_OFF_KEY) === '1') return { persist: false, delta: {} };
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as { persist?: unknown; delta?: unknown };
    return {
      persist: record.persist !== false,
      delta: record.delta && typeof record.delta === 'object' && !Array.isArray(record.delta)
        ? record.delta as Record<string, unknown>
        : {},
    };
  } catch {
    return null; // blocked storage or corrupt JSON — start from defaults
  }
}

export function sanitizeNumberRange(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return fallback;
  return value;
}

/** Prevent attacker-controlled URL coordinates from entering camera math. */
const URL_STATE_COORDINATE_CEILING = 1_000_000;
function sanitizeVec3(value: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) return fallback;
  if (!value.every(component => typeof component === 'number'
    && Number.isFinite(component)
    && Math.abs(component) <= URL_STATE_COORDINATE_CEILING)) return fallback;
  return [value[0], value[1], value[2]];
}

export function cameraPreferences(s: Record<string, unknown>) {
  return {
    cameraPosition: sanitizeVec3(s.cp3, [0, 0, 50]),
    cameraTarget: sanitizeVec3(s.ct, [0, 0, 0]),
    cameraFov: sanitizeNumberRange(s.fov, 50, 1, 179),
  };
}

export function sanitizeFilterShellShape(value: unknown): FilterShellShape {
  if (value === 'sphere' || value === 'cube' || value === 'off') return value;
  return value === 'box' ? 'cube' : 'off';
}

/** Changes to the bond recipe or rendering mode require the full viewer. */
export function directSettings() {
  const settings = readSettingsStorage();
  const delta = settings?.persist ? settings.delta : {};
  if (sanitizeFilterShellShape(delta.fss) !== 'off') return null;
  return delta.ink || delta.eco || delta.bt || delta.bc || delta.brp ? null : delta;
}
