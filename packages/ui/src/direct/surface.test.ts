import { PerspectiveCamera } from 'three';
import { expect, it, vi } from 'vitest';
import { moleculeRaster } from '@atlas/scene/moleculeRaster';
import { createSurface } from './surface';
import { homeOpening } from './homeOpening';
import * as comfort from '../motion/comfortState';
import type { DirectStructure } from './model';

it('matches an uncropped view after interrupting a refinement and moving the molecule', () => {
  const model: DirectStructure = {
    positions: Float32Array.of(-.8, -.6, -.25, .8, .6, .25),
    slots: Uint8Array.of(0, 0), styles: [{ z: 6, symbol: 'C', radius: .47, color: [.6, .7, .8] }],
    bonds: Int32Array.of(0, 1), bondRadius: .12, center: [0, 0, 0], diagonal: Math.sqrt(4.25), radius: 1.51,
  };
  const stage = document.createElement('div');
  stage.innerHTML = '<div class="direct-shadow"></div><canvas></canvas>';
  const canvas = stage.querySelector('canvas')!;
  const width = 487, height = 375;
  stage.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  const ctx = canvas.getContext('2d')!;
  vi.spyOn(canvas, 'getContext').mockReturnValue(ctx);
  vi.stubGlobal('ImageData', function(data: number | Uint8ClampedArray, w: number, h: number) {
    return typeof data === 'number' ? ctx.createImageData(data, w) : { data, width: w, height: h };
  });

  // Preserve pixels outside each upload, as a canvas does between resizes.
  let screen = new ImageData(width, height);
  let buffer: ArrayBufferLike | undefined;
  let uploaded = 0;
  ctx.clearRect = (x, y, w, h) => {
    for (let i = y; i < y+h; i++) screen.data.fill(0, 4*(i*screen.width+x), 4*(i*screen.width+x+w));
  };
  ctx.putImageData = (image: ImageData, x: number, y: number) => {
    buffer = image.data.buffer;
    uploaded = image.width * image.height;
    // CSS padding still belongs to the full hit target. Composite the
    // cropped result back at its physical pixel offset for comparison.
    const edge = (n: string) => 2 * (parseFloat(n) || 0);
    const left = edge(canvas.style.paddingLeft), top = edge(canvas.style.paddingTop);
    const w = canvas.width + left + edge(canvas.style.paddingRight);
    const h = canvas.height + top + edge(canvas.style.paddingBottom);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + image.width).toBeLessThanOrEqual(canvas.width);
    expect(y + image.height).toBeLessThanOrEqual(canvas.height);
    if (screen.width !== w || screen.height !== h) screen = new ImageData(w, h);
    x += left;
    y += top;
    for (let i = 0, row = image.width*4; i < image.height; i++) {
      screen.data.set(image.data.subarray(i*row, (i+1)*row), 4*((y+i)*screen.width+x));
    }
  };

  vi.useFakeTimers();
  const surface = createSurface(canvas, model, vi.fn(), vi.fn());
  try {
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextTimer(); // First strip started, motion pixels still on screen.
    expect(screen.width).toBe(width);
    const frame = { x: 137, y: -18, scale: .82 };
    const camera = new PerspectiveCamera(50, width/height, .01, 10_000);
    camera.position.fromArray(surface.pose().cameraPosition);
    camera.updateMatrixWorld();
    function check(view: typeof frame, scale = 1) {
      if (scale === 1) {
        surface.frame(view);
        vi.advanceTimersToNextFrame();
      } else vi.advanceTimersByTime(500);
      camera.zoom = view.scale;
      camera.updateProjectionMatrix();
      camera.projectionMatrix.elements[8] = -2*view.x/width;
      camera.projectionMatrix.elements[9] = 2*view.y/height;
      const full = new ImageData(width*scale, height*scale);
      moleculeRaster(full, 2)(model.positions, model.slots, model.styles, { pairs: model.bonds, radius: model.bondRadius },
        camera.matrixWorldInverse, camera.projectionMatrix, camera.near, camera.far);
      expect(screen.data.length).toBe(full.data.length);
      expect(screen.data.findIndex((v, i) => v !== full.data[i]), `First mismatched byte at ${scale}×`).toBe(-1);
    }
    check(frame);
    const large = uploaded;
    // Cross an edge of the last upload, then move clear of it. The
    // shrinking patch must erase every old pixel on all four sides.
    check({ x: 124, y: 8, scale: .32 });
    expect(uploaded).toBeLessThan(large);
    check({ x: -163, y: 76, scale: .32 });
    check(frame);
    check(frame, 2);
    expect(canvas.width * canvas.height).toBeLessThan(screen.width * screen.height);
    const settled = buffer;
    surface.frame({ ...frame, scale: .6 });
    vi.advanceTimersToNextFrame();
    expect(canvas.style.padding).toBe('');
    expect(buffer).toBe(settled);
    vi.advanceTimersByTime(500);
    expect(buffer).toBe(settled);
    vi.advanceTimersByTime(2100);
    // Rounding a cropped edge on a fractional display can shift the
    // molecule relative to the field and to screen-space picking.
    vi.stubGlobal('devicePixelRatio', 2.75);
    surface.frame(frame);
    vi.advanceTimersToNextFrame();
    expect(buffer).not.toBe(settled);
    vi.advanceTimersByTime(500);
    expect(canvas.style.padding).toBe('');
    expect([canvas.width, canvas.height]).toEqual([2*width, 2*height]);
  } finally {
    surface.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('allows zooming both ways when the atom centres span zero', () => {
  const stage = document.createElement('div');
  stage.innerHTML = '<div class="direct-shadow"></div><canvas></canvas>';
  stage.getBoundingClientRect = () => new DOMRect(0, 0, 500, 400);
  const canvas = stage.querySelector('canvas')!;
  const surface = createSurface(canvas, {
    positions: Float32Array.of(0, 0, 0), slots: Uint8Array.of(0),
    styles: [{ z: 6, symbol: 'C', radius: .4, color: [.6, .7, .8] }],
    bonds: new Int32Array(0), bondRadius: .12, center: [0, 0, 0], diagonal: 0, radius: .4,
  }, vi.fn(), vi.fn());
  const distance = () => Math.hypot(...surface.pose().cameraPosition);
  const wheel = (deltaY: number) => canvas.dispatchEvent(new WheelEvent('wheel', {
    bubbles: true, deltaY, clientX: 250, clientY: 200,
  }));
  try {
    const fit = distance();
    wheel(-120);
    expect(distance()).toBeLessThan(fit);
    surface.reset();
    wheel(120);
    expect(distance()).toBeGreaterThan(fit);
  } finally {
    surface.dispose();
  }
});

it('holds field refinement until all pointers and the inspector release the surface', () => {
  const stage = document.createElement('div');
  stage.innerHTML = '<div class="direct-shadow"></div><canvas></canvas>';
  const canvas = stage.querySelector('canvas')!;
  const surface = createSurface(canvas, {
    positions: Float32Array.of(0, 0, 0), slots: Uint8Array.of(0),
    styles: [{ z: 6, symbol: 'C', radius: .4, color: [.6, .7, .8] }],
    bonds: new Int32Array(0), bondRadius: .12, center: [0, 0, 0], diagonal: 0, radius: .4,
  }, vi.fn(), vi.fn());
  const hold = vi.fn();
  const pointer = (type: string, pointerId: number) => canvas.dispatchEvent(new PointerEvent(type, {
    bubbles: true, pointerId, pointerType: 'touch', clientX: 40*pointerId, clientY: 10,
  }));
  try {
    pointer('pointerdown', 1);
    surface.overlay(vi.fn(), hold);
    expect(hold).toHaveBeenLastCalledWith(true);
    pointer('pointerdown', 2);
    pointer('pointerup', 1);
    expect(hold).toHaveBeenLastCalledWith(true);
    surface.pause(true);
    pointer('pointercancel', 2);
    expect(hold).toHaveBeenLastCalledWith(true);
    surface.pause(false);
    expect(hold).toHaveBeenLastCalledWith(false);
    surface.overlay();
    hold.mockClear();
    surface.pause(true);
    expect(hold).not.toHaveBeenCalled();
  } finally {
    surface.dispose();
  }
});

it('preserves the bond midpoint colour when an asymmetric pair changes the crop', () => {
  const stage = document.createElement('div');
  stage.innerHTML = '<div class="direct-shadow"></div><canvas></canvas>';
  const canvas = stage.querySelector('canvas')!;
  const width = 269, height = 143;
  stage.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  const ctx = canvas.getContext('2d')!;
  vi.spyOn(canvas, 'getContext').mockReturnValue(ctx);
  vi.stubGlobal('ImageData', function(data: Uint8ClampedArray, w: number, h: number) {
    return { data, width: w, height: h };
  });
  const model: DirectStructure = {
    positions: Float32Array.of(-1.1803975, 0, 0, 1.1803975, 0, 0),
    styles: [
      { z: 17, symbol: 'Cl', radius: .51, color: [0, 1, 0] },
      { z: 11, symbol: 'Na', radius: .7, color: [0, 0, 1] },
    ],
    slots: Uint8Array.of(0, 1), bonds: Int32Array.of(0, 1), bondRadius: .12,
    center: [0, 0, 0], diagonal: 2.360795, radius: 1.8803975105285644,
  };
  let pixel: number[] = [];
  ctx.putImageData = (image: ImageData, x: number, y: number) => {
    const k = 4*((71 - y)*image.width + 134 - x);
    pixel = [...image.data.subarray(k, k+4)];
  };
  vi.useFakeTimers();
  const surface = createSurface(canvas, model, vi.fn(), vi.fn());
  try {
    vi.advanceTimersToNextFrame();
    // On the split itself the shared ray caster picks the second endpoint.
    expect(pixel[2]).toBeGreaterThan(pixel[1]);
    expect(pixel[3]).toBe(255);
  } finally {
    surface.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

function fromHome(test: (subject: {
  canvas: HTMLCanvasElement; surface: ReturnType<typeof createSurface>; shots: Uint8ClampedArray[];
  first: ReturnType<typeof vi.fn>; tap: ReturnType<typeof vi.fn>; abort: AbortController;
}) => void, still = false) {
  const stage = document.body.appendChild(document.createElement('div'));
  stage.innerHTML = '<div class="direct-shadow"></div><canvas></canvas>';
  stage.getBoundingClientRect = () => new DOMRect(0, 0, 201, 121);
  const canvas = stage.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const shots: Uint8ClampedArray[] = [];
  vi.spyOn(canvas, 'getContext').mockReturnValue(ctx);
  ctx.putImageData = image => { shots.push(image.data.slice()); };
  vi.stubGlobal('ImageData', function(data: number | Uint8ClampedArray, width: number, height: number) {
    return typeof data === 'number' ? ctx.createImageData(data, width) : { data, width, height };
  });
  const animate = vi.spyOn(comfort, 'glidesAnimate').mockReturnValue(!still);
  const model: DirectStructure = {
    positions: Float32Array.of(5, 2, 1, 5, 2, 2, 5, 2, 3), slots: Uint8Array.of(0, 0, 0),
    styles: [{ z: 6, symbol: 'C', radius: .36, color: [.64, .66, .68] }],
    bonds: Int32Array.of(0, 1, 1, 2), bondRadius: .12, center: [5, 2, 2], diagonal: 2, radius: 1.36,
  };
  const first = vi.fn(() => shots.length);
  const tap = vi.fn();
  const abort = new AbortController();
  vi.useFakeTimers();
  const surface = createSurface(canvas, model, tap, vi.fn(), homeOpening(model, { cameraFov: 40 }, {
    galleryId: 'sample', source: 'finder', viewDir: [1, 0, 0], bodyOmegaY: 0, ink: true, t: 0,
  }, abort.signal, first));
  try {
    test({ canvas, surface, shots, first, tap, abort });
  } finally {
    surface.dispose();
    stage.remove();
    animate.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
}

it('frames an inset and hands off the actual drawing at its tile orientation', () => {
  let lit: Uint8ClampedArray;
  fromHome(({ surface, shots, first }) => {
    expect(first).not.toHaveBeenCalled();
    surface.frame({ x: 0, y: -12, scale: .8 });
    vi.advanceTimersToNextFrame();
    expect(first).toHaveReturnedWith(1);
    const { cameraPosition, cameraTarget, cameraFov } = surface.pose();
    expect(cameraFov).toBe(40);
    expect(cameraTarget).toEqual([5, 2, 2]);
    expect(cameraPosition[0]).toBeGreaterThan(5);
    expect(cameraPosition[1]).toBeCloseTo(2, 12);
    expect(cameraPosition[2]).toBeCloseTo(2, 12);
    vi.advanceTimersByTime(190);
    expect(shots).toHaveLength(1);
    vi.advanceTimersByTime(550);
    const middle = shots.at(-1)!;
    vi.advanceTimersByTime(610);
    lit = shots.at(-1)!;
    expect(first).toHaveBeenCalledTimes(1);
    expect(middle.some((c, i) => c !== shots[0][i])).toBe(true);
    expect(middle.some((c, i) => c !== lit[i])).toBe(true);
    expect(shots[0].every((c, i) => i%4 !== 3 || c === lit[i])).toBe(true);
  });
  fromHome(({ surface, shots }) => {
    surface.frame({ x: 0, y: -12, scale: .8 });
    vi.advanceTimersToNextFrame();
    expect(shots[0].length).toBe(lit.length);
    expect(shots[0].every((c, i) => c === lit[i])).toBe(true);
  }, true);
});

it.each(['tap', 'drag', 'wheel'])('honours the first %s during the ink hold', input => {
  fromHome(({ canvas, surface, shots, tap }) => {
    vi.advanceTimersToNextFrame();
    const before = surface.pose().cameraPosition;
    const pointer = (type: string, clientX: number) => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 7, pointerType: 'touch', clientX, clientY: 60,
    }));
    if (input === 'wheel') {
      canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -90, clientX: 100, clientY: 60 }));
    } else {
      pointer('pointerdown', 100);
      if (input === 'drag') pointer('pointermove', 116);
      pointer('pointerup', input === 'drag' ? 116 : 100);
    }
    expect(shots).toHaveLength(2);
    expect(shots[1].some((v,i) => v !== shots[0][i])).toBe(true);
    if (input === 'tap') expect(tap).toHaveBeenCalledWith(1, false);
    else expect(surface.pose().cameraPosition).not.toEqual(before);
  });
});

it('cancels the opening animation on Back without repainting a stale file', () => {
  fromHome(({ shots, abort }) => {
    vi.advanceTimersByTime(380);
    const count = shots.length;
    expect(count).toBeGreaterThan(1);
    abort.abort();
    vi.advanceTimersByTime(2400);
    expect(shots).toHaveLength(count);
  });
});
