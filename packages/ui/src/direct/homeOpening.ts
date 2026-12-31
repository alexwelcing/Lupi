import { moleculeRaster } from '@atlas/scene/moleculeRaster';
import { centreFrontAtom, computeFuseHops, fuseEdgeParams } from '../ink/fuseHops';
import { glidesAnimate, subscribeComfort } from '../motion/comfortState';
import { INK_TOON, InkToonPalette } from '../moleculePage/ink';
import type { RelayBaton } from '../relay/baton';
import type { DirectStructure } from './model';
import type { Initial } from './surface';

// InkLookDriver's arrival timing and inkFuse's ember, without loading the GPU renderer.
const HOLD_MS = 200, FUSE_MS = 1100;
const ember = [230, 255, 169]; // #d5ef9c at 1.2× in linear light
const smooth = (x: number) => x <= 0 ? 0 : x >= 1 ? 1 : x*x*(3-2*x);

/** A home drawing and the direct canvas both look along position − target.
 * The surface fits the actual frame at the current viewport and FOV. */
export function homeOpening(
  model: DirectStructure, camera: Initial, baton: RelayBaton | null,
  signal: AbortSignal, onFirstPaint: () => void,
): Initial {
  const d = baton?.viewDir;
  const direction = d && d.every(Number.isFinite) && Math.hypot(...d) > 1e-6;
  return {
    cameraPosition: direction ? d : camera.cameraPosition,
    cameraTarget: direction ? [0, 0, 0] : camera.cameraTarget,
    cameraFov: camera.cameraFov,
    firstPaint(ctx, image, depth, draw, x, y, resume, view, lens) {
      const hits = baton?.ink && glidesAnimate() ? new Uint32Array(depth.length) : undefined;
      draw(moleculeRaster(image, model.slots.length, hits, depth));
      if (!hits) {
        ctx.putImageData(image, x, y);
        onFirstPaint();
        return;
      }
      const { picture, shade } = inkFrame(model, image, depth, hits, view, lens);
      ctx.putImageData(picture, x, y);
      onFirstPaint();
      if (signal.aborted) return;
      const start = performance.now() + HOLD_MS;
      let raf = 0;
      function tick(now: number) {
        const progress = Math.max(0, (now - start) / FUSE_MS);
        if (progress >= 1) return resume();
        shade(progress);
        ctx.putImageData(picture, x, y);
        raf = requestAnimationFrame(tick);
      }
      const timer = window.setTimeout(() => { raf = requestAnimationFrame(tick); }, HOLD_MS);
      const events = new AbortController();
      const stop = subscribeComfort(level => { if (level === 'still') resume(); });
      for (const type of ['pointerdown', 'wheel', 'keydown']) {
        window.addEventListener(type, resume, { capture: true, passive: true, signal: events.signal });
      }
      signal.addEventListener('abort', cancel, { once: true });
      function cancel() {
        window.clearTimeout(timer);
        cancelAnimationFrame(raf);
        events.abort();
        stop();
        signal.removeEventListener('abort', cancel);
        if (!signal.aborted) ctx.putImageData(image, x, y);
      }
      return cancel;
    },
  };
}

/** Shade the visible patch once. Each front-surface depth becomes the
 * output pixel, and each pick ID becomes the ink colour and fuse arrival
 * time. The original lit pixels stay intact for an instant interruption. */
