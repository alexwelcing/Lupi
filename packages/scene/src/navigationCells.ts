import type { Matrix4 } from 'three';
import type { SphereStyle } from './sphereRaster';

export interface NavigationInput {
  positions: Float32Array;
  slots: Uint8Array;
  styles: SphereStyle[];
}

/** Each packed record is xyz, display radius, RGB. The counts are exact
 * membership, independent of projection, clipping and pixel coverage. */
export interface NavigationCells {
  sites: Float32Array;
  normals: Float32Array;
  counts: Uint32Array;
  represented: number;
}

const STRIDE = 7;

interface Grid {
  dim: number;
  bins: Uint32Array;
  sums: Float64Array;
  nonempty: number;
}

/** Build both levels in the worker, or just the first for cold input.
 * Use the visible coordinates, never a possibly padded, missing or
 * periodic simulation box. No stride sampling. */
export function navigationLevels(
  { positions: xyz, slots, styles }: NavigationInput, coarseOnly = false,
): NavigationCells[] {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0, j = 0; i < slots.length; i++, j += 3) {
    if (!styles[slots[i]].radius) continue;
    x0 = Math.min(x0, xyz[j]); x1 = Math.max(x1, xyz[j]);
    y0 = Math.min(y0, xyz[j+1]); y1 = Math.max(y1, xyz[j+1]);
    z0 = Math.min(z0, xyz[j+2]); z1 = Math.max(z1, xyz[j+2]);
  }
  const extent = Math.max(1e-9, x1-x0, y1-y0, z1-z0);
  // Accumulate both gesture resolutions in the same source pass. Their
  // boundaries do not nest, so merging fine bins would move atoms.
  const levels = (coarseOnly ? [24] : [24, 36]).map(dim => ({
    dim, scale: dim/extent, nonempty: 0,
    bins: new Uint32Array(dim ** 3),
    sums: new Float64Array(dim ** 3 * (STRIDE+1)),
  }));
  let represented = 0;
  for (let i = 0, j = 0; i < slots.length; i++, j += 3) {
    const { radius, color } = styles[slots[i]];
    if (!(radius > 0)) continue;
    const x = xyz[j]-x0, y = xyz[j+1]-y0, z = xyz[j+2]-z0;
    const moment = x*x+y*y+z*z;
    represented++;
    for (let level = 0; level < levels.length; level++) {
      const { dim, scale, bins, sums } = levels[level];
      const a = Math.min(dim-1, (x*scale)|0);
      const b = Math.min(dim-1, (y*scale)|0);
      const c = Math.min(dim-1, (z*scale)|0);
      const cell = (a*dim + b)*dim + c;
      if (!bins[cell]++) levels[level].nonempty++;
      const k = cell*(STRIDE+1);
      sums[k] += x; sums[k+1] += y; sums[k+2] += z;
      sums[k+3] += radius;
      sums[k+4] += color[0]; sums[k+5] += color[1]; sums[k+6] += color[2];
      sums[k+7] += moment;
    }
  }
  return levels.map(grid => compact(grid, represented, x0, y0, z0));
}

function compact({ dim, bins, sums, nonempty }: Grid, represented: number, x0: number, y0: number, z0: number) {
  const sites = new Float32Array(nonempty * STRIDE);
  const counts = new Uint32Array(nonempty);
  const normals = new Float32Array(nonempty*3);
  for (let cell = 0, out = 0; cell < bins.length; cell++) {
    const n = bins[cell];
    if (!n) continue;
    const k = cell*(STRIDE+1), off = out*STRIDE;
    const x = sums[k]/n, y = sums[k+1]/n, z = sums[k+2]/n;
    // RMS spread is zero for an isolated atom. Cap projected area at
    // the sum of individual disc areas for a sparsely occupied cell.
    const spread = Math.sqrt(Math.max(0, sums[k+7]/n - (x*x+y*y+z*z)));
    const r = sums[k+3]/n;
    sites[off] = x + x0; sites[off+1] = y + y0; sites[off+2] = z + z0;
    sites[off+3] = Math.min(r + 1.12*spread, r*Math.sqrt(n));
    for (let channel = 4; channel <= 6; channel++) sites[off+channel] = 255*sums[k+channel]/n;
    // Use the outside of the occupied volume for lighting. Shading each
    // bin as a giant atom creates artificial stripes across flat crystals.
    const a = Math.floor(cell/(dim*dim)), b = Math.floor(cell/dim)%dim, c = cell%dim;
    const normal = (axis: number, stride: number) =>
      Number(axis > 0 && bins[cell-stride] > 0) - Number(axis < dim-1 && bins[cell+stride] > 0);
    const nx = normal(a, dim*dim), ny = normal(b, dim), nz = normal(c, 1);
    const length = Math.sqrt(nx*nx + ny*ny + nz*nz) || 1;
    normals[3*out] = nx/length;
    normals[3*out+1] = ny/length;
    normals[3*out+2] = nz/length;
    counts[out++] = n;
  }
  return { sites, normals, counts, represented };
}

export function navigationBuffer(width: number, height: number, rgba = new Uint8ClampedArray(width*height*4)) {
  const size = width*height;
  const tiles = ((width+1)>>1)*((height+1)>>1);
  if (rgba.length < size*4) throw new RangeError('Incomplete navigation image');
  // A pixel needs an owner only until it receives its final color. ImageData
  // is aligned, but callers can also supply an unaligned subarray.
  const owner = rgba.byteOffset % 4 ? new Uint32Array(size) : new Uint32Array(rgba.buffer, rgba.byteOffset, size);
  return {
    width, height, rgba, back: new Float32Array(tiles),
    depth: new Float32Array(size), owner,
  };
}

