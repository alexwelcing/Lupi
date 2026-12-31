import { Euler, Quaternion } from 'three';
import type { Fields, Layer, Site } from './data';
import { cluster, probe, type Projection } from './projection';

type Context = CanvasRenderingContext2D;
export const FIELD_STYLES = {
  potential: { negative: [67, 171, 255], positive: [255, 136, 66], limit: 3, units: 'V' },
  deformation: { negative: [235, 118, 206], positive: [76, 232, 172], limit: 0.2, units: 'e/Å³' },
};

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

  function slice(ctx: Context, proj: Projection, fields: Fields, layer: 'potential' | 'deformation', moving: boolean) {
    const { w, h } = proj;
    const ratio = Math.min(1, (moving ? 220 : 620)/Math.max(w, h));
    const nx = Math.ceil(w*ratio), ny = Math.ceil(h*ratio);
    resize(nx, ny);
    const data = image.data;
    const { limit, negative, positive } = FIELD_STYLES[layer];
    // A symmetric, nonlinear palette. Contours at ±1/8, 1/4, 1/2 and full scale.
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const value = probe(proj, fields, layer, (x+.5)*w/nx, (y+.5)*h/ny);
        const k = 4*(x+y*nx);
        if (!Number.isFinite(value)) { data[k+3] = 0; continue; }
        const color = value < 0 ? negative : positive;
        const f = Math.abs(value)/limit;
        const t = Math.min(1, Math.sqrt(f));
        const contour = Math.min(Math.abs(f-.125), Math.abs(f-.25), Math.abs(f-.5), Math.abs(f-1));
        const edge = Math.max(0, 1-contour/(.01 + .035*t));
        const bright = 80*edge + 65*Math.min(1, Math.max(0, (f-1)*0.2));
        data[k] = color[0] + bright;
        data[k+1] = color[1] + bright;
        data[k+2] = color[2] + bright;
        data[k+3] = 225*t + 95*edge;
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

  return (ctx: Context, proj: Projection, view: Quaternion, fields: Fields | null, layer: Layer, moving: boolean) => {
    const { w, h, selected } = proj;
    ctx.clearRect(0,0,w,h);
    if (layer === 'nucleus') {
      nucleus(ctx, selected, view, w/2, h/2, Math.min(w,h)*.38);
      return;
    }
    if (fields) {
      if (layer === 'cloud') cloud(ctx, proj, fields.points, moving);
      else if (fields.grid) slice(ctx, proj, fields, layer, moving);
    }
    for (const { x, y, site, depth } of proj.sites) {
      const active = site.index === selected.index;
      const r = Math.max(4, Math.min(44, proj.scale * (.058 + .048 * Math.cbrt(site.massNumber))));
      if (layer === 'cloud') {
        nucleus(ctx, site, view, x, y, r);
      } else {
        // Ghosted symbols give depth context, only the slice has colour.
        ctx.globalAlpha = active ? 1 : .22 + .78 / (1 + 5*Math.abs(depth-proj.anchor.depth));
        ctx.fillStyle = '#051412dc';
        ctx.beginPath(); ctx.arc(x,y,11,0,2*Math.PI); ctx.fill();
        ctx.font = '600 12px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f6ffff'; ctx.fillText(site.symbol, x, y);
        ctx.globalAlpha = 1;
      }
    }
    const radius = layer === 'cloud'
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
