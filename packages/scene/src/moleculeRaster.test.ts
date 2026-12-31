import { Matrix4, OrthographicCamera, PerspectiveCamera, Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { navigationMolecule } from './navigationMolecule';
import { moleculeRaster } from './moleculeRaster';
import type { PickBonds } from './atomPick';

const red = { radius: .45, color: [1,0,0] };
const blue = { radius: .45, color: [0,0,1] };
const hidden = { ...blue, radius: 0 };
const stick: PickBonds = { pairs: Int32Array.of(0,1), radius: .16 };
const side = 201;
function target(n: number) {
  const data = new Uint8ClampedArray(4*side*side);
  const hits = new Uint32Array(side * side);
  const draw = moleculeRaster({ width: side, height: side, data, colorSpace: 'srgb' }, n, hits);
  const pixel = (x: number,y: number) => {
    const offset = 4*(y*side+x);
    return data.slice(offset,offset+4);
  };
  return { draw, pixel, owner: (x: number, y: number) => hits[y*side+x] - 1 };
}

describe('individual atoms in motion', () => {
  it('uploads only the visible patch and never retains an earlier atom, overlay or depth', () => {
    const width = 121, height = 85;
    const image = () => ({
      data: new Uint8ClampedArray(4 * width * height), width, height, colorSpace: 'srgb' as const,
    });
    const reference = image(), screen = image();
    const full = moleculeRaster(reference, 2);
    const motion = navigationMolecule(image(), 2);
    const view = new Matrix4();
    const projection = new PerspectiveCamera(54, width / height, .1, 100).projectionMatrix;
    const slots = Uint8Array.of(0,1);
    let copied = 0;
    const ctx = {
      clearRect() { screen.data.fill(0); },
      putImageData(src: ImageData, _x: number, _y: number, x: number, y: number, w: number, h: number) {
        copied += w * h;
        for (let row = y; row < y+h; row++) {
          const a = 4 * (width*row + x);
          screen.data.set(src.data.subarray(a, a+4*w), a);
        }
      },
    } as CanvasRenderingContext2D;
    function paint(x: number, y: number, z: number, far: number) {
      // Simulate selection or field paint outside the last molecule.
      screen.data.fill(255);
      copied = 0;
      const positions = Float32Array.of(x, y, z, x+.85, y+.45, z-.2);
      full(positions, slots, [red,blue], stick, view, projection, .1, far);
      motion.draw(positions, slots, [red,blue], stick, view, projection, .1, far);
      motion.upload(ctx);
      expect(screen.data.every((v,i) => v === reference.data[i])).toBe(true);
    }
    paint(-1.4, -.9, -6, 9);
    expect(copied).toBeGreaterThan(0);
    expect(copied).toBeLessThan(width * height / 4);
    paint(1.1, 1.2, -5, 9);
    paint(-6, 0, -5, 9);
    expect(copied).toBe(0);
    paint(-7, 0, -5, 9);
    paint(-.5, 0, -15, 30);
    paint(-.4, -.2, -.8, 30);
    paint(-.4, -.2, -7, 30);
    paint(0, 0, -6, 1);
  });

  for (const camera of [new PerspectiveCamera(50,1,.1,80), new OrthographicCamera(-2,2,2,-2,.1,80)]) {
    const p = camera.projectionMatrix;
    it('depth-tests atoms against both halves of a stick in ' + camera.type, () => {
      const { draw, pixel, owner } = target(3);
      const xyz = Float32Array.of(-1.4,0,-4, 1.4,0,-4, 0,0,-7);
      const slots = Uint8Array.of(0,1,0);
      const paint = (bonds: PickBonds | null) => draw(xyz,slots,[red,blue],bonds,new Matrix4(),p,.1,80);
      paint(stick);
      expect(pixel(78,100)[0]).toBeGreaterThan(pixel(78,100)[2]);
      expect(pixel(122,100)[0]).toBeLessThan(pixel(122,100)[2]);
      expect(owner(78,100)).toBe(0);
      expect(owner(122,100)).toBe(1);
      xyz[8] = -3;
      paint(stick);
      expect(owner(107,100)).toBe(2);
      expect(pixel(107,100)[0]).toBeGreaterThan(pixel(107,100)[2]);
      paint(null);
      expect(pixel(140,100)[3]).toBe(0);
      expect(owner(140,100)).toBe(-1);
    });
  }

  it('matches each off-axis sphere ray in a short strip reusing a longer depth buffer', () => {
    const width = 65, height = 19, count = width * height;
    const camera = new PerspectiveCamera(65, 1, .1, 100);
    camera.setViewOffset(180, 180, 112, 108, width, height);
    const center = new Vector3(1, -.5, -2.5);
    const depth = new Float32Array(count * 2).fill(-1);
    const hits = new Uint32Array(count);
    const data = new Uint8ClampedArray(count * 4);
    const draw = moleculeRaster({ width, height, data, colorSpace: 'srgb' }, 1, hits, depth);
    draw(Float32Array.from(center.toArray()), Uint8Array.of(0), [red], null, new Matrix4(), camera.projectionMatrix, .1, 100);

    const ray = new Ray();
    const expected = hits.map((_, i) => {
      ray.direction.set((2*(i % width)+1)/width-1, 1-(2*Math.floor(i/width)+1)/height, 0)
        .unproject(camera).normalize();
      return ray.distanceSqToPoint(center) <= red.radius ** 2 ? 1 : 0;
    });
    expect(expected).toContain(1);
    expect(expected).toContain(0);
    expect(hits).toEqual(expected);
    expect(depth[count]).toBe(-1);
  });

  it('honors hidden styles, collapsed bonds, clipping and a camera inset', () => {
    const { draw, pixel } = target(2);
    const camera = new PerspectiveCamera(48,1,.1,100);
    camera.setViewOffset(220,220,18,3,side,side);
    const pos = new Vector3(.65,0,-4).project(camera);
    const x = Math.floor((pos.x+1)*side/2), y = Math.floor((1-pos.y)*side/2);
    const paint = (far: number) => draw(Float32Array.of(.65,0,-4,-1,0,-4),Uint8Array.of(0,1),
      [red,hidden],{ ...stick, radii:[0] },new Matrix4(),camera.projectionMatrix,.1,far);
    expect(paint(10)).toBe(1);
    expect(pixel(x,y)[3]).toBe(255);
    expect(pixel(85,y)[3]).toBe(0);
    paint(1);
    expect(pixel(x,y)[3]).toBe(0);
  });

  it('matches the picker on distant bonds, invalid pairs and near-clipped atoms', () => {
    const { draw, pixel } = target(2);
    const camera = new OrthographicCamera(-2,2,2,-2,.1,300);
    const bonds = { ...stick, pairs: Int32Array.of(0,1,0,77), fadeStart: 60, fadeEnd: 200 };
    const paint = (z: number) => draw(Float32Array.of(-1,0,z, 1,0,z),Uint8Array.of(0,1),
      [red,blue],bonds,new Matrix4(),camera.projectionMatrix,.1,300);
    paint(-130);
    expect(pixel(100,100)[3]).toBeCloseTo(128, 0);
    paint(-201);
    expect(pixel(100,100)[3]).toBe(0);
    expect(pixel(50,100)[3]).toBe(255);
    paint(-.5);
    expect(pixel(42,100)[3]).toBe(0);
  });

  it('keeps exposed stick pixels and owners when shortening the bounds under endpoint atoms', () => {
    const camera = new PerspectiveCamera(54, 1, .1, 100);
    const xyz = Float32Array.of(-.9,-.6,-3, 1.35,.68,-4.5);
    const slots = Uint8Array.of(0,1);
    const n = 77;
    const render = (styles: typeof red[], bonds: PickBonds | null, near: number) => {
      const data = new Uint8ClampedArray(4*n*n);
      const hits = new Uint32Array(n*n);
      const depth = new Float32Array(n*n);
      const draw = moleculeRaster({ width: n, height: n, data, colorSpace: 'srgb' }, 2, hits, depth);
      draw(xyz,slots,styles,bonds,new Matrix4(),camera.projectionMatrix,near,100);
      return { rgba: new Uint32Array(data.buffer), hits, depth };
    };
    // The higher near plane removes the red atom, exposing the stick under it.
    for (const near of [.1, 2.7]) {
      const styles = [red, { ...blue, radius: .66 }];
      const atoms = render(styles, null, near);
      const bond = render(styles.map(s => ({ ...s, radius: 0 })), stick, near);
      const both = render(styles, stick, near);
      const expected = (k: number) => bond.depth[k] < atoms.depth[k] ? bond : atoms;
      expect(bond.hits.some((id,k) => id && expected(k) === bond)).toBe(true);
      for (const field of ['rgba', 'hits', 'depth'] as const) {
        expect(both[field]).toEqual(atoms[field].map((_,k) => expected(k)[field][k]));
      }
    }
  });

  it('preserves coordination gaps and the end-on cylinder cap', () => {
    const { draw, pixel } = target(2);
    const camera = new OrthographicCamera(-1.005,1.005,1.005,-1.005,.1,100);
    const paint = (xyz: number[]) => draw(Float32Array.from(xyz),Uint8Array.of(0,1),
      [red,blue].map(s => ({...s, radius:.02})),{ ...stick,kinds:[1] },new Matrix4(),camera.projectionMatrix,.1,100);
    paint([-.75,0,-4,.75,0,-4]);
    expect(pixel(35,100)[3]).toBe(255);
    expect(pixel(48,100)[3]).toBe(0);
    expect(pixel(152,100)[3]).toBe(0);
    paint([0,0,-5,0,0,-3]);
    expect(pixel(105,100)[2]).toBeGreaterThan(pixel(105,100)[0]);
  });
});
