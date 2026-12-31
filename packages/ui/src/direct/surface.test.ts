import { PerspectiveCamera } from 'three';
import { expect, it, vi } from 'vitest';
import { moleculeRaster } from '@atlas/scene/moleculeRaster';
import { createSurface } from './surface';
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
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  const ctx = canvas.getContext('2d')!;
  vi.spyOn(canvas, 'getContext').mockReturnValue(ctx);
  vi.stubGlobal('ImageData', function(data: number | Uint8ClampedArray, w: number, h: number) {
    return typeof data === 'number' ? ctx.createImageData(data, w) : { data, width: w, height: h };
  });

  // Preserve pixels outside each upload, as a canvas does between resizes.
  let screen = new ImageData(width, height);
  ctx.clearRect = (x, y, w, h) => {
    for (let i = y; i < y+h; i++) screen.data.fill(0, 4*(i*screen.width+x), 4*(i*screen.width+x+w));
  };
  ctx.putImageData = (image: ImageData, x: number, y: number) => {
    if (screen.width !== canvas.width || screen.height !== canvas.height) screen = new ImageData(canvas.width, canvas.height);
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
    surface.frame(frame);
    const camera = new PerspectiveCamera(50, width/height, .01, 10_000);
    camera.position.fromArray(surface.pose().cameraPosition);
    camera.updateMatrixWorld();
    camera.zoom = frame.scale;
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] = -2*frame.x/width;
    camera.projectionMatrix.elements[9] = 2*frame.y/height;

    for (const scale of [1, 2]) {
      if (scale === 1) vi.advanceTimersToNextFrame();
      else vi.runAllTimers();
      const full = new ImageData(width*scale, height*scale);
      moleculeRaster(full, 2)(model.positions, model.slots, model.styles, { pairs: model.bonds, radius: model.bondRadius },
        camera.matrixWorldInverse, camera.projectionMatrix, camera.near, camera.far);
      expect(screen.data.length).toBe(full.data.length);
      expect(screen.data.findIndex((v, i) => v !== full.data[i]), `First mismatched byte at ${scale}×`).toBe(-1);
    }
  } finally {
    surface.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
