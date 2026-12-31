// Rendering needs the per-kind styles without the perception and evidence codes.
/** Draw radius multiplier per kind (covalent, coordination, ionic contact). */
export const BOND_KIND_RADIUS_SCALE = [1, 0.6, 0.45] as const;
/** Colour alpha byte per kind; the shader decodes k = round(a·3): 3 solid, 2 dashed, 1 dotted. */
export const BOND_KIND_STYLE_ALPHA = [255, 170, 85] as const;
export const BOND_KIND_DASH = [null, { periodA: 0.30, duty: 0.60 }, { periodA: 0.16, duty: 0.45 }] as const;
