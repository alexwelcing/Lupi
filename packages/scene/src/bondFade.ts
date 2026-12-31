/** 1 − smoothstep(start, end, depth): the bond shader's distance fade. */
export function bondFade(depth: number, start: number, end: number): number {
  if (end === Infinity) return 1;
  const span = end - start;
  let u = span > 0 ? (depth - start) / span : depth >= end ? 1 : 0;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  return 1 - u * u * (3 - 2 * u);
}
