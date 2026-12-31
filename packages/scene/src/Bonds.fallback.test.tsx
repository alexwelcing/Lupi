import React from 'react';
import ReactThreeTestRenderer from '@react-three/test-renderer/webgpu';
import type { BondReadback } from '@atlas/renderer';
import type { Frame } from '@atlas/core/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fallbackMocks = vi.hoisted(() => ({
  gpuReady: false,
  gpuUnsupported: false,
  gpuCompute: vi.fn(async (): Promise<BondReadback | null> => null),
  workerPostMessage: vi.fn(),
  failWorker: null as ((kind?: string) => void) | null,
  workerTerminate: vi.fn(),
  deliverWorkerMessage: null as ((data: unknown) => void) | null,
}));

vi.mock('./useBondGpuPipeline', () => ({
  useBondGpuPipeline: () => ({
    ready: fallbackMocks.gpuReady,
    unsupported: fallbackMocks.gpuUnsupported,
    compute: fallbackMocks.gpuCompute,
  }),
}));

vi.mock('./bondWorker.ts?worker', () => ({
  default: class MockBondWorker extends EventTarget {
    onmessage: ((event: MessageEvent) => void) | null = null;

    constructor() {
      super();
      fallbackMocks.failWorker = (kind = 'error') => this.dispatchEvent(new Event(kind));
      fallbackMocks.deliverWorkerMessage = (data) =>
        this.onmessage?.({ data } as MessageEvent);
    }

    postMessage(message: unknown, transfer: Transferable[]) {
      fallbackMocks.workerPostMessage(message, transfer);
    }

    terminate() {
      fallbackMocks.workerTerminate();
    }
  },
}));

import * as THREE from 'three';
import type { MeshBasicNodeMaterial } from 'three/webgpu';
import { Bonds, LUPI_ARTIFACT_BONDS_LAYER } from './Bonds';
import { LUPI_APPLIED_ARTIFACT_SPEC_ID_KEY, LUPI_ARTIFACT_LAYER_KEY } from './AtomsOptimized';
import { detectBondsCpu } from './bondDetectCpu';
import { artifactDistanceBondSnapshot, sameArtifactBondPairs } from './artifactDistanceBonds';
import { BOND_ATTR, BOND_COLOR_STRIDE } from './tsl/bondImpostorMaterial';
import { getLupiUniforms } from './tsl/lupiUniforms';

function inferableFrame(): Frame {
  return {
    timestep: 0,
    natoms: 2,
    boxBounds: new Float64Array([0, 4, 0, 4, 0, 4]),
    boxTilt: new Float64Array([0, 0, 0]),
    triclinic: false,
    columns: ['id', 'type', 'x', 'y', 'z'],
    identity: { kind: 'source-id', unique: true },
    ids: new Int32Array([1, 2]),
    types: new Int32Array([6, 8]),
    typeSemantics: {
      kind: 'atomic-number',
      provenance: 'source-element-symbol',
    },
    distanceSemantics: { kind: 'angstrom', provenance: 'source-declared' },
    positions: new Float32Array([0, 0, 0, 1.2, 0, 0]),
    bonds: new Int32Array(),
    properties: new Map(),
  };
}

