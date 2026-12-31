import { ELEMENT_IDENTITY } from './elementIdentity';

/** Chemical category for periodic-table grouping and coloring. Follows the
 *  common textbook/IUPAC scheme; judgment calls, applied consistently:
 *  - metalloids = B, Si, Ge, As, Sb, Te (At is classed with the halogens);
 *  - Po is classed as a post-transition metal;
 *  - Rf–Cn (Z 104–112) are classed as transition metals by group placement;
 *  - Nh–Og (Z 113–118) are 'unknown' because their chemistry is predicted
 *    only (Ts is therefore not classed as a halogen, nor Og as a noble gas). */
export type ElementCategory =
  | 'alkali-metal' | 'alkaline-earth' | 'transition-metal' | 'post-transition-metal'
  | 'metalloid' | 'nonmetal' | 'halogen' | 'noble-gas'
  | 'lanthanide' | 'actinide' | 'unknown';

export type ElementData = {
  symbol: string,
  name: string,
  mass: number,
  /** Single-bond covalent radius in Å (Cordero et al. 2008, "Covalent radii
   *  revisited"). Drives bond detection: cutoff = r_cov(A)+r_cov(B)+tolerance.
   *  For elements with no published covalent radius (Po, At, Rn, heavy
   *  actinides) the value is taken from Pyykkö 2009 single-bond radii. */
  radius: number,
  /** Render radius in Å used by the atom mesh. Decoupled from `radius` so
   *  bonds remain visible: when an atom is drawn at full covalent radius
   *  the bond cylinder (which spans atom-center to atom-center) is fully
   *  buried inside the sphere for tight pairs (C–C, Cu–Cu, Au–Au, …). The
   *  formula clamp(0.5·radius, 0.30, 0.70) gives a conventional ball-and-
   *  stick proportion across the periodic table. */
  displayRadius: number,
  block: string,
  role: string,
  color: string,
  /** IUPAC group 1–18; null for Ce–Lu (58–71) and Th–Lr (90–103) per common
   *  convention (La and Ac keep group 3), and for synthesized fallback
   *  elements. */
  group: number | null,
  /** Period 1–7 for all real elements; null only for fallback elements. */
  period: number | null,
  category: ElementCategory,
  /** Pauling electronegativity; null where no Pauling value exists (He, Ne,
   *  Ar — note Kr 3.00 and Xe 2.60 do have values — and the transactinides
   *  Z ≥ 104). */
  electronegativity: number | null,
};

/** Convert covalent radius to a sensible ball-and-stick display radius. The
 *  clamp keeps tiny atoms (H, He) visible at ≥0.30 Å and prevents big atoms
 *  (Cs, Ba, La) from swallowing their bonds — for any pair the half-bond
 *  (≈ ½·(r_A + r_B + slack)) exceeds the display radius, so the bond cylinder
 *  pokes out. Fallback elements (`getElementSpec` for unknown types) reuse
 *  this rule. */
function ballAndStickRadius(covalent: number): number {
  return Math.min(0.70, Math.max(0.30, covalent * 0.5));
}

