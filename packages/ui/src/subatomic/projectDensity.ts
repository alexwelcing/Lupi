import type { Grid } from './data';
import type { Projection } from './projection';

/** Integrate the complete voxel grid along the camera axis. Projecting
 * mass, instead of picking a fixed number of sites or rays, preserves thin
 * structures and weak features. Pixels are at least one grid step wide.
 * Keep a one-pixel guard band so edge samples split instead of dropping. */
export function projectDensity(grid: Grid, proj: Projection, moving: boolean) {
  const { w, h, m, scale, c } = proj;
  const { shape: [nx,ny,nz], step, origin, density } = grid;
  const pitch = Math.max(step*scale, Math.max(w,h)/(moving ? 160 : 384));
  const width = Math.ceil(w/pitch) + 3, height = Math.ceil(h/pitch) + 3;
  const bins = new Float32Array(width*height);
  const s = scale/pitch;
  const dzx = step*s*m[8], dzy = -step*s*m[9];
  const weight = step*step*step*s*s; // e/Å³ × voxel volume / pixel area
  let peak = 0;
  if (density) for (let i = 0, index = 0; i < nx; i++) {
    const x = origin[0] - c[0] + i*step;
    for (let j = 0; j < ny; j++) {
      const y = origin[1] - c[1] + j*step;
      const z = origin[2] - c[2];
      let u = (width-1)/2 + s*(x*m[0] + y*m[4] + z*m[8]);
      let v = (height-1)/2 - s*(x*m[1] + y*m[5] + z*m[9]);
      for (let k = 0; k < nz; k++, index++, u+=dzx, v+=dzy) {
        const mass = density[index]*weight;
        if (!mass || u<0 || u>=width-1 || v<0 || v>=height-1) continue;
        const a = Math.floor(u), b = Math.floor(v), n = a + width*b;
        const f = u-a, g = v-b;
        bins[n] += (1-f)*(1-g)*mass;
        bins[n+1] += f*(1-g)*mass;
        bins[n+width] += (1-f)*g*mass;
        bins[n+width+1] += f*g*mass;
      }
    }
  }
  for (let i = 0; i < bins.length; i++) peak = Math.max(peak, bins[i]);
  return { width, height, pitch, bins, peak, pixelArea: 1/(s*s) };
}
