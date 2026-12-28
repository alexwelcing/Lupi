import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BondGpuComputeInput } from './useBondGpuPipeline';

const renderer = vi.hoisted(() => {
  const initWebGPU = vi.fn();
  const isWebGPUComputeUnavailable = vi.fn(() => false);
  const construct = vi.fn();
  const BondPipeline = vi.fn(function (this: unknown, options: unknown) {
    return construct(options);
  });
  return { initWebGPU, isWebGPUComputeUnavailable, construct, BondPipeline };
});

vi.mock('@atlas/renderer', () => ({
  initWebGPU: renderer.initWebGPU,
  isWebGPUComputeUnavailable: renderer.isWebGPUComputeUnavailable,
  BondPipeline: renderer.BondPipeline,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function device() {
  return {
    destroy: vi.fn(),
    createCommandEncoder: vi.fn(() => ({ finish: vi.fn(() => ({})) })),
    queue: { submit: vi.fn() },
  } as unknown as GPUDevice;
}

function readback(count = 1) {
  return { pairs: new Int32Array(count * 2), distances: new Float32Array(count), count };
}

function pipeline(readbackPromise: Promise<ReturnType<typeof readback>> = Promise.resolve(readback())) {
  return {
    destroy: vi.fn(),
    updateElementRadii: vi.fn(),
    updatePositions: vi.fn(),
    updateConfig: vi.fn(),
    computeBonds: vi.fn(),
    readBondsAsync: vi.fn(() => readbackPromise),
  };
}

function input(natoms = 10): BondGpuComputeInput {
  return {
    positions: new Float32Array(natoms * 3),
    types: new Int32Array(natoms),
    natoms,
    covalentRadii: new Float32Array([0, 1]),
    tolerance: 0.45,
    maxBondLength: 3,
  };
}

async function initialize(
  gpuDevice = device(),
  gpuPipeline = pipeline(),
) {
  renderer.initWebGPU.mockResolvedValue({ device: gpuDevice, format: 'bgra8unorm' });
  renderer.construct.mockReturnValue(gpuPipeline);
  const hook = renderHook(({ enabled }) => useBondGpuPipeline(enabled), {
    initialProps: { enabled: true },
  });
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  return { ...hook, gpuDevice, gpuPipeline };
}

beforeEach(() => {
  renderer.initWebGPU.mockReset();
  renderer.isWebGPUComputeUnavailable.mockReset();
  renderer.isWebGPUComputeUnavailable.mockReturnValue(false);
  renderer.construct.mockReset();
  renderer.BondPipeline.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('useBondGpuPipeline ownership', () => {
  it('reports unsupported from the first render, with no handshake, when the page has no adapter', async () => {
    renderer.isWebGPUComputeUnavailable.mockReturnValue(true);
    const hook = renderHook(() => useBondGpuPipeline(true));
    expect(hook.result.current).toMatchObject({ ready: false, unsupported: true });
    await expect(hook.result.current.compute(input())).resolves.toBeNull();
    expect(renderer.initWebGPU).not.toHaveBeenCalled();
    hook.unmount();
  });

  it('fits all pairs through 256 atoms, promotes once and preserves large-scene growth', async () => {
    const pending = deferred<ReturnType<typeof readback>>();
    const small = pipeline(pending.promise);
    const full = pipeline();
    renderer.initWebGPU.mockImplementation(async () => ({ device: device(), format: 'bgra8unorm' }));
    renderer.construct.mockReturnValueOnce(small).mockReturnValueOnce(full).mockReturnValueOnce(pipeline());
    const hook = renderHook((count) => useBondGpuPipeline(true, count), { initialProps: 24 });
    await waitFor(() => expect(hook.result.current.ready).toBe(true));
    const grid = { gridDimX: 32, gridDimY: 32, gridDimZ: 32, maxAtomsPerCell: 64, stagingPoolDepth: 3 };
    expect(renderer.construct.mock.calls[0][0]).toMatchObject({ ...grid, maxAtoms: 256, maxBonds: 32_640 });

    hook.rerender(256);
    const old = hook.result.current.compute(input(256));
    await waitFor(() => expect(small.readBondsAsync).toHaveBeenCalledOnce());
    expect(small.updateConfig.mock.calls[0].slice(0, 2)).toEqual([256, 32_640]);

    hook.rerender(257);
    hook.rerender(256);
    await waitFor(() => expect(hook.result.current.ready).toBe(true));
    expect(renderer.construct).toHaveBeenCalledTimes(2);
    expect(renderer.construct.mock.calls[1][0]).toMatchObject({ ...grid, maxAtoms: 100_000, maxBonds: 1_200_000 });
    expect(small.destroy).toHaveBeenCalledOnce();
    await expect(hook.result.current.compute(input(256))).resolves.toEqual(readback());
    pending.resolve(readback(2));
    await expect(old).resolves.toBeNull();

    hook.rerender(100_001);
    await expect(hook.result.current.compute(input(100_001))).resolves.toEqual(readback());
    expect(renderer.construct.mock.calls[2][0]).toMatchObject({ maxAtoms: 200_000, maxBonds: 1_200_000 });
    expect(full.destroy).toHaveBeenCalledOnce();
    hook.unmount();
  });

  it.each([[257, 100_000], [100_000, 100_000], [100_001, 200_000]])(
    'uses the original budget for a direct %i-atom dispatch beyond the size hint',
    async (natoms, maxAtoms) => {
      renderer.initWebGPU.mockResolvedValue({ device: device(), format: 'bgra8unorm' });
      renderer.construct.mockImplementation(() => pipeline());
      const hook = renderHook(() => useBondGpuPipeline(true, 24));
      await waitFor(() => expect(hook.result.current.ready).toBe(true));
      await expect(hook.result.current.compute(input(natoms))).resolves.toEqual(readback());
      expect(renderer.construct.mock.calls[1][0]).toMatchObject({ maxAtoms, maxBonds: 1_200_000 });
      hook.unmount();
    },
  );

  it('retires a pending small initialization and reports failed promotion for CPU fallback', async () => {
    const pending = deferred<{ device: GPUDevice; format: GPUTextureFormat }>();
    const late = device();
    const failed = device();
    renderer.initWebGPU.mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ device: failed, format: 'bgra8unorm' });
    renderer.construct.mockImplementationOnce(() => { throw new Error('allocation failed'); });
    const hook = renderHook((count) => useBondGpuPipeline(true, count), { initialProps: 256 });
    const old = hook.result.current.compute(input(256));
    hook.rerender(257);
    await waitFor(() => expect(hook.result.current.unsupported).toBe(true));
    pending.resolve({ device: late, format: 'bgra8unorm' });
    await expect(old).resolves.toBeNull();
    expect(late.destroy).toHaveBeenCalledOnce();
    expect(failed.destroy).toHaveBeenCalledOnce();
    expect(renderer.construct).toHaveBeenCalledOnce();
    expect(hook.result.current.ready).toBe(false);
    hook.unmount();
  });

  it('destroys the installed pipeline and device exactly once on unmount', async () => {
    const { unmount, gpuDevice, gpuPipeline } = await initialize();
    unmount();
    expect(gpuPipeline.destroy).toHaveBeenCalledTimes(1);
    expect(gpuDevice.destroy).toHaveBeenCalledTimes(1);
  });

  it('destroys a late device without constructing or updating after unmount', async () => {
    const pending = deferred<{ device: GPUDevice; format: GPUTextureFormat } | null>();
    renderer.initWebGPU.mockReturnValue(pending.promise);
    const hook = renderHook(() => useBondGpuPipeline(true));
    hook.unmount();
    const lateDevice = device();

    await act(async () => {
      pending.resolve({ device: lateDevice, format: 'bgra8unorm' });
      await pending.promise;
    });

    expect(renderer.construct).not.toHaveBeenCalled();
    expect(lateDevice.destroy).toHaveBeenCalledTimes(1);
  });

  it('invalidates pending initialization when disabled', async () => {
    const pending = deferred<{ device: GPUDevice; format: GPUTextureFormat } | null>();
    renderer.initWebGPU.mockReturnValue(pending.promise);
    const hook = renderHook(({ enabled }) => useBondGpuPipeline(enabled), {
      initialProps: { enabled: true },
    });
    hook.rerender({ enabled: false });
    const lateDevice = device();
    await act(async () => {
      pending.resolve({ device: lateDevice, format: 'bgra8unorm' });
      await pending.promise;
    });
    expect(renderer.construct).not.toHaveBeenCalled();
    expect(lateDevice.destroy).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toMatchObject({ ready: false, unsupported: false });
  });

  it('keeps a newer enable attempt when the first initialization resolves late', async () => {
    const first = deferred<{ device: GPUDevice; format: GPUTextureFormat } | null>();
    const second = deferred<{ device: GPUDevice; format: GPUTextureFormat } | null>();
    renderer.initWebGPU.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const installed = pipeline();
    renderer.construct.mockReturnValue(installed);
    const hook = renderHook(({ enabled }) => useBondGpuPipeline(enabled), {
      initialProps: { enabled: true },
    });
    hook.rerender({ enabled: false });
    hook.rerender({ enabled: true });
    const firstDevice = device();
    const secondDevice = device();

    await act(async () => {
      second.resolve({ device: secondDevice, format: 'bgra8unorm' });
      await second.promise;
    });
    await waitFor(() => expect(hook.result.current.ready).toBe(true));
    await act(async () => {
      first.resolve({ device: firstDevice, format: 'bgra8unorm' });
      await first.promise;
    });

    expect(renderer.construct).toHaveBeenCalledTimes(1);
    expect(firstDevice.destroy).toHaveBeenCalledTimes(1);
    expect(secondDevice.destroy).not.toHaveBeenCalled();
    expect(installed.destroy).not.toHaveBeenCalled();
    hook.unmount();
  });

  it('destroys the acquired device and reports unsupported when initial construction throws', async () => {
    const gpuDevice = device();
    renderer.initWebGPU.mockResolvedValue({ device: gpuDevice, format: 'bgra8unorm' });
    renderer.construct.mockImplementation(() => { throw new Error('constructor failed'); });
    const hook = renderHook(() => useBondGpuPipeline(true));

    await waitFor(() => expect(hook.result.current.unsupported).toBe(true));
    expect(hook.result.current.ready).toBe(false);
    expect(gpuDevice.destroy).toHaveBeenCalledTimes(1);
  });

  it('keeps the old pipeline alive when growth construction fails', async () => {
    const oldPipeline = pipeline();
    const hook = await initialize(device(), oldPipeline);
    renderer.construct.mockImplementationOnce(() => { throw new Error('grow failed'); });

    await expect(hook.result.current.compute(input(200_000))).resolves.toBeNull();
    expect(oldPipeline.destroy).not.toHaveBeenCalled();
    await expect(hook.result.current.compute(input(10))).resolves.toEqual(readback());
    hook.unmount();
    expect(oldPipeline.destroy).toHaveBeenCalledTimes(1);
  });

  it('installs a successful growth before destroying the old pipeline', async () => {
    const oldPipeline = pipeline();
    const replacement = pipeline(Promise.resolve(readback(2)));
    const hook = await initialize(device(), oldPipeline);
    renderer.construct.mockReturnValueOnce(replacement);

    await expect(hook.result.current.compute(input(200_000))).resolves.toEqual(readback(2));
    expect(oldPipeline.destroy).toHaveBeenCalledTimes(1);
    expect(replacement.destroy).not.toHaveBeenCalled();
    hook.unmount();
    expect(replacement.destroy).toHaveBeenCalledTimes(1);
  });

  it('destroys an uninstalled replacement when invalidated during growth', async () => {
    const oldPipeline = pipeline();
    const replacement = pipeline();
    const hook = await initialize(device(), oldPipeline);
    renderer.construct.mockReturnValueOnce(replacement);

    let computePromise!: Promise<unknown>;
    await act(async () => {
      computePromise = hook.result.current.compute(input(200_000));
      // First microtasks pass ensureInitialized and the pre-construction yield.
      await Promise.resolve();
      await Promise.resolve();
      hook.rerender({ enabled: false });
    });

    await expect(computePromise).resolves.toBeNull();
    expect(oldPipeline.destroy).toHaveBeenCalledTimes(1);
    expect(replacement.destroy).toHaveBeenCalledTimes(1);
  });

  it('suppresses a stale successful readback after disable', async () => {
    const pending = deferred<ReturnType<typeof readback>>();
    const gpuPipeline = pipeline(pending.promise);
    const hook = await initialize(device(), gpuPipeline);
    const computePromise = hook.result.current.compute(input());
    await waitFor(() => expect(gpuPipeline.readBondsAsync).toHaveBeenCalledTimes(1));
    hook.rerender({ enabled: false });
    pending.resolve(readback());

    await expect(computePromise).resolves.toBeNull();
    expect(gpuPipeline.destroy).toHaveBeenCalledTimes(1);
  });

  it('contains a teardown-caused readback rejection after unmount', async () => {
    const pending = deferred<ReturnType<typeof readback>>();
    const gpuPipeline = pipeline(pending.promise);
    const hook = await initialize(device(), gpuPipeline);
    const computePromise = hook.result.current.compute(input());
    await waitFor(() => expect(gpuPipeline.readBondsAsync).toHaveBeenCalledTimes(1));
    hook.unmount();
    pending.reject(new Error('mapping destroyed'));

    await expect(computePromise).resolves.toBeNull();
    expect(gpuPipeline.destroy).toHaveBeenCalledTimes(1);
  });

  it('propagates a readback rejection from the still-current generation', async () => {
    const pending = deferred<ReturnType<typeof readback>>();
    const gpuPipeline = pipeline(pending.promise);
    const hook = await initialize(device(), gpuPipeline);
    const computePromise = hook.result.current.compute(input());
    await waitFor(() => expect(gpuPipeline.readBondsAsync).toHaveBeenCalledTimes(1));
    pending.reject(new Error('readback failed'));
    await expect(computePromise).rejects.toThrow('readback failed');
    hook.unmount();
  });
});

// Import after the module mock declaration so the hook receives the controlled
// renderer boundary above.
import { useBondGpuPipeline } from './useBondGpuPipeline';
