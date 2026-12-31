import { ELEMENT_IDENTITY } from '../elementIdentity';
import { resolveAtomicNumber } from '../frameSemantics';
import type { Frame } from '../types';

/**
 * NIST Atomic Weights and Isotopic Compositions for All Elements.
 * https://physics.nist.gov/cgi-bin/Compositions/stand_alone.pl?ele=&ascii=ascii2&isotype=all
 * Grouping all 3,352 rows by Z gives contiguous A ranges. These include
 * estimated masses. Inclusion says nothing about stability or sample origin.
 * The optional third entry is the A with highest listed isotopic composition.
 * With no listed abundances we use Lupi's integer example in ELEMENT_IDENTITY.
 * Rounding the mean for bromine would give Br-80, missing both Br-79 and Br-81.
 */
const ISOTOPES: Record<number, readonly [min: number, max: number, abundant?: number]> = {
    1: [1, 7, 1],           2: [3, 10, 4],          3: [3, 13, 7],          4: [5, 16, 9],
    5: [6, 21, 11],         6: [8, 23, 12],         7: [10, 25, 14],        8: [12, 28, 16],
    9: [14, 31, 19],       10: [16, 34, 20],       11: [18, 37, 23],       12: [19, 40, 24],
   13: [21, 43, 27],       14: [22, 45, 28],       15: [24, 47, 31],       16: [26, 49, 32],
   17: [28, 51, 35],       18: [30, 53, 40],       19: [32, 56, 39],       20: [34, 58, 40],
   21: [36, 61, 45],       22: [38, 63, 48],       23: [40, 66, 51],       24: [42, 68, 52],
   25: [44, 71, 55],       26: [45, 74, 56],       27: [47, 76, 59],       28: [48, 79, 58],
   29: [52, 82, 63],       30: [54, 85, 64],       31: [56, 87, 69],       32: [58, 90, 74],
   33: [60, 92, 75],       34: [64, 95, 80],       35: [67, 98, 79],       36: [69, 101, 84],
   37: [71, 103, 85],      38: [73, 107, 88],      39: [76, 109, 89],      40: [78, 112, 90],
   41: [81, 115, 93],      42: [83, 117, 98],      43: [85, 120],          44: [87, 124, 102],
   45: [89, 126, 103],     46: [91, 128, 106],     47: [93, 130, 107],     48: [95, 133, 114],
   49: [97, 135, 115],     50: [99, 138, 120],     51: [103, 140, 121],    52: [105, 143, 130],
   53: [107, 145, 127],    54: [109, 148, 132],    55: [112, 151, 133],    56: [114, 153, 138],
   57: [116, 155, 139],    58: [119, 157, 140],    59: [121, 159, 141],    60: [124, 161, 142],
   61: [126, 163],         62: [128, 165, 152],    63: [130, 167, 153],    64: [133, 169, 158],
   65: [135, 171, 159],    66: [138, 173, 164],    67: [140, 175, 165],    68: [142, 177, 166],
   69: [144, 179, 169],    70: [148, 181, 174],    71: [150, 185, 175],    72: [153, 189, 180],
   73: [155, 192, 181],    74: [157, 194, 184],    75: [159, 198, 187],    76: [161, 202, 192],
   77: [164, 204, 193],    78: [166, 206, 195],    79: [169, 210, 197],    80: [171, 216, 202],
   81: [176, 218, 205],    82: [178, 220, 208],    83: [184, 224, 209],    84: [186, 227],
   85: [191, 229],         86: [193, 231],         87: [199, 233],         88: [201, 235],
   89: [206, 237],         90: [208, 239, 232],    91: [212, 241, 231],    92: [217, 243, 238],
   93: [219, 245],         94: [228, 247],         95: [230, 249],         96: [232, 252],
   97: [234, 254],         98: [237, 256],         99: [239, 258],        100: [241, 260],
  101: [245, 262],        102: [248, 264],        103: [251, 266],        104: [253, 268],
  105: [255, 270],        106: [258, 273],        107: [260, 275],        108: [263, 277],
  109: [265, 279],        110: [267, 281],        111: [272, 283],        112: [276, 285],
  113: [278, 287],        114: [285, 289],        115: [287, 291],        116: [289, 293],
  117: [291, 294],        118: [293, 295],
};

