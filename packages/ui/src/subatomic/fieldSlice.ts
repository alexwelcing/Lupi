import type { Camera } from 'three';
import type { NeutralGrid } from '@atlas/core/subatomic';
import { interpolate, type Vec3 } from './data';
import { FIELD_STYLES } from './fieldColors';
import type { Section, SectionPlane } from './volume';

export type FieldLayer = 'density' | 'potential';

export interface Slice {
  plane: SectionPlane;
  spanX: number;
  spanY: number;
}

export function fieldPixels(atomCount: number) {
  return atomCount <= 1024 ? 192 : 96;
}

// Wider sampling would alias individual atomic peaks. Keep the smoothed grid.
export function canRefine(plane: SectionPlane) {
  return plane.step <= .16;
}

/** Intersect the live camera frustum with the screen-parallel plane through
 * the chosen nucleus. Solve for the centre ray too: a view offset (such as
 * the mobile atom card) moves it away from the optical axis. */
export function fieldSlice(camera: Camera, at: Vec3, pixels: number): Slice | null {
  const m = camera.matrixWorld.elements;
  const p = camera.projectionMatrix.elements;
  const v = camera.matrixWorldInverse.elements;
  const z = v[2]*at[0] + v[6]*at[1] + v[10]*at[2] + v[14];
  const w = p[11]*z + p[15];
  if (w <= 0 || ('near' in camera && -z < Number(camera.near)) ||
      ('far' in camera && -z > Number(camera.far))) return null;
  const spanX = 2*w/p[0], spanY = 2*w/p[5];
  const step = Math.max(spanX, spanY) / pixels;
  if (!(step > 0) || !Number.isFinite(step)) return null;
  const x = -(p[8]*z + p[12])/p[0], y = -(p[9]*z + p[13])/p[5];
  const axis = (i: number) => m[i]*x + m[i+4]*y + m[i+8]*z + m[i+12];
  return { spanX, spanY, plane: {
    center: [axis(0), axis(1), axis(2)],
    right: [m[0], m[1], m[2]], up: [m[4], m[5], m[6]],
    width: pixels, height: pixels, step,
  } };
}

/** First grid sample is at the first texel centre. Three addresses textures
 * x-fastest, while the field worker sends C order (z-fastest). Subtract the
 * origin in float64 before handing the small differences to the GPU. */
export function textureAxes(grid: NeutralGrid, { plane, spanX, spanY }: Slice) {
  const { origin, shape, step } = grid;
  const axis = (a: Vec3, width: number, center = false): Vec3 => {
    const value = (i: number) =>
      (width*a[i] + (center ? step/2 - origin[i] : 0)) / (step*shape[i]);
    return [value(2), value(1), value(0)];
  };
  return { center: axis(plane.center, 1, true), right: axis(plane.right, spanX), up: axis(plane.up, spanY) };
}

// Keep one direct evaluation in flight and at most one pending camera pose.
// Never attach a late section to a newer view, even during a quick reversal.
export function detailQueue(send: (plane: SectionPlane, id: number) => void, accept: (section: Section | null) => void) {
  let id = 0, active = 0;
  let pending: SectionPlane | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function dispatch() {
    if (!active && !timer && pending) {
      active = id;
      const plane = pending;
      pending = undefined;
      send(plane, id);
    }
  }
  return {
    move(plane?: SectionPlane) {
      id++;
      clearTimeout(timer);
      pending = plane;
      if (plane) timer = setTimeout(() => { timer = undefined; dispatch(); }, 160);
    },
    receive(reply: number, section: Section | null) {
      if (reply !== active) return;
      active = 0;
      if (reply === id) accept(section);
      dispatch();
    },
  };
}

export const OVERLAY_STYLES = { density: FIELD_STYLES.density, potential: FIELD_STYLES.screened };
export const RAMP_SIZE = (FIELD_STYLES.density.colors.length + 1) / 2;

// Use the inspector's same absolute scale and contour levels. Background
// pixels stay transparent. Give contours extra coverage over bright atoms.
function overlayRamp(layer: FieldLayer) {
  const style = OVERLAY_STYLES[layer];
  const colors = style.colors.slice(RAMP_SIZE - 1);
  const bytes = new Uint8Array(colors.buffer);
  const ticks = style.contours.map(style.fraction);
  for (let i = 0; i < RAMP_SIZE; i++) {
    const t = i / (RAMP_SIZE - 1);
    const edge = Math.max(0, 1 - Math.min(...ticks.map(level => Math.abs(t - level))) / .015);
    bytes[4*i + 3] = 255 * Math.min(.94, 5*t, .53 + .26*t + .32*edge);
  }
  return colors;
}
export const RAMPS = { density: overlayRamp('density'), potential: overlayRamp('potential') };

// The log palette is monotone. When both ends of an interval have the
// same bin, every interpolated scalar inside it has that exact colour.
// Use finer intervals near zero and binary scales for exact boundaries.
const INTERVALS = 4096;
const FINE_SCALE = 32;
function palette(layer: FieldLayer) {
  const style = OVERLAY_STYLES[layer];
  const scale = INTERVALS / 2 ** Math.ceil(Math.log2(style.limit));
  function table(factor: number) {
    const bins = new Uint16Array(INTERVALS+1);
    for (let i = 0; i <= INTERVALS; i++) bins[i] = Math.round(style.fraction(i/factor)*(RAMP_SIZE-1));
    return bins;
  }
  return { style, scale, fine: table(scale*FINE_SCALE), coarse: table(scale), ramp: RAMPS[layer] };
}

