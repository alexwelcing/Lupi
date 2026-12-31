import { Euler, Quaternion } from './math';
import type { Fields, Layer, Site } from './data';
import { cluster, probe, type Projection } from './projection';
import { projectDensity } from './projectDensity';
import type { Section } from './volume';

type Context = CanvasRenderingContext2D;
const HALF = 1024;

/** The image and the key use identical packed RGBA samples. Finite values
 * are opaque, including zero. Only missing data exposes the hatch below. */
function ramp(negative: number[], positive: number[], limit: number, units: string, scale: number, contours: number[]) {
  const colors = new Uint32Array(2*HALF + 1);
  const bytes = new Uint8ClampedArray(colors.buffer);
  const zero = [9, 24, 28];
  // A symmetric log1p scale is linear near zero and compresses nuclear peaks.
  const full = Math.log1p(limit / scale);
  const fraction = (magnitude: number) => Math.log1p(Math.min(limit, magnitude)/scale) / full;
  const ticks = contours.map(fraction);
  for (let i = -HALF; i <= HALF; i++) {
    const t = Math.abs(i)/HALF;
    const color = i < 0 ? negative : positive;
    const distance = Math.min(...ticks.map(level => Math.abs(t - level)));
    const line = 72 * Math.max(0, 1 - distance / .015);
    const k = (i + HALF)*4;
    for (let c = 0; c < 3; c++) bytes[k+c] = zero[c] + t*(color[c]-zero[c]) + line;
    bytes[k+3] = 255;
  }
  return { colors, contours, limit, units, fraction, scale };
}

export const FIELD_STYLES = {
  // The neutral reference resolves large, positive core potentials.
  // Share this range across its overview, direct section and legend.
  screened: ramp([80,189,255], [255,166,96], 240, 'V', 3, [1, 3, 9, 24, 75]),
  density: ramp([0,0,0], [103,238,251], 8, 'e/Å³', .04, [.05,.25,1,4]),
  potential: ramp([80, 189, 255], [255, 166, 96], 24, 'V', .05, [.5, 1, 3, 9]),
  deformation: ramp([235, 118, 206], [76, 232, 172], .2, 'e/Å³', .025, [.025, .05, .1]),
};

export function fieldColor(style: typeof FIELD_STYLES.potential, value: number) {
  if (!Number.isFinite(value)) return 0;
  const bin = Math.round(style.fraction(Math.abs(value))*HALF);
  return style.colors[value < 0 ? HALF-bin : HALF+bin];
}

// Interpolate scalar samples before applying the nonlinear colour ramp.
// Interpolating colours instead turns contours into disconnected dots.
// Keep the half-sample boundary flat and saturate point singularities
// only on display. Tap measurements never pass through this function.
export function sectionColor(
  section: Section, layer: 'density' | 'potential', x: number, y: number,
) {
  const style = layer === 'density' ? FIELD_STYLES.density : FIELD_STYLES.screened;
  const values = section[layer], { width, height } = section;
  const u = Math.max(0, Math.min(width-1, x)), v = Math.max(0, Math.min(height-1, y));
  const col = Math.floor(u), row = Math.floor(v), a = u-col, b = v-row;
  const left = row*width+col, right = left + (col < width-1 ? 1 : 0);
  const stride = row < height-1 ? width : 0;
  const upper = values[left]*(1-a) + values[right]*a;
  const lower = values[left+stride]*(1-a) + values[right+stride]*a;
  // Handle a nucleus on a grid node without multiplying infinity by zero.
  if (!Number.isFinite(upper) || !Number.isFinite(lower)) {
    const capped = (i: number) => Math.min(style.limit, values[i]);
    return fieldColor(style,
      (capped(left)*(1-a) + capped(right)*a)*(1-b) +
      (capped(left+stride)*(1-a) + capped(right+stride)*a)*b);
  }
  return fieldColor(style, upper*(1-b) + lower*b);
}

function buffer(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext('2d')!;
}

function nucleon(proton: boolean) {
  const ctx = buffer(256, 256);
  const colors = proton
    ? ['#fff4cd', '#ffb564', '#f77638', '#a13720', '#6a2114', '#ff9e58']
    : ['#f5f9ff', '#c5d6f6', '#8ca2cd', '#48517d', '#262c4e', '#bfcbed'];
  const sphere = ctx.createRadialGradient(83, 70, 1, 128, 128, 126);
  [0, 0.22, 0.57, 0.84, 0.96, 1].forEach((t,i) => sphere.addColorStop(t, colors[i]));
  ctx.fillStyle = sphere;
  ctx.beginPath();
  ctx.arc(128,128,126,0,Math.PI*2);
  ctx.fill();
  return ctx.canvas;
}

