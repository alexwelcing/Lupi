import { moleculeRaster } from './moleculeRaster';

/**
 * A navigation canvas keeps its own image and depth buffers across poses.
 * Bound writes with the same clipped boxes used by the ray caster, including
 * partially visible sticks. No second projection or pixel scan is needed.
 */
export function navigationMolecule(image: ImageData, atomCount: number) {
  const { width, height, data } = image;
  let left = width, top = height, right = 0, bottom = 0;
  let lastFar: number | undefined;
  const draw = moleculeRaster(image, atomCount, undefined, undefined, {
    reset(depth, far) {
      // One contiguous fill per buffer. Untouched depth is already at the
      // far plane unless the lens changed since the previous draw.
      if (far !== lastFar) depth.fill(far);
      else depth.fill(far, top * width, bottom * width);
      lastFar = far;
      data.fill(0, 4 * top * width, 4 * bottom * width);
      left = width;
      top = height;
      right = bottom = 0;
    },
    include(x0, y0, x1, y1) {
      left = Math.min(left, x0);
      top = Math.min(top, y0);
      right = Math.max(right, x1 + 1);
      bottom = Math.max(bottom, y1 + 1);
    },
  });

  function upload(ctx: CanvasRenderingContext2D) {
    // A field or selection ring may extend beyond both molecule footprints.
    // Clear the canvas before compositing those overlays again.
    if (left || top || right < width || bottom < height) ctx.clearRect(0, 0, width, height);
    if (right > left) ctx.putImageData(image, 0, 0, left, top, right - left, bottom - top);
  }
  return { draw, upload };
}
