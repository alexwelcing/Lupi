/**
 * Settings persistence tests. This jsdom environment does NOT provide
 * window.localStorage (see the pre-existing analytics.test.ts failure), so each
 * test installs a fresh in-memory stub and removes it afterwards.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  SETTINGS_STORAGE_KEY,
  buildStateDelta,
  initSettingsPersistence,
  rehydrateSettingsFromStorage,
  useStore,
} from './store';
import { createMockTrajectory } from '@atlas/core/test-utils';
import { PAPER_PLATE_PRESET_ID } from './backgroundPresets';
import { directSettings } from './settingsStorage';
import { getStoreState } from './test-utils';

const OFF = 'lupi:settings:off:v1';

function installLocalStorageStub() {
  const data = new Map<string, string>();
  const stub: Storage = {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    key: (i: number) => Array.from(data.keys())[i] ?? null,
    removeItem: (k: string) => { data.delete(k); },
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
  };
  Object.defineProperty(window, 'localStorage', { value: stub, configurable: true, writable: true });
}

function readStoredRecord(): { persist: boolean; delta: Record<string, unknown> } | null {
  const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
}

function sampleFile(identified = true) {
  const trajectory = createMockTrajectory();
  const frame = trajectory.frames[0]!;
  if (identified) {
    frame.typeSemantics = { kind: 'atomic-number', provenance: 'source-element-symbol' };
    frame.distanceSemantics = { kind: 'angstrom', provenance: 'format-convention' };
  }
  return { name: 'sample', size: 128, trajectory, thermo: null };
}

function remember(delta: Record<string, unknown>, persist = true) {
  window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ persist, delta }));
}

describe('Store — settings persistence', () => {
  let stopPersistence: (() => void) | null = null;

  beforeEach(() => {
    useStore.setState(useStore.getInitialState());
    installLocalStorageStub();
    // A new stub also needs a fresh last-written payload cache.
    getStoreState().resetSettings();
  });

  afterEach(() => {
    stopPersistence?.();
    stopPersistence = null;
    vi.restoreAllMocks();
    vi.useRealTimers();
    // jsdom here has no localStorage of its own — remove the stub entirely.
    delete (window as { localStorage?: Storage }).localStorage;
  });

  it('rehydrates whitelisted fields from a seeded storage record', () => {
    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ persist: true, delta: { spd: 2, bonds: 1, pp: 'cinematic' } }),
    );

    expect(rehydrateSettingsFromStorage()).toBe(true);
    expect(getStoreState().playbackSpeed).toBe(2);
    expect(getStoreState().showBonds).toBe(true);
    expect(getStoreState().postprocessPreset).toBe('cinematic');
  });

  it.each(['viewer first', 'file first'])('opens with file defaults and keeps device preferences (%s)', order => {
    remember({ cs: 'uniform', cm: 'uniform', uac: '#ae46a9', spd: 2, f: 9, ink: 'hatch' });
    if (order === 'viewer first') stopPersistence = initSettingsPersistence();
    getStoreState().setFile(sampleFile());
    if (order === 'file first') stopPersistence = initSettingsPersistence();

    expect(getStoreState()).toMatchObject({
      frame: 0, colorScheme: 'element', atomColorSource: 'element', showBonds: true,
      uniformAtomColor: '#ae46a9', playbackSpeed: 2, inkStyle: 'hatch', backgroundPreset: PAPER_PLATE_PRESET_ID,
    });
  });

  it.each(['sphere', 'cube', 'box'])('routes a remembered %s atmosphere to the full viewer', fss => {
    remember({ fss });
    expect(directSettings()).toBeNull();
  });

  it('keeps ordinary camera settings on the quick path and ignores opted-out atmospheres', () => {
    const camera = { cp3: [0, 0, 6], fsp: 'prism', fso: 0.38 };
    for (const fss of [undefined, 'off', 'invalid']) {
      remember({ ...camera, fss });
      expect(directSettings()).toMatchObject(camera);
    }
    remember({ fss: 'sphere' }, false);
    expect(directSettings()).toEqual({});
    remember({ fss: 'sphere' });
    window.localStorage.setItem(OFF, '1');
    expect(directSettings()).toEqual({});
    getStoreState().setFile(sampleFile(), { rememberAtmosphere: true });
    stopPersistence = initSettingsPersistence();
    expect(getStoreState()).toMatchObject({ persistSettings: false, filterShellShape: 'off' });
  });

  it.each(['viewer first', 'file first'])('keeps the saved atmosphere through the opening look (%s)', order => {
    vi.useFakeTimers();
    const atmosphere = { fss: 'sphere', fsp: 'cryo', fso: 0.52, fsr: 1.4 };
    remember(atmosphere);
    if (order === 'viewer first') stopPersistence = initSettingsPersistence();
    getStoreState().setFile(sampleFile(), { rememberAtmosphere: true });
    if (order === 'file first') stopPersistence = initSettingsPersistence();

    expect(getStoreState()).toMatchObject({
      filterShellShape: 'sphere', filterShellPreset: 'cryo', filterShellOpacity: 0.52, filterShellRadius: 1.4,
    });
    getStoreState().setPlaybackSpeed(2);
    vi.advanceTimersByTime(250);
    expect(readStoredRecord()?.delta).toMatchObject(atmosphere);
    getStoreState().decodeFromURL(btoa(JSON.stringify({ fss: 'box' })));
    expect(getStoreState().filterShellShape).toBe('cube');
    getStoreState().setFilterShellShape('off');
    getStoreState().setFile(sampleFile(), { rememberAtmosphere: true });
    vi.advanceTimersByTime(250);
    expect(readStoredRecord()?.delta).not.toHaveProperty('fss');
    expect(directSettings()).not.toBeNull();
  });

  it('does not add a device atmosphere to the source of a shared view', () => {
    remember({ fss: 'cube', fsp: 'graphite' });
    stopPersistence = initSettingsPersistence();
    expect(getStoreState().filterShellShape).toBe('cube');
    getStoreState().setFile({ ...sampleFile(), sourceUrl: 'lupi-view://sample.xyz' });
    expect(getStoreState().filterShellShape).toBe('off');
  });

  it('respects a source that starts without guides and does not revive an old property', () => {
    remember({ cs: 'property', cp: 'previous-scalar', bonds: 1 });
    getStoreState().setFile(sampleFile(), { initialShowBonds: false });
    stopPersistence = initSettingsPersistence();
    expect(getStoreState()).toMatchObject({ colorScheme: 'element', colorProperty: null, showBonds: false });
  });

  it('preserves an explicit shared look and later edits through delayed viewer startup', () => {
    vi.useFakeTimers();
    remember({ uac: '#ae46a9', spd: 2 });
    getStoreState().setFile(sampleFile());
    getStoreState().decodeFromURL(btoa(JSON.stringify({ cs: 'uniform', cm: 'uniform', uac: '#e1d7be' })));
    getStoreState().setPlaybackSpeed(4);
    stopPersistence = initSettingsPersistence();
    expect(getStoreState()).toMatchObject({ colorScheme: 'uniform', uniformAtomColor: '#e1d7be', playbackSpeed: 4 });
    getStoreState().setUniformAtomColor('#75c8b0');
    vi.advanceTimersByTime(250);
    expect(readStoredRecord()?.delta).toMatchObject({ uac: '#75c8b0', spd: 4 });
  });

  it('reads once across files before startup without starting a writer or listener', () => {
    vi.useFakeTimers();
    remember({ uac: '#ae46a9', spd: 2 });
    const storage = window.localStorage;
    const read = vi.spyOn(storage, 'getItem');
    const write = vi.spyOn(storage, 'setItem');
    const remove = vi.spyOn(storage, 'removeItem');
    const listen = vi.spyOn(window, 'addEventListener');
    getStoreState().setFile(null);
    expect(read).not.toHaveBeenCalled();
    getStoreState().setFile(sampleFile());
    expect(getStoreState().playbackSpeed).toBe(2);
    getStoreState().setUniformAtomColor('#75c8b0');
    getStoreState().clearFile();
    getStoreState().setFile(sampleFile(false));
    vi.advanceTimersByTime(3000);
    expect(read.mock.calls.filter(([key]) => key === SETTINGS_STORAGE_KEY)).toHaveLength(1);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(listen.mock.calls.some(([type]) => type === 'storage')).toBe(false);
    stopPersistence = initSettingsPersistence();
    expect(getStoreState()).toMatchObject({
      colorScheme: 'colorway', atomColorSource: 'colormap', uniformAtomColor: '#75c8b0', showBonds: false,
    });
  });

  it.each(['empty', 'blocked'])('keeps a newer edit if settings were %s at first file', condition => {
    const storage = window.localStorage;
    if (condition === 'blocked') {
      Object.defineProperty(window, 'localStorage', {
        configurable: true, get() { throw new DOMException('Blocked', 'SecurityError'); },
      });
    }
    getStoreState().setFile(sampleFile());
    getStoreState().setPlaybackSpeed(4);
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
    remember({ spd: 8, f: 9 });
    stopPersistence = initSettingsPersistence();
    expect(getStoreState()).toMatchObject({ playbackSpeed: 4, frame: 0 });
  });

  it('defers legacy opt-out cleanup until the viewer starts', () => {
    remember({ spd: 8 }, false);
    getStoreState().setFile(sampleFile());
    expect(getStoreState()).toMatchObject({ persistSettings: false, playbackSpeed: 1 });
    expect(readStoredRecord()?.persist).toBe(false);
    expect(window.localStorage.getItem(OFF)).toBeNull();
    stopPersistence = initSettingsPersistence();
    expect(readStoredRecord()).toBeNull();
    expect(window.localStorage.getItem(OFF)).toBe('1');
  });

  it('honors another tab opting out between the first file and viewer startup', () => {
    vi.useFakeTimers();
    remember({ spd: 2 });
    getStoreState().setFile(sampleFile());
    window.localStorage.setItem(OFF, '1');
    stopPersistence = initSettingsPersistence();
    expect(getStoreState()).toMatchObject({ persistSettings: false, playbackSpeed: 2 });
    getStoreState().setPlaybackSpeed(4);
    vi.advanceTimersByTime(500);
    expect(readStoredRecord()).toBeNull();
  });

  it('does not turn this tab back on when another tab re-enables before startup', () => {
    vi.useFakeTimers();
    window.localStorage.setItem(OFF, '1');
    getStoreState().setFile(sampleFile());
    window.localStorage.removeItem(OFF);
    remember({ spd: 8 });
    stopPersistence = initSettingsPersistence();
    expect(getStoreState()).toMatchObject({ persistSettings: false, playbackSpeed: 1 });
    getStoreState().setPlaybackSpeed(4);
    vi.advanceTimersByTime(500);
    expect(readStoredRecord()?.delta.spd).toBe(8);
  });

  it('writes the delta to storage when a whitelisted field changes (debounced)', () => {
    vi.useFakeTimers();
    stopPersistence = initSettingsPersistence();

    getStoreState().setPlaybackSpeed(4);
    vi.advanceTimersByTime(300);

    const stored = readStoredRecord();
    expect(stored).not.toBeNull();
    expect(stored!.persist).toBe(true);
    expect(stored!.delta.spd).toBe(4);
  });

  it('keeps persistSettings itself out of the delta keys', () => {
    getStoreState().setPlaybackSpeed(4);
    const delta = buildStateDelta(getStoreState());
    expect(delta).not.toHaveProperty('persistSettings');
    expect(delta).not.toHaveProperty('persist');
  });

  it('writes nothing when persistSettings is off, and removes the key', () => {
    vi.useFakeTimers();
    stopPersistence = initSettingsPersistence();
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ persist: true, delta: {} }));

    getStoreState().setPersistSettings(false);
    expect(getStoreState().persistSettings).toBe(false);
    expect(window.localStorage.getItem(SETTINGS_STORAGE_KEY)).toBeNull();

    getStoreState().setPlaybackSpeed(8);
    vi.advanceTimersByTime(300);
    expect(window.localStorage.getItem(SETTINGS_STORAGE_KEY)).toBeNull();
  });

  it('resetSettings restores DEFAULTS and clears the storage key', () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ persist: true, delta: { spd: 4 } }));
    getStoreState().setPlaybackSpeed(4);
    getStoreState().setPostprocessPreset('cinematic');
    getStoreState().toggleBonds();

    getStoreState().resetSettings();

    expect(getStoreState().playbackSpeed).toBe(1.0);
    expect(getStoreState().postprocessPreset).toBe('studio');
    expect(getStoreState().showBonds).toBe(false);
    expect(window.localStorage.getItem(SETTINGS_STORAGE_KEY)).toBeNull();
    // The persistence toggle itself is not part of the reset whitelist.
    expect(getStoreState().persistSettings).toBe(true);
  });

  it('ignores corrupt stored JSON', () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, 'not-json{{{');

    expect(rehydrateSettingsFromStorage()).toBe(false);
    expect(getStoreState().playbackSpeed).toBe(1.0);
    expect(getStoreState().postprocessPreset).toBe('studio');
  });

  it('respects an opted-out stored record', () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ persist: false, delta: { spd: 4 } }));
    expect(rehydrateSettingsFromStorage()).toBe(false);
    expect(getStoreState().playbackSpeed).toBe(1.0);
    expect(getStoreState().persistSettings).toBe(false);
    expect(readStoredRecord()).toBeNull();
  });

  it('keeps only the opt-out across a fresh start and resets, until explicit re-enable', () => {
    vi.useFakeTimers();
    const storage = window.localStorage;
    stopPersistence = initSettingsPersistence();
    getStoreState().setUniformAtomColor('#ae46a9');
    vi.advanceTimersByTime(300);
    expect(readStoredRecord()?.delta.uac).toBe('#ae46a9');
    getStoreState().setPersistSettings(false);
    expect(storage.length).toBe(1);
    expect(storage.getItem(OFF)).toBe('1');
    stopPersistence();
    useStore.setState(useStore.getInitialState());
    stopPersistence = initSettingsPersistence();
    expect(getStoreState()).toMatchObject({ persistSettings: false, uniformAtomColor: '#1edce0' });
    getStoreState().resetSettings();
    getStoreState().reset();
    getStoreState().setUniformAtomColor('#75c8b0');
    vi.advanceTimersByTime(300);
    expect(getStoreState().persistSettings).toBe(false);
    expect(storage.getItem(OFF)).toBe('1');
    expect(readStoredRecord()).toBeNull();
    getStoreState().setPersistSettings(true);
    expect(storage.getItem(OFF)).toBeNull();
    expect(readStoredRecord()?.delta.uac).toBe('#75c8b0');
  });

  it('ignores stale values alongside the marker and starts on after site data is cleared', () => {
    const storage = window.localStorage;
    storage.setItem(OFF, '1');
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ persist: true, delta: { spd: 4 } }));
    stopPersistence = initSettingsPersistence();
    expect(getStoreState()).toMatchObject({ persistSettings: false, playbackSpeed: 1 });
    expect(readStoredRecord()).toBeNull();
    stopPersistence();
    storage.clear();
    useStore.setState(useStore.getInitialState());
    stopPersistence = initSettingsPersistence();
    expect(getStoreState().persistSettings).toBe(true);
  });

  it('honors a second tab even if the pending timer beats its storage event', () => {
    vi.useFakeTimers();
    stopPersistence = initSettingsPersistence();
    getStoreState().setPlaybackSpeed(4);
    vi.advanceTimersByTime(249);
    window.localStorage.setItem(OFF, '1');
    vi.advanceTimersByTime(1);
    expect(readStoredRecord()).toBeNull();
    expect(getStoreState().persistSettings).toBe(false);
  });

  it('re-enables with the same settings after deleting the previous snapshot', () => {
    stopPersistence = initSettingsPersistence();
    getStoreState().setPlaybackSpeed(4);
    getStoreState().setPersistSettings(true);
    getStoreState().setPersistSettings(false);
    getStoreState().setPersistSettings(true);
    expect(readStoredRecord()?.delta.spd).toBe(4);
  });

  it('clears the storage warning after a successful retry and stops retrying', () => {
    vi.useFakeTimers();
    stopPersistence = initSettingsPersistence();
    const write = vi.spyOn(window.localStorage, 'setItem').mockImplementationOnce(() => {
      throw new Error('transient failure');
    });
    getStoreState().setPlaybackSpeed(4);
    vi.advanceTimersByTime(250);
    expect(getStoreState().settingsStorageFailed).toBe(true);
    expect(readStoredRecord()).toBeNull();
    vi.advanceTimersByTime(250);
    expect(readStoredRecord()?.delta.spd).toBe(4);
    expect(getStoreState().settingsStorageFailed).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('still removes the snapshot if saving the marker fails', () => {
    const storage = window.localStorage;
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ persist: true, delta: { spd: 4 } }));
    stopPersistence = initSettingsPersistence();
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    getStoreState().setPersistSettings(false);
    expect(readStoredRecord()).toBeNull();
    expect(getStoreState()).toMatchObject({ persistSettings: false, settingsStorageFailed: true });
  });
});
