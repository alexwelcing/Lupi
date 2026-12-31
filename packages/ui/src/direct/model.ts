/** Only single-frame, non-periodic XYZ files with the viewer's default scene. */
export interface DirectStyle {
  symbol: string;
  z: number;
  color: string;
  radius: number;
}

export interface DirectModel {
  id: string;
  title: string;
  /** Site-root URL and verbatim file for handoff to the full parser. */
  file: string;
  source: string;
  hasPage: boolean;
  styles: DirectStyle[];
  /** Flat, zero-based inferred pairs from the viewer's distance recipe. */
  bonds: number[];
}

export interface DirectStructure {
  positions: Float32Array;
  slots: Uint8Array;
  styles: DirectStyle[];
  bonds: Int32Array;
  center: [number, number, number];
  diagonal: number;
  /** Fit sphere before camera padding, in Å. */
  radius: number;
  bondRadius: number;
}

declare const __LUPI_DIRECT_INDEX__: string;

/** Vite supplies one content hash and the eligible IDs, no gallery catalog. */
export function directModelUrl(id: string | null | undefined): string | null {
  if (!id || typeof __LUPI_DIRECT_INDEX__ === 'undefined') return null;
  const [hash, ...ids] = __LUPI_DIRECT_INDEX__.split(' ');
  return ids.includes(id) ? `/direct/${id}-${hash}.json` : null;
}

/**
 * Decode only the four-column format verified at build time. The build checks
 * every position and element against parseXyzBytes before publishing a URL.
 */
export function unpack({ source, styles, bonds }: DirectModel): DirectStructure {
  const lines = source.trimEnd().split('\n');
  const count = Number(lines[0]);
  if (count <= 0 || count !== lines.length - 2 || styles.length > 256 ||
      bonds.length % 2 || bonds.some(i => !Number.isInteger(i) || i < 0 || i >= count)) {
    throw new Error('Invalid direct model.');
  }
  const positions = new Float32Array(count * 3);
  const slots = new Uint8Array(count);
  const bySymbol = new Map(styles.map((style, i) => [style.symbol, i]));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let largestRadius = 0;
  for (let i = 0; i < count; i++) {
    const row = lines[i + 2].trim().split(/\s+/);
    const slot = bySymbol.get(row[0]);
    if (slot === undefined || row.length !== 4) throw new Error('Invalid direct atom.');
    slots[i] = slot;
    largestRadius = Math.max(largestRadius, styles[slot].radius);
    for (let axis = 0; axis < 3; axis++) {
      const value = Math.fround(Number(row[axis + 1]));
      if (!Number.isFinite(value)) throw new Error('Invalid direct coordinate.');
      positions[3 * i + axis] = value;
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  const diagonal = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  return {
    positions, slots, styles, bonds: Int32Array.from(bonds),
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    diagonal,
    radius: diagonal / 2 + largestRadius,
    bondRadius: 0.12, // ViewerScene BOND_RADIUS
  };
}
