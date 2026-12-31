// @vitest-environment node
import { readFileSync } from 'node:fs';
import { ELEMENT_DATA, hexToRgb } from '@atlas/core/elements';
import { parseXyzText, summarizeFrames } from '@atlas/parsers';
import { beforeEach, expect, it } from 'vitest';
import { EXAMPLES } from '../gallery/catalog';
import { useStore, type AppState, type LoadedFile } from '../store';
import { openMolecule } from '../viewer/openMolecule';
import { galleryMolecule, localMolecule } from './localFile';
import { localStructure } from './localStructure';

function fixture(id: string) {
  return readFileSync(new URL(`../../../../apps/web/public/gallery/curated/popular/${id}.xyz`, import.meta.url), 'utf8');
}

function upload(xyz: string, name = 'private.xyz'): LoadedFile {
  const { frames } = parseXyzText(xyz);
  const file = {
    name, size: Buffer.byteLength(xyz), thermo: null,
    trajectory: { frames, totalFrames: frames.length, ...summarizeFrames(frames) },
  };
  useStore.getState().setFile(file);
  return file;
}

async function galleryPick(id: string) {
  const entry = EXAMPLES.find(item => item.id === id)!;
  const xyz = readFileSync(new URL(`../../../../apps/web/public/${entry.file}`, import.meta.url), 'utf8');
  const result = await openMolecule({ kind: 'gallery', id, source: new Blob([xyz]), history: 'none' });
  expect(result.ok).toBe(true);
  const state = useStore.getState();
  expect(state.file?.name).toBe(entry.title);
  return state;
}

function pairs(bonds: Int32Array) {
  const edges: string[] = [];
  for (let i = 0; i < bonds.length; i += 2) {
    const a = bonds[i], b = bonds[i + 1];
    edges.push(`${Math.min(a, b)}-${Math.max(a, b)}`);
  }
  return edges.sort();
}

beforeEach(() => useStore.getState().reset());

it.each(['c60_buckyball', 'water', 'caffeine', 'alanine_dipeptide'] as const)(
  'recognizes %s at gallery file commit',
  async id => {
    let atCommit: LoadedFile | null = null;
    const stop = useStore.subscribe(s => s.file, () => {
      atCommit = galleryMolecule(useStore.getState(), id);
    });
    try {
      const state = await galleryPick(id);
      expect(atCommit).toBe(state.file);
      expect(galleryMolecule(state, id)).toBe(state.file);
      expect(localMolecule(state)).toBeNull();
    } finally {
      stop();
    }
  },
);

it('keeps the periodic carbon nanotube in the full viewer', async () => {
  const state = await galleryPick('cnt_6_6');
  expect(state.file?.trajectory.frames[0]?.periodic).toBe(true);
  expect(galleryMolecule(state, 'cnt_6_6')).toBeNull();
});

it('requires the matching gallery source and a compatible scene', async () => {
  const state = await galleryPick('water');
  const file = state.file!;
  expect(galleryMolecule(state, 'water')).toBe(file);
  expect(galleryMolecule(state, 'caffeine')).toBeNull();
  for (const sourceUrl of [undefined, '/gallery/water.xyz', 'https://example.org' + file.sourceUrl, file.sourceUrl + '?v=2']) {
    expect(galleryMolecule({ ...state, file: { ...file, sourceUrl } }, 'water')).toBeNull();
  }
  for (const patch of [
    { activeCardId: null }, { activeCardId: 'caffeine' }, { showCell: true }, { selectedAtoms: [0] },
    { inkStyle: 'flat' }, { elementColorOverrides: { 8: '#ff0000' } },
    { file: { ...file, thermo: { numRuns: 0, runs: [] } } },
  ] satisfies Partial<AppState>[]) {
    expect(galleryMolecule({ ...state, ...patch }, 'water')).toBeNull();
  }
});

it.each([
  ['water', '0-1 0-2'],
  ['caffeine', '0-8 1-9 2-7 2-9 2-11 3-6 3-10 3-12 4-8 4-9 4-13 5-7 5-10 6-7 6-8 10-14 11-15 11-16 11-17 12-18 12-19 12-20 13-21 13-22 13-23'],
])('shows every inferred pair for uploaded %s while retaining the exact source', (id, expected) => {
  const file = upload(fixture(id));
  const state = useStore.getState();
  expect(localMolecule(state)).toBe(file);
  const before = structuredClone(file);
  const frame = file.trajectory.frames[0]!;
  const structure = localStructure(file.trajectory, state.bondTolerance)!;

  expect(structure.frame).toBe(frame);
  expect(structure.positions).toBe(frame.positions);
  expect(Array.from(structure.slots, slot => structure.styles[slot].z)).toEqual(Array.from(frame.types));
  expect(pairs(structure.bonds)).toEqual(expected.split(' ').sort());
  expect(frame.bonds).toHaveLength(0);
  expect(file).toEqual(before);
});

