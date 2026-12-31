import { describe, expect, it } from 'vitest';
import { createMockFrame } from '../test-utils';
import { createElectronField, NEUTRAL_EXTENT_ANGSTROM, neutralSection, neutralValuesAt } from './fields';
import { createNeutralGrid, type NeutralGrid } from './neutralGrid';

function moments(grid: NeutralGrid, key: 'density' | 'potential') {
  const { origin, step, shape: [nx, ny, nz] } = grid;
  const values = grid[key];
  let sum = 0, min = Infinity, maxBoundary = 0;
  const center = [0, 0, 0], second = [0, 0, 0];
  for (let i = 0; i < values.length; i++) {
    const x = Math.floor(i/(ny*nz)), y = Math.floor(i/nz)%ny, z = i%nz;
    const value = values[i];
    sum += value;
    min = Math.min(min, value);
    if (!x || !y || !z || x === nx-1 || y === ny-1 || z === nz-1) maxBoundary = Math.max(maxBoundary, value);
    for (const [axis, index] of [x, y, z].entries()) {
      const position = origin[axis] + index*step;
      center[axis] += position * value;
      second[axis] += position ** 2 * value;
    }
  }
  expect(min).toBeGreaterThanOrEqual(0);
  expect(maxBoundary).toBeLessThan(1e-10);
  return {
    integral: sum * step**3,
    center: center.map(v => v/sum),
    variance: second.map((v, i) => v/sum - (center[i]/sum)**2),
  };
}

