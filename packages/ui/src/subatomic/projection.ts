import { Matrix4, Quaternion, Vector3 } from './math';
import { interpolate, type Fields, type Layer, type Region, type Site, type Vec3 } from './data';

// Distances in Å, independent of screen zoom and the sampled grid.
export const SLICE_TOLERANCE = 0.1;
export const potentialExclusionRadius = (step: number) => Math.sqrt(3) * step;

export function initialView(eye: Vec3, target: Vec3) {
  const look = new Matrix4().lookAt(new Vector3(...eye), new Vector3(...target), new Vector3(0, 1, 0));
  return new Quaternion().setFromRotationMatrix(look).invert();
}

export function rotate(view: Quaternion, dx: number, dy: number) {
  const angle = Math.hypot(dx, dy);
  if (angle) view.premultiply(new Quaternion().setFromAxisAngle(new Vector3(dy/angle, dx/angle, 0), angle));
}

/** Orthographic camera. A sampled plane lies parallel to the screen at the
 * selected nucleus's depth. The three basis vectors are rows of the rotation. */
export function project(region: Region, selected: Site, view: Quaternion, zoom: number, w: number, h: number) {
  const m = new Matrix4().makeRotationFromQuaternion(view).elements;
  // Keep the selected nucleus on screen at high magnification.
  const weight = 1 - 1 / Math.max(1, zoom);
  const c = region.center.map((a,i) => a + weight * (selected.at[i] - a)) as Vec3;
  const scale = zoom * Math.min(w, h) / (2 * (region.radius + 1.45));
  const screen = ([x, y, z]: Vec3) => {
    x -= c[0]; y -= c[1]; z -= c[2];
    return {
      x: w/2 + scale * (x*m[0] + y*m[4] + z*m[8]),
      y: h/2 - scale * (x*m[1] + y*m[5] + z*m[9]),
      depth: x*m[2] + y*m[6] + z*m[10],
    };
  };
  const anchor = screen(selected.at);
  const sites = region.sites.map(site => ({ ...screen(site.at), site })).sort((a,b) => a.depth - b.depth);
  const inPlane = (point: { depth: number }) => Math.abs(point.depth - anchor.depth) <= SLICE_TOLERANCE;
  return { m, scale, anchor, sites, section: sites.filter(inPlane), selected, c, w, h, screen, inPlane };
}
export type Projection = ReturnType<typeof project>;

/** The same set of nuclei is drawn and selectable. */
export function pickSite(projection: Projection, layer: Layer, x: number, y: number) {
  if (layer === 'nucleus') return -1;
  let distance = layer === 'cloud' ? Math.max(19, Math.min(44, projection.scale*.2)) : 18;
  let hit = -1;
  for (const point of layer === 'cloud' ? projection.sites : projection.section) {
    const d = Math.hypot(point.x - x, point.y - y);
    if (d <= distance) { hit = point.site.index; distance = d; }
  }
  return hit;
}

export function sectionPoint(projection: Projection, x: number, y: number): Vec3 {
  const { m, scale, selected: { at }, anchor } = projection;
  const u = (x - anchor.x) / scale, v = (anchor.y - y) / scale;
  return [at[0]+u*m[0]+v*m[1], at[1]+u*m[4]+v*m[5], at[2]+u*m[8]+v*m[9]];
}

export function probe(projection: Projection, fields: Fields, layer: Layer, x: number, y: number) {
  const { grid } = fields;
  const values = layer === 'density' ? grid?.density : layer === 'deformation' ? grid?.deformation : grid?.potential;
  if (!grid || !values) return NaN;
  const { m, scale, selected: { at }, anchor } = projection;
  const u = (x - anchor.x) / scale, v = (anchor.y - y) / scale;
  return interpolate(grid, values, at[0]+u*m[0]+v*m[1], at[1]+u*m[4]+v*m[5], at[2]+u*m[8]+v*m[9]);
}

/** Withhold point estimates within one grid-cell diagonal of a Coulomb
 * singularity. Include nuclei above and below the plane even if hidden. */
export function probeReadout(projection: Projection, fields: Fields, layer: 'potential' | 'deformation' | 'density', x: number, y: number) {
  const value = probe(projection, fields, layer, x, y);
  if (!fields.grid || !Number.isFinite(value)) return 'Outside grid · no data';
  if (fields.grid.density) return 'Smoothed ≈ ' + Number(value.toPrecision(3)) + (layer === 'potential' ? ' V' : ' e/Å³');
  if (layer === 'potential') {
    const cutoff = potentialExclusionRadius(fields.grid.step);
    for (const point of projection.sites) {
      const dz = point.depth - projection.anchor.depth;
      if (Math.abs(dz) > cutoff) continue;
      const dx = (point.x - x) / projection.scale, dy = (point.y - y) / projection.scale;
      if (dx*dx + dy*dy + dz*dz <= cutoff*cutoff) return 'Near nucleus · unresolved';
    }
  }
  return 'Grid ≈ ' + Number(value.toPrecision(3)) + (layer === 'potential' ? ' V' : ' e/Å³');
}

/** An illustrative close packing. Fill successive radial shells of an FCC
 * lattice, mixing the two colours evenly. Never infer nucleon positions. */
export function cluster(protons: number, neutrons: number) {
  const count = protons + neutrons;
  const candidates: Vec3[] = [];
  const limit = Math.ceil(Math.cbrt(count)) + 1;
  for (let i = -limit; i <= limit; i++) {
    for (let j = -limit; j <= limit; j++) {
      for (let k = -limit; k <= limit; k++) {
        if ((i+j+k) % 2 === 0) candidates.push([i,j,k]);
      }
    }
  }
  const square = ([x,y,z]: Vec3) => x*x + y*y + z*z;
  const sites = candidates.sort((a,b) => square(a) - square(b)).slice(0, count);
  const mean = [0,1,2].map(axis => sites.reduce((v,p) => v + p[axis], 0) / count);
  const points = sites.map(([x,y,z], i) => ({
    point: new Vector3(x - mean[0], y - mean[1], z - mean[2]),
    proton: Math.floor((i+1)*protons/count) > Math.floor(i*protons/count),
  }));
  return { points, radius: 0.72 + Math.max(...points.map(p => p.point.length())) };
}

/** Include the probe axis when present, then the closest non-collinear
 * neighbours. Use the smallest rotation preserving the screen orientation. */
export function alignSlice(region: Region, selected: Site, view: Quaternion, partner?: Site) {
  const origin = new Vector3(...selected.at);
  const offsets = region.sites.map(s => new Vector3(...s.at).sub(origin).applyQuaternion(view))
    .filter(v => v.lengthSq() > 1e-8).sort((a,b) => a.lengthSq() - b.lengthSq());
  if (!offsets.length) return;
  const axis = partner && new Vector3(...partner.at).sub(origin).applyQuaternion(view);
  const direction = (axis && axis.lengthSq() > 1e-8 ? axis : offsets[0]).normalize();
  const up = new Vector3(0, 0, 1);
  let normal = new Vector3();
  for (const other of offsets) {
    normal.crossVectors(direction, other.normalize());
    if (normal.lengthSq() > 1e-6) break;
  }
  // Linear molecules admit any plane containing their axis.
  if (normal.lengthSq() <= 1e-6) normal.copy(up).projectOnPlane(direction);
  if (normal.lengthSq() <= 1e-6) normal.set(0, 1, 0);
  if (normal.z < 0) normal.negate();
  view.premultiply(new Quaternion().setFromUnitVectors(normal.normalize(), up));
}
