const HALF = 1024;

/** The image and the key use identical packed RGBA samples. Finite values
 * are opaque, including zero. Only missing data exposes the hatch below. */
function ramp(negative: number[], positive: number[], limit: number, units: string, scale: number, contours: number[]) {
  const colors = new Uint32Array(2*HALF + 1);
  const bytes = new Uint8ClampedArray(colors.buffer);
  const zero = [9, 24, 28];
  // A symmetric log1p scale is linear near zero and compresses nuclear peaks.
  const full = Math.log1p(limit / scale);
  const fraction = (magnitude: number) => Math.log1p(Math.min(limit, magnitude)/scale) / full;
  const ticks = contours.map(fraction);
  for (let i = -HALF; i <= HALF; i++) {
    const t = Math.abs(i)/HALF;
    const color = i < 0 ? negative : positive;
    let distance = Infinity;
    for (const level of ticks) distance = Math.min(distance, Math.abs(t - level));
    const line = 72 * Math.max(0, 1 - distance / .015);
    const k = (i + HALF)*4;
    for (let c = 0; c < 3; c++) bytes[k+c] = zero[c] + t*(color[c]-zero[c]) + line;
    bytes[k+3] = 255;
  }
  return { colors, contours, limit, units, fraction, scale };
}

// A live slice only needs density and screened potential. Keep the other
// ramps out of that path, and build none for a cloud-only inspection.
type Style = ReturnType<typeof ramp>;
let screened: Style, density: Style, potential: Style, deformation: Style;
export const FIELD_STYLES = {
  // The neutral reference resolves large, positive core potentials.
  // Share this range across its overview, direct section and legend.
  get screened() {
    return screened ??= ramp([80,189,255], [255,166,96], 240, 'V', 3, [1, 3, 9, 24, 75]);
  },
  get density() {
    return density ??= ramp([0,0,0], [103,238,251], 8, 'e/Å³', .04, [.05,.25,1,4]);
  },
  get potential() {
    return potential ??= ramp([80, 189, 255], [255, 166, 96], 24, 'V', .05, [.5, 1, 3, 9]);
  },
  get deformation() {
    return deformation ??= ramp([235, 118, 206], [76, 232, 172], .2, 'e/Å³', .025, [.025, .05, .1]);
  },
};

export function fieldColor(style: Style, value: number) {
  if (!Number.isFinite(value)) return 0;
  const bin = Math.round(style.fraction(Math.abs(value))*HALF);
  return style.colors[value < 0 ? HALF-bin : HALF+bin];
}
