import { createElectronField } from '@atlas/core/subatomic';
import type { Region, Vec3 } from './data';

export type ReferenceRequest = { region: Region; charge: number; mode?: 'auto' | 'neutral'; task: 'cloud' | 'potential' };

self.onmessage = ({ data }: MessageEvent<ReferenceRequest>) => {
  const { region: { sites, periodic, cropped, isolationUnknown }, charge, mode = 'auto' } = data;
  const positions = Float32Array.from(sites.flatMap(s => s.at));
  const field = createElectronField({
    positions, periodic,
    types: Int32Array.from(sites, s => s.protons), natoms: sites.length,
    distanceSemantics: { kind: 'angstrom', provenance: 'source-declared' },
    typeSemantics: { kind: 'atomic-number', provenance: 'xyz-element-token' },
    chemistry: { totalCharge: charge, spinMultiplicity: null, domain: null, source: 'unavailable' },
  }, cropped || isolationUnknown ? 'neutral' : mode);
  if (!field) {
    self.postMessage(null);
    return;
  }
  // EEQ can lose connectivity after a very small displacement. Publishing
  // a neutral field here would turn a change of model into a jump in V.
  if (field.eeqFailure && field.eeqFailure !== 'unsupported') {
    const reason = {
      disconnected: 'The EEQ distance cutoff separates this geometry into fragments. Their charges are unknown.',
      coincident: 'EEQ cannot assign charges to nuclei at the same position.',
      unstable: 'EEQ could not find a stable charge distribution for this geometry and charge.',
    }[field.eeqFailure];
    self.postMessage({ abstained: true, reason });
    return;
  }
  if (data.task === 'cloud') {
    const neutral = ['Neutral free atoms'];
    if (charge !== 0) neutral.push('net charge omitted');
    if (field.eeqFailure === 'unsupported') neutral.push('EEQ unavailable for these elements');
    if (cropped) neutral.push('cropped region');
    if (periodic) neutral.push('periodic copies omitted');
    if (isolationUnknown) neutral.push('boundaries unknown');
    const method = {
      neutral: neutral.join(' · '),
      equalized: 'EEQ · scaled free atoms',
      monatomic: 'Charge-scaled atom',
    }[field.chargeModel];
    const points = field.sampleCloud(60_000);
    self.postMessage({ method, points }, { transfer: [points.buffer] });
    return;
  }

  // The Potential tab uses the same deterministic fit without generating
  // or transferring another copy of the electron cloud.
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
