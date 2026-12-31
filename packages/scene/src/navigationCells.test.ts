import { describe, expect, it } from 'vitest';
import { Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { drawNavigation, navigationBuffer, navigationLevels } from './navigationCells';

const styles = [
  { color: [1,0,0], radius: .1 },
  { color: [0,0,1], radius: .1 },
  { color: [0,1,0], radius: 0 },
];

describe('interactive atom aggregation', () => {
  it('accounts for every visible atom including repeated positions, sparse outliers and filtered types', () => {
    const slots = new Uint8Array(1_000_000);
    const positions = new Float32Array(3*slots.length);
    slots.fill(1, 0, 249_999);
    slots[slots.length-1] = 2;
    positions[3*(slots.length-2)] = -90;
    const input = { slots, positions, styles };
    const levels = navigationLevels(input);
    expect(levels).toHaveLength(2);
    // A gesture arriving ahead of the worker must look exactly the same
    // when its first level is replaced, including all per-cell counts.
    expect(navigationLevels(input, true)).toEqual([levels[0]]);
    for (const cells of levels) {
      expect(cells.represented).toBe(999_999);
      expect([...cells.counts]).toEqual([1, 999_998]);
      expect(cells.sites[0]).toBe(-90);
      expect(cells.sites[3]).toBeCloseTo(.1);
      expect(cells.sites[7+4]).toBeCloseTo(255*.75);
      expect(cells.sites[7+6]).toBeCloseTo(255*.25);
    }
  });

  it('keeps the nearest color, clips the next frame and clears stale pixels', () => {
    const [cells] = navigationLevels({ slots: new Uint8Array([0,1]), styles,
      positions: new Float32Array([0,0,-6, 0,0,-1]) });
    const buffer = navigationBuffer(41,41);
    const p = new PerspectiveCamera(50, 1, .01, 100).projectionMatrix;
    drawNavigation(buffer, cells, new Matrix4(), p, .01, 100);
    const i = (20*41+20)*4;
    expect(buffer.rgba[i+2]).toBeGreaterThan(0);
    expect(buffer.rgba[i]).toBe(0);
    drawNavigation(buffer, cells, new Matrix4(), p, 2, 100);
    expect(buffer.rgba[i]).toBeGreaterThan(0);
    drawNavigation(buffer, cells, new Matrix4(), p, 2, 5);
    expect(buffer.rgba.every(v => !v)).toBe(true);
  });

  it('rejects an undersized output view even when its backing buffer has room', () => {
    const data = new Uint8ClampedArray(64);
    expect(() => navigationBuffer(4, 4, data.subarray(0, 60))).toThrow(RangeError);
  });

  it.each([4, 1])('respects the output view at byte offset %i across level changes', offset => {
    const data = new Uint8ClampedArray(offset + 47*35*4 + 4).fill(17);
    const rgba = data.subarray(offset, -4);
    const buffer = navigationBuffer(47, 35, rgba);
    if (offset === 4) expect(buffer.owner.buffer).toBe(data.buffer);
    const levels = navigationLevels({
      positions: Float32Array.of(-1,0,-4, -1,.06,-4, 1,0,-4),
      slots: Uint8Array.of(0,1,1), styles,
    });
    const view = new Matrix4(), projection = new OrthographicCamera(-2,2,1.5,-1.5,.01,100).projectionMatrix;
    for (const cells of [levels[0], levels[1], levels[0]]) {
      const fresh = navigationBuffer(47, 35);
      drawNavigation(fresh, cells, view, projection, .01, 100);
      drawNavigation(buffer, cells, view, projection, .01, 100);
      expect(rgba).toEqual(fresh.rgba);
      expect(rgba.some(v => v === 255)).toBe(true);
      expect(data.subarray(0, offset).every(v => v === 17)).toBe(true);
      expect(data.subarray(-4).every(v => v === 17)).toBe(true);
    }
  });

  it('culls only fully hidden tiles, including holes, later near hits and odd-sized edges', () => {
    const camera = new OrthographicCamera(-3, 3, 2, -2, .01, 100);
    const positions = new Float32Array([0,0,-4, 1.5,0,-7, -.1,0,-6, -1,.2,-3, 2.8,1.8,-8]);
    const [cells] = navigationLevels({ positions, slots: Uint8Array.of(0,0,1,0,0),
      styles: [{ ...styles[0], radius: 1 }, styles[1]] });
    const buffer = navigationBuffer(25, 17);
    const expected = buffer.depth.slice().fill(Infinity);
    const view = new Matrix4();
    // An independent projection of each cell cannot be occluded by another.
    for (let j = 0; j < cells.sites.length; j += 7) {
      drawNavigation(buffer, { ...cells, sites: cells.sites.slice(j,j+7), normals: cells.normals.slice(0,3) },
        view, camera.projectionMatrix, camera.near, camera.far);
      for (let k = 0; k < expected.length; k++) expected[k] = Math.min(expected[k], buffer.depth[k]);
    }
    drawNavigation(buffer, cells, view, camera.projectionMatrix, camera.near, camera.far);
    expect(buffer.depth).toEqual(expected);
  });

  for (const camera of [new PerspectiveCamera(42, 1.5, .01, 100), new OrthographicCamera(-3,3,2,-2,.01,100)]) {
    it('matches the inset and zoom of the real ' + camera.type, () => {
      camera.position.set(0,0,7);
      camera.zoom = 1.2;
      camera.setViewOffset(300,200,10,15,270,180);
      camera.updateMatrixWorld();
      const point = new Vector3(.7,.4,0);
      const [cells] = navigationLevels({ positions: new Float32Array(point.toArray()),
        slots: new Uint8Array([0]), styles });
      const buffer = navigationBuffer(270,180);
      drawNavigation(buffer, cells, camera.matrixWorldInverse, camera.projectionMatrix, camera.near, camera.far);
      point.project(camera);
      const u = Math.floor((point.x+1)*135), v = Math.floor((1-point.y)*90);
      const k = v*270+u;
      expect(buffer.depth[k]).toBe(Math.min(...buffer.depth));
    });
  }
});
