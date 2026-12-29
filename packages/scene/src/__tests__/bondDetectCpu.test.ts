/**
 * Differential test: CPU spatial-hash bond detection vs the brute-force
 * reference. Any disagreement is a bug in the spatial hash — the reference
 * is so simple it's the trusted oracle.
 *
 * If this file fails on the "linear chain in negative coords" or "chain
 * straddling origin" fixtures, that's the canary for the spatial hash's
 * cell-indexing logic — the same class of bug we fixed in the WGSL path.
 */

import { describe, it, expect } from 'vitest';
import { detectBondsCpu } from '../bondDetectCpu';
import { referenceBondDetect, diffBonds } from '../bondReference';
import { BOND_FIXTURES } from './bondFixtures';

describe('detectBondsCpu vs reference (differential)', () => {
  it('keeps the exact pair and distance prefix when a dense cell fills the buffer', () => {
    // In one cell the hash visits neighbors in the same order as the reference.
    const natoms = 32;
    const positions = new Float32Array(natoms * 3);
    for (let i = 0; i < natoms; i++) positions[i * 3] = i / natoms;
    const input = { natoms, positions, types: new Int32Array(natoms), maxBondLength: 1 };
    const expected = referenceBondDetect(input);
    const limit = natoms * 12;
    expect(expected.count).toBeGreaterThan(limit);
    expect(detectBondsCpu(input)).toEqual({
      count: limit,
      truncated: true,
      bondPairs: expected.bondPairs.slice(0, 2 * limit),
      distances: expected.distances.slice(0, limit),
    });
  });

  it.each([64, 65, 121])('recovers all unique pairs and distances for a cell of %i atoms', (natoms) => {
    const positions = new Float32Array(natoms * 3);
    for (let i = 0; i < natoms; i++) positions[i * 3] = i * 0.01;
    const input = { natoms, positions, types: new Int32Array(natoms), maxBondLength: 2, recoveryLimit: 32_640 };
    const expected = referenceBondDetect(input);
    expect(expected.count).toBe(natoms * (natoms - 1) / 2);
    for (let i = 0; i < 2; i++) expect(detectBondsCpu(input)).toEqual(expected);
  });

  it('distinguishes exact capacity from truncation at the inclusive distance cutoff', () => {
    const input = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 0, 2.01, 0, 0]),
      natoms: 4, types: new Int32Array(4), maxBondLength: 2, covalentRadii: new Float32Array([0.5]), tolerance: 0,
    };
    expect(detectBondsCpu({ ...input, recoveryLimit: 2 })).toEqual({
      count: 2, bondPairs: new Int32Array([0, 1, 0, 2]), distances: new Float32Array([1, 1]),
    });
    expect(detectBondsCpu({ ...input, recoveryLimit: 1 })).toEqual({
      count: 1, bondPairs: new Int32Array([0, 1]), distances: new Float32Array([1]), truncated: true,
    });
    expect(() => detectBondsCpu({ ...input, recoveryLimit: NaN })).toThrow(RangeError);
  });

  it('uses the lowest atom indices for a capped row, independent of cell boundaries', () => {
    const natoms = 1_550;
    const positions = new Float32Array(natoms * 3);
    const input = { natoms, positions, types: new Int32Array(natoms), maxBondLength: 2.47, recoveryLimit: 1_200_000 };
    for (const translation of [0, 1]) {
      for (let i = 0; i < natoms; i++) {
        positions[3 * i] = translation + (i === natoms - 1 ? 0.5 : 1.5);
        positions[3 * i + 1] = i / 4096;
      }
      const out = detectBondsCpu(input);
      expect(out.truncated).toBe(true);
      expect(out.count).toBe(1_200_000);
      // Rows 0..1517 consume 1,199,979 entries. The last 21 belong to i=1518.
      const tail = out.bondPairs.slice(-42);
      expect(Array.from(tail)).toEqual(Array.from({ length: 21 }, (_, j) => [1518, 1519 + j]).flat());
    }
  });

  it('compares the actual decoded float32 positions at adjacent representable cutoffs', () => {
    const positions = new Float32Array(6);
    const input = { natoms: 2, positions, types: new Int32Array(2), maxBondLength: 2.47,
      covalentRadii: new Float32Array([0.76]), tolerance: 0.45 };
    const cutoff = 2 * input.covalentRadii[0] + input.tolerance;
    for (const x of [cutoff - 2 ** -22, cutoff, cutoff + 2 ** -22]) {
      positions[3] = x;
      const actual = detectBondsCpu(input);
      expect(actual.count).toBe(Number(positions[3] <= cutoff));
      expect(actual).toEqual(referenceBondDetect(input));
    }
  });

  it('short-circuits coincident points and rejects excessive work without a misleading prefix', () => {
    const natoms = 30_000;
    const input = { natoms, positions: new Float32Array(3 * natoms), types: new Int32Array(natoms),
      maxBondLength: 2.47, covalentRadii: new Float32Array([0.76]) };
    expect(detectBondsCpu(input).count).toBe(0);
    for (let i = 0; i < natoms; i += 2) input.positions[i * 3] = 2.1;
    expect(() => detectBondsCpu(input)).toThrow(/neighbor search budget/);
    input.positions[0] = Number.MAX_SAFE_INTEGER * 10;
    expect(() => detectBondsCpu(input)).toThrow(/neighbor search budget/);
  });

  for (const fixture of BOND_FIXTURES) {
    it(`${fixture.name}`, () => {
      const expected = referenceBondDetect(fixture.input);
      const actual = detectBondsCpu(fixture.input);

      const diff = diffBonds(expected, actual);

      if (!diff.equal) {
        const msg = [
          `Fixture: ${fixture.name}`,
          `Expected ${expected.count} bonds, got ${actual.count}.`,
          diff.missingFromB.length > 0
            ? `Missing from CPU output: ${diff.missingFromB.slice(0, 8).map(p => `(${p[0]},${p[1]})`).join(', ')}${diff.missingFromB.length > 8 ? '...' : ''}`
            : null,
          diff.missingFromA.length > 0
            ? `Spurious in CPU output: ${diff.missingFromA.slice(0, 8).map(p => `(${p[0]},${p[1]})`).join(', ')}${diff.missingFromA.length > 8 ? '...' : ''}`
            : null,
          diff.distanceDiffs.length > 0
            ? `Distance disagreement on ${diff.distanceDiffs.length} pairs (showing first): ${JSON.stringify(diff.distanceDiffs[0])}`
            : null,
        ].filter(Boolean).join('\n  ');
        throw new Error(`Bond mismatch:\n  ${msg}`);
      }

      expect(diff.equal).toBe(true);
    });
  }
});