function inkFrame(model: DirectStructure, image: ImageData, depth: Float32Array<ArrayBuffer>, hits: Uint32Array,
  m: Float64Array, p: Float64Array) {
  const { positions, slots, styles, bonds, bondRadius, center, radius } = model;
  const { width, height, data: lit } = image;
  const sx = p[0]*width/2, sy = p[5]*height/2;
  const ox = width/2*(1-p[8])-.5, oy = height/2*(1+p[9])-.5;
  const eye = [0, 4, 8].map(i => -(m[i]*m[12] + m[i+1]*m[13] + m[i+2]*m[14]));
  const forward = [-m[2], -m[6], -m[10]];
  const distance = -(m[2]*center[0] + m[6]*center[1] + m[10]*center[2] + m[14]);
  const seed = centreFrontAtom({ positions, natoms: slots.length, eye, forward }) ?? 0;
  const { hops, span, bondLength } = computeFuseHops({ positions, natoms: slots.length, seed, pairs: bonds });
  const { edge, noise, scale } = fuseEdgeParams(span, bondLength);
  const neighbours = Array.from(slots, () => [] as number[]);
  for (let i = 0; i < bonds.length; i += 2) {
    neighbours[bonds[i]].push(bonds[i+1]);
    neighbours[bonds[i+1]].push(bonds[i]);
  }

  const kinds = styles.map(style => ({
    c: '#' + style.color.map(c => Math.round(c*255).toString(16).padStart(2, '0')).join(''),
    r: style.radius, s: style.symbol,
  }));
  const palette = new InkToonPalette({ kinds });
  const fills = ['shade', 'color', 'light', 'highlight'] as const;
  const colors = Array.from(slots, (slot, i) => {
    const j = i*3;
    const z = m[2]*positions[j] + m[6]*positions[j+1] + m[10]*positions[j+2] + m[14] + distance;
    const cue = palette.cue(radius, z);
    const rgb = (hex: string) => parseInt(hex.slice(1), 16);
    return [...fills.map(fill => rgb(palette.color(slot, fill, cue))), rgb(palette.color(-1, 'color', cue))];
  });

  const ink = new Uint8ClampedArray(hits.buffer);
  const out = new Uint8ClampedArray(depth.buffer, depth.byteOffset, hits.length*4);
  const picture = new ImageData(out, width, height);
  const pixels = new Uint32Array(out.buffer, out.byteOffset, hits.length);
  const light = new Uint32Array(lit.buffer, lit.byteOffset, hits.length);
  const T = INK_TOON;
  // The drawing's world-fixed key, azimuth 40°, elevation 45°.
  const kx = Math.SQRT1_2*Math.sin(40*Math.PI/180), ky = Math.SQRT1_2, kz = Math.SQRT1_2*Math.cos(40*Math.PI/180);
  for (let i = 0; i < hits.length; i++) {
    const a = hits[i]-1;
    if (a < 0) { pixels[i] = 0; continue; }
    const u = (i%width-ox)/sx, v = (oy-Math.floor(i/width))/sy;
    const rx = u*m[0]+v*m[1]-m[2], ry = v*m[5]-m[6], rz = u*m[8]+v*m[9]-m[10];
    const x = eye[0]+depth[i]*rx, y = eye[1]+depth[i]*ry, z = eye[2]+depth[i]*rz;
    const dx = x-positions[a*3], dy = y-positions[a*3+1], dz = z-positions[a*3+2];
    let nx = dx, ny = dy, nz = dz, hop = hops[a], r = styles[slots[a]].radius;
    const stick = dx*dx+dy*dy+dz*dz > r*r*1.0001;
    if (stick) {
      // Hits name the nearer half's atom. Recover the cylinder and its
      // continuous bond fraction, including at a branch or crossing.
      r = bondRadius;
      let best = Infinity;
      for (const b of neighbours[a]) {
        const bx = positions[3*b]-positions[3*a], by = positions[3*b+1]-positions[3*a+1], bz = positions[3*b+2]-positions[3*a+2];
        const h = (dx*bx+dy*by+dz*bz)/(bx*bx+by*by+bz*bz);
        if (h < 0 || h > .5001) continue;
        const qx = dx-h*bx, qy = dy-h*by, qz = dz-h*bz;
        const error = Math.abs(qx*qx+qy*qy+qz*qz-r*r);
        if (error < best) {
          best = error;
          nx = qx; ny = qy; nz = qz;
          hop = hops[a]+h*(hops[b]-hops[a]);
        }
      }
    }
    const norm = Math.sqrt(1+u*u+v*v);
    const facing = -(nx*rx+ny*ry+nz*rz)/(norm*r);
    const key = (nx*kx+ny*ky+nz*kz)/r;
    const halfway = (key+facing)/Math.sqrt(2-2*(kx*rx+ky*ry+kz*rz)/norm);
    const line = (stick ? T.bondLine : T.atomLine)*.85;
    const band = facing*facing < 2*line*depth[i]/(sy*r) ? 4 : halfway > T.highlight ? 3
      : key >= 2*T.lightBand-1 ? 2 : key >= 2*T.shadeBand-1 ? 1 : 0;
    const rgb = colors[a][band], j = 4*i;
    ink[j] = out[j] = rgb >> 16;
    ink[j+1] = out[j+1] = (rgb >> 8) & 255;
    ink[j+2] = out[j+2] = rgb & 255;
    out[j+3] = 255;
    // A fixed object-space ripple breaks up the front without a noise texture.
    const grain = .5 + .25*Math.sin(scale*(3*x+y)) + .25*Math.sin(scale*(4*z-3*y));
    ink[j+3] = 1 + 254*(hop + noise*(grain-hop));
  }
  function shade(t: number) {
    const front = (1+2*edge)*t-edge;
    const glow = .7*smooth(t/.12)*smooth((1-t)/.12);
    for (let i = 0; i < hits.length; i++) {
      const j = i*4, at = ink[j+3];
      if (!at) continue;
      const ahead = (front-(at-1)/254)/edge;
      if (ahead <= -1) continue;
      if (ahead >= 1) { pixels[i] = light[i]; continue; }
      const blend = smooth(.5+.5*ahead);
      const burn = glow*smooth(1-Math.abs(ahead)/(ahead > 0 ? .7 : .22));
      for (let c = 0; c < 3; c++) {
        const base = ink[j+c]+blend*(lit[j+c]-ink[j+c]);
        out[j+c] = base+burn*(ember[c]-base);
      }
    }
  }
  return { picture, shade };
}
