// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isSoftwareRenderer } from '@atlas/scene/SoftwareAtoms';
import * as THREE from 'three/webgpu';
import { budgetAtomCount, viewerDprRange } from './ViewerCanvas';
import { configureViewerRenderer } from './createLupiRenderer';
import { storeFrameDemand } from './FrameDemandDriver';
import { useStore } from '../store';
import { createMockTrajectory } from '@atlas/core/test-utils';

describe('ViewerCanvas renderer policy', () => {
  it('keeps a paused canvas idle for buffer counters but wakes when a new file clears them', () => {
    const initial = useStore.getState();
    try {
      initial.setStreamingTelemetry({ cacheHits: 1, cacheMisses: 0, cacheSize: 1, bytesTransferred: 256 });
      const withTelemetry = useStore.getState();
      expect(storeFrameDemand(withTelemetry, initial)).toBe('none');
      expect(storeFrameDemand({ ...initial, prefetchRevision: initial.prefetchRevision + 1 }, initial)).toBe('none');
      withTelemetry.setFile({ name: 'next', trajectory: createMockTrajectory(), size: 1, thermo: null });
      expect(useStore.getState().streamingTelemetry).toBeNull();
      expect(storeFrameDemand(useStore.getState(), withTelemetry)).toBe('scene');
    } finally {
      useStore.setState(initial, true);
    }
  });

  it('ignores no-op and bond HUD writes without hiding pose, scene or capture changes', () => {
    const initial = useStore.getState();
    const hud: typeof initial = { ...initial, gpuBondsStatus: 'ready', lastBondCount: 42, bondSource: 'gpu' };
    const pose: typeof initial = { ...hud, cameraPosition: [1, 2, 3], cameraPreset: 'free' };
    expect(storeFrameDemand({ ...initial }, initial)).toBe('none');
    expect(storeFrameDemand(hud, initial)).toBe('none');
    expect(storeFrameDemand(pose, initial)).toBe('once');
    const hover = { ...hud, hoveredAtom: 0 };
    expect(storeFrameDemand(hover, initial)).toBe('once');
    expect(storeFrameDemand(initial, hover)).toBe('once');
    expect(storeFrameDemand({ ...hover, selectedAtoms: [0] }, initial)).toBe('scene');
    expect(storeFrameDemand({ ...pose, cameraFov: initial.cameraFov + 1 }, initial)).toBe('scene');
    expect(storeFrameDemand({ ...hud, selectedAtoms: [1] }, initial)).toBe('scene');
    expect(storeFrameDemand({ ...pose, exportRequest: { type: 'image' } }, initial)).toBe('scene');
    expect(storeFrameDemand({ ...hud, frame: initial.frame + 1 }, initial)).toBe('scene');
  });

  it('bounds DPR by the detected device tier and the structure size', () => {
    expect(viewerDprRange('mobile')).toEqual([1, 3]);
    expect(viewerDprRange('mobile', 49_999)).toEqual([1, 3]);
    expect(viewerDprRange('mobile', 50_000)).toEqual([1, 1.5]);
    expect(viewerDprRange('mobile', 400_001)).toEqual([1, 1.25]);
    expect(viewerDprRange('low', 60)).toEqual([1, 2]);
    expect(viewerDprRange('low', 50_000)).toEqual([1, 1.25]);
    expect(viewerDprRange('low', 1_000_000)).toEqual([1, 1.25]);
    expect(viewerDprRange('desktop', 60)).toEqual([1, 2]);
    expect(viewerDprRange('desktop', 400_000)).toEqual([1, 2]);
    expect(viewerDprRange('high', 2_000_000)).toEqual([1, 1.5]);
  });

  it('uses the active WebGL or WebGPU adapter to limit software rendering on high-DPI screens', () => {
    const gl = {
      getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }),
      getParameter: () => 'ANGLE (Google, Vulkan 1.3.0 SwiftShader Device)',
    };
    expect(isSoftwareRenderer({ backend: { gl } })).toBe(true);
    const gpu = (adapterInfo: object) => isSoftwareRenderer({ backend: { device: { adapterInfo } } });
    expect(gpu({ architecture: 'llvmpipe' })).toBe(true);
    expect(gpu({ isFallbackAdapter: true })).toBe(true);
    expect(gpu({ architecture: 'apple' })).toBe(false);
    expect(isSoftwareRenderer({ backend: { gl: { getExtension: () => null } } })).toBe(false);
    expect(viewerDprRange('mobile', 3, 'webgpu', true)).toEqual([1, 1.25]);
    expect(viewerDprRange('desktop', 10_000, 'webgl2', true)).toEqual([1, 1.25]);
  });

  it('budgets a file by its largest resident frame', () => {
    expect(budgetAtomCount([])).toBe(0);
    expect(budgetAtomCount([undefined, { natoms: 12 }], { natoms: 5 })).toBe(12);
    expect(budgetAtomCount([{ natoms: 60_000 }, { natoms: 450_000 }])).toBe(450_000);
  });

  it('keeps a phone on the WebGL2 backend at most at DPR 2', () => {
    expect(viewerDprRange('mobile', 60, 'webgpu')).toEqual([1, 3]);
    expect(viewerDprRange('mobile', 60, 'webgl2')).toEqual([1, 2]);
    expect(viewerDprRange('mobile', 1_000_000, 'webgl2')).toEqual([1, 1.25]);
    expect(viewerDprRange('desktop', 60, 'webgl2')).toEqual([1, 2]);
  });

  it('uses sRGB output without a second renderer tone-map pass', () => {
    const renderer = {
      outputColorSpace: THREE.LinearSRGBColorSpace as string,
      shadowMap: { type: THREE.BasicShadowMap as THREE.ShadowMapType },
      toneMapping: THREE.ACESFilmicToneMapping as THREE.ToneMapping,
      toneMappingExposure: 2,
    };

    configureViewerRenderer(renderer);

    expect(renderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping);
    expect(renderer.toneMappingExposure).toBe(1);
    expect(renderer.shadowMap.type).toBe(THREE.PCFShadowMap);
  });
});
