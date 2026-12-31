import { createElectronField } from '@atlas/core/subatomic';
import type { Region, Vec3 } from './data';

self.onmessage = ({ data }: MessageEvent<{ region: Region; charge: number }>) => {
  const { region: { sites, periodic, cropped, isolationUnknown }, charge } = data;
  const positions = Float32Array.from(sites.flatMap(s => s.at));
  const field = createElectronField({
    positions, periodic,
    types: Int32Array.from(sites, s => s.protons), natoms: sites.length,
    distanceSemantics: { kind: 'angstrom', provenance: 'source-declared' },
    typeSemantics: { kind: 'atomic-number', provenance: 'xyz-element-token' },
    chemistry: { totalCharge: charge, spinMultiplicity: null, domain: null, source: 'unavailable' },
  }, cropped || isolationUnknown ? 'neutral' : 'auto');
  if (!field) {
    self.postMessage(null);
    return;
  }
  const method = {
    neutral: charge !== 0 ? 'Neutral free atoms · net charge omitted' : 'Neutral free atoms',
    equalized: 'EEQ · scaled free atoms',
    monatomic: 'Charge-scaled atom',
  }[field.chargeModel];
  const points = field.sampleCloud(60_000);
  self.postMessage({ method, points }, { transfer: [points.buffer] });

  // A second message lets the point cloud appear before the grid is ready.
  const axes = [0, 1, 2].map(i => sites.map(s => s.at[i]));
  const origin = axes.map(a => Math.min(...a) - 3) as Vec3;
  const lengths = axes.map((a, i) => Math.max(...a) + 3 - origin[i]);
  let step = 0.14;
  const dimensions = () => lengths.map(l => Math.ceil(l / step) + 1) as Vec3;
  let shape = dimensions();
  while (shape[0] * shape[1] * shape[2] > 160_000) {
    step *= 1.2;
    shape = dimensions();
  }
  const [nx, ny, nz] = shape;
  const potential = new Float32Array(nx * ny * nz);
  let n = 0;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      for (let k = 0; k < nz; k++) {
        const value = field.potentialAt(origin[0]+i*step, origin[1]+j*step, origin[2]+k*step);
        potential[n++] = Math.min(value, 1e6); // saturate the point nucleus
      }
    }
  }
  self.postMessage({ grid: { shape, origin, step, potential } }, { transfer: [potential.buffer] });
};
