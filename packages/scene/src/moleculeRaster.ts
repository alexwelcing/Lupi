import { BOND_KIND_DASH, BOND_KIND_RADIUS_SCALE } from '@atlas/core/bonds';
import type { Matrix4 } from 'three';
import { bondFade, type PickBonds } from './atomPick';
import type { SphereStyle } from './sphereRaster';

/**
 * Small static molecules on software adapters. The same atoms and drawn
 * sticks as the picker, with a cheaper light during a gesture. No other
 * topology, worker or render context. The stationary image, exports and
 * measurements all use the normal scene.
 */
export function moleculeRaster(image: ImageData, atomCount: number) {
  const { width, height, data } = image;
  const depth = new Float32Array(width * height);
  const centers = new Float64Array(3 * atomCount);

  return function draw(
    positions: Float32Array, slots: Uint8Array, styles: SphereStyle[], bonds: PickBonds | null,
    view: Matrix4, projection: Matrix4, near: number, far: number,
  ) {
    const m = view.elements, p = projection.elements;
    const perspective = p[15] === 0;
    const sx = p[0]*width/2, sy = p[5]*height/2;
    const ox = width/2*(1 + (perspective ? -p[8] : p[12])) - .5;
    const oy = height/2*(1 - (perspective ? -p[9] : p[13])) - .5;
    const fadeStart = bonds?.fadeStart ?? Infinity, fadeEnd = bonds?.fadeEnd ?? Infinity;
    depth.fill(far);
    data.fill(0);

    // Right, up, positive depth. Project both kinds of surface with the
    // same ray parameter so either can occlude the other at each pixel.
    for (let j = 0; j < centers.length; j += 3) {
      const x = positions[j], y = positions[j+1], z = positions[j+2];
      centers[j] = x*m[0]+y*m[4]+z*m[8]+m[12];
      centers[j+1] = x*m[1]+y*m[5]+z*m[9]+m[13];
      centers[j+2] = -(x*m[2]+y*m[6]+z*m[10]+m[14]);
    }

    function paint(a: number, b: number, r: number, kind: number) {
      const stick = a !== b;
      const ax = centers[a*3], ay = centers[a*3+1], az = centers[a*3+2];
      const bx = centers[b*3], by = centers[b*3+1], bz = centers[b*3+2];
      const front = Math.min(az,bz)-r;
      if (front >= far || Math.max(az,bz)+r < near) return;
      if (stick ? (az+bz)*.5 > fadeEnd : front <= near) return;
      const length = stick ? Math.sqrt((bx-ax)**2+(by-ay)**2+(bz-az)**2) : 0;
      if (stick && length < 1e-6) return;
      const inv = length ? 1/length : 0;
      const nx = (bx-ax)*inv, ny = (by-ay)*inv, nz = (bz-az)*inv;
      const ca = styles[slots[a]].color, cb = styles[slots[b]].color;
      const dash = BOND_KIND_DASH[kind];

      // Bound the perspective projection conservatively even near an
      // off-axis silhouette. A cylinder fits inside its two endpoint balls'
      // convex hull. If it crosses the eye plane, test the full viewport.
      const fa = perspective ? 1/az : 1, fb = perspective ? 1/bz : 1;
      const ua = ax*fa, va = ay*fa, ub = bx*fb, vb = by*fb;
      const extent = perspective
        ? r * (1 + Math.max(Math.abs(ua),Math.abs(va),Math.abs(ub),Math.abs(vb))) / front
        : r;
      const full = perspective && front <= 0;
      const left = full ? 0 : Math.max(0, Math.ceil(ox+sx*(Math.min(ua,ub)-extent)));
      const right = full ? width-1 : Math.min(width-1, Math.floor(ox+sx*(Math.max(ua,ub)+extent)));
      const top = full ? 0 : Math.max(0, Math.ceil(oy-sy*(Math.max(va,vb)+extent)));
      const bottom = full ? height-1 : Math.min(height-1, Math.floor(oy-sy*(Math.min(va,vb)-extent)));
      if (left > right || top > bottom) return;

      for (let row = top; row <= bottom; row++) {
        const v = (oy-row)/sy;
        const dy = perspective ? v : 0, y = perspective ? ay : ay-v;
        for (let col = left, k = row*width+left; col <= right; col++, k++) {
          if (depth[k] <= front) continue;
          const u = (col-ox)/sx;
          const dx = perspective ? u : 0, x = perspective ? ax : ax-u;
          // Solve |t D - A|² = r². For a stick subtract the component
          // parallel to its axis, then intersect the finite axial interval.
          const dn = dx*nx+dy*ny+nz, an = x*nx+y*ny+az*nz;
          const qa = 1+dx*dx+dy*dy-dn*dn;
          const qb = dx*x+dy*y+az-dn*an;
          const qc = x*x+y*y+az*az-an*an-r*r;
          const disc = qb*qb-qa*qc;
          if (disc < 0) continue;
          let t = qa > 1e-10 ? (qb-Math.sqrt(disc))/qa : -1;
          let h = t*dn-an;
          let cap = 0;
          if (stick && (h < 0 || h > length || t < 0)) {
            if (Math.abs(dn) < 1e-8) continue;
            h = dn > 0 ? 0 : length;
            t = (an+h)/dn;
            if (t*(t*qa-2*qb)+qc > 0) continue;
            cap = dn > 0 ? -1 : 1;
          }
          if (t <= near || t >= depth[k]) continue;
          const fade = stick ? bondFade(t, fadeStart, fadeEnd) : 1;
          if (fade <= .001) continue;
          if (dash && Math.min(h,length-h) % dash.periodA > dash.duty*dash.periodA) continue;
          depth[k] = t;
          const lx = cap ? cap*nx : (dx*t-x-h*nx)/r;
          const ly = cap ? cap*ny : (dy*t-y-h*ny)/r;
          const lz = cap ? -cap*nz : (az+h*nz-t)/r;
          const color = h < length*.5 ? ca : cb;
          const light = (stick ? .72 : 1) * (.56 + .42*ly + .21*lz);
          const spec = Math.max(0, .21*lx + .34*ly + .916*lz);
          const s4 = spec*spec*spec*spec;
          const s12 = s4*s4*s4;
          const shine = (stick ? 28 : 116)*s12*s12*s12*s12;
          data[4*k] = color[0]*255*light + shine;
          data[4*k+1] = color[1]*255*light + shine;
          data[4*k+2] = color[2]*255*light + shine;
          data[4*k+3] = 255*fade;
        }
      }
    }

    let visible = 0;
    for (let i = 0; i < atomCount; i++) {
      const r = styles[slots[i]].radius;
      if (r > 0) { paint(i,i,r,0); visible++; }
    }
    if (bonds) {
      const { radii } = bonds;
      for (let k = 0; k < bonds.pairs.length/2; k++) {
        const a = bonds.pairs[2*k], b = bonds.pairs[2*k+1];
        if (a < 0 || b < 0 || a >= atomCount || b >= atomCount || a === b) continue;
        const kind = bonds.kinds?.[k] ?? 0;
        const r = radii?.[k] ?? bonds.radius*(BOND_KIND_RADIUS_SCALE[kind] ?? 1);
        if (r > 0) paint(a,b,r,kind);
      }
    }
    return visible;
  };
}