const RAW_ELEMENT_DATA: Record<number, Omit<ElementData, 'symbol' | 'mass' | 'displayRadius'> & { displayRadius?: number }> = {
  1:  { name: 'Hydrogen',       radius: 0.31, block: 's', role: 'Terminator',          color: '#ffffff',
      group: 1,     period: 1,  category: 'nonmetal',               electronegativity: 2.20 },
  2:  { name: 'Helium',         radius: 0.28, block: 's', role: 'Inert Gas',           color: '#d9ffff',
      group: 18,    period: 1,  category: 'noble-gas',              electronegativity: null },
  3:  { name: 'Lithium',        radius: 1.28, block: 's', role: 'Intercalant',         color: '#cc80ff',
      group: 1,     period: 2,  category: 'alkali-metal',           electronegativity: 0.98 },
  4:  { name: 'Beryllium',      radius: 0.96, block: 's', role: 'Matrix',              color: '#c2ff00',
      group: 2,     period: 2,  category: 'alkaline-earth',         electronegativity: 1.57 },
  5:  { name: 'Boron',          radius: 0.84, block: 'p', role: 'Dopant',              color: '#ffb5b5',
      group: 13,    period: 2,  category: 'metalloid',              electronegativity: 2.04 },
  6:  { name: 'Carbon',         radius: 0.76, block: 'p', role: 'Framework',           color: '#909090',
      group: 14,    period: 2,  category: 'nonmetal',               electronegativity: 2.55 },
  7:  { name: 'Nitrogen',       radius: 0.71, block: 'p', role: 'Ligand',              color: '#3050f8',
      group: 15,    period: 2,  category: 'nonmetal',               electronegativity: 3.04 },
  8:  { name: 'Oxygen',         radius: 0.66, block: 'p', role: 'Framework',           color: '#ff0d0d',
      group: 16,    period: 2,  category: 'nonmetal',               electronegativity: 3.44 },
  9:  { name: 'Fluorine',       radius: 0.57, block: 'p', role: 'Ligand',              color: '#90e050',
      group: 17,    period: 2,  category: 'halogen',                electronegativity: 3.98 },
  10: { name: 'Neon',           radius: 0.58, block: 'p', role: 'Inert Gas',           color: '#b3e3f5',
      group: 18,    period: 2,  category: 'noble-gas',              electronegativity: null },
  11: { name: 'Sodium',         radius: 1.66, block: 's', role: 'Intercalant',         color: '#ab5cf2',
      group: 1,     period: 3,  category: 'alkali-metal',           electronegativity: 0.93 },
  12: { name: 'Magnesium',      radius: 1.41, block: 's', role: 'Matrix',              color: '#8aff00',
      group: 2,     period: 3,  category: 'alkaline-earth',         electronegativity: 1.31 },
  13: { name: 'Aluminum',       radius: 1.21, block: 'p', role: 'Framework',           color: '#bfa6a6',
      group: 13,    period: 3,  category: 'post-transition-metal',  electronegativity: 1.61 },
  14: { name: 'Silicon',        radius: 1.11, block: 'p', role: 'Semiconductor',       color: '#f0c8a0',
      group: 14,    period: 3,  category: 'metalloid',              electronegativity: 1.90 },
  15: { name: 'Phosphorus',     radius: 1.07, block: 'p', role: 'Dopant',              color: '#ff8000',
      group: 15,    period: 3,  category: 'nonmetal',               electronegativity: 2.19 },
  16: { name: 'Sulfur',         radius: 1.05, block: 'p', role: 'Ligand',              color: '#ffff30',
      group: 16,    period: 3,  category: 'nonmetal',               electronegativity: 2.58 },
  17: { name: 'Chlorine',       radius: 1.02, block: 'p', role: 'Ligand',              color: '#1ff01f',
      group: 17,    period: 3,  category: 'halogen',                electronegativity: 3.16 },
  18: { name: 'Argon',          radius: 1.06, block: 'p', role: 'Inert Gas',           color: '#80d1e3',
      group: 18,    period: 3,  category: 'noble-gas',              electronegativity: null },
  19: { name: 'Potassium',      radius: 2.03, block: 's', role: 'Intercalant',         color: '#8f40d4',
      group: 1,     period: 4,  category: 'alkali-metal',           electronegativity: 0.82 },
  20: { name: 'Calcium',        radius: 1.76, block: 's', role: 'Matrix',              color: '#3dff00',
      group: 2,     period: 4,  category: 'alkaline-earth',         electronegativity: 1.00 },
  21: { name: 'Scandium',       radius: 1.70, block: 'd', role: 'Alloy Component',     color: '#e6e6e6',
      group: 3,     period: 4,  category: 'transition-metal',       electronegativity: 1.36 },
  22: { name: 'Titanium',       radius: 1.60, block: 'd', role: 'Alloy Matrix',        color: '#bfc2c7',
      group: 4,     period: 4,  category: 'transition-metal',       electronegativity: 1.54 },
  23: { name: 'Vanadium',       radius: 1.53, block: 'd', role: 'Alloy Component',     color: '#a6a6ab',
      group: 5,     period: 4,  category: 'transition-metal',       electronegativity: 1.63 },
  24: { name: 'Chromium',       radius: 1.39, block: 'd', role: 'Alloy Component',     color: '#8a99c7',
      group: 6,     period: 4,  category: 'transition-metal',       electronegativity: 1.66 },
  25: { name: 'Manganese',      radius: 1.39, block: 'd', role: 'Alloy Component',     color: '#9c7ac7',
      group: 7,     period: 4,  category: 'transition-metal',       electronegativity: 1.55 },
  26: { name: 'Iron',           radius: 1.32, block: 'd', role: 'Magnetic Core',       color: '#e06633',
      group: 8,     period: 4,  category: 'transition-metal',       electronegativity: 1.83 },
  27: { name: 'Cobalt',         radius: 1.26, block: 'd', role: 'Magnetic Core',       color: '#f090a0',
      group: 9,     period: 4,  category: 'transition-metal',       electronegativity: 1.88 },
  28: { name: 'Nickel',         radius: 1.24, block: 'd', role: 'Alloy Matrix',        color: '#50d050',
      group: 10,    period: 4,  category: 'transition-metal',       electronegativity: 1.91 },
  29: { name: 'Copper',         radius: 1.32, block: 'd', role: 'Conductor',           color: '#c88033',
      group: 11,    period: 4,  category: 'transition-metal',       electronegativity: 1.90 },
  30: { name: 'Zinc',           radius: 1.22, block: 'd', role: 'Alloy Component',     color: '#7d80b0',
      group: 12,    period: 4,  category: 'transition-metal',       electronegativity: 1.65 },
  31: { name: 'Gallium',        radius: 1.22, block: 'p', role: 'Semiconductor',       color: '#c28f8f',
      group: 13,    period: 4,  category: 'post-transition-metal',  electronegativity: 1.81 },
  32: { name: 'Germanium',      radius: 1.20, block: 'p', role: 'Semiconductor',       color: '#668f8f',
      group: 14,    period: 4,  category: 'metalloid',              electronegativity: 2.01 },
  33: { name: 'Arsenic',        radius: 1.19, block: 'p', role: 'Dopant',              color: '#bd80e3',
      group: 15,    period: 4,  category: 'metalloid',              electronegativity: 2.18 },
  34: { name: 'Selenium',       radius: 1.20, block: 'p', role: 'Chalcogen',           color: '#ffa100',
      group: 16,    period: 4,  category: 'nonmetal',               electronegativity: 2.55 },
  35: { name: 'Bromine',        radius: 1.20, block: 'p', role: 'Ligand',              color: '#a62929',
      group: 17,    period: 4,  category: 'halogen',                electronegativity: 2.96 },
  36: { name: 'Krypton',        radius: 1.16, block: 'p', role: 'Inert Gas',           color: '#5cb8d1',
      group: 18,    period: 4,  category: 'noble-gas',              electronegativity: 3.00 },
  37: { name: 'Rubidium',       radius: 2.20, block: 's', role: 'Intercalant',         color: '#702eb0',
      group: 1,     period: 5,  category: 'alkali-metal',           electronegativity: 0.82 },
  38: { name: 'Strontium',      radius: 1.95, block: 's', role: 'Matrix',              color: '#00ff00',
      group: 2,     period: 5,  category: 'alkaline-earth',         electronegativity: 0.95 },
  39: { name: 'Yttrium',        radius: 1.90, block: 'd', role: 'Alloy Component',     color: '#94ffff',
      group: 3,     period: 5,  category: 'transition-metal',       electronegativity: 1.22 },
  40: { name: 'Zirconium',      radius: 1.75, block: 'd', role: 'Alloying Agent',      color: '#94e0e0',
      group: 4,     period: 5,  category: 'transition-metal',       electronegativity: 1.33 },
  41: { name: 'Niobium',        radius: 1.64, block: 'd', role: 'Refractory',          color: '#73c2c9',
      group: 5,     period: 5,  category: 'transition-metal',       electronegativity: 1.60 },
  42: { name: 'Molybdenum',     radius: 1.54, block: 'd', role: 'Alloying Agent',      color: '#54b5b5',
      group: 6,     period: 5,  category: 'transition-metal',       electronegativity: 2.16 },
  43: { name: 'Technetium',     radius: 1.47, block: 'd', role: 'Radioisotope',        color: '#3b9e9e',
      group: 7,     period: 5,  category: 'transition-metal',       electronegativity: 1.90 },
  44: { name: 'Ruthenium',      radius: 1.46, block: 'd', role: 'Catalyst',            color: '#248f8f',
      group: 8,     period: 5,  category: 'transition-metal',       electronegativity: 2.20 },
  45: { name: 'Rhodium',        radius: 1.42, block: 'd', role: 'Catalyst',            color: '#0a7d8c',
      group: 9,     period: 5,  category: 'transition-metal',       electronegativity: 2.28 },
  46: { name: 'Palladium',      radius: 1.39, block: 'd', role: 'Catalyst',            color: '#006985',
      group: 10,    period: 5,  category: 'transition-metal',       electronegativity: 2.20 },
  47: { name: 'Silver',         radius: 1.45, block: 'd', role: 'Conductor',           color: '#c0c0c0',
      group: 11,    period: 5,  category: 'transition-metal',       electronegativity: 1.93 },
  48: { name: 'Cadmium',        radius: 1.44, block: 'd', role: 'Semiconductor',       color: '#ffd98f',
      group: 12,    period: 5,  category: 'transition-metal',       electronegativity: 1.69 },
  49: { name: 'Indium',         radius: 1.42, block: 'p', role: 'Semiconductor',       color: '#a67573',
      group: 13,    period: 5,  category: 'post-transition-metal',  electronegativity: 1.78 },
  50: { name: 'Tin',            radius: 1.39, block: 'p', role: 'Solder',              color: '#668080',
      group: 14,    period: 5,  category: 'post-transition-metal',  electronegativity: 1.96 },
  51: { name: 'Antimony',       radius: 1.39, block: 'p', role: 'Dopant',              color: '#9e63b5',
      group: 15,    period: 5,  category: 'metalloid',              electronegativity: 2.05 },
  52: { name: 'Tellurium',      radius: 1.38, block: 'p', role: 'Chalcogen',           color: '#d47a00',
      group: 16,    period: 5,  category: 'metalloid',              electronegativity: 2.10 },
  53: { name: 'Iodine',         radius: 1.39, block: 'p', role: 'Ligand',              color: '#940094',
      group: 17,    period: 5,  category: 'halogen',                electronegativity: 2.66 },
  54: { name: 'Xenon',          radius: 1.40, block: 'p', role: 'Inert Gas',           color: '#429eb0',
      group: 18,    period: 5,  category: 'noble-gas',              electronegativity: 2.60 },
  55: { name: 'Cesium',         radius: 2.44, block: 's', role: 'Intercalant',         color: '#57178f',
      group: 1,     period: 6,  category: 'alkali-metal',           electronegativity: 0.79 },
  56: { name: 'Barium',         radius: 2.15, block: 's', role: 'Matrix',              color: '#00c900',
      group: 2,     period: 6,  category: 'alkaline-earth',         electronegativity: 0.89 },
  57: { name: 'Lanthanum',      radius: 2.07, block: 'f', role: 'Garnet Cation',       color: '#70d4ff',
      group: 3,     period: 6,  category: 'lanthanide',             electronegativity: 1.10 },
  58: { name: 'Cerium',         radius: 2.04, block: 'f', role: 'Catalyst',            color: '#ffffc7',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.12 },
  59: { name: 'Praseodymium',   radius: 2.03, block: 'f', role: 'Magnet Component',    color: '#d9ffc7',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.13 },
  60: { name: 'Neodymium',      radius: 2.01, block: 'f', role: 'Magnet Component',    color: '#c7ffc7',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.14 },
  61: { name: 'Promethium',     radius: 1.99, block: 'f', role: 'Radioisotope',        color: '#a3ffc7',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.13 },
  62: { name: 'Samarium',       radius: 1.98, block: 'f', role: 'Magnet Component',    color: '#8fffc7',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.17 },
  63: { name: 'Europium',       radius: 1.98, block: 'f', role: 'Phosphor',            color: '#61ffc7',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.20 },
  64: { name: 'Gadolinium',     radius: 1.96, block: 'f', role: 'Contrast Agent',      color: '#45ffc7',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.20 },
  65: { name: 'Terbium',        radius: 1.94, block: 'f', role: 'Phosphor',            color: '#30ffc7',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.10 },
  66: { name: 'Dysprosium',     radius: 1.92, block: 'f', role: 'Magnet Component',    color: '#1fffc7',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.22 },
  67: { name: 'Holmium',        radius: 1.92, block: 'f', role: 'Magnet Component',    color: '#00ff9c',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.23 },
  68: { name: 'Erbium',         radius: 1.89, block: 'f', role: 'Phosphor',            color: '#00e675',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.24 },
  69: { name: 'Thulium',        radius: 1.90, block: 'f', role: 'Phosphor',            color: '#00d452',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.25 },
  70: { name: 'Ytterbium',      radius: 1.87, block: 'f', role: 'Laser Dopant',        color: '#00bf38',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.10 },
  71: { name: 'Lutetium',       radius: 1.87, block: 'd', role: 'Catalyst',            color: '#00ab24',
      group: null,  period: 6,  category: 'lanthanide',             electronegativity: 1.27 },
  72: { name: 'Hafnium',        radius: 1.75, block: 'd', role: 'High-K Dielectric',   color: '#4dc2ff',
      group: 4,     period: 6,  category: 'transition-metal',       electronegativity: 1.30 },
  73: { name: 'Tantalum',       radius: 1.70, block: 'd', role: 'Capacitor',           color: '#4da6ff',
      group: 5,     period: 6,  category: 'transition-metal',       electronegativity: 1.50 },
  74: { name: 'Tungsten',       radius: 1.62, block: 'd', role: 'Refractory',          color: '#2194d6',
      group: 6,     period: 6,  category: 'transition-metal',       electronegativity: 2.36 },
  75: { name: 'Rhenium',        radius: 1.51, block: 'd', role: 'Catalyst',            color: '#267dab',
      group: 7,     period: 6,  category: 'transition-metal',       electronegativity: 1.90 },
  76: { name: 'Osmium',         radius: 1.44, block: 'd', role: 'Refractory',          color: '#266696',
      group: 8,     period: 6,  category: 'transition-metal',       electronegativity: 2.20 },
  77: { name: 'Iridium',        radius: 1.41, block: 'd', role: 'Catalyst',            color: '#175487',
      group: 9,     period: 6,  category: 'transition-metal',       electronegativity: 2.20 },
  78: { name: 'Platinum',       radius: 1.36, block: 'd', role: 'Catalyst',            color: '#d0d0e0',
      group: 10,    period: 6,  category: 'transition-metal',       electronegativity: 2.28 },
  79: { name: 'Gold',           radius: 1.36, block: 'd', role: 'Conductor',           color: '#ffd123',
      group: 11,    period: 6,  category: 'transition-metal',       electronegativity: 2.54 },
  80: { name: 'Mercury',        radius: 1.32, block: 'd', role: 'Liquid Metal',        color: '#b8b8d0',
      group: 12,    period: 6,  category: 'transition-metal',       electronegativity: 2.00 },
  81: { name: 'Thallium',       radius: 1.45, block: 'p', role: 'Dopant',              color: '#a6544d',
      group: 13,    period: 6,  category: 'post-transition-metal',  electronegativity: 1.62 },
  82: { name: 'Lead',           radius: 1.46, block: 'p', role: 'Heavy Shield',        color: '#575961',
      group: 14,    period: 6,  category: 'post-transition-metal',  electronegativity: 2.33 },
  83: { name: 'Bismuth',        radius: 1.48, block: 'p', role: 'Topological Solid',   color: '#9e4fb5',
      group: 15,    period: 6,  category: 'post-transition-metal',  electronegativity: 2.02 },
  84: { name: 'Polonium',       radius: 1.40, block: 'p', role: 'Radioisotope',        color: '#ab5c00',
      group: 16,    period: 6,  category: 'post-transition-metal',  electronegativity: 2.00 },
  85: { name: 'Astatine',       radius: 1.50, block: 'p', role: 'Halogen',             color: '#754f45',
      group: 17,    period: 6,  category: 'halogen',                electronegativity: 2.20 },
  86: { name: 'Radon',          radius: 1.50, block: 'p', role: 'Inert Gas',           color: '#428296',
      group: 18,    period: 6,  category: 'noble-gas',              electronegativity: 2.20 },
  // Selected actinides for hero scenes (U fission, Pu reactor, Th cycle).
  // Pyykkö 2009 single-bond covalent radii.
  88: { name: 'Radium',         radius: 2.21, block: 's', role: 'Radioisotope',        color: '#42d046',
      group: 2,     period: 7,  category: 'alkaline-earth',         electronegativity: 0.90 },
  90: { name: 'Thorium',        radius: 2.06, block: 'f', role: 'Reactor Fuel',        color: '#00baff',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
  92: { name: 'Uranium',        radius: 1.96, block: 'f', role: 'Reactor Fuel',        color: '#008fff',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.38 },
  94: { name: 'Plutonium',      radius: 1.87, block: 'f', role: 'Reactor Fuel',        color: '#006bff',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.28 },
  // Remaining actinides and superheavy elements. Where measured Cordero
  // values are unavailable, radii are Pyykko single-bond/theoretical values.
  87: { name: 'Francium',       radius: 2.60, block: 's', role: 'Radioisotope',      color: '#420066',
      group: 1,     period: 7,  category: 'alkali-metal',           electronegativity: 0.70 },
  89: { name: 'Actinium',       radius: 2.15, block: 'f', role: 'Radioisotope',      color: '#70abfa',
      group: 3,     period: 7,  category: 'actinide',               electronegativity: 1.10 },
  91: { name: 'Protactinium',   radius: 2.00, block: 'f', role: 'Radioisotope',     color: '#00a1ff',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.50 },
  93: { name: 'Neptunium',      radius: 1.90, block: 'f', role: 'Radioisotope',      color: '#0080ff',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.36 },
  95: { name: 'Americium',      radius: 1.80, block: 'f', role: 'Radioisotope',      color: '#545cf2',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
  96: { name: 'Curium',         radius: 1.69, block: 'f', role: 'Radioisotope',      color: '#785ce3',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
  97: { name: 'Berkelium',      radius: 1.68, block: 'f', role: 'Synthetic Element', color: '#8a4fe3',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
  98: { name: 'Californium',    radius: 1.68, block: 'f', role: 'Synthetic Element', color: '#a136d4',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
  99: { name: 'Einsteinium',    radius: 1.65, block: 'f', role: 'Synthetic Element', color: '#b31fd4',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
 100: { name: 'Fermium',        radius: 1.67, block: 'f', role: 'Synthetic Element', color: '#b31fba',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
 101: { name: 'Mendelevium',    radius: 1.73, block: 'f', role: 'Synthetic Element', color: '#b30da6',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
 102: { name: 'Nobelium',       radius: 1.76, block: 'f', role: 'Synthetic Element', color: '#bd0d87',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
 103: { name: 'Lawrencium',     radius: 1.61, block: 'd', role: 'Synthetic Element', color: '#c70066',
      group: null,  period: 7,  category: 'actinide',               electronegativity: 1.30 },
 104: { name: 'Rutherfordium',  radius: 1.57, block: 'd', role: 'Synthetic Element', color: '#cc0059',
      group: 4,     period: 7,  category: 'transition-metal',       electronegativity: null },
 105: { name: 'Dubnium',        radius: 1.49, block: 'd', role: 'Synthetic Element', color: '#d1004f',
      group: 5,     period: 7,  category: 'transition-metal',       electronegativity: null },
 106: { name: 'Seaborgium',     radius: 1.43, block: 'd', role: 'Synthetic Element', color: '#d90045',
      group: 6,     period: 7,  category: 'transition-metal',       electronegativity: null },
 107: { name: 'Bohrium',        radius: 1.41, block: 'd', role: 'Synthetic Element', color: '#e00038',
      group: 7,     period: 7,  category: 'transition-metal',       electronegativity: null },
 108: { name: 'Hassium',        radius: 1.34, block: 'd', role: 'Synthetic Element', color: '#e6002e',
      group: 8,     period: 7,  category: 'transition-metal',       electronegativity: null },
 109: { name: 'Meitnerium',     radius: 1.29, block: 'd', role: 'Synthetic Element', color: '#eb0026',
      group: 9,     period: 7,  category: 'transition-metal',       electronegativity: null },
 110: { name: 'Darmstadtium',   radius: 1.28, block: 'd', role: 'Synthetic Element', color: '#ef1b1b',
      group: 10,    period: 7,  category: 'transition-metal',       electronegativity: null },
 111: { name: 'Roentgenium',    radius: 1.21, block: 'd', role: 'Synthetic Element', color: '#f02617',
      group: 11,    period: 7,  category: 'transition-metal',       electronegativity: null },
 112: { name: 'Copernicium',    radius: 1.22, block: 'd', role: 'Synthetic Element', color: '#f02e12',
      group: 12,    period: 7,  category: 'transition-metal',       electronegativity: null },
 113: { name: 'Nihonium',       radius: 1.36, block: 'p', role: 'Synthetic Element', color: '#f23a0d',
      group: 13,    period: 7,  category: 'unknown',                electronegativity: null },
 114: { name: 'Flerovium',      radius: 1.43, block: 'p', role: 'Synthetic Element', color: '#f24608',
      group: 14,    period: 7,  category: 'unknown',                electronegativity: null },
 115: { name: 'Moscovium',      radius: 1.62, block: 'p', role: 'Synthetic Element', color: '#f05205',
      group: 15,    period: 7,  category: 'unknown',                electronegativity: null },
 116: { name: 'Livermorium',    radius: 1.75, block: 'p', role: 'Synthetic Element', color: '#ed6000',
      group: 16,    period: 7,  category: 'unknown',                electronegativity: null },
 117: { name: 'Tennessine',     radius: 1.65, block: 'p', role: 'Synthetic Element', color: '#e86e00',
      group: 17,    period: 7,  category: 'unknown',                electronegativity: null },
 118: { name: 'Oganesson',      radius: 1.57, block: 'p', role: 'Synthetic Element', color: '#e17b00',
      group: 18,    period: 7,  category: 'unknown',                electronegativity: null },
};

export const ELEMENT_DATA: Record<number, ElementData> = (() => {
  const out: Record<number, ElementData> = {};
  for (const [key, raw] of Object.entries(RAW_ELEMENT_DATA)) {
    const z = Number(key);
    const [symbol, mass] = ELEMENT_IDENTITY[z];
    const { name, ...details } = raw;
    out[z] = {
      symbol, name, mass, ...details,
      displayRadius: raw.displayRadius ?? ballAndStickRadius(raw.radius),
    };
  }
  return out;
})();

export function getElementSpec(type: number): ElementData {
  if (ELEMENT_DATA[type]) return ELEMENT_DATA[type];
  const hue = (type * 137.508) % 360;
  // Unknown elements still return a usable covalent radius so bond detection
  // doesn't silently drop them. 1.40 Å is the median Cordero covalent radius
  // across the periodic table — a fair guess for "we have no idea what this
  // type is, treat it as a generic mid-row atom".
  const fallbackCovalent = 1.40;
  return {
    symbol: `X${type}`,
    name: 'Unknown Isotope',
    mass: 0.00,
    radius: fallbackCovalent,
    displayRadius: ballAndStickRadius(fallbackCovalent),
    block: '?',
    role: 'Unassigned',
    color: `hsl(${hue}, 70%, 65%)`,
    group: null,
    period: null,
    category: 'unknown' as const,
    electronegativity: null,
  };
}

// Reverse index: element symbol ("Al", "Fe", …) → spec. Built once from
// ELEMENT_DATA. Used by symbol-keyed consumers (e.g. the NIST potential
// browser, which only knows element symbols, not atomic numbers).
const ELEMENT_DATA_BY_SYMBOL: Record<string, ElementData> = (() => {
  const out: Record<string, ElementData> = {};
  for (const spec of Object.values(ELEMENT_DATA)) {
    out[spec.symbol] = spec;
  }
  return out;
})();

const ATOMIC_NUMBER_BY_SYMBOL: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  for (const [atomicNumber, spec] of Object.entries(ELEMENT_DATA)) {
    out[spec.symbol] = Number(atomicNumber);
  }
  return out;
})();

/**
 * Look up an element spec by its symbol (case-sensitive, e.g. "Al", "Fe").
 * Returns `undefined` for unknown symbols — callers should fall back
 * (the periodic-number `getElementSpec` is the synthesizing variant).
 */
export function getElementSpecBySymbol(symbol: string): ElementData | undefined {
  return ELEMENT_DATA_BY_SYMBOL[symbol];
}

export function getAtomicNumberBySymbol(symbol: string): number | undefined {
  return ATOMIC_NUMBER_BY_SYMBOL[symbol];
}

export function hexToRgb(hex: string): [number, number, number] {
  if (hex.startsWith('hsl')) {
    // very basic fallback: mostly gray for generated ones where rgb is expected
    return [0.6, 0.6, 0.6];
  }
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? [
    parseInt(result[1], 16) / 255.0,
    parseInt(result[2], 16) / 255.0,
    parseInt(result[3], 16) / 255.0,
  ] : [0.6, 0.6, 0.6];
}

/** One cell of the standard 18-column periodic-table layout. */
export interface PeriodicLayoutCell {
  /** Atomic number; null for the two f-block placeholder cells. */
  z: number | null;
  placeholder?: 'lanthanides' | 'actinides';
  /** 1–18 column. */
  col: number;
  /** Row: 1–7 main table; 9 = lanthanide row, 10 = actinide row (row 8 is a visual gap). */
  row: number;
}

/** Standard periodic-table layout, derived from ELEMENT_DATA so it cannot
 *  drift from the canonical dataset. Main-table cells sit at
 *  (col = group, row = period); the f-block is pulled out below the table
 *  with placeholder cells at group 3 of periods 6/7, and La–Lu / Ac–Lr laid
 *  out in Z order on rows 9/10, cols 3–17. (La/Ac carry group 3 in the data,
 *  but their layout cell is the f-block row — the placeholder marks the
 *  main-table slot.) Row 8 is a visual gap. */
export const PERIODIC_LAYOUT: PeriodicLayoutCell[] = (() => {
  const cells: PeriodicLayoutCell[] = [
    { z: null, placeholder: 'lanthanides', col: 3, row: 6 },
    { z: null, placeholder: 'actinides', col: 3, row: 7 },
  ];
  for (const [key, spec] of Object.entries(ELEMENT_DATA)) {
    const z = Number(key);
    if (z >= 57 && z <= 71) {
      cells.push({ z, col: 3 + (z - 57), row: 9 });
    } else if (z >= 89 && z <= 103) {
      cells.push({ z, col: 3 + (z - 89), row: 10 });
    } else if (spec.group !== null && spec.period !== null) {
      cells.push({ z, col: spec.group, row: spec.period });
    }
  }
  return cells;
})();
