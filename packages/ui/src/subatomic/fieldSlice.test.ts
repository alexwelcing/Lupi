// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { createNeutralGrid } from '@atlas/core/subatomic';
import { canRefine, detailQueue, fieldPixels, fieldSlice, OVERLAY_STYLES, RAMPS, RAMP_SIZE, rasterSection, rasterSlice, textureAxes } from './fieldSlice';
import { createFieldSurface } from './fieldSurface';
import { interpolate, type Vec3 } from './data';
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

  it.each(['density', 'potential'] as const)('matches an unclipped %s raster at every motion pixel', layer => {
    // Keep the padded boundary visible too, so dropping a face fails the comparison.
    const sample = { ...grid, density: grid.density.map(v => v+.01), potential: grid.potential.map(v => v+.1) };
    const w = 73, h = 49;
    const actual = new Uint32Array(w*h).fill(0xffffffff);
    function compare(camera: THREE.Camera, focus: Vec3) {
      camera.updateMatrixWorld();
      const slice = fieldSlice(camera, focus, 192)!;
      const { center, right, up } = slice.plane;
      const expected = new Uint32Array(w*h);
      for (let y = 0; y < h; y++) {
        const v = (.5 - (y+.5)/h)*slice.spanY;
        for (let x = 0; x < w; x++) {
          const u = ((x+.5)/w - .5)*slice.spanX;
          const value = interpolate(sample, sample[layer], center[0]+u*right[0]+v*up[0],
            center[1]+u*right[1]+v*up[1], center[2]+u*right[2]+v*up[2]);
          if (value > 0) expected[y*w+x] = RAMPS[layer][Math.round(OVERLAY_STYLES[layer].fraction(value)*(RAMP_SIZE-1))];
        }
      }
      rasterSlice(actual, w, h, sample, layer, slice);
      expect(actual).toEqual(expected);
      actual.fill(0xffffffff);
      rasterSlice(actual, w, h, sample, layer, slice, 0, 17);
      expect(actual[17*w]).toBe(0xffffffff);
      rasterSlice(actual, w, h, sample, layer, slice, 17);
      expect(actual).toEqual(expected);
    }
    const orbit = new THREE.PerspectiveCamera(53, w/h, .1, 500);
    orbit.position.set(14, -8, -28);
    orbit.lookAt(...at);
    orbit.setViewOffset(900, 600, -45, 107, 730, 490);
    compare(orbit, at);
    const flat = new THREE.OrthographicCamera(-w/2, w/2, h/2, -h/2, .1, 500);
    flat.position.set(grid.origin[0], grid.origin[1], 20);
    compare(flat, grid.origin);
    flat.zoom = 12;
    flat.updateProjectionMatrix();
    compare(flat, at);
    flat.position.y += 100;
    compare(flat, at);
  });
});

