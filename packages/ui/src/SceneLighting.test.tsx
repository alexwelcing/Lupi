import ReactThreeTestRenderer from '@react-three/test-renderer/webgpu';
import * as THREE from 'three/webgpu';
import { afterEach, expect, it, vi } from 'vitest';
import { SceneLighting } from './SceneLighting';
import { createGradientEquirectTexture } from './equirectTexture';
import { assertSceneEnvironmentReady, environmentAssetIdentity } from './sceneEnvironment';
import { useStore, type ExportRequest } from './store';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('samples a solid plate directly without allocating or converting a panorama', () => {
  const texture = createGradientEquirectTexture('#101817', '#101817');
  expect(texture.image).toMatchObject({ width: 1, height: 1 });
  expect(texture.mapping).toBe(THREE.UVMapping);
  expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
  expect(texture.generateMipmaps).toBe(false);
  texture.dispose();
});

it('bakes the studio only for image-based lighting or a validated capture and releases it afterward', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const previous = useStore.getState();
  const dispose = vi.fn();
  const bake = vi.spyOn(THREE.PMREMGenerator.prototype, 'fromScene').mockImplementation(() => {
    const target = new THREE.RenderTarget(768, 1024);
    target.texture.mapping = THREE.CubeUVReflectionMapping;
    target.texture.colorSpace = THREE.LinearSRGBColorSpace;
    target.addEventListener('dispose', dispose);
    return target;
  });
  useStore.setState({ environmentPreset: 'softbox', exportRequest: { type: null } });
  const root = await ReactThreeTestRenderer.create(<SceneLighting samplesEnvironment={false} />);
  const scene = root.scene.instance as THREE.Scene;
  try {
    expect(bake).not.toHaveBeenCalled();
    await ReactThreeTestRenderer.act(() => {
      useStore.setState({ exportRequest: { type: 'image', artifactSpec: {} as ExportRequest['artifactSpec'] } });
    });
    expect(bake).toHaveBeenCalledOnce();
    assertSceneEnvironmentReady(scene.environment, environmentAssetIdentity('softbox'));
    await ReactThreeTestRenderer.act(() => useStore.getState().clearExportRequest());
    expect(dispose).toHaveBeenCalledOnce();
    expect(scene.environment).toBeNull();

    await root.update(<SceneLighting samplesEnvironment />);
    expect(bake).toHaveBeenCalledTimes(2);
    assertSceneEnvironmentReady(scene.environment, environmentAssetIdentity('softbox'));
  } finally {
    await root.unmount();
    useStore.setState(previous, true);
  }
  expect(dispose).toHaveBeenCalledTimes(2);
});
