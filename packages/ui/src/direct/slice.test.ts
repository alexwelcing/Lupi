// @vitest-environment node
import { expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { neutralSection } from '@atlas/core/subatomic';
import { fieldSlice, rasterSection } from '../subatomic/fieldSlice';
import { directSlice } from './slice';

it.each([
  [390, 844, .82, 11, 130], [1366, 768, 1, 0, 0], [844, 390, .64, -82, -20],
])('projects a picked site through the full %i by %i viewport', (width, height, scale, x, y) => {
  const camera = new PerspectiveCamera(50, width/height, .02, 100);
  camera.position.set(-6, 12, 18);
  camera.lookAt(2, 1, -3);
  camera.updateMatrixWorld();
  camera.zoom = scale;
  camera.updateProjectionMatrix();
  camera.projectionMatrix.elements[8] = -2*x/width;
  camera.projectionMatrix.elements[9] = 2*y/height;
  const m = Float64Array.from(camera.matrixWorldInverse.elements);
  const view = { m, width, height, inset: { x, y, scale }, near: camera.near, far: camera.far,
    tangent: Math.tan(camera.fov * Math.PI / 360) };
  const positions = Float32Array.of(2, 1, 0, 1, 3, 4);
  const expected = fieldSlice(camera, [1, 3, 4], 192)!;
  const actual = directSlice(view, positions, 1, 192)!;
  expect(actual.spanX).toBeCloseTo(expected.spanX, 10);
  expect(actual.spanY).toBeCloseTo(expected.spanY, 10);
  expect(actual.plane.step).toBeCloseTo(expected.plane.step, 10);
  for (const key of ['center', 'right', 'up'] as const) {
    for (let i = 0; i < 3; i++) expect(actual.plane[key][i]).toBeCloseTo(expected.plane[key][i], 10);
  }
  expect(directSlice({ ...view, near: 80 }, positions, 1, 192)).toBeNull();
  expect(directSlice({ ...view, far: 2 }, positions, 1, 192)).toBeNull();
});

it.each([[192, 108], [91, 193], [173, 37], [95, 95]])(
  'keeps the original sampled plane and viewport pixels at %i by %i', (width, height) => {
    const camera = new PerspectiveCamera(50, width/height, .01, 100);
    camera.position.set(-2, 1, 3);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const positions = Float32Array.of(0, 0, 0, .85, .2, -.4);
    const view = directSlice({
      m: Float64Array.from(camera.matrixWorldInverse.elements), width, height,
      inset: { x: 4, y: -7, scale: .84 }, tangent: Math.tan(25*Math.PI/180), near: .01, far: 100,
    }, positions, 0, 96)!;
    const { plane } = view;
    const sample = (w: number, h: number) => ({
      ...plane, width: w, height: h,
      ...neutralSection(positions, Uint8Array.of(8, 1), plane.center, plane.right, plane.up, w, h, plane.step)!,
    });
    const square = sample(96, 96);
    const cropped = sample(plane.width, plane.height);
    expect(Math.max(plane.width, plane.height)).toBe(96);
    if (width !== height) expect(Math.min(plane.width, plane.height)).toBeLessThan(96);
    const w = width*3, h = height*3;
    const actual = new Uint32Array(w*h), expected = new Uint32Array(w*h);
    for (const layer of ['density', 'potential'] as const) {
      rasterSection(expected, w, h, square, layer, view);
      rasterSection(actual, w, h, cropped, layer, view);
      expect(actual.findIndex((value, i) => value !== expected[i])).toBe(-1);
    }
  },
);