describe('refined field raster', () => {
  const plane = fieldSlice(new THREE.PerspectiveCamera(), [0, 0, -2], 4)!.plane;
  const color = (layer: 'density' | 'potential', value: number) =>
    RAMPS[layer][Math.round(OVERLAY_STYLES[layer].fraction(value)*(RAMP_SIZE-1))];

  it('shares the atom count and spacing cutoffs with the live overlay', () => {
    expect(fieldPixels(1024)).toBe(192);
    expect(fieldPixels(1025)).toBe(96);
    expect(canRefine({ ...plane, step: .16 })).toBe(true);
    expect(canRefine({ ...plane, step: .16001 })).toBe(false);
  });

  it('crops top-first worker rows in landscape and columns in portrait', () => {
    const density = Float32Array.from({ length: 16 }, (_, i) => (i+1)/16);
    const section = { ...plane, step: .125, density, potential: new Float32Array(16) };
    const out = new Uint32Array(8);
    rasterSection(out, 4, 2, section, 'density', { plane: section, spanX: .5, spanY: .25 });
    expect([...out]).toEqual([4,5,6,7,8,9,10,11].map(i => color('density', density[i])));
    rasterSection(out, 2, 4, section, 'density', { plane: section, spanX: .25, spanY: .5 });
    expect([...out]).toEqual([1,2,5,6,9,10,13,14].map(i => color('density', density[i])));
  });

  it('bounds a singularity before interpolation and masks beyond the outer half-texel', () => {
    const section = { ...plane, width: 2, height: 2, step: .125,
      density: new Float32Array(4), potential: Float32Array.of(Infinity, 0, 0, 40) };
    const out = new Uint32Array(25).fill(0xffffffff);
    rasterSection(out, 5, 5, section, 'potential', { plane: section, spanX: .625, spanY: .625 });
    expect(out[6]).toBe(color('potential', 240));
    expect(out[12]).toBe(color('potential', (240+40)/4));
    expect(out[18]).toBe(color('potential', 40));
    expect(out[5]).toBe(0);
    expect(out[23]).toBe(0);
    expect(section.potential[0]).toBe(Infinity);
  });

  it('keeps both sides of a contour and positive tails exact when reusing rows', () => {
    const section = { ...plane, width: 2, height: 2, step: .125,
      density: Float32Array.of(0, .092, 1e-35, 0), potential: Float32Array.of(0, 1.967, 1e-35, 0) };
    const view = { plane: section, spanX: .25, spanY: .25 };
    const out = new Uint32Array(101*5), scratch = new Float64Array(202).fill(NaN);
    for (const layer of ['density', 'potential'] as const) {
      rasterSection(out, 101, 5, section, layer, view, 0, 2, scratch);
      rasterSection(out, 101, 5, section, layer, view, 2, 5, scratch);
      // At x=57 a Float32 intermediate would round into the adjacent bin.
      const value = section[layer][1] * (.5 + 7*2/101);
      expect(out[57]).toBe(color(layer, value));
      expect(out[2*101+50]).toBe(color(layer, (section[layer][1]+section[layer][2])/4));
      expect(out[4*101]).toBe(RAMPS[layer][0]);
    }
  });

  it('refreshes both cached rows when downsampling skips source rows', () => {
    const section = { ...plane, step: .125, density: Float32Array.from({ length: 16 }, (_, i) => i/8),
      potential: new Float32Array(16) };
    const out = new Uint32Array(2);
    rasterSection(out, 1, 2, section, 'density', { plane: section, spanX: .25, spanY: .5 });
    expect([...out]).toEqual([color('density', 3.5/8), color('density', 11.5/8)]);
  });

  it.each(['density', 'potential'] as const)('matches the log palette across every %s bin boundary', layer => {
    const { scale, limit } = OVERLAY_STYLES[layer];
    const log = Math.log1p(limit/scale);
    const width = 2*(RAMP_SIZE-1);
    const values = Float32Array.from({ length: width }, (_, i) => {
      const edge = scale*Math.expm1((Math.floor(i/2)+.5)*log/(RAMP_SIZE-1));
      return edge*(i % 2 ? 1.000001 : .999999);
    });
    const section = { ...plane, width, height: 1, step: 1, density: values, potential: values };
    const out = new Uint32Array(width);
    rasterSection(out, width, 1, section, layer, { plane: section, spanX: width, spanY: 1 });
    expect(out).toEqual(Uint32Array.from(values, value => color(layer, value)));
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

it('writes independent high resolution strips on the same pixel grid as a full section', () => {
  const section = { ...fieldSlice(new THREE.PerspectiveCamera(), at, 3)!.plane,
    density: Float32Array.of(1, 0, 3, 2, 4, .2, .8, 1, 2), potential: new Float32Array(9) };
  const view = { plane: section, spanX: 3*section.step, spanY: 2*section.step };
  const one = new Uint32Array(107*53);
  const parts = new Uint32Array(one.length).fill(0xffffffff);
  rasterSection(one, 107, 53, section, 'density', view);
  rasterSection(parts, 107, 53, section, 'density', view, 0, 30);
  expect(parts[30*107]).toBe(0xffffffff);
  rasterSection(parts, 107, 53, section, 'density', view, 30, 53);
  expect(parts).toEqual(one);
});

it('can finish a grid-only view immediately when the camera settles', () => {
  vi.useFakeTimers();
  const plane = fieldSlice(new THREE.PerspectiveCamera(), at, 12)!.plane;
  expect(canRefine(plane)).toBe(false);
  const accept = vi.fn();
  const queue = detailQueue((_, id) => queue.receive(id, null), accept);
  queue.move(plane);
  vi.runAllTimers();
  expect(accept).toHaveBeenCalledExactlyOnceWith(null);
});
