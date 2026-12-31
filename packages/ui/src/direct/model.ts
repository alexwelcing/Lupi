/** Only single-frame, non-periodic XYZ files with the viewer's default scene. */
export interface DirectStyle {
  // Uploads may use elements outside the shipped gallery.
  element?: import('@atlas/core/elements').ElementData;
  symbol: string;
  z: number;
  color: [number, number, number];
  radius: number;
}

interface Geometry {
  /** Single-frame XYZ defaults to step zero unless a comment supplies it. */
  timestep?: number;
  center: [number, number, number];
  diagonal: number;
  /** Fit sphere before camera padding, in Å. */
  radius: number;
  styles: DirectStyle[];
}

export interface DirectModel extends Geometry {
  id: string;
  title: string;
  /** Verbatim source for handoff to the full parser. */
  source: string;
  hasPage: boolean;
  /** Flat, zero-based inferred pairs from the viewer's distance recipe. */
  bonds: number[];
}

export interface DirectStructure extends Geometry {
  /** A local upload already has its exact parsed frame. */
  frame?: import('@atlas/core/types').Frame;
  positions: Float32Array;
  slots: Uint8Array;
  bonds: Int32Array;
  bondRadius: number;
}

/**
 * Decode only the four-column format verified at build time. The build checks
 * every position and element against parseXyzBytes before publishing a URL.
 */
export function unpack({ source, styles, bonds, center, diagonal, radius, timestep }: DirectModel): DirectStructure {
  const lines = source.trimEnd().split('\n');
  const count = Number(lines[0]);
  if (count <= 0 || count !== lines.length - 2 || styles.length > 256 ||
      bonds.length % 2 || bonds.some(i => !Number.isInteger(i) || i < 0 || i >= count)) {
    throw new Error('Invalid direct model.');
  }
  const positions = new Float32Array(count * 3);
  const slots = new Uint8Array(count);
  const bySymbol = new Map(styles.map((style, i) => [style.symbol, i]));
  for (let i = 0; i < count; i++) {
    const row = lines[i + 2].trim().split(/\s+/);
    const slot = bySymbol.get(row[0]);
    if (slot === undefined || row.length !== 4) throw new Error('Invalid direct atom.');
    slots[i] = slot;
    for (let axis = 0; axis < 3; axis++) {
      positions[3 * i + axis] = Number(row[axis + 1]);
    }
  }
  if (!positions.every(Number.isFinite)) throw new Error('Invalid direct coordinate.');
  return {
    positions, slots, styles, bonds: Int32Array.from(bonds), center, diagonal, radius, timestep,
    bondRadius: 0.12, // ViewerScene BOND_RADIUS
  };
}
