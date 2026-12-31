import { Matrix4, OrthographicCamera, PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { rasterSpheres } from './sphereRaster';

const red = { radius: 1, color: [1, 0, 0] };
const blue = { radius: 1, color: [0, 0, 1] };

function buffer(side: number) {
  return {
    width: side, height: side,
    rgba: new Uint8Array(side * side * 4),
    depth: new Float32Array(side * side),
  };
}

describe('software atom diagrams', () => {
  it.each([
    new PerspectiveCamera(90, 1, 1, 11),
    new OrthographicCamera(-5, 5, 5, -5, 1, 11),
  ])('resolves the nearest exposed surface independent of input order ($type)', camera => {
    const target = buffer(51);
    const center = 25 * 51 + 25;
    for (const nearFirst of [true, false]) {
      const xyz = new Float32Array([0, 0, nearFirst ? -5 : -7, 0, 0, nearFirst ? -7 : -5]);
      const slots = new Uint8Array(nearFirst ? [0, 1] : [1, 0]);
      rasterSpheres(target, xyz, slots, [red, blue], new Matrix4(),
        camera.projectionMatrix, camera.near, camera.far);
      expect(target.rgba[4 * center]).toBeGreaterThan(0);
      expect(target.rgba[4 * center + 2]).toBe(0);
      expect(target.rgba[4 * center + 3]).toBe(255);
      // Centre is at distance 5. The front surface is at 4.
      expect(target.depth[center]).toBeCloseTo(camera instanceof PerspectiveCamera ? 0.825 : 0.3, 6);
      expect(target.depth[0]).toBe(1);
      expect(target.rgba[3]).toBe(0);
    }
  });

  it('honors hidden types and clips both depth and off-screen positions', () => {
    const camera = new PerspectiveCamera(90, 1, 2, 10);
    const target = buffer(51);
    const xyz = new Float32Array([0, 0, -5, 0, 0, -7, 0, 0, -0.5, 0, 0, -12, 40, 20, -5]);
    const slots = new Uint8Array([0, 1, 1, 1, 0]);
    const count = rasterSpheres(target, xyz, slots, [{ ...red, radius: 0 }, blue],
      new Matrix4(), camera.projectionMatrix, camera.near, camera.far);
    expect(count).toBe(1);
    const center = 4 * (25 * 51 + 25);
    expect(target.rgba[center]).toBe(0);
    expect(target.rgba[center + 2]).toBeGreaterThan(0);
  });

  it('preserves projected location and footprint when pixel density doubles', () => {
    const camera = new OrthographicCamera(-5, 5, 5, -5, 1, 11);
    for (const dpr of [1, 2]) {
      const target = buffer(100 * dpr);
      rasterSpheres(target, new Float32Array([1, -1, -5]), new Uint8Array([0]), [blue],
        new Matrix4().makeTranslation(1, 0, 0), camera.projectionMatrix, camera.near, camera.far);
      const pixel = (x: number, y: number) => target.rgba[4 * (y * dpr * target.width + x * dpr) + 3];
      expect(pixel(70, 40)).toBe(255);
      expect(pixel(79, 40)).toBe(255);
      expect(pixel(80, 40)).toBe(0);
      expect(pixel(70, 60)).toBe(0);
    }
  });
});
