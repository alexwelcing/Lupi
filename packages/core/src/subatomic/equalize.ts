import { EEQ } from './fieldParameters';

const BOHR_ANGSTROM = 0.5291772109;

export type EEQFailure = 'unsupported' | 'coincident' | 'disconnected' | 'unstable';

// Abramowitz & Stegun 7.1.26, absolute error below 1.5e-7.
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const p = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t
    - 0.284496736) * t + 0.254829592) * t;
  return Math.sign(x) * (1 - p * Math.exp(-x * x));
}

/**
 * Minimize ½ qᵀAq − bᵀq subject to Σq = Q. Eliminate the last charge to
 * enforce the constraint exactly. Cholesky factorization on the remaining
 * subspace detects non-positive curvature (no well-defined minimum).
 * Uses the lower triangle of A and overwrites A and b.
 */
function solve(a: Float64Array[], b: Float64Array, total: number): Float64Array | null {
  const last = b.length - 1;
  const row = a[last];
  for (let i = 0; i < last; i++) {
    b[i] += total * (row[last] - row[i]) - b[last];
    for (let j = 0; j <= i; j++) {
      let x = a[i][j] - row[i] - row[j] + row[last];
      for (let k = 0; k < j; k++) x -= a[i][k] * a[j][k];
      if (i === j) {
        if (!(x > 1e-10)) return null;
        a[i][i] = Math.sqrt(x);
        b[i] /= a[i][i];
      } else {
        a[i][j] = x / a[j][j];
        b[i] -= a[i][j] * b[j];
      }
    }
  }
  b[last] = total;
  for (let i = last - 1; i >= 0; i--) {
    for (let j = i + 1; j < last; j++) b[i] -= a[j][i] * b[j];
    b[i] /= a[i][i];
    b[last] -= b[i];
  }
  return b;
}

/**
 * Molecular EEQ (Caldeweyher et al., 10.1063/1.5090222). The dependence
 * on coordination, self-interaction term, Gaussian pair kernel and smooth
 * coordination cap follow multicharge's nonperiodic EEQ2019 model in a.u.
 * EEQ has no fragment charge constraints. Avoid spurious charge transfer
 * between widely separated fragments by requiring a connected graph of
 * numerically significant coordination contributions.
 */
export function equalize(numbers: number[], xyz: Float32Array, total: number): Float64Array | EEQFailure {
  const n = numbers.length;
  const params = numbers.map(z => EEQ[z]);
  if (params.some(p => !p)) return 'unsupported';
  const a = Array.from({ length: n }, () => new Float64Array(n));
  const coord = new Float64Array(n);
  const group = numbers.map((_, i) => i);
  for (let i = 0; i < n; i++) {
    const [, eta, , width, radius] = params[i];
    a[i][i] = eta + Math.sqrt(2 / Math.PI) / width;
    for (let j = 0; j < i; j++) {
      const d = Math.hypot(
        xyz[3*i] - xyz[3*j], xyz[3*i+1] - xyz[3*j+1], xyz[3*i+2] - xyz[3*j+2],
      );
      if (d === 0) return 'coincident';
      const r = d / BOHR_ANGSTROM;
      a[i][j] = erf(r / Math.hypot(width, params[j][3])) / r;
      if (r > 25) continue;
      const contact = (4 / 3) * (radius + params[j][4]);
      const weight = 0.5 * (1 + erf(7.5 * (1 - d / contact)));
      coord[i] += weight;
      coord[j] += weight;
      if (weight > 1e-6 && group[i] !== group[j]) {
        const old = group[j];
        for (let k = 0; k <= i; k++) if (group[k] === old) group[k] = group[i];
      }
    }
  }
  if (group.some(g => g !== group[0])) return 'disconnected';
  const b = coord.map((cn, i) => {
    const [chi, , kcn] = params[i];
    const capped = Math.log1p(Math.exp(8)) - Math.log1p(Math.exp(8 - cn));
    return -chi + kcn * capped / Math.sqrt(capped + 1e-14);
  });
  const q = solve(a, b, total);
  if (!q || q.some((value, i) => !Number.isFinite(value) || value > numbers[i])) return 'unstable';
  return q;
}