describe('bond inference backend fallback', () => {
  beforeEach(() => {
    fallbackMocks.gpuReady = false;
    fallbackMocks.gpuUnsupported = false;
    fallbackMocks.gpuCompute.mockReset();
    fallbackMocks.workerPostMessage.mockClear();
    fallbackMocks.workerTerminate.mockClear();
    fallbackMocks.deliverWorkerMessage = null;
  });

  it('commits exact current source pair buffers for the artifact, never inferred pairs', async () => {
    const frame = { ...inferableFrame(), bonds: new Int32Array([1, 0]) };
    const props = { frame, recipe: 'source' as const, artifactSpecId: 'source-a', useGpu: true };
    const renderer = await ReactThreeTestRenderer.create(React.createElement(Bonds, props));
    try {
      const mesh = renderer.scene.children[0].instance as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
      expect(mesh.userData[LUPI_ARTIFACT_LAYER_KEY]).toBe(LUPI_ARTIFACT_BONDS_LAYER);
      expect(mesh.material.userData[LUPI_APPLIED_ARTIFACT_SPEC_ID_KEY]).toBe('source-a');
      expect(mesh.geometry.instanceCount).toBe(1);
      expect(Array.from(mesh.geometry.attributes[BOND_ATTR.pair].array).slice(0, 2)).toEqual([1, 0]);
      expect(Array.from(mesh.geometry.attributes[BOND_ATTR.start].array).slice(0, 3)).toEqual([Math.fround(1.2), 0, 0]);
      expect(fallbackMocks.workerPostMessage).not.toHaveBeenCalled();
      expect(fallbackMocks.gpuCompute).not.toHaveBeenCalled();
      await renderer.update(React.createElement(Bonds, { ...props, artifactSpecId: 'source-b', hiddenAtomTypes: new Set([8]) }));
      expect(mesh.geometry.instanceCount).toBe(0);
      expect(mesh.material.userData[LUPI_APPLIED_ARTIFACT_SPEC_ID_KEY]).toBe('source-b');
    } finally { await renderer.unmount(); }
  });

  it.each([false, true])('draws and reports complete single-frame distance pairs immediately (GPU %s)', async (useGpu) => {
    const frame = { ...inferableFrame(), periodic: false };
    frame.positions[3] = 1.65;
    const onBondsUpdate = vi.fn();
    const props = {
      frame, singleFrame: true, useGpu, inferenceAllowed: true, onBondsUpdate,
      recipe: 'lupi-bonds.distance.v1' as const, tolerance: 0.45,
    };
    const renderer = await ReactThreeTestRenderer.create(React.createElement(Bonds, props));
    const expectPairs = (pairs: number[], hidden = '') => {
      const mesh = renderer.scene.children[0].instance as THREE.Mesh<THREE.InstancedBufferGeometry>;
      expect(mesh.geometry.instanceCount).toBe(pairs.length / 2);
      expect(Array.from(mesh.geometry.attributes[BOND_ATTR.pair].array).slice(0, pairs.length)).toEqual(pairs);
      const report = onBondsUpdate.mock.calls.at(-1)?.[0];
      expect(report).toMatchObject({ source: 'cpu', count: pairs.length / 2, detail: {
        recipe: props.recipe, distance: { hidden, pairs: new Int32Array(pairs) },
      } });
      expect(report.detail.coverage).toBeUndefined();
    };
    try {
      expectPairs([0, 1]);
      await renderer.update(React.createElement(Bonds, { ...props, hiddenAtomTypes: new Set([8]) }));
      expectPairs([], '8');
      await renderer.update(React.createElement(Bonds, { ...props, tolerance: 0.05 }));
      expectPairs([]);
      await renderer.update(React.createElement(Bonds, { ...props, frame: { ...inferableFrame(), periodic: false }, tolerance: 0.05 }));
      expectPairs([0, 1]);
      expect(fallbackMocks.deliverWorkerMessage).toBeNull();
      expect(fallbackMocks.workerPostMessage).not.toHaveBeenCalled();
      expect(fallbackMocks.gpuCompute).not.toHaveBeenCalled();
    } finally { await renderer.unmount(); }
  });

  it('keeps 128 atoms synchronous and resizes for the settled worker result at 129', async () => {
    const makeFrame = (natoms: number): Frame => {
      const positions = new Float32Array(natoms * 3);
      // Only the first pair is within range in the sparse worker case.
      for (let i = 0; i < natoms; i++) {
        positions[3 * i] = natoms > 128 && i >= 2 ? 4 * i : Math.floor(i / 2) * 4 + (i % 2) * 1.2;
      }
      return {
        ...inferableFrame(), periodic: false, natoms, positions,
        ids: Int32Array.from({ length: natoms }, (_, i) => i + 1), types: new Int32Array(natoms).fill(6),
      };
    };
    const onBondsUpdate = vi.fn();
    const render = (natoms: number, hiddenAtomTypes?: Set<number>) => React.createElement(Bonds, {
      frame: makeFrame(natoms), singleFrame: true, useGpu: false, inferenceAllowed: true, hiddenAtomTypes,
      recipe: 'lupi-bonds.distance.v1', onBondsUpdate,
    });
    const renderer = await ReactThreeTestRenderer.create(render(128));
    try {
      const report = onBondsUpdate.mock.calls.at(-1)?.[0];
      expect(report).toMatchObject({ source: 'cpu', count: 64 });
      expect(sameArtifactBondPairs(report.detail.distance.pairs, Int32Array.from({ length: 128 }, (_, i) => i), 128)).toBe(true);
      expect(fallbackMocks.deliverWorkerMessage).toBeNull();
      const mesh = renderer.scene.children[0].instance as THREE.Mesh<THREE.InstancedBufferGeometry>;
      const large = mesh.geometry;
      expect(large.instanceCount).toBe(64);
      const dispose = vi.spyOn(large, 'dispose');
      await renderer.update(render(128, new Set([6])));
      expect(mesh.geometry.instanceCount).toBe(0);
      expect(mesh.geometry).toBe(large);
      await renderer.update(render(129));
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledTimes(1));
      expect(mesh.geometry).toBe(large);
      const { requestId } = fallbackMocks.workerPostMessage.mock.calls[0][0] as { requestId: number };
      await ReactThreeTestRenderer.act(async () => {
        fallbackMocks.deliverWorkerMessage?.({
          requestId, bondPairs: Int32Array.of(0, 1), distances: Float32Array.of(1.2),
        });
      });
      expect(mesh.geometry.instanceCount).toBe(1);
      expect(dispose).toHaveBeenCalled();
      expect(mesh.geometry.attributes[BOND_ATTR.end].count).toBeLessThanOrEqual(16);
      expect(mesh.geometry.attributes[BOND_ATTR.pair].array.slice(0, 2)).toEqual(Float32Array.of(0, 1));

      await renderer.update(render(128));
      expect(mesh.geometry.instanceCount).toBe(64);
      const retire = vi.spyOn(mesh.geometry, 'dispose');
      await renderer.update(render(2));
      expect(retire).toHaveBeenCalled();
      expect(mesh.geometry.instanceCount).toBe(1);
      expect(mesh.geometry.attributes[BOND_ATTR.end].count).toBeLessThanOrEqual(16);
    } finally { await renderer.unmount(); }
  });

  it('commits the complete bounded distance snapshot while the live worker is pending', async () => {
    const frame = { ...inferableFrame(), periodic: false };
    const snapshot = artifactDistanceBondSnapshot(frame, 0.45);
    expect(snapshot?.pairs).toEqual(new Int32Array([0, 1]));
    expect(sameArtifactBondPairs(snapshot!.pairs, new Int32Array([1, 0]), 2)).toBe(true);
    expect(sameArtifactBondPairs(snapshot!.pairs, new Int32Array([0, 0]), 2)).toBe(false);
    const props = { frame, recipe: 'lupi-bonds.distance.v1' as const, artifactSpecId: 'distance-a', useGpu: false };
    const renderer = await ReactThreeTestRenderer.create(React.createElement(Bonds, props));
    try {
      const mesh = renderer.scene.children[0].instance as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
      expect(mesh.geometry.instanceCount).toBe(1);
      expect(mesh.material.userData[LUPI_APPLIED_ARTIFACT_SPEC_ID_KEY]).toBe('distance-a');
      expect(Array.from(mesh.geometry.attributes[BOND_ATTR.pair].array).slice(0, 2)).toEqual([0, 1]);
      await renderer.update(React.createElement(Bonds, { ...props, artifactSpecId: 'distance-b', hiddenAtomTypes: new Set([8]) }));
      expect(mesh.geometry.instanceCount).toBe(0);
      expect(mesh.material.userData[LUPI_APPLIED_ARTIFACT_SPEC_ID_KEY]).toBe('distance-b');
      await renderer.update(React.createElement(Bonds, { ...props, artifactSpecId: undefined }));
      expect(mesh.material.userData[LUPI_APPLIED_ARTIFACT_SPEC_ID_KEY]).toBeNull();
    } finally { await renderer.unmount(); }
  });

  it.each([[2000, 1], [2001, 1], [1120, 5000], [1122, 5001]])(
    'retains the complete drawn pairs for export at %i atoms and %i links without copying',
    async (natoms, count) => {
      const onBondsUpdate = vi.fn();
      const pairs = new Int32Array(count * 2);
      for (let i = 0, k = 0; k < count; i++) {
        for (let j = i + 1; j < natoms && k < count; j++, k++) {
          pairs[2 * k] = i;
          pairs[2 * k + 1] = j;
        }
      }
      const distances = new Float32Array(count).fill(1.25);
      fallbackMocks.gpuCompute.mockResolvedValueOnce({ pairs, count, distances });
      const renderer = await ReactThreeTestRenderer.create(React.createElement(Bonds, {
        frame: { ...inferableFrame(), natoms, positions: new Float32Array(natoms * 3), types: new Int32Array(natoms).fill(6) },
        useGpu: true, inferenceAllowed: true, onBondsUpdate, recipe: 'lupi-bonds.distance.v1',
      }));
      try {
        await vi.waitFor(() => expect(onBondsUpdate.mock.calls.at(-1)?.[0].count).toBe(count));
        const { distance } = onBondsUpdate.mock.calls.at(-1)?.[0].detail;
        expect(distance.pairs).toBe(pairs);
        if (natoms > 2000) expect(distance.distances).toBeUndefined();
        else expect(distance.distances).toHaveLength(Math.min(count, 5000));
      } finally { await renderer.unmount(); }
    },
  );

  it.each([false, true])('commits a complete empty distance layer for one atom (GPU %s)', async (useGpu) => {
    const onBondsUpdate = vi.fn();
    const renderer = await ReactThreeTestRenderer.create(React.createElement(Bonds, {
      frame: { ...inferableFrame(), natoms: 1, types: new Int32Array([6]), positions: new Float32Array(3) },
      frameIndex: 4, useGpu, inferenceAllowed: true, onBondsUpdate, recipe: 'lupi-bonds.distance.v1',
    }));
    try {
      const report = onBondsUpdate.mock.calls.at(-1)?.[0];
      expect(report).toMatchObject({ count: 0, source: 'none', detail: {
        recipe: 'lupi-bonds.distance.v1', distance: { frame: 4, hidden: '', pairs: new Int32Array(), distances: new Float32Array() },
      } });
      expect(report.detail.coverage).toBeUndefined();
      expect(fallbackMocks.workerPostMessage).not.toHaveBeenCalled();
      expect(fallbackMocks.gpuCompute).not.toHaveBeenCalled();
    } finally { await renderer.unmount(); }
  });

  it('retires a broken worker on messageerror without looping or accepting its late reply', async () => {
    const frame = inferableFrame();
    const onBondsUpdate = vi.fn();
    const render = () => React.createElement(Bonds, {
      frame, useGpu: false, inferenceAllowed: true, onBondsUpdate, recipe: 'lupi-bonds.distance.v1',
    });
    const renderer = await ReactThreeTestRenderer.create(render());
    try {
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledOnce());
      const { requestId } = fallbackMocks.workerPostMessage.mock.calls[0][0];
      fallbackMocks.failWorker?.('messageerror');
      await vi.waitFor(() => expect(onBondsUpdate.mock.calls.at(-1)?.[0].detail?.coverage).toMatchObject({
        status: 'unavailable', reason: 'worker',
      }));
      fallbackMocks.failWorker?.('messageerror');
      fallbackMocks.deliverWorkerMessage?.({ requestId, count: 0, bondPairs: new Int32Array(), distances: new Float32Array() });
      await renderer.update(render());
      expect(onBondsUpdate.mock.calls.at(-1)?.[0].detail.coverage.status).toBe('unavailable');
      expect(fallbackMocks.workerTerminate).toHaveBeenCalledOnce();
      expect(fallbackMocks.workerPostMessage).toHaveBeenCalledOnce();
    } finally { await renderer.unmount(); }
  });

  it('rechecks a 0.03 Å crossing, including a change from complete to partial and back', async () => {
    const sourceKey = {};
    const onBondsUpdate = vi.fn();
    const render = (end: number) => {
      const positions = new Float32Array(27 * 3);
      for (let i = 0; i < 25; i++) positions[i * 3 + 1] = i / 2000;
      positions[75] = end;
      positions[78] = 10;
      const frame = { ...inferableFrame(), natoms: 27, types: new Int32Array(27).fill(6), positions };
      return React.createElement(Bonds, { frame, sourceKey, onBondsUpdate, recipe: 'lupi-bonds.distance.v1',
        maxBondLength: 2.47, inferenceAllowed: true });
    };
    const renderer = await ReactThreeTestRenderer.create(render(1.985));
    const check = async (index: number, count: number, partial: boolean) => {
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledTimes(index + 1));
      const request = fallbackMocks.workerPostMessage.mock.calls[index][0];
      const result = detectBondsCpu(request);
      expect(result.count).toBe(count);
      fallbackMocks.deliverWorkerMessage?.({ ...result, requestId: request.requestId });
      await vi.waitFor(() => {
        const report = onBondsUpdate.mock.calls.at(-1)?.[0];
        expect(report?.count).toBe(count);
        expect(report?.detail.coverage?.status).toBe(partial ? 'partial' : undefined);
      });
    };
    try {
      await check(0, 300, false);
      await renderer.update(render(1.955));
      await check(1, 324, true);
      await renderer.update(render(1.955));
      await renderer.update(render(1.985));
      await check(2, 300, false);
    } finally { await renderer.unmount(); }
  });

  it('recomputes a dense 65-atom cell when a previous frame has just 2016 eligible links', async () => {
    const sourceKey = {};
    const onBondsUpdate = vi.fn();
    const render = (x: number, frameIndex: number) => {
      const positions = new Float32Array(65 * 3);
      for (let i = 0; i < 64; i++) positions[i * 3 + 1] = i * 0.001;
      positions[192] = x;
      return React.createElement(Bonds, {
        frame: { ...inferableFrame(), positions, types: new Int32Array(65).fill(6), natoms: 65 },
        frameIndex, sourceKey, useGpu: true, inferenceAllowed: true, maxBondLength: 2.47,
        recipe: 'lupi-bonds.distance.v1', onBondsUpdate,
      });
    };
    for (let i = 0; i < 3; i++) {
      fallbackMocks.gpuCompute.mockResolvedValueOnce({
        pairs: new Int32Array(), distances: new Float32Array(), count: 0,
        overflow: { reason: 'grid', maxBonds: 32640 },
      });
    }
    const renderer = await ReactThreeTestRenderer.create(render(1.985, 0));
    try {
      for (const [i, x, count] of [[0, 1.985, 2016], [1, 1.955, 2080], [2, 1.985, 2016]]) {
        if (i) await renderer.update(render(x, i));
        await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledTimes(i + 1));
        const req = fallbackMocks.workerPostMessage.mock.calls[i][0];
        const reply = detectBondsCpu(req);
        expect(reply.count).toBe(count);
        fallbackMocks.deliverWorkerMessage?.({ requestId: req.requestId, ...reply });
        await vi.waitFor(() => expect(onBondsUpdate.mock.calls.at(-1)?.[0]).toMatchObject({
          count, detail: { coverage: { status: 'recovered' }, distance: { frame: i } },
        }));
        const published = onBondsUpdate.mock.calls.filter(([r]) =>
          r.detail?.distance?.frame === i && r.detail?.coverage?.status === 'recovered');
        expect(published.map(([r]) => r.count)).toEqual([count]);
      }
    } finally { await renderer.unmount(); }
  });

  it('rechecks GPU overflow after sub-threshold motion, even outside sampled atoms', async () => {
    const sourceKey = {};
    const positions = new Float32Array(2002 * 3);
    const render = () => React.createElement(Bonds, {
      frame: { ...inferableFrame(), positions: positions.slice(), types: new Int32Array(2002).fill(6), natoms: 2002 },
      sourceKey, useGpu: true, inferenceAllowed: true, recipe: 'lupi-bonds.distance.v1',
    });
    const empty = { pairs: new Int32Array(), distances: new Float32Array(), count: 0 };
    fallbackMocks.gpuCompute.mockResolvedValueOnce(empty).mockResolvedValueOnce({
      ...empty, overflow: { reason: 'grid', maxBonds: 1_200_000 },
    });
    const renderer = await ReactThreeTestRenderer.create(render());
    try {
      await vi.waitFor(() => expect(fallbackMocks.gpuCompute).toHaveBeenCalledTimes(1));
      positions[3] = 0.03;
      await renderer.update(render());
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledOnce());
      await renderer.update(render());
      expect(fallbackMocks.gpuCompute).toHaveBeenCalledTimes(2);
    } finally { await renderer.unmount(); }
  });

  it.each(['request', 'fatal', 'messageerror'])('advances queued B once after a stale %s failure in A', async (failure) => {
    const onBondsUpdate = vi.fn();
    const frame = inferableFrame();
    const render = () => React.createElement(Bonds, {
      frame, sourceKey: {}, useGpu: true, inferenceAllowed: true, onBondsUpdate, recipe: 'lupi-bonds.distance.v1',
    });
    const overflow: BondReadback = { pairs: new Int32Array(), distances: new Float32Array(), count: 0,
      overflow: { reason: 'grid', maxBonds: 32640 } };
    fallbackMocks.gpuCompute.mockResolvedValueOnce(overflow).mockResolvedValueOnce(overflow);
    const renderer = await ReactThreeTestRenderer.create(render());
    try {
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledOnce());
      const first = fallbackMocks.workerPostMessage.mock.calls[0][0].requestId;
      const late = fallbackMocks.deliverWorkerMessage!;
      await renderer.update(render());
      await vi.waitFor(() => expect(fallbackMocks.gpuCompute).toHaveBeenCalledTimes(2));
      if (failure !== 'request') fallbackMocks.failWorker?.(failure === 'fatal' ? 'error' : failure);
      else late({ requestId: first, error: 'worker' });
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledTimes(2));
      expect(fallbackMocks.workerTerminate).toHaveBeenCalledTimes(failure === 'request' ? 0 : 1);
      const result = { count: 1, bondPairs: new Int32Array([0, 1]), distances: new Float32Array([1.2]) };
      late({ ...result, requestId: first });
      expect(onBondsUpdate.mock.calls.at(-1)?.[0].detail.coverage.status).toBe('retrying');
      const second = fallbackMocks.workerPostMessage.mock.calls[1][0].requestId;
      fallbackMocks.deliverWorkerMessage?.({ ...result, requestId: second });
      await vi.waitFor(() => expect(onBondsUpdate.mock.calls.at(-1)?.[0].detail.coverage.status).toBe('recovered'));
      expect(fallbackMocks.workerPostMessage).toHaveBeenCalledTimes(2);
    } finally { await renderer.unmount(); }
  });

  it('clears a rejected GPU read and stops after one failed CPU retry', async () => {
    const frame = inferableFrame();
    const onBondsUpdate = vi.fn();
    const sourceKey = {};
    const render = () => React.createElement(Bonds, {
      frame: { ...frame }, sourceKey, useGpu: true, inferenceAllowed: true, onBondsUpdate, recipe: 'lupi-bonds.distance.v1',
    });
    fallbackMocks.gpuCompute.mockRejectedValueOnce(new Error('readback failed'));
    const renderer = await ReactThreeTestRenderer.create(render());
    try {
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledOnce());
      const requestId = fallbackMocks.workerPostMessage.mock.calls[0][0].requestId;
      fallbackMocks.deliverWorkerMessage?.({ requestId, error: 'worker' });
      await vi.waitFor(() => expect(onBondsUpdate.mock.calls.at(-1)?.[0].detail.coverage.status).toBe('unavailable'));
      fallbackMocks.deliverWorkerMessage?.({ requestId, count: 0, bondPairs: new Int32Array(), distances: new Float32Array() });
      await renderer.update(render());
      expect(fallbackMocks.gpuCompute).toHaveBeenCalledOnce();
      expect(fallbackMocks.workerPostMessage).toHaveBeenCalledOnce();
      expect(onBondsUpdate.mock.calls.at(-1)?.[0].detail.coverage.status).toBe('unavailable');
    } finally { await renderer.unmount(); }
  });

  it('reports unavailable above the CPU guard when GPU compute cannot start', async () => {
    const onBondsUpdate = vi.fn();
    fallbackMocks.gpuUnsupported = true;
    const renderer = await ReactThreeTestRenderer.create(React.createElement(Bonds, {
      frame: { ...inferableFrame(), natoms: 200_001, positions: new Float32Array(600_003), types: new Int32Array(200_001).fill(6) },
      onBondsUpdate, inferenceAllowed: true, recipe: 'lupi-bonds.distance.v1',
    }));
    try {
      await vi.waitFor(() => expect(onBondsUpdate.mock.calls.at(-1)?.[0].detail?.coverage).toMatchObject({
        status: 'unavailable', reason: 'gpu-unavailable',
      }));
      expect(fallbackMocks.workerPostMessage).not.toHaveBeenCalled();
    } finally { await renderer.unmount(); }
  });


  it('discards overflowing GPU pairs and rejects recovery from an older source of the same size', async () => {
    const frame = inferableFrame();
    const onBondsUpdate = vi.fn();
    const render = (sourceKey: object) => React.createElement(Bonds, {
      frame, sourceKey, useGpu: true, inferenceAllowed: true, onBondsUpdate, recipe: 'lupi-bonds.distance.v1',
    });
    const overflow: BondReadback = {
      pairs: new Int32Array([0, 1]), distances: new Float32Array([1.2]), count: 1,
      overflow: { reason: 'grid', maxBonds: 32640 },
    };
    fallbackMocks.gpuCompute.mockResolvedValueOnce(overflow).mockResolvedValueOnce(overflow);
    const renderer = await ReactThreeTestRenderer.create(render({}));
    try {
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledOnce());
      const [first] = fallbackMocks.workerPostMessage.mock.calls[0];
      expect(first.recoveryLimit).toBe(32640);
      expect(onBondsUpdate).toHaveBeenLastCalledWith(expect.objectContaining({
        count: 0, detail: expect.objectContaining({ coverage: { status: 'retrying', reason: 'grid', limit: 32640 } }),
      }));
      await renderer.update(render({}));
      await vi.waitFor(() => expect(fallbackMocks.gpuCompute).toHaveBeenCalledTimes(2));
      const reply = (requestId: number) => fallbackMocks.deliverWorkerMessage?.({
        requestId, count: 1, bondPairs: new Int32Array([0, 1]), distances: new Float32Array([1.2]),
      });
      reply(first.requestId);
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalledTimes(2));
      expect(onBondsUpdate.mock.calls.every(([r]) => r.count === 0)).toBe(true);
      reply(fallbackMocks.workerPostMessage.mock.calls[1][0].requestId);
      await vi.waitFor(() => expect(onBondsUpdate).toHaveBeenLastCalledWith(expect.objectContaining({
        count: 1, source: 'cpu', detail: expect.objectContaining({ coverage: { status: 'recovered', reason: 'grid', limit: 32640 } }),
      })));
    } finally { await renderer.unmount(); }
  });

  it('dispatches the unchanged frame to the CPU worker when GPU initialization becomes unsupported', async () => {
    const frame = inferableFrame();
    const onBondsUpdate = vi.fn();
    const render = (hiddenAtomTypes = new Set<number>()) =>
      React.createElement(Bonds, {
        frame,
        useGpu: true,
        inferenceAllowed: true,
        hiddenAtomTypes,
        onBondsUpdate,
      });
    const reactGlobal = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const previousActEnvironment = reactGlobal.IS_REACT_ACT_ENVIRONMENT;
    reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    const renderer = await ReactThreeTestRenderer.create(render());

    try {
      await vi.waitFor(() =>
        expect(fallbackMocks.gpuCompute).toHaveBeenCalledOnce(),
      );
      expect(fallbackMocks.workerPostMessage).not.toHaveBeenCalled();

      fallbackMocks.gpuUnsupported = true;
      await renderer.update(render());

      await vi.waitFor(() =>
        expect(fallbackMocks.workerPostMessage).toHaveBeenCalledOnce(),
      );
      expect(fallbackMocks.workerPostMessage.mock.calls[0]?.[0]).toMatchObject({
        natoms: 2,
        bonds: null,
      });

      const request = fallbackMocks.workerPostMessage.mock.calls[0]?.[0] as {
        requestId: number;
      };
      fallbackMocks.deliverWorkerMessage?.({
        requestId: request.requestId,
        bondPairs: new Int32Array([0, 1]),
        count: 1,
        distances: new Float32Array([1.2]),
      });
      await vi.waitFor(() =>
        expect(onBondsUpdate).toHaveBeenLastCalledWith({
          source: 'cpu',
          count: 1,
        }),
      );

      // The bond drawn by the node material: Uint8x4 normalized endpoint
      // colours and no itemSize-1 8/16-bit attribute (D4).
      const bondMesh = renderer.scene.findByType('Mesh').instance as THREE.Mesh<
        THREE.InstancedBufferGeometry,
        MeshBasicNodeMaterial
      >;
      expect(bondMesh.geometry.instanceCount).toBe(1);
      expect(getLupiUniforms(bondMesh.material)?.uProgress).toBeDefined();
      for (const name of [BOND_ATTR.colorStart, BOND_ATTR.colorEnd]) {
        const colors = bondMesh.geometry.attributes[name];
        expect(colors.array).toBeInstanceOf(Uint8Array);
        expect(colors.itemSize).toBe(BOND_COLOR_STRIDE);
        expect(colors.normalized).toBe(true);
        expect(colors.array[3]).toBe(255);
      }
      const narrow = Object.entries(bondMesh.geometry.attributes).filter(([, attribute]) =>
        attribute.itemSize === 1 && !(attribute.array instanceof Float32Array));
      expect(narrow.map(([name]) => name)).toEqual([]);

      await renderer.update(render(new Set([6])));
      await vi.waitFor(() =>
        expect(onBondsUpdate).toHaveBeenLastCalledWith({
          source: 'cpu',
          count: 0,
        }),
      );
    } finally {
      await renderer.unmount();
      reactGlobal.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    }
  });

  it('reports the drawn bonds to the picker, collapsing a stale inferred pair, and null once none are drawn', async () => {
    const frame = inferableFrame();
    const reports: unknown[] = [];
    const onDrawnBonds = vi.fn((bonds: unknown) => {
      reports.push(bonds);
    });
    const render = (current: Frame, hiddenAtomTypes = new Set<number>()) =>
      React.createElement(Bonds, {
        frame: current,
        inferenceAllowed: true,
        hiddenAtomTypes,
        onDrawnBonds,
      });
    const reactGlobal = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const previousActEnvironment = reactGlobal.IS_REACT_ACT_ENVIRONMENT;
    reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    const renderer = await ReactThreeTestRenderer.create(render(frame));
    try {
      await vi.waitFor(() => expect(fallbackMocks.workerPostMessage).toHaveBeenCalled());
      expect(reports.at(-1)).toBeNull();
      const request = fallbackMocks.workerPostMessage.mock.calls.at(-1)?.[0] as { requestId: number };
      fallbackMocks.deliverWorkerMessage?.({
        requestId: request.requestId,
        bondPairs: new Int32Array([0, 1]),
        count: 1,
        distances: new Float32Array([1.2]),
      });
      await vi.waitFor(() => expect(reports.at(-1)).not.toBeNull());
      const drawn = reports.at(-1) as { pairs: Int32Array; radius: number; radii: Float32Array | null; fadeEnd: number };
      expect(Array.from(drawn.pairs)).toEqual([0, 1]);
      expect(drawn.radius).toBe(0.12);
      expect(Array.from(drawn.radii ?? [])).toEqual([Math.fround(0.12)]);
      expect(drawn.fadeEnd).toBe(200);

      const mesh = renderer.scene.findByType('Mesh').instance as THREE.Mesh<THREE.InstancedBufferGeometry>;
      const end = mesh.geometry.attributes[BOND_ATTR.end] as THREE.InstancedBufferAttribute;
      expect(end.count).toBeLessThanOrEqual(16);
      const arrays = new Set<THREE.TypedArray>();
      for (const name of Object.values(BOND_ATTR)) {
        const attribute = mesh.geometry.attributes[name] as THREE.InstancedBufferAttribute;
        arrays.add(attribute.array);
        expect(attribute.usage).not.toBe(THREE.DynamicDrawUsage);
      }
      // Static interpolation targets alias their endpoint arrays.
      expect([...arrays].reduce((sum, array) => sum + array.byteLength, 0)).toBeLessThanOrEqual(16 * 44);
      const version = end.version;

      // The same pair on a frame where the atoms moved apart: drawn collapsed.
      const apart: Frame = { ...frame, positions: new Float32Array([0, 0, 0, 3.5, 0, 0]) };
      await renderer.update(render(apart));
      expect(end.version).toBeGreaterThan(version);
      expect(end.updateRanges).toEqual([{ start: 0, count: 3 }]);
      await vi.waitFor(() => {
        const last = reports.at(-1) as { radii: Float32Array | null } | null;
        expect(last && Array.from(last.radii ?? [])).toEqual([0]);
      });

      await renderer.update(render(frame, new Set([6])));
      await vi.waitFor(() => expect(reports.at(-1)).toBeNull());
    } finally {
      await renderer.unmount();
      reactGlobal.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    }
    expect(reports.at(-1)).toBeNull();
  });
});