it('matches the viewer at the Float32 C–O distance boundary', () => {
  // The stored separation at 1.87 Å is just above the Float64 threshold,
  // but within the viewer's sum of Float32 radii and 0.45 Å tolerance.
  const bondsAt = (d: number) => {
    const file = upload(`2\n\nC 0 0 0\nO ${d} 0 0`);
    return localStructure(file.trajectory, 0.45)?.bonds;
  };
  expect(bondsAt(1.87)).toEqual(new Int32Array([0, 1]));
  expect(bondsAt(1.870001)).toHaveLength(0);
});

it('keeps the diamond cell in the full viewer and matches all finite-crystal neighbors without it', () => {
  const file = upload(fixture('diamond_crystal'));
  const state = useStore.getState();
  expect(state.showCell).toBe(true);
  expect(localMolecule(state)).toBeNull();
  expect(localMolecule({ ...state, showCell: false })).toBe(file);
  const frame = file.trajectory.frames[0]!;
  expect(frame.natoms).toBe(512);
  const structure = localStructure(file.trajectory, state.bondTolerance)!;
  // A finite diamond cut has a 1.545 Å first shell and no boundary wrapping.
  const p = frame.positions;
  const expected: string[] = [];
  for (let i = 0; i < frame.natoms; i++) {
    for (let j = i + 1; j < frame.natoms; j++) {
      const d = Math.hypot(p[3*i] - p[3*j], p[3*i+1] - p[3*j+1], p[3*i+2] - p[3*j+2]);
      if (Math.abs(d - 1.545) < 0.002) expected.push(`${i}-${j}`);
    }
  }
  expect(expected).toHaveLength(844);
  expect(pairs(structure.bonds)).toEqual(expected.sort());
  expect(frame.bonds).toHaveLength(0);
});

it('uses the full element table and source timestep for a local extended XYZ', () => {
  const file = upload('2\nstep=91 Properties=species:S:1:pos:R:3\nOg -4 1 0\n118 4 1 0', 'lab.EXTXYZ');
  const state = useStore.getState();
  expect(localMolecule(state)).toBe(file);
  const structure = localStructure(file.trajectory, state.bondTolerance)!;
  const element = ELEMENT_DATA[118];
  expect(structure.timestep).toBe(91);
  expect(structure.center).toEqual([0, 1, 0]);
  expect(structure.styles).toEqual([{
    z: 118, symbol: 'Og', element, radius: element.displayRadius, color: hexToRgb(element.color),
  }]);
  expect(structure.slots).toEqual(new Uint8Array([0, 0]));
  expect(structure.bonds).toHaveLength(0);
});

it.each([
  ['periodic lattice', '1\nLattice="4 0 0 0 4 0 0 0 4"\nH 0 0 0'],
  ['declared chemistry', '1\ncharge=0 multiplicity=2\nH 0 0 0'],
  ['source record', '1\nOMol25 collection=neutral-train row=1\nC 0 0 0'],
  ['extra property', '1\nProperties=species:S:1:pos:R:3:q:R:1\nH 0 0 0 0.1'],
  ['trajectory', '1\n\nH 0 0 0\n1\n\nH 1 0 0'],
])('leaves %s to the full viewer', (_kind, xyz) => {
  upload(xyz);
  expect(localMolecule(useStore.getState())).toBeNull();
});

it('falls back for unresident or partial trajectories', () => {
  const file = upload(fixture('water'));
  const state = useStore.getState();
  for (const trajectory of [
    { ...file.trajectory, frames: [undefined] },
    { ...file.trajectory, totalFrames: 2 },
  ]) {
    expect(localMolecule({ ...state, file: { ...file, trajectory } })).toBeNull();
    expect(localStructure(trajectory, state.bondTolerance)).toBeNull();
  }
});

it('leaves source bonds, remote files, output tables and unsupported scene settings intact', () => {
  const file = upload(fixture('water'));
  const state = useStore.getState();
  expect(localMolecule(state)).toBe(file);
  const unsupported: Partial<AppState>[] = [
    { file: null }, { file: { ...file, sourceUrl: '/gallery/water.xyz' } },
    { file: { ...file, name: 'mislabeled.dump' } }, { file: { ...file, thermo: { numRuns: 0, runs: [] } } },
    { selectedAtoms: [0] }, { ghostFile: file },
    { activeCardId: 'water' }, { showCell: true }, { showAxes: true }, { showBonds: false },
    { showScaleBar: false }, { filterShellShape: 'sphere' }, { bondColorMode: 'length' },
    { bondProfile: 'molecular' }, { bondCutoff: 5 }, { inkStyle: 'flat' }, { atomScale: 0.5 },
    { colorMode: 'uniform' }, { atomColorSource: 'colormap' }, { hiddenAtomTypes: new Set([1]) },
    { atomTypeScales: { 8: 2 } }, { elementColorOverrides: { 1: '#111111' } },
  ];
  for (const patch of unsupported) {
    expect(localMolecule({ ...state, ...patch }), Object.keys(patch)[0]).toBeNull();
  }
  const frame = file.trajectory.frames[0]!;
  frame.bonds = new Int32Array([0, 1]);
  expect(localMolecule(state)).toBeNull();
  expect(localStructure(file.trajectory, state.bondTolerance)).toBeNull();
  expect(frame.bonds).toEqual(new Int32Array([0, 1]));
});