/** Reusable, per-dialog buffers. A cloud is a projected histogram of actual
 * 3-D density samples with subpixel splats and a compressive display curve.
 * The two softer passes add a glow without inventing paths or bonds. */
export function createPainter() {
  const p = nucleon(true), n = nucleon(false);
  const texture = buffer(1, 1);
  const packing = new Map<string, ReturnType<typeof cluster>>();
  let mass = new Float32Array(0);
  let image = texture.createImageData(1, 1);
  function resize(w: number, h: number) {
    if (image.width === w && image.height === h) return;
    texture.canvas.width = w;
    texture.canvas.height = h;
    image = texture.createImageData(w, h);
    mass = new Float32Array(w*h);
  }

  function cloud(ctx: Context, proj: Projection, xyz: Float32Array, moving: boolean) {
    const { w, h, c, m, scale } = proj;
    const ratio = Math.min(1.4, (moving ? 512 : 1024) / Math.max(w, h));
    const nx = Math.ceil(w*ratio), ny = Math.ceil(h*ratio);
    resize(nx, ny);
    mass.fill(0);
    const s = scale*ratio;
    // Keep sampling and exposure comparable while reducing upload cost.
    const exposure = (ratio / Math.min(1.4, 1024 / Math.max(w, h))) ** 2;
    for (let i = 0; i < xyz.length; i += 3) {
      const x = xyz[i]-c[0], y = xyz[i+1]-c[1], z = xyz[i+2]-c[2];
      const u = nx/2 + s*(x*m[0]+y*m[4]+z*m[8]), v = ny/2 - s*(x*m[1]+y*m[5]+z*m[9]);
      if (u < 0 || u >= nx-1 || v < 0 || v >= ny-1) continue;
      const j = Math.floor(u), k = Math.floor(v), index = k*nx+j;
      const a = u-j, b = v-k;
      mass[index] += (1-a)*(1-b);
      mass[index+1] += a*(1-b);
      mass[index+nx] += (1-a)*b;
      mass[index+nx+1] += a*b;
    }
    const data = image.data;
    for (let i = 0; i < mass.length; i++) {
      const t = mass[i]*exposure, offset = i*4;
      if (!t) { data[offset+3] = 0; continue; }
      data[offset] = 63 + 185*t/(t+2);
      data[offset+1] = 205 + 50*t/(t+1);
      data[offset+2] = 245;
      data[offset+3] = 255*t/(t+0.47);
    }
    texture.putImageData(image, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (moving) {
      ctx.drawImage(texture.canvas, 0, 0, w, h);
      ctx.restore();
      return;
    }
    // Blur a reduced copy, not the full-resolution canvas at device DPR.
    const glow = glowLayer;
    const gw = Math.ceil(nx/4), gh = Math.ceil(ny/4);
    if (glow.canvas.width !== gw || glow.canvas.height !== gh) {
      glow.canvas.width = gw;
      glow.canvas.height = gh;
    }
    glow.clearRect(0, 0, gw, gh);
    glow.filter = 'blur(3px)';
    glow.drawImage(texture.canvas, 0, 0, gw, gh);
    ctx.globalAlpha = 0.86;
    ctx.drawImage(glow.canvas, 0, 0, w, h);
    ctx.globalAlpha = 0.94;
    ctx.drawImage(texture.canvas, 0, 0, w, h);
    ctx.restore();
  }
  const glowLayer = buffer(1, 1);

  function volume(ctx: Context, proj: Projection, grid: NonNullable<Fields['grid']>, moving: boolean) {
    const { width, height, pitch, bins, peak } = projectDensity(grid, proj, moving);
    if (!peak) return;
    resize(width, height);
    const pixels = image.data;
    for (let i = 0; i < bins.length; i++) {
      const t = Math.sqrt(bins[i] / peak);
      pixels[4*i] = 20 + 160*t*t*t;
      pixels[4*i+1] = 90 + 164*t;
      pixels[4*i+2] = 144 + 111*t;
      pixels[4*i+3] = 255*Math.min(1, 2.8*t);
    }
    texture.putImageData(image, 0, 0);
    const w = width*pitch, h = height*pitch;
    ctx.drawImage(texture.canvas, (proj.w-w)/2, (proj.h-h)/2, w, h);
  }

  function slice(ctx: Context, proj: Projection, fields: Fields, layer: 'potential' | 'deformation' | 'density', moving: boolean) {
    const { w, h } = proj;
    const ratio = Math.min(1, (moving ? 220 : 620)/Math.max(w, h));
    const nx = Math.ceil(w*ratio), ny = Math.ceil(h*ratio);
    resize(nx, ny);
    const data = new Uint32Array(image.data.buffer);
    const style = layer === 'potential' && fields.grid?.density ? FIELD_STYLES.screened : FIELD_STYLES[layer];
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const value = probe(proj, fields, layer, (x+.5)*w/nx, (y+.5)*h/ny);
        data[x+y*nx] = fieldColor(style, value);
      }
    }
    texture.putImageData(image, 0, 0);
    ctx.drawImage(texture.canvas, 0, 0, w, h);
  }

  const tilt = new Quaternion().setFromEuler(new Euler(.42, .57, -.24));
  function nucleus(ctx: Context, site: Site, view: Quaternion, x: number, y: number, radius: number) {
    const key = site.protons + '-' + site.neutrons;
    let group = packing.get(key);
    if (!group) {
      group = cluster(site.protons, site.neutrons);
      packing.set(key, group);
    }
    const s = radius / group.radius;
    const r = .74*s;
    const points = group.points.map(({ point, proton }) => ({
      v: point.clone().applyQuaternion(tilt).applyQuaternion(view), proton,
    })).sort((a,b) => a.v.z-b.v.z);
    for (const { v, proton } of points) {
      ctx.drawImage(proton ? p : n, x+v.x*s-r, y-v.y*s-r, 2*r, 2*r);
    }
  }

  return (ctx: Context, proj: Projection, view: Quaternion, fields: Fields | null, layer: Layer, moving: boolean, section?: Section) => {
    const { w, h, selected } = proj;
    ctx.clearRect(0,0,w,h);
    if (layer === 'nucleus') {
      nucleus(ctx, selected, view, w/2, h/2, Math.min(w,h)*.38);
      return;
    }
    if (fields) {
      if (section && (layer === 'density' || layer === 'potential')) {
        const ratio = Math.min(1, 768 / Math.max(w, h));
        const nx = Math.ceil(w*ratio), ny = Math.ceil(h*ratio);
        resize(nx, ny);
        const pixels = new Uint32Array(image.data.buffer);
        for (let y=0; y<ny; y++) {
          const v = (y+.5)*section.height/ny-.5;
          for (let x=0; x<nx; x++) {
            pixels[x+y*nx] = sectionColor(section, layer, (x+.5)*section.width/nx-.5, v);
          }
        }
        texture.putImageData(image, 0, 0);
        const pw = section.width*section.step*proj.scale, ph = section.height*section.step*proj.scale;
        ctx.drawImage(texture.canvas, (w-pw)/2, (h-ph)/2, pw, ph);
      } else if (layer === 'cloud' && fields.grid?.density) volume(ctx, proj, fields.grid, moving);
      else if (layer === 'cloud') cloud(ctx, proj, fields.points, moving);
      else if (fields.grid) slice(ctx, proj, fields, layer, moving);
    }
    for (const { x, y, site } of layer === 'cloud' ? proj.sites : proj.section) {
      if (fields?.grid?.density) break;
      const r = Math.max(4, Math.min(44, proj.scale * (.058 + .048 * Math.cbrt(site.massNumber))));
      if (layer === 'cloud') {
        nucleus(ctx, site, view, x, y, r);
      } else {
        ctx.fillStyle = '#051412dc';
        ctx.beginPath(); ctx.arc(x,y,11,0,2*Math.PI); ctx.fill();
        ctx.font = '600 12px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f6ffff'; ctx.fillText(site.symbol, x, y);
      }
    }
    const radius = fields?.grid?.density ? 7 : layer === 'cloud'
      ? Math.max(10, Math.min(44, proj.scale*(.058 + .048*Math.cbrt(selected.massNumber))))+6 : 15;
    ctx.strokeStyle = '#102525bb';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(proj.anchor.x, proj.anchor.y, radius, 0, 2*Math.PI);
    ctx.stroke();
    ctx.strokeStyle = '#e5ffac';
    ctx.lineWidth = 1.7;
    ctx.stroke();
  };
}
