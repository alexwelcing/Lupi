import { describe, expect, it } from 'vitest';
import { createMockFrame } from '../test-utils';
import { createElectronField, MAX_FIELD_ATOMS } from './fields';

function molecule(types: number[], xyz?: number[], totalCharge?: number) {
  const frame = createMockFrame({
    natoms: types.length, types, positions: xyz && new Float32Array(xyz),
  });
  frame.distanceSemantics = { kind: 'angstrom', provenance: 'format-convention' };
  frame.typeSemantics = { kind: 'atomic-number', provenance: 'xyz-element-token' };
  if (totalCharge !== undefined) {
    frame.chemistry = { totalCharge, source: 'file-declared', domain: null, spinMultiplicity: null };
  }
  return frame;
}

describe('free-atom reference', () => {
  it('agrees with the published Dirac–Padé evaluator at 1 Å', () => {
    // adaptive_dirac_pade_scattering_factor_2026, scattering_factors.py
    // electron_density and electrostatic_potential, revision in NOTICE.txt.
    for (const [z, density, potential] of [
      [1, 0.04905056932, 0.95015848481],
      [6, 0.23931706337, 4.42370620707],
      [79, 0.78179982642, 13.08911731984],
      [118, 1.09349971483, 26.26357275657],
    ]) {
      const field = createElectronField(molecule([z]))!;
      expect(field.densityAt(1, 0, 0)).toBeCloseTo(density, 6);
      expect(field.potentialAt(0, 0, -1)).toBeCloseTo(potential, 5);
    }
  });

  it('integrates to Z and stays nonnegative for every element including the dense cores', () => {
    for (let z = 1; z <= 118; z++) {
      const field = createElectronField(molecule([z]))!;
      let integral = 0, min = Infinity, left = 0;
      for (let i = 1; i <= 2000; i++) {
        const right = 16 * (i / 2000) ** 3;
        const r = (left + right) / 2;
        const density = field.densityAt(r, 0, 0);
        integral += 4 * Math.PI * r * r * (right - left) * density;
        min = Math.min(min, density, field.potentialAt(0, r, 0));
        left = right;
      }
      expect(min).toBeGreaterThanOrEqual(0);
      expect(Math.abs(integral / z - 1)).toBeLessThan(0.0001);
    }
  });

  it('samples the hydrogen radial distribution deterministically, including the volume factor', () => {
    const field = createElectronField(molecule([1]))!;
    const points = field.sampleCloud(2048);
    expect(points).toHaveLength(6144);
    expect(points).toEqual(field.sampleCloud(2048));
    let mean = 0;
    for (let i = 0; i < points.length; i += 3) {
      mean += Math.hypot(points[i], points[i + 1], points[i + 2]) / 2048;
    }
    expect(mean).toBeCloseTo(1.5 * 0.529177, 3);
    expect(field.sampleCloud(Infinity)).toHaveLength(0);
  });

  it('rejects unknown units, opaque IDs, incomplete geometry and excess work', () => {
    const frame = molecule([1]);
    expect(createElectronField({ ...frame, typeSemantics: undefined })).toBeNull();
    expect(createElectronField({ ...frame, distanceSemantics: undefined })).toBeNull();
    expect(createElectronField(molecule([119]))).toBeNull();
    expect(createElectronField(molecule([1], [0, 0]))).toBeNull();
    expect(createElectronField(molecule([1], [0, 0, NaN]))).toBeNull();
    expect(createElectronField(molecule(Array(MAX_FIELD_ATOMS + 1).fill(1)))).toBeNull();
  });
});

describe('electrostatic preview', () => {
  it('resolves the potential sign on both sides of water and preserves symmetry', () => {
    const water = molecule([8, 1, 1], [0, 0, 0, 0.75695, 0.58588, 0, -0.75695, 0.58588, 0]);
    const field = createElectronField(water)!;
    expect(field.chargeModel).toBe('equalized');
    expect(field.charges[0]).toBeCloseTo(-0.598497, 5);
    expect(field.charges[1]).toBeCloseTo(field.charges[2], 12);
    expect(field.charges.reduce((a, b) => a + b)).toBeCloseTo(0, 12);
    expect(field.potentialAt(0, -2, 0)).toBeLessThan(0);
    expect(field.potentialAt(0, 2, 0)).toBeGreaterThan(0);
    expect(createElectronField(water, 'neutral')!.potentialAt(0, -2, 0)).toBeGreaterThan(0);
  });

  it('conserves net charge, including the Coulomb tail and bare proton limit', () => {
    const hydroxide = molecule([8, 1], [0, 0, 0, 0.97, 0, 0], -1);
    const field = createElectronField(hydroxide)!;
    expect(field.chargeModel).toBe('equalized');
    expect(field.electronCount).toBe(10);
    expect(field.charges[0] + field.charges[1]).toBeCloseTo(-1, 12);
    expect(field.potentialAt(0, 0, 1000) * 1000).toBeCloseTo(-14.399645, 4);

    const proton = createElectronField(molecule([1], [0, 0, 0], 1))!;
    expect(proton.chargeModel).toBe('monatomic');
    expect(proton.sampleCloud(1000)).toHaveLength(0);
    expect(proton.densityAt(0, 0, 0)).toBe(0);
    expect(proton.potentialAt(0, 0, 0)).toBe(Infinity);
    expect(proton.potentialAt(1, 0, 0)).toBeCloseTo(14.399645, 5);
  });

  it('distinguishes intentional neutral references from failed EEQ fits for existing callers', () => {
    const frame = molecule([8, 1], [0, 0, 0, 0.97, 0, 0], -1);
    expect(createElectronField(frame, 'neutral')).toMatchObject({ chargeModel: 'neutral', electronCount: 9 });
    for (const [example, failure] of [
      [{ ...frame, periodic: true }, undefined],
      [molecule([1, 9], [0, 0, 0, 30, 0, 0]), 'disconnected'],
      [molecule([118, 8], [0, 0, 0, 1.7, 0, 0]), 'unsupported'],
      [molecule([1, 1], [0, 0, 0, 0, 0, 0]), 'coincident'],
      [molecule([8, 1], [0, 0, 0, 0.96, 0, 0], 3), 'unstable'],
    ] as const) {
      const field = createElectronField(example)!;
      expect(field.chargeModel).toBe('neutral');
      expect(field.charges).toEqual(Float64Array.of(0, 0));
      expect(field.eeqFailure).toBe(failure);
      expect(createElectronField(example, 'neutral')!.eeqFailure).toBeUndefined();
    }
  });
});
