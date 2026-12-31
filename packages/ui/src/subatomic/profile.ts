import type { Fields, Site, Vec3 } from './data';
import { ENDPOINT, hostedProfile } from './rhizo';

export interface Readings {
  potential: (number | null)[];
  deformation: number[];
}

/** A → B, with B the current section anchor. Build one batch for both
 * properties and both ranges. The camera never enters the calculation. */
export function axis(from: Site, to: Site) {
  const delta = to.at.map((v,i) => v - from.at[i]);
  const length = Math.hypot(...delta);
  if (!(length >= .25)) throw new Error('Choose two distinct nuclei.');
  // 10–90% between nuclei at 5% intervals. Beyond B use absolute distances
  // to make the same exterior test reproducible for different bond lengths.
  const between = Array.from({ length: 17 }, (_, i) => (i + 2) / 20);
  const outside = Array.from({ length: 26 }, (_, i) => (i + 10) / 10);
  const probes = [
    ...between.map(f => from.at.map((v,i) => v + f*delta[i]) as Vec3),
    ...outside.map(r => to.at.map((v,i) => v + r*delta[i]/length) as Vec3),
  ];
  return { from, to, probes, length, between, outside, midpoint: between.indexOf(.5), exterior: between.length };
}
export type Axis = ReturnType<typeof axis>;

export class ExpiredCalculation extends Error {}

export async function measure(fields: Fields, probes: Vec3[], signal: AbortSignal): Promise<Readings> {
  const schema = 'lupine.probes.v1';
  const { calculationId } = fields;
  if (!calculationId) throw new ExpiredCalculation('The solved density is unavailable.');
  const hosted = hostedProfile(fields);
  if (hosted) signal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  const response = await fetch(ENDPOINT, {
    method: 'POST', signal, redirect: 'error', cache: 'no-store', credentials: 'omit', mode: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ schema, calculationId, probes, continuation: hosted?.continuation }),
  });
  if (response.status === 410) throw new ExpiredCalculation('The solved density expired.');
  if (response.status === 429) throw new Error('Rhizo is busy. Try the measurement again shortly.');
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json'
    || Number(response.headers.get('content-length')) > 16_384) throw new Error('Rhizo could not measure this axis.');
  const result = await response.json();
  const { potential, deformation } = result ?? {};
  if (result?.schema !== schema || result.calculationId !== calculationId
    || JSON.stringify(result.probes) !== JSON.stringify(probes)
    || !Array.isArray(potential) || potential.length !== probes.length
    || !potential.every(v => v === null || Number.isFinite(v))
    || !Array.isArray(deformation) || deformation.length !== probes.length || !deformation.every(Number.isFinite)) {
    throw new Error('Profile does not match the selected calculation or points.');
  }
  return { potential, deformation };
}

/** Full precision, both quantities, 1-based source rows. Potential at a point
 * nucleus is undefined and stays empty. No server handle in a shared file. */
export function profileCsv(pair: Axis, data: Readings, method: string, charge: number, spin: number) {
  const { from, to, probes, length, between, outside, exterior } = pair;
  const label = method.replace(/[\r\n]/g, ' ').replace(/^[\s=+@-]+/, '').replaceAll('"', '""');
  const rows = probes.map((p,i) => [
    from.index + 1, from.symbol, to.index + 1, to.symbol, length,
    between[i], outside[i-exterior], ...p, data.potential[i], data.deformation[i], charge, spin, '"' + label + '"',
  ].join(','));
  return ['from_atom,from_element,to_atom,to_element,axis_length_A,fraction_from_start,beyond_end_A,x_A,y_A,z_A,potential_V,density_minus_neutral_atoms_e_per_A3,charge_e,multiplicity,method',
    ...rows, ''].join('\r\n');
}
