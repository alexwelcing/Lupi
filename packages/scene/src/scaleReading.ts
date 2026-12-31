export function formatScaleBarLabel(length: number, angstrom: boolean): string {
  if (!angstrom) return `${length} source units`;
  return length >= 1000 ? `${(length / 10).toFixed(1)} nm` : `${length} \u00c5`;
}

export function scaleReading(width: number, unitsPerPixel: number) {
  const goal = Math.min(width * 0.24, 160) * unitsPerPixel;
  if (!(goal > 0) || !Number.isFinite(goal)) return null;
  const decade = 10 ** Math.floor(Math.log10(goal));
  const length = Number(((goal >= 5*decade ? 5 : goal >= 2*decade ? 2 : 1) * decade).toPrecision(1));
  return { length, pixels: Math.round(100 * length / unitsPerPixel) / 100 };
}
