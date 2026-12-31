// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { createNeutralGrid } from '@atlas/core/subatomic';
import { detailQueue, fieldSlice, OVERLAY_STYLES, RAMPS, RAMP_SIZE, rasterSlice, textureAxes } from './fieldSlice';
import { createFieldSurface } from './fieldSurface';
import type { Vec3 } from './data';
import type { Section } from './volume';

const grid = createNeutralGrid(new Float32Array([-1, 3, 0, 3, 6, -7]), Uint8Array.of(6, 8))!;
const at: Vec3 = [3, 6, -7];

describe('live field geometry', () => {
  it.each([
    new THREE.PerspectiveCamera(51, 1.8, .2, 500),
    new THREE.OrthographicCamera(-10, 9, 8, -6, .2, 500),
  ])('intersects the selected nucleus on $type after orbit, zoom and view offset', camera => {
    camera.position.set(-2, 4, 23);
    camera.lookAt(2, 2, -3);
    camera.zoom = 1.45;
    camera.setViewOffset(1440, 900, -60, 115, 1200, 650);
    camera.updateMatrixWorld();
    const slice = fieldSlice(camera, at, 192)!;
    const { plane, spanX, spanY } = slice;
    const ndc = new THREE.Vector3(...at).project(camera);
    const point = (axes: Pick<Section, 'center' | 'right' | 'up'>, width: number, height: number) =>
      new THREE.Vector3(...axes.center)
        .addScaledVector(new THREE.Vector3(...axes.right), width*ndc.x/2)
        .addScaledVector(new THREE.Vector3(...axes.up), height*ndc.y/2);
    expect(point(plane, spanX, spanY).distanceTo(new THREE.Vector3(...at))).toBeLessThan(1e-10);
    const sample = point(textureAxes(grid, slice), 1, 1).toArray().reverse();
    for (let i = 0; i < 3; i++) {
      expect(sample[i]*grid.shape[i] - .5).toBeCloseTo((at[i] - grid.origin[i])/grid.step, 10);
    }
    expect(plane.step*plane.width).toBeCloseTo(Math.max(spanX, spanY), 10);
  });

  it('withholds a section before the near plane and behind the camera', () => {
    const camera = new THREE.PerspectiveCamera(45, 1, .1, 100);
    for (const z of [-.03, 3, -110]) expect(fieldSlice(camera, [0,0,z], 64)).toBeNull();
  });

  it('uses the same top-first pixels and absolute scales on the CPU navigation canvas', () => {
    const camera = new THREE.OrthographicCamera(-1.5, 1.5, 1.5, -1.5);
    camera.position.z = 4;
    camera.updateMatrixWorld();
    const slice = fieldSlice(camera, [0, 0, 0], 96)!;
    const density = new Float32Array(27), potential = new Float32Array(27);
    // x=+1 y=+1 and x=−1 y=−1, with z varying fastest.
    density[25] = .25;
    potential[1] = 3;
    const sample = { ...grid, origin: [-1,-1,-1] as Vec3, shape: [3,3,3] as Vec3, step: 1, density, potential };
    const pixels = new Uint32Array(9);
    rasterSlice(pixels, 3, 3, sample, 'density', slice);
    expect(pixels[2]).toBe(RAMPS.density[Math.round(OVERLAY_STYLES.density.fraction(.25)*(RAMP_SIZE-1))]);
    expect(pixels[6]).toBe(0);
    rasterSlice(pixels, 3, 3, sample, 'potential', slice);
    expect(pixels[6]).toBe(RAMPS.potential[Math.round(OVERLAY_STYLES.potential.fraction(3)*(RAMP_SIZE-1))]);
    expect(pixels[2]).toBe(0);
  });
});

afterEach(() => vi.useRealTimers());

it('bounds refinement jobs and rejects stale replies, including ones arriving after suspension', () => {
  vi.useFakeTimers();
  const send = vi.fn(), accept = vi.fn();
  const queue = detailQueue(send, accept);
  const plane = fieldSlice(new THREE.PerspectiveCamera(), at, 96)!.plane;
  const result = { ...plane, density: new Float32Array(), potential: new Float32Array() };
  queue.move(plane);
  vi.runAllTimers();
  queue.move(plane);
  queue.move(plane);
  vi.runAllTimers();
  expect(send).toHaveBeenCalledTimes(1);
  queue.receive(1, result);
  expect(accept).not.toHaveBeenCalled();
  expect(send).toHaveBeenLastCalledWith(plane, 3);
  queue.receive(3, result);
  expect(accept).toHaveBeenCalledTimes(1);
  queue.move(plane);
  vi.runAllTimers();
  queue.move();
  queue.receive(4, result);
  expect(accept).toHaveBeenCalledTimes(1);
});

it.each([true, false])('builds the field shader in Three (WebGL fallback = %s)', forceWebGL => {
  const surface = createFieldSurface(grid);
  const camera = new THREE.PerspectiveCamera(45, 1.8, .2, 500);
  const slice = fieldSlice(camera, at, surface.pixels)!;
  surface.setPlane(slice);
  surface.setLayer('density');
  const renderer = new THREE.WebGPURenderer({ forceWebGL, canvas: {} as HTMLCanvasElement });
  // Compile the node graph without a physical device or optional filtering features.
  renderer.hasFeature = () => false;
  const builder = renderer.backend.createNodeBuilder(surface.mesh, renderer);
  builder.camera = camera;
  builder.scene = new THREE.Scene();
  builder.material = surface.mesh.material;
  builder.context.material = builder.material;
  builder.build();
  expect(builder.fragmentShader).toContain(forceWebGL ? 'sampler3D' : 'texture_3d');
  surface.dispose();
});