export interface Nucleus {
  symbol: string;
  protons: number;
  neutrons: number;
  massNumber: number;
  isotopeSource: 'explicit' | 'abundant' | 'representative';
}

export interface ParticleTotals {
  protons: number;
  neutrons: number;
  electrons: number;
  /** Signed net charge, in units of the elementary charge. */
  charge: number;
  assumedNeutral: boolean;
  /** True if at least one isotope was chosen for illustration. */
  assumedIsotopes: boolean;
}

function massNumberFor(z: number, declared?: number): number | null {
  const range = ISOTOPES[z];
  if (!range) return null;
  const a = declared ?? range[2] ?? ELEMENT_IDENTITY[z][1];
  return Number.isInteger(a) && a >= range[0] && a <= range[1] ? a : null;
}

export function nucleusForElement(z: number, massNumber?: number): Nucleus | null {
  if (!Number.isInteger(z)) return null;
  const a = massNumberFor(z, massNumber);
  if (a === null) return null;
  return {
    symbol: ELEMENT_IDENTITY[z][0],
    protons: z,
    neutrons: a - z,
    massNumber: a,
    isotopeSource: massNumber !== undefined ? 'explicit' : ISOTOPES[z][2] ? 'abundant' : 'representative',
  };
}

type NuclearFrame = Pick<Frame, 'types' | 'natoms' | 'typeSemantics' | 'properties' | 'chemistry'>;

/** A = 0 denotes an unlabeled atom, e.g. in a partially labeled PubChem record.
 * Only mass-number columns qualify. Atomic masses in u can be fractional. */
function isotopeColumn(frame: NuclearFrame): Float32Array | undefined {
  return frame.properties.get('isotope') ?? frame.properties.get('mass_number');
}

export function nucleusForAtom(frame: NuclearFrame, index: number): Nucleus | null {
  if (!Number.isInteger(index) || index < 0 || index >= frame.natoms) return null;
  const z = resolveAtomicNumber(frame, frame.types[index]);
  if (z === undefined) return null;
  const column = isotopeColumn(frame);
  if (column && index >= column.length) return null;
  const a = column?.[index];
  return nucleusForElement(z, a === 0 ? undefined : a);
}

/**
 * Count the entire frame, including hidden atoms. Electrons belong to the
 * system. Use the declared total charge, never sum local partial charges.
 * The field solver can supply a destination for the same validated atomic
 * numbers. Its contents are usable only if the entire frame succeeds.
 */
export function particleTotals(frame: NuclearFrame, atomicNumbers?: Uint8Array): ParticleTotals | null {
  if (!Number.isSafeInteger(frame.natoms) || frame.natoms <= 0 || frame.types.length < frame.natoms) return null;
  const column = isotopeColumn(frame);
  if (column && column.length < frame.natoms) return null;
  if (atomicNumbers && atomicNumbers.length !== frame.natoms) return null;
  let protons = 0;
  let neutrons = 0;
  let assumedIsotopes = false;
  for (let i = 0; i < frame.natoms; i++) {
    const z = resolveAtomicNumber(frame, frame.types[i]);
    if (z === undefined) return null;
    const declared = column?.[i] ?? 0;
    if (declared === 0) assumedIsotopes = true;
    const a = massNumberFor(z, declared === 0 ? undefined : declared);
    if (a === null) return null;
    if (atomicNumbers) atomicNumbers[i] = z;
    protons += z;
    neutrons += a - z;
  }
  const declaredCharge = frame.chemistry?.totalCharge;
  const charge = declaredCharge ?? 0;
  const electrons = protons - charge;
  if (!Number.isSafeInteger(charge) || !Number.isSafeInteger(electrons) || electrons < 0) return null;
  return { protons, neutrons, electrons, charge, assumedNeutral: declaredCharge == null, assumedIsotopes };
}
