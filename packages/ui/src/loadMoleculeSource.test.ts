import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockFrame, createMockTrajectory } from '@atlas/core/test-utils';
import { StreamingLoader } from '@atlas/parsers/StreamingLoader';
import { clearStreamingFrameCoordinator } from './streamingFrameCoordinator';
import { ViewerLoadSupersededError } from './viewer/loadGuard';
import { getStoreState, resetStore } from './test-utils';
import { markOpenEntry, takeOpenEntry } from './analytics/openEntry';
import {
  importDumpFileStreaming,
  loadMoleculeSource,
  loadInlineMolecule,
  MAX_REMOTE_LEGACY_BYTES,
  readResponseBlobWithinLimit,
  sourceKind,
} from './loadMoleculeSource';

const seams = vi.hoisted(() => ({
  streaming: false,
  constructorArgs: [] as unknown[][],
  parseFile: vi.fn(),
  detectFileType: vi.fn(),
  transcodeDumpFile: vi.fn(),
}));

vi.mock('@atlas/parsers', () => ({
  parseFile: seams.parseFile,
  detectFileType: seams.detectFileType,
  transcodeDumpFile: seams.transcodeDumpFile,
}));
vi.mock('@atlas/parsers/StreamingLoader', () => ({
  isGlimbinUrl: () => seams.streaming,
  autoDetectLoader: async () => seams.streaming ? 'streaming' : 'legacy',
  StreamingLoader: class {
    constructor(...args: unknown[]) { seams.constructorArgs.push(args); }
    async fetchHeader() { return {}; }
    async fetchIndex() { return {}; }
    async fetchFrame() { return createMockFrame(); }
    releaseFrame() {}
    dispose() {}
    getMetadata() {
      return {
        totalFrames: 1,
        atomTypes: [1],
        globalBounds: { min: [0, 0, 0], max: [10, 10, 10] },
        fileSize: 100,
      };
    }
  },
}));