type Palette = ReturnType<typeof palette>;
const palettes: Partial<Record<FieldLayer, Palette>> = {};
function color(p: Palette, value: number) {
  if (value >= p.style.limit) return p.ramp[RAMP_SIZE-1];
  const scaled = value*p.scale;
  const fine = scaled < INTERVALS/FINE_SCALE;
  const bins = fine ? p.fine : p.coarse;
  const i = Math.floor(fine ? scaled*FINE_SCALE : scaled);
  return p.ramp[bins[i] === bins[i+1] ? bins[i] : Math.round(p.style.fraction(value)*(RAMP_SIZE-1))];
}

/** The worker sends rows top-first. Crop around its centre at
 * physical pixel spacing and clamp the outer half-texel like the shader.
 * Interpolate the scalar before applying the nonlinear contour palette.
 * Strips can share scratch storage for two rows of the output width. */
export function rasterSection(out: Uint32Array, width: number, height: number, section: Section, layer: FieldLayer, slice: Slice,
  start = 0, end = height, scratch?: Float64Array) {
  const { width: cols, height: rows, step } = section;
  const values = section[layer], p = palettes[layer] ??= palette(layer);
  const sx = slice.spanX / (width*step), sy = slice.spanY / (height*step);
  // Match the display texture's finite range, including a point nucleus.
  const sample = (i: number) => Number.isFinite(values[i]) ? Math.min(65504, values[i]) : p.style.limit;
  // Adjacent scanlines reuse the same source rows. Preserve double precision
  // through the vertical mix so a cached sample cannot change a contour bin.
  const cache = scratch && scratch.length >= 2*width ? scratch : new Float64Array(2*width);
  function horizontal(row: number, offset: number) {
    for (let x = 0; x < width; x++) {
      const dx = (x+.5-width/2)*sx;
      if (Math.abs(dx) > cols/2) { cache[offset+x] = 0; continue; }
      const u = Math.max(0, Math.min(cols-1, dx + (cols-1)/2));
      const col = Math.floor(u), a = u-col;
      const left = row*cols+col, right = left + (col < cols-1 ? 1 : 0);
      cache[offset+x] = sample(left)*(1-a) + sample(right)*a;
    }
  }
  out.fill(0, start*width, end*width);
  let previous = -2;
  for (let y = start; y < end; y++) {
    const dy = (y+.5-height/2)*sy;
    if (Math.abs(dy) > rows/2) continue;
    const v = Math.max(0, Math.min(rows-1, dy + (rows-1)/2));
    const row = Math.floor(v), b = v-row;
    const upper = (row & 1)*width, lower = row < rows-1 ? width-upper : upper;
    if (row !== previous) {
      if (row !== previous+1) horizontal(row, upper);
      if (lower !== upper) horizontal(row+1, lower);
      previous = row;
    }
    for (let x = 0; x < width; x++) {
      const value = cache[upper+x]*(1-b) + cache[lower+x]*b;
      if (value > 0) out[y*width+x] = color(p, value);
    }
  }
}

/** Only for the lightweight CPU navigation surface. Interpolate scalars
 * in the same camera plane as the GPU, then apply the same lookup table. */
export function rasterSlice(out: Uint32Array, width: number, height: number, grid: NeutralGrid, layer: FieldLayer, slice: Slice,
  start = 0, stop = height) {
  const { center, right, up } = slice.plane;
  const { origin, shape, step } = grid;
  const values = grid[layer], p = palettes[layer] ??= palette(layer);
  // Clip each row against the sample grid, including tails beyond the nuclei.
  // Expand for cancellation near a face. interpolate still checks each sample.
  const guard = 16 * Number.EPSILON * Math.max(Math.abs(slice.spanX), Math.abs(slice.spanY), step,
    Math.abs(center[0]), Math.abs(center[1]), Math.abs(center[2]),
    Math.abs(origin[0]), Math.abs(origin[1]), Math.abs(origin[2]));
  out.fill(0, start*width, stop*width);
  for (let y = start; y < stop; y++) {
    const v = (.5 - (y+.5)/height)*slice.spanY;
    let first = 0, end = width;
    for (let i = 0; i < 3; i++) {
      const span = slice.spanX*right[i];
      const low = origin[i] - center[i] - v*up[i];
      const high = low + (shape[i]-1)*step;
      if (span === 0) {
        if (low > guard || high < -guard) { end = 0; break; }
        continue;
      }
      const a = (.5 + (low-guard)/span)*width, b = (.5 + (high+guard)/span)*width;
      first = Math.max(first, Math.floor(Math.min(a, b)));
      end = Math.min(end, Math.ceil(Math.max(a, b)));
      if (first >= end) break;
    }
    const dx = v*up[0], dy = v*up[1], dz = v*up[2];
    for (let x = first; x < end; x++) {
      const u = ((x+.5)/width - .5)*slice.spanX;
      const value = interpolate(grid, values, center[0]+u*right[0]+dx,
        center[1]+u*right[1]+dy, center[2]+u*right[2]+dz);
      if (value > 0) out[y*width+x] = color(p, value);
    }
  }
}
