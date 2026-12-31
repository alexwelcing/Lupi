import { hexToRgb } from '@atlas/core';
import type { AtomsOptimizedProps } from './AtomsOptimized';
import { COLORMAPS } from './constants';
import { buildTypeRenderTable, resolveSlotRadius } from './typeRenderTable';
import type { Matrix4 } from 'three';

export interface SphereBuffer {
  width: number;
  height: number;
  rgba: Uint8Array;
  depth: Float32Array;
}

export interface SphereStyle {
  radius: number;
  color: readonly number[];
}

const staticSources = new WeakMap<AtomsOptimizedProps["frame"], { slots: Uint8Array; table: ReturnType<typeof buildTypeRenderTable> }>();

export function sphereSources(frame: AtomsOptimizedProps['frame']) {
  const cached = staticSources.get(frame);
  if (cached) return cached;
  const table = buildTypeRenderTable(frame);
  const slots = new Uint8Array(frame.natoms);
  for (let i=0; i<slots.length; i++) slots[i] = table.byRawType.get(frame.types[i])!.slot;
  staticSources.set(frame, { slots, table });
  return { slots, table };
}

export function sphereStyles(table: ReturnType<typeof buildTypeRenderTable>, {
  scale = 1, hiddenAtomTypes, atomTypeScales, colorMode,
  uniformColor = '#1edce0', elementColorOverrides, atomColorSource, colormap = 'viridis',
}: Omit<AtomsOptimizedProps, 'frame'>): SphereStyle[] {
  return table.entries.map(entry => {
    const override = elementColorOverrides?.[entry.rawType];
    const rank = table.entries.length > 1 ? entry.slot/(table.entries.length-1) : .5;
    const rgb = colorMode === 'uniform' ? hexToRgb(uniformColor)
      : atomColorSource === 'element' ? (override ? hexToRgb(override) : entry.color)
      : (COLORMAPS[colormap] ?? COLORMAPS.viridis)(rank);
    return { radius: resolveSlotRadius(entry, scale, hiddenAtomTypes, atomTypeScales), color: rgb };
  });
}

/**
 * Screen-space sphere discs for the software diagram path. Coordinates are
 * projected in source order, independent of visibility. Keep the nearest
 * surface per pixel and let the scene depth test handle other objects.
 * The projection of a small sphere uses its centre depth for the disc
 * radius, exact under orthographic projection. Row zero is at the bottom.
 */
export function rasterSpheres(
  target: SphereBuffer, positions: Float32Array, slots: Uint8Array,
  styles: SphereStyle[], view: Matrix4, projection: Matrix4, near: number, far: number,
) {
  const { width, height, rgba, depth } = target;
  depth.fill(Infinity);
  rgba.fill(0);
  const m = view.elements, p = projection.elements;
  const perspective = p[15] === 0;
  const hw = width*.5, hh = height*.5;
  const sx = p[0]*hw, sy = p[5]*hh;
  const ox = hw*(1 + (perspective ? -p[8] : p[12])) - .5;
  const oy = hh*(1 + (perspective ? -p[9] : p[13])) - .5;
  const worldScale = Math.hypot(m[0],m[1],m[2]);
  let visible = 0, closest = Infinity, deepest = 0;
  for (let i = 0, j = 0; i < slots.length; i++, j+=3) {
    const style = styles[slots[i]], r = worldScale*style.radius;
    if (!(r > 0)) continue;
    const x = positions[j], y = positions[j+1], z = positions[j+2];
    const d = -(x*m[2] + y*m[6] + z*m[10] + m[14]);
    if (d+r < near || d-r > far || !(d > 0)) continue;
    const f = perspective ? 1/d : 1;
    const u = ox + sx*f*(x*m[0]+y*m[4]+z*m[8]+m[12]);
    const v = oy + sy*f*(x*m[1]+y*m[5]+z*m[9]+m[13]);
    // Preserve subpixel sites as single samples at their actual depth.
    const radius = Math.max(.708, r*sy*f);
    if (u+radius < 0 || v+radius < 0 || u-radius >= width || v-radius >= height) continue;
    const left = Math.max(0, Math.ceil(u-radius)), right = Math.min(width-1, Math.floor(u+radius));
    const bottom = Math.max(0, Math.ceil(v-radius)), top = Math.min(height-1, Math.floor(v+radius));
    const rgb = style.color;
    const inverse = 1/radius;
    visible++;
    closest = Math.min(closest, d-r);
    deepest = Math.max(deepest, d+r);
    for (let row=bottom; row<=top; row++) {
      const ny = (row-v)*inverse, remaining = 1-ny*ny;
      let k = row*width + left;
      for (let col=left; col<=right; col++,k++) {
        if (depth[k] <= d-r) continue;
        const nx = (col-u)*inverse;
        const zz = remaining-nx*nx;
        if (zz < 0) continue;
        const nz = Math.sqrt(zz);
        const front = d - nz*r;
        if (front >= depth[k] || front < near || front > far) continue;
        depth[k] = front;
        const lit = .53 + .47*Math.max(0, -.42*nx+.55*ny+.71*nz);
        const offset = k*4;
        rgba[offset] = 255*rgb[0]*lit;
        rgba[offset+1] = 255*rgb[1]*lit;
        rgba[offset+2] = 255*rgb[2]*lit;
        rgba[offset+3] = 255;
      }
    }
  }
  // Store depth in the same [0,1] window convention as impostorKit.
  // Depth cue for dense crystals. The display fade has no effect on
  // visibility, depth testing, element identity or quantitative fields.
  const falloff = .72/Math.max(deepest-closest, 1e-6);
  const invRange = 1/(far-near);
  for (let k = 0; k < depth.length; k++) {
    const d = depth[k];
    if (d !== Infinity && slots.length >= 400_000) {
      const light = 1 - falloff*(d-closest);
      rgba[4*k] *= light;
      rgba[4*k+1] *= light;
      rgba[4*k+2] *= light;
    }
    depth[k] = d === Infinity ? 1 : (d-near)*invRange*(perspective ? far/d : 1);
  }
  return visible;
}