describe('loadMoleculeSource strict remote mode', () => {
  const fetchMock = vi.fn();

  afterEach(() => {
    clearStreamingFrameCoordinator();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    resetStore();
    seams.streaming = false;
    seams.constructorArgs.length = 0;
    seams.parseFile.mockReset();
    seams.parseFile.mockResolvedValue({ trajectory: createMockTrajectory(1, 1), thermo: null });
    seams.detectFileType.mockReset();
    seams.transcodeDumpFile.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('retains only small, direct featured responses for verification, never inline bytes', async () => {
    const path = '/datasets/omol25/featured/omol25_nv_1008.xyz';
    const xyz = '1\nexample\nC 0 0 0\n';
    const response = (body: string, redirected = false) => ({
      ok: true, status: 200, redirected, headers: new Headers(), blob: async () => new Blob([body]),
    });
    fetchMock.mockResolvedValueOnce(response(xyz));
    await loadMoleculeSource(path);
    expect(await getStoreState().file?.featuredOmolXyz?.text()).toBe(xyz);
    await loadInlineMolecule('omol25_nv_1008.xyz', xyz, path);
    expect(getStoreState().file?.featuredOmolXyz).toBeUndefined();
    for (const reply of [response(xyz, true), response(xyz.repeat(2048))]) {
      fetchMock.mockResolvedValueOnce(reply);
      await loadMoleculeSource(path);
      expect(getStoreState().file?.featuredOmolXyz).toBeUndefined();
    }
    fetchMock.mockResolvedValueOnce(response(xyz));
    await loadMoleculeSource('https://other.invalid' + path);
    expect(getStoreState().file?.featuredOmolXyz).toBeUndefined();
  });

  it('sets redirect:error on the real full-fetch seam', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      redirected: false,
      headers: new Headers(),
      blob: async () => new Blob(['1\nwater\nH 0 0 0\n']),
    });
    await loadMoleculeSource('https://lupi.live/gallery/water.xyz', { strictRemote: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://lupi.live/gallery/water.xyz',
      { redirect: 'error' },
    );
    expect(getStoreState().file).toBeTruthy();
  });

  it('drops the entry mark when the load fails, so the next load is not credited to it', async () => {
    markOpenEntry('home-surprise');
    fetchMock.mockResolvedValue({ ok: false, status: 502, redirected: false, headers: new Headers() });
    await expect(loadMoleculeSource('/v1/datasets/omol25/neutral-train/structures/7.xyz')).rejects.toThrow(/502/);
    expect(takeOpenEntry()).toBeNull();
  });

  it('rejects an oversized monolithic remote text file before buffering it', async () => {
    const blob = vi.fn();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      redirected: false,
      headers: new Headers({
        'content-length': String(MAX_REMOTE_LEGACY_BYTES + 1),
      }),
      blob,
    });

    await expect(loadMoleculeSource('https://lupi.live/gallery/oversized.dump', { strictRemote: true }))
      .rejects.toThrow(/64 MiB.*GLIMBIN/i);

    expect(blob).not.toHaveBeenCalled();
    expect(seams.parseFile).not.toHaveBeenCalled();
    expect(getStoreState().file).toBeNull();
  });

  it('cancels a chunked response as soon as its observed bytes cross the limit', async () => {
    let cancelled = false;
    const response = new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
      },
      cancel() {
        cancelled = true;
      },
    }));

    await expect(readResponseBlobWithinLimit(response, 4)).rejects.toThrow(/bounded streaming/i);
    expect(cancelled).toBe(true);
  });

  it('passes redirect:error into every StreamingLoader request seam', async () => {
    seams.streaming = true;
    await loadMoleculeSource('https://lupi.live/gallery/trajectory.glimbin', { strictRemote: true });
    expect(seams.constructorArgs).toHaveLength(1);
    expect(seams.constructorArgs[0][3]).toEqual({ redirect: 'error' });
  });

  it.each(['fetchHeader', 'fetchIndex'] as const)('stops a superseded stream after %s', async (phase) => {
    seams.streaming = true;
    const header = vi.spyOn(StreamingLoader.prototype, 'fetchHeader');
    const index = vi.spyOn(StreamingLoader.prototype, 'fetchIndex');
    const frame = vi.spyOn(StreamingLoader.prototype, 'fetchFrame');
    const dispose = vi.spyOn(StreamingLoader.prototype, 'dispose');
    const supersededBy = phase === 'fetchHeader' ? header : index;

    await expect(loadMoleculeSource('https://lupi.live/gallery/trajectory.glimbin', {
      strictRemote: true,
      isCurrent: () => supersededBy.mock.calls.length === 0,
    })).rejects.toThrow(ViewerLoadSupersededError);

    expect(header).toHaveBeenCalledOnce();
    expect(index).toHaveBeenCalledTimes(phase === 'fetchIndex' ? 1 : 0);
    expect(frame).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledOnce();
    expect(getStoreState().file).toBeNull();
    expect(getStoreState().error).toBeNull();
  });

  it('treats a redirect failure as terminal and makes no second request', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed: redirect mode is set to error'));
    await expect(loadMoleculeSource('https://lupi.live/gallery/redirect.xyz', { strictRemote: true }))
      .rejects.toThrow(/redirect/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getStoreState().file).toBeNull();
  });

  it('rejects an already-redirected response before parsing', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, redirected: true });
    await expect(loadMoleculeSource('https://lupi.live/gallery/redirected.xyz', { strictRemote: true }))
      .rejects.toThrow(/redirects are not allowed/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(seams.parseFile).not.toHaveBeenCalled();
  });

  it('applies catalog element semantics to every frame on a direct research URL load', async () => {
    const trajectory = createMockTrajectory(2, 4);
    for (const frame of trajectory.frames) {
      frame.typeSemantics = { kind: 'opaque', provenance: 'lammps-type-id' };
    }
    seams.parseFile.mockResolvedValue({ trajectory, thermo: null });
    fetchMock.mockResolvedValue(new Response('LAMMPS fixture', {
      status: 200,
      headers: { 'content-type': 'text/plain' },
    }));

    await loadMoleculeSource(
      '/v1/datasets/research/pyrophosphate-mg-hydrolysis-md/files/r_ppmg.lammpstrj',
    );

    expect(getStoreState().file?.trajectory.frames.map((frame) => frame?.typeSemantics)).toEqual([
      {
        kind: 'explicit-element-map',
        provenance: 'catalog-element-map',
        elementMap: { 1: 1, 2: 8, 3: 12, 4: 15 },
      },
      {
        kind: 'explicit-element-map',
        provenance: 'catalog-element-map',
        elementMap: { 1: 1, 2: 8, 3: 12, 4: 15 },
      },
    ]);
  });

  it('upgrades progressive frame identity only after the worker validates every ID', async () => {
    seams.detectFileType.mockReturnValue('dump');
    let headerIdentity: unknown;
    let completedIdentity: unknown;
    let mountedTypeSemantics: unknown;
    let mountedDistanceSemantics: unknown;
    seams.transcodeDumpFile.mockImplementation(async (
      _file: File,
      _opfs: unknown,
      callbacks: {
        onFrame0Header?: (header: unknown) => void;
        onFrame0Chunk?: (chunk: unknown) => void;
        onFrame0Complete?: (loaded: number, identity: unknown) => void;
      },
    ) => {
      callbacks.onFrame0Header?.({
        natoms: 2,
        timestep: 0,
        boxBounds: new Float64Array([0, 1, 0, 1, 0, 1]),
        columns: ['id', 'type', 'x', 'y', 'z'],
        identity: { kind: 'source-id', unique: false },
        typeSemantics: { kind: 'opaque', provenance: 'lammps-type-id' },
        distanceSemantics: { kind: 'unknown', provenance: 'lammps-dump' },
      });
      headerIdentity = getStoreState().file?.trajectory.frames[0]?.identity;
      mountedTypeSemantics = getStoreState().file?.trajectory.frames[0]?.typeSemantics;
      mountedDistanceSemantics = getStoreState().file?.trajectory.frames[0]?.distanceSemantics;
      callbacks.onFrame0Chunk?.({
        start: 0,
        count: 2,
        positions: new Float32Array([0, 0, 0, 1, 0, 0]),
        types: new Int32Array([1, 1]),
        ids: new Int32Array([10, 20]),
      });
      callbacks.onFrame0Complete?.(2, { kind: 'source-id', unique: true });
      completedIdentity = getStoreState().file?.trajectory.frames[0]?.identity;
      return { kind: 'single' };
    });

    const result = await importDumpFileStreaming(new File(['dump'], 'identity.dump'));

    expect(result).toEqual({ handled: true, persistedId: null });
    expect(headerIdentity).toEqual({ kind: 'source-id', unique: false });
    expect(completedIdentity).toEqual({ kind: 'source-id', unique: true });
    expect(mountedTypeSemantics).toEqual({ kind: 'opaque', provenance: 'lammps-type-id' });
    expect(mountedDistanceSemantics).toEqual({ kind: 'unknown', provenance: 'lammps-dump' });
    expect(getStoreState().file?.trajectory.frames[0]?.identity)
      .toEqual({ kind: 'source-id', unique: true });
  });
});

describe('sourceKind', () => {
  it('counts OMol25 edge rows and featured copies as omol25', () => {
    expect(sourceKind('/v1/datasets/omol25/neutral-train/structures/123.xyz')).toBe('omol25');
    expect(sourceKind('https://lupi.live/v1/datasets/omol25/neutral-validation/structures/0.xyz')).toBe('omol25');
    expect(sourceKind('/datasets/omol25/featured/omol25_nv_23477.xyz')).toBe('omol25');
  });

  it('keeps the other classes', () => {
    expect(sourceKind('inline-firestore')).toBe('inline');
    expect(sourceKind('https://assets.lupi.live/x.glimbin')).toBe('streaming');
    expect(sourceKind('https://example.com/water.xyz')).toBe('remote');
    expect(sourceKind('/gallery/curated/water.xyz')).toBe('other');
    expect(sourceKind('/v1/datasets/omol25/no-such-split/structures/1.xyz')).toBe('other');
  });
});
