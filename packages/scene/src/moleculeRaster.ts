import { BOND_KIND_DASH, BOND_KIND_RADIUS_SCALE } from '@atlas/core/bonds/appearance';
import type { PickBonds } from './atomPick';
import { bondFade } from './bondFade';
import type { SphereStyle } from './sphereRaster';

type Matrix = { elements: ArrayLike<number> };

/**
 * Shared software ray caster for the direct view and camera gestures.
 * Optional picking over a small view offset records the frontmost atom
 * (or the owner of that half of a stick) plus one. Zero means background.
 */
export function moleculeRaster(
  image: ImageData, atomCount: number, hits?: Uint32Array, scratch?: Float32Array,
  patch?: {
    reset(depth: Float32Array, far: number): void;
    include(left: number, top: number, right: number, bottom: number): void;
  },
) {
  const { width, height, data } = image;
  const count = width * height;
  const depth = scratch && scratch.length >= count ? scratch : new Float32Array(count);
  const centers = new Float64Array(3 * atomCount);

  return function draw(
    positions: Float32Array, slots: Uint8Array, styles: SphereStyle[], bonds: PickBonds | null,
    view: Matrix, projection: Matrix, near: number, far: number,
  ) {
    const m = view.elements, p = projection.elements;
    const perspective = p[15] === 0;
    const sx = p[0]*width/2, sy = p[5]*height/2;
    const ox = width/2*(1 + (perspective ? -p[8] : p[12])) - .5;
    const oy = height/2*(1 - (perspective ? -p[9] : p[13])) - .5;
    const fadeStart = bonds?.fadeStart ?? Infinity, fadeEnd = bonds?.fadeEnd ?? Infinity;
    // A stick crossing the eye plane projects to an unbounded box. Reject
    // whole shapes against the four side planes before visiting any pixels.
    const lo = -ox/sx, hi = (width-1-ox)/sx, low = (oy-height+1)/sy, high = oy/sy;
    const l = Math.hypot(1,lo), h = Math.hypot(1,hi), d = Math.hypot(1,low), u = Math.hypot(1,high);
    if (patch) patch.reset(depth, far);
    else {
      depth.fill(far, 0, count);
      data.fill(0);
    }
    hits?.fill(0);

    // Right, up, positive depth. Project both kinds of surface with the
    // same ray parameter so either can occlude the other at each pixel.
    for (let j = 0; j < centers.length; j += 3) {
      const x = positions[j], y = positions[j+1], z = positions[j+2];
      centers[j] = x*m[0]+y*m[4]+z*m[8]+m[12];
      centers[j+1] = x*m[1]+y*m[5]+z*m[9]+m[13];
      centers[j+2] = -(x*m[2]+y*m[6]+z*m[10]+m[14]);
    }

    function shade(k: number, color: ArrayLike<number>, stick: boolean, lx: number, ly: number, lz: number, fade: number) {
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

    // A cylinder cross section at distance h along the bond is buried
    // inside its atom while h² + r² < radius². Leave a margin for Float32
    // depth rounding. A near-clipped atom was skipped and cannot hide it.
    function buried(radius: number, z: number, r: number) {
      if (z - radius <= near) return 0;
      const inner = radius - Math.abs(z) * 1e-6;
      return inner > r ? Math.sqrt(inner*inner-r*r) : 0;
    }

    function paint(a: number, b: number, r: number, kind: number) {
      const stick = a !== b;
      const ax = centers[a*3], ay = centers[a*3+1], az = centers[a*3+2];
      const bx = centers[b*3], by = centers[b*3+1], bz = centers[b*3+2];
      const front = Math.min(az,bz)-r;
      if (front >= far || Math.max(az,bz)+r < near) return;
      if (stick ? (az+bz)*.5 > fadeEnd : front <= near) return;
      if (perspective && (
        Math.max(ax-lo*az,bx-lo*bz) < -l*r || Math.min(ax-hi*az,bx-hi*bz) > h*r ||
        Math.max(ay-low*az,by-low*bz) < -d*r || Math.min(ay-high*az,by-high*bz) > u*r
      )) return;
      const length = stick ? Math.sqrt((bx-ax)**2+(by-ay)**2+(bz-az)**2) : 0;
      if (stick && length < 1e-6) return;
      const inv = length ? 1/length : 0;
      const nx = (bx-ax)*inv, ny = (by-ay)*inv, nz = (bz-az)*inv;
      const ca = styles[slots[a]].color, cb = styles[slots[b]].color;
      const dash = BOND_KIND_DASH[kind];

      // Shorten only the bounds. Keep the original endpoints for ray
      // depths, cap tests, dashes and picking the correct half of a bond.
      const cutA = stick ? buried(styles[slots[a]].radius, az, r) : 0;
      const cutB = stick ? buried(styles[slots[b]].radius, bz, r) : 0;
      if (stick && cutA + cutB >= length) return;
      const za = az + cutA*nz, zb = bz - cutB*nz;
      const fa = perspective ? 1/za : 1, fb = perspective ? 1/zb : 1;
      const ua = (ax+cutA*nx)*fa, va = (ay+cutA*ny)*fa, ub = (bx-cutB*nx)*fb, vb = (by-cutB*ny)*fb;
      // The remaining cylinder lies in the convex hull of its endpoint
      // balls. Projecting a ball around (u*z,v*z,z) moves its image by
      // at most r*sqrt(1+u²+v²)/(z-r) in the normalized image plane.
      const ra = perspective ? r * Math.sqrt(1 + ua*ua + va*va) / (za-r) : r;
      const rb = perspective ? r * Math.sqrt(1 + ub*ub + vb*vb) / (zb-r) : r;
      const full = perspective && front <= 0;
      const left = full ? 0 : Math.max(0, Math.ceil(ox+sx*Math.min(ua-ra,ub-rb)));
      const right = full ? width-1 : Math.min(width-1, Math.floor(ox+sx*Math.max(ua+ra,ub+rb)));
      const top = full ? 0 : Math.max(0, Math.ceil(oy-sy*Math.max(va+ra,vb+rb)));
      const bottom = full ? height-1 : Math.min(height-1, Math.floor(oy-sy*Math.min(va-ra,vb-rb)));
      if (!(left <= right && top <= bottom)) return;
      patch?.include(left, top, right, bottom);

      // For perspective spheres solve the tangent cone once per scanline.
      // At fixed v the ray discriminant is quadratic in u, with leading
      // coefficient -q. The near-plane test above guarantees q > 0.
      // Round out and keep the per-ray test for edge pixels and picking.
      if (!stick && perspective) {
        const q = ay*ay + az*az - r*r;
        const c = ax*ax + ay*ay + az*az - r*r;
        for (let row = top; row <= bottom; row++) {
          const v = (oy-row)/sy;
          const d2 = c*((1+v*v)*r*r - (ay-v*az)**2);
          if (d2 < -1e-12*c*c) continue;
          const mid = ox + sx*ax*(v*ay+az)/q;
          const extent = sx*Math.sqrt(Math.max(0, d2))/q;
          const start = Math.max(left, Math.floor(mid-extent));
          const end = Math.min(right, Math.ceil(mid+extent));
          for (let col = start, k = row*width+start; col <= end; col++, k++) {
            if (depth[k] <= front) continue;
            const u = (col-ox)/sx;
            const qa = 1 + u*u + v*v;
            const qb = u*ax + v*ay + az;
            const disc = qb*qb - qa*c;
            if (disc < 0) continue;
            const t = (qb-Math.sqrt(disc))/qa;
            if (t <= near || t >= depth[k]) continue;
            depth[k] = t;
            if (hits) hits[k] = a+1;
            shade(k, ca, false, (u*t-ax)/r, (v*t-ay)/r, (az-t)/r, 1);
          }
        }
        return;
      }

      // A long, oblique stick occupies only a thin strip of its rectangle.
      const slope = stick && !full && vb !== va ? (ub-ua)/(vb-va) : 0;
      // Convert the perpendicular radius to a horizontal span.
      const strip = Math.sqrt(1+slope*slope) * Math.max(ra,rb);
      for (let row = top; row <= bottom; row++) {
        const v = (oy-row)/sy;
        const dy = perspective ? v : 0, y = perspective ? ay : ay-v;
        const mid = ox + sx * (ua + slope * (v-va));
        const start = slope ? Math.max(left, Math.ceil(mid-sx*strip)) : left;
        const end = slope ? Math.min(right, Math.floor(mid+sx*strip)) : right;
        for (let col = start, k = row*width+start; col <= end; col++, k++) {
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
          if (hits) hits[k] = 1 + (h < length*.5 ? a : b);
          const color = h < length*.5 ? ca : cb;
          shade(k, color, stick, lx, ly, lz, fade);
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
