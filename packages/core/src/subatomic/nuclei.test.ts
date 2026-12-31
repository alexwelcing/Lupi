import { describe, expect, it } from 'vitest';
import { ELEMENT_DATA } from '../elements';
import { createMockFrame } from '../test-utils';
import { nucleusForAtom, nucleusForElement, particleTotals } from './nuclei';

function frame(types: number[], totalCharge?: number) {
  const result = createMockFrame({ natoms: types.length, types });
  result.typeSemantics = { kind: 'atomic-number', provenance: 'xyz-element-token' };
  if (totalCharge !== undefined) {
    result.chemistry = { totalCharge, source: 'file-declared', domain: null, spinMultiplicity: null };
  }
  return result;
}

describe('nuclear composition', () => {
  it('gives a labeled, self-consistent example for every element in Lupi', () => {
    for (let z = 1; z <= 118; z++) {
      const nucleus = nucleusForElement(z)!;
      expect(nucleus.symbol).toBe(ELEMENT_DATA[z].symbol);
      if (nucleus.isotopeSource === 'representative') expect(nucleus.massNumber).toBe(ELEMENT_DATA[z].mass);
      expect(nucleus.protons).toBe(z);
      expect(nucleus.neutrons).toBeGreaterThanOrEqual(0);
      expect(nucleus.protons + nucleus.neutrons).toBe(nucleus.massNumber);
      expect(nucleusForElement(z, nucleus.massNumber)).toEqual({ ...nucleus, isotopeSource: 'explicit' });
    }
    expect(nucleusForElement(1)).toMatchObject({ neutrons: 0, isotopeSource: 'abundant' });
    expect(nucleusForElement(35)).toMatchObject({ symbol: 'Br', massNumber: 79, isotopeSource: 'abundant' });
    expect(nucleusForElement(118)).toMatchObject({ symbol: 'Og', massNumber: 294, isotopeSource: 'representative' });
  });

  it('reads a sparse isotope column and honors element maps', () => {
    const water = frame([12, 2, 2]);
    water.typeSemantics = { kind: 'explicit-element-map', provenance: 'user-type-map', elementMap: { 12: 8, 2: 1 } };
    water.properties.set('isotope', Float32Array.of(0, 2, 1));
    expect(nucleusForAtom(water, 0)).toMatchObject({ symbol: 'O', massNumber: 16, isotopeSource: 'abundant' });
    expect(nucleusForAtom(water, 1)).toEqual({
      symbol: 'H', protons: 1, neutrons: 1, massNumber: 2, isotopeSource: 'explicit',
    });
    expect(nucleusForAtom(water, 2)?.isotopeSource).toBe('explicit');
    const numbers = new Uint8Array(water.natoms);
    expect(particleTotals(water, numbers)).toEqual({
      protons: 10, neutrons: 9, electrons: 10, charge: 0, assumedNeutral: true, assumedIsotopes: true,
    });
    expect([...numbers]).toEqual([8, 1, 1]);
    expect(particleTotals(water, numbers.subarray(1))).toBeNull();
  });

  it('does not invent elements or silently replace unsupported isotopes', () => {
    const opaque = createMockFrame({ types: [8], natoms: 1 });
    expect(nucleusForAtom(opaque, 0)).toBeNull();
    expect(particleTotals(opaque)).toBeNull();
    expect(particleTotals(frame([]))).toBeNull();
    expect(particleTotals(frame([6, 119]))).toBeNull();
    const carbon = frame([6]);
    expect(nucleusForAtom(carbon, 1)).toBeNull();
    for (const value of [1, 999, 13.5, NaN]) {
      carbon.properties.set('mass_number', Float32Array.of(value));
      expect(nucleusForAtom(carbon, 0)).toBeNull();
      expect(particleTotals(carbon)).toBeNull();
    }
  });
});

describe('whole-frame electron count', () => {
  it('uses signed charge, distinguishes declared zero, and leaves partial charges alone', () => {
    expect(particleTotals(frame([7, 1, 1, 1, 1], 1))).toMatchObject({ protons: 11, electrons: 10 });
    expect(particleTotals(frame([8, 1], -1))).toMatchObject({ protons: 9, electrons: 10 });
    const carbon = frame([6], 0);
    carbon.properties.set('mass_number', Float32Array.of(13));
    carbon.properties.set('q', Float32Array.of(0.3));
    expect(particleTotals(carbon)).toEqual({
      protons: 6, neutrons: 7, electrons: 6, charge: 0, assumedNeutral: false, assumedIsotopes: false,
    });
    expect(particleTotals(frame([1], 1))?.electrons).toBe(0);
  });

  it('declines fractional or impossible counts', () => {
    expect(particleTotals(frame([1], 2))).toBeNull();
    expect(particleTotals(frame([1], 0.5))).toBeNull();
  });
});
