import type { ViewFraming } from '../camera/viewInset';
import type { Vec3 } from '../subatomic/data';
import type { Slice } from '../subatomic/fieldSlice';

export interface DirectView {
  m: Float64Array;
  width: number;
  height: number;
  inset: ViewFraming;
  tangent: number;
  near: number;
  far: number;
}

/** Same camera-plane intersection as fieldSlice. The direct surface has
 * an orthonormal view transform and a perspective lens. Use its entire
 * viewport, including sheet offsets, independent of the atom raster crop. */
export function directSlice({ m, width, height, inset, tangent, near, far }: DirectView,
  positions: Float32Array, index: number, pixels: number): Slice | null {
  const x = positions[3*index], y = positions[3*index+1], z = positions[3*index+2];
  const eye = (i: number) => x*m[i] + y*m[i+4] + z*m[i+8] + m[i+12];
  const depth = -eye(2);
  if (depth < near || depth > far) return null;
  const unit = 2*depth*tangent / (height*inset.scale);
  const spanX = width*unit, spanY = height*unit;
  const step = Math.max(spanX, spanY)/pixels;
  if (!(step > 0) || !Number.isFinite(step)) return null;
  const right: Vec3 = [m[0], m[4], m[8]], up: Vec3 = [m[1], m[5], m[9]];
  const dx = -inset.x*unit - eye(0), dy = inset.y*unit - eye(1);
  const shift = (i: number) => dx*right[i] + dy*up[i];
  const center: Vec3 = [x+shift(0), y+shift(1), z+shift(2)];
  // Remove an equal number of samples from opposite edges of the square.
  // Keep the original lattice and a half-step beyond each viewport edge
  // for bilinear interpolation. The longer axis stays at full resolution.
  const samples = (span: number) => pixels - 2*Math.max(0, Math.floor((pixels - span/step - 1)/2));
  return { spanX, spanY, plane: { center, right, up, width: samples(spanX), height: samples(spanY), step } };
}