/** A tile's farthest depth can only get nearer as we draw. Reuse the
 * cached bound when it proves occlusion. Otherwise read the four current
 * depths. A hole (Infinity) or partial tile cannot hide anything. */
function occluded(buffer: ReturnType<typeof navigationBuffer>, pitch: number, front: number,
  left: number, right: number, top: number, bottom: number) {
  const { back, depth, width } = buffer;
  if ((right|1) >= width || (bottom|1) >= buffer.height) return false;
  for (let y = top>>1; y <= bottom>>1; y++) {
    const base = y*pitch, end = base + (right>>1);
    for (let t = base + (left>>1); t <= end; t++) {
      if (back[t] > front) {
        const i = (y*width + (t-base))*2;
        const limit = Math.max(depth[i], depth[i+1], depth[i+width], depth[i+width+1]);
        back[t] = limit;
        if (limit > front) return false;
      }
    }
  }
  return true;
}

/** Project into a bounded, independently depth-tested surface. Shade only
 * winning pixels, never allocate per site and preserve camera view offsets.
 * The canvas origin is upper left (unlike the GPU's texture coordinates). */
export function drawNavigation(
  buffer: ReturnType<typeof navigationBuffer>, cells: NavigationCells,
  view: Matrix4, projection: Matrix4, near: number, far: number,
) {
  const { width, height, depth, rgba, owner } = buffer;
  const { sites, normals } = cells;
  const m = view.elements, p = projection.elements;
  const perspective = p[15] === 0;
  const sx = p[0]*width*.5, sy = p[5]*height*.5;
  const ox = width*.5*(1 + (perspective ? -p[8] : p[12])) - .5;
  const oy = height*.5*(1 - (perspective ? -p[9] : p[13])) - .5;
  const { back } = buffer;
  const pitch = (width+1)>>1;
  back.fill(Infinity);
  depth.fill(Infinity);
  rgba.fill(0);
  let closest = Infinity, deepest = -Infinity;
  let first = height, last = -1;
  const lx = -.42*m[0]+.55*m[1]+.71*m[2], ly = -.42*m[4]+.55*m[5]+.71*m[6], lz = -.42*m[8]+.55*m[9]+.71*m[10];
  // Walk the compacted grid from the camera side. A depth test still
  // decides every pixel, but a front-to-back traversal avoids most stores.
  const reverse = m[2] + m[6] + m[10] > 0;
  const stride = reverse ? -STRIDE : STRIDE;
  for (let j = reverse ? sites.length-STRIDE : 0; j >= 0 && j < sites.length; j += stride) {
    const x = sites[j], y = sites[j+1], z = sites[j+2], r = sites[j+3];
    const d = -(x*m[2] + y*m[6] + z*m[10] + m[14]);
    if (d+r < near || d-r > far || d <= 0) continue;
    const f = perspective ? 1/d : 1;
    const u = ox + sx*f*(x*m[0]+y*m[4]+z*m[8]+m[12]);
    const v = oy - sy*f*(x*m[1]+y*m[5]+z*m[9]+m[13]);
    const radius = Math.max(.708, r*sy*f);
    if (u+radius < 0 || v+radius < 0 || u-radius >= width || v-radius >= height) continue;
    const front = Math.max(near, d - r);
    closest = Math.min(front, closest);
    deepest = Math.max(d + r, deepest);
    const top = Math.max(0, Math.ceil(v-radius)), bottom = Math.min(height-1, Math.floor(v+radius));
    const left = Math.max(0, Math.ceil(u-radius)), right = Math.min(width-1, Math.floor(u+radius));
    if (occluded(buffer, pitch, front, left, right, top, bottom)) continue;
    first = Math.min(first, top);
    last = Math.max(last, bottom);
    // Scanline span of the projected footprint. Reject occluded fragments
    // before the depth interpolation; use a parabolic cap in motion only.
    const rr = radius*radius, curvature = r/rr;
    for (let row = top; row <= bottom; row++) {
      const dy = row-v, w = Math.sqrt(rr-dy*dy);
      const left = Math.max(0, Math.ceil(u-w)), right = Math.min(width-1, Math.floor(u+w));
      const rowDepth = front + dy*dy*curvature;
      for (let col = left, k = row*width + col; col <= right; col++, k++) {
        if (depth[k] <= rowDepth) continue;
        const dx = col-u, surface = rowDepth + dx*dx*curvature;
        if (surface >= depth[k] || surface > far) continue;
        depth[k] = surface;
        owner[k] = j;
      }
    }
  }
  // Reuse the float32 light value along a run of pixels from one cell.
  // Read each owner before replacing it with its final RGBA.
  let previous = -1, light = 0;
  const fade = .72/Math.max(deepest-closest, 1e-6);
  for (let k = first*width, end = (last+1)*width; k < end; k++) {
    const d = depth[k];
    if (d === Infinity) continue;
    const j = owner[k];
    if (previous !== j) {
      previous = j;
      const n = (j/STRIDE)*3;
      light = Math.fround(.77 + .19*Math.max(0, normals[n]*lx + normals[n+1]*ly + normals[n+2]*lz));
    }
    const lit = light * (1-fade*(d-closest));
    rgba[4*k] = sites[j+4]*lit;
    rgba[4*k+1] = sites[j+5]*lit;
    rgba[4*k+2] = sites[j+6]*lit;
    rgba[4*k+3] = 255;
  }
}