describe('whole-frame neutral reference', () => {
  it('conserves all element populations and agrees with independent radial quadrature', () => {
    const xyz = new Float32Array(3);
    let maxError = 0;
    for (let n = 1; n <= 118; n++) {
      const numbers = Uint8Array.of(n);
      const grid = createNeutralGrid(xyz, numbers)!;
      const density = moments(grid, 'density'), potential = moments(grid, 'potential');
      expect(density.integral/n).toBeCloseTo(1, 7);
      expect(potential.integral/grid.integratedPotential).toBeCloseTo(1, 7);

      // Direct spherical integration of the existing Lobato radial tables
      // includes the core through r ∝ u³, avoiding r=0 itself.
      let rho = 0, rho2 = 0, volts = 0, volts2 = 0, left = 0;
      for (let j = 1; j <= 2048; j++) {
        const right = NEUTRAL_EXTENT_ANGSTROM * (j/2048)**3;
        const r = (left+right)/2, dv = 4*Math.PI*r*r*(right-left);
        const reading = neutralValuesAt(xyz, numbers, r, 0, 0)!;
        rho += reading.density * dv;
        rho2 += reading.density * dv * r*r;
        volts += reading.potential * dv;
        volts2 += reading.potential * dv * r*r;
        left = right;
      }
      for (const [measured, sum, moment] of [[density, rho, rho2], [potential, volts, volts2]] as const) {
        maxError = Math.max(maxError, Math.abs(measured.integral/sum-1));
        // A spherical profile has equal variance on x, y and z.
        const physical = moment / (3*sum);
        for (const total of measured.variance) {
          maxError = Math.max(maxError, Math.abs((total-grid.smoothingSigma**2)/physical-1));
        }
      }
    }
    expect(maxError).toBeLessThan(0.0002);
  });

  it('preserves subcell centres with different electron and potential weights', () => {
    const xyz = Float32Array.of(-5, 0, 10, 1.2134, -2.1, 7, 2.09, 1.739, 6, 14, -1, 9);
    const numbers = Uint8Array.of(8, 1, 1, 79);
    const grid = createNeutralGrid(xyz, numbers)!;
    expect(grid.bounds).toEqual([-5, 14, xyz[4], xyz[7], 6, 10]);
    const volumes = Array.from(numbers, z => createNeutralGrid(new Float32Array(3), Uint8Array.of(z))!.integratedPotential);
    for (const [key, weights] of [['density', [...numbers]], ['potential', volumes]] as const) {
      const actual = moments(grid, key);
      const total = weights.reduce((a, b) => a+b);
      expect(actual.integral/total).toBeCloseTo(1, 7);
      for (let axis = 0; axis < 3; axis++) {
        const mean = weights.reduce((sum, w, i) => sum + w*xyz[3*i+axis], 0) / total;
        expect(actual.center[axis]).toBeCloseTo(mean, 6);
      }
    }
  });

  it('includes a million atoms with no visible beats in a uniform interior', () => {
    // Deliberately incommensurate sampling. A nearest-bin histogram creates
    // spurious planes even though the true bulk average is constant.
    const count = 1_000_000, spacing = 2.5;
    const xyz = new Float32Array(3*count);
    const numbers = new Uint8Array(count).fill(29);
    for (let i = 0; i < count; i++) {
      xyz[3*i] = (i%100) * spacing;
      xyz[3*i+1] = (Math.floor(i/100)%100) * spacing;
      xyz[3*i+2] = Math.floor(i/10_000) * spacing;
    }
    const grid = createNeutralGrid(xyz, numbers)!;
    expect(grid.shape).toEqual([96, 96, 96]);
    expect(grid.atomCount).toBe(count);
    expect(grid.electronCount).toBe(29*count);
    for (const [values, total] of [[grid.density, grid.electronCount], [grid.potential, grid.integratedPotential]] as const) {
      let sum = 0, bulkMin = Infinity, bulkMax = 0;
      for (let i = 0; i < values.length; i++) {
        const x = Math.floor(i/96/96), y = Math.floor(i/96)%96, z = i%96;
        sum += values[i];
        if (Math.min(x, y, z) < 9 || Math.max(x, y, z) >= 87) continue;
        bulkMin = Math.min(bulkMin, values[i]);
        bulkMax = Math.max(bulkMax, values[i]);
      }
      expect(sum*grid.step**3 / total).toBeCloseTo(1, 7);
      const bulkMean = total / (count * spacing**3);
      expect((bulkMax-bulkMin)/bulkMean).toBeLessThan(0.004);
      expect(bulkMin).toBeLessThan(bulkMean);
      expect(bulkMax).toBeGreaterThan(bulkMean);
    }
    // The final site must contribute to the direct reading too.
    expect(neutralValuesAt(xyz, numbers, 247.5, 247.5, 247.5)?.potential).toBe(Infinity);
  }, 15_000);

  it('matches the neutral point evaluator for a tilted, off-centre section', () => {
    const positions = Float32Array.of(0, 0, 0, 10.6, -3, 4, 1, 19, -4, 22, 2, 6, -32, 1, -4);
    const types = [6, 9, 1, 79, 16];
    const frame = createMockFrame({ natoms: types.length, types, positions });
    frame.distanceSemantics = { kind: 'angstrom', provenance: 'format-convention' };
    frame.typeSemantics = { kind: 'atomic-number', provenance: 'xyz-element-token' };
    const reference = createElectronField(frame, 'neutral')!;
    const center = [1, 1.75, -0.7] as const;
    const right = [0.6, 0.8, 0] as const;
    const up = [-0.64, 0.48, 0.6] as const;
    const numbers = Uint8Array.from(types);
    const width = 24, height = 19, step = 2.15;
    const section = neutralSection(positions, numbers, center, right, up, width, height, step)!;
    for (let i = 0; i < width*height; i++) {
      const x = (i%width + 0.5 - width/2) * step, y = (height/2 - Math.floor(i/width) - 0.5) * step;
      const [a, b, c] = center.map((v, j) => v + right[j]*x + up[j]*y);
      const probe = neutralValuesAt(positions, numbers, a, b, c)!;
      expect(probe.density).toBe(reference.densityAt(a, b, c));
      expect(probe.potential).toBe(reference.potentialAt(a, b, c));
      expect(section.density[i]).toBe(Math.fround(probe.density));
      expect(section.potential[i]).toBe(Math.fround(probe.potential));
    }
  });

  it('keeps nuclear singularities and rejects invalid data or excess section work', () => {
    const origin = [0, 0, 0] as const, right = [1, 0, 0] as const, up = [0, 1, 0] as const;
    const xyz = new Float32Array(3), numbers = Uint8Array.of(1);
    const section = neutralSection(xyz, numbers, origin, right, up, 3, 3, 16)!;
    expect(section.potential[4]).toBe(Infinity);
    expect(Number.isFinite(section.density[4])).toBe(true);
    expect(section.potential[3]).toBe(0);
    expect(neutralSection(xyz, numbers, origin, right, up, 257, 1, 1)).toBeNull();
    expect(neutralSection(xyz, numbers, origin, right, right, 1, 1, 1)).toBeNull();
    expect(neutralSection(new Float32Array(12_000), new Uint8Array(4_000).fill(1),
      origin, right, up, 144, 144, 0.1)).toBeNull();
    expect(createNeutralGrid(Float32Array.of(1e30, 0, 0), numbers)).toBeNull();
    for (const [p, n] of [
      [xyz, Uint8Array.of(0)], [xyz, Uint8Array.of(119)],
      [Float32Array.of(0, 1), numbers], [Float32Array.of(0, NaN, 0), numbers],
    ] as const) {
      expect(createNeutralGrid(p, n)).toBeNull();
      expect(neutralValuesAt(p, n, 0, 0, 0)).toBeNull();
      expect(neutralSection(p, n, origin, right, up, 2, 2, 1)).toBeNull();
    }
  });
});
