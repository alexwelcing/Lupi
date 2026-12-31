// @vitest-environment node
import { expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { fieldSlice } from '../subatomic/fieldSlice';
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
