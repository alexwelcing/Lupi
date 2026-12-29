// Offline only. Pass the manifest at the revision below, never a simulation output.
// node tools/build-fcc-alloy-controls.mjs /path/to/round1_cloud/manifest.json
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const rhizo = 'https://github.com/alexwelcing/lupine-rhizo/blob/7bb1684d64dd654eb5e7996e0189f956217203ab/';
const science = 'https://github.com/alexwelcing/lupine-science/blob/1bd906d86095622b38b507904ed6d07e20f74053/';
const path = 'gallery/research/fcc-alloy-01/';
const out = new URL('../apps/web/public/' + path, import.meta.url);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = readFileSync(process.argv[2]);
assert.equal(sha(manifest), '396922e67a1c1aeb9fb746207f03128a569f8f5cc2fd1ef3c1dc0da4d5cf1690');
const input = JSON.parse(manifest).row_fixtures.relaxation_stability.structures
  .find(s => s.structure_id === 'round1-hea-coni-relax-perturbed');
assert.equal(input.material_id, 'hea-coni');
assert.deepEqual(input.pbc, [true, true, true]);
const pitch = input.metadata.lattice_angstrom / 2;
const box = 10.605;
assert.equal(pitch * 6, box);
assert.deepEqual(input.cell, [[box, 0, 0], [0, box, 0], [0, 0, box]]);

// Retain the companion's original site order. The noisy displacements are discarded.
const wrap = i => ((i % 6) + 6) % 6;
const points = input.positions.map(xyz => {
  const lattice = xyz.map(x => Math.round(x / pitch));
  assert(Math.hypot(...xyz.map((x, k) => x - lattice[k] * pitch)) < 0.3);
  const point = lattice.map(wrap);
  assert.equal((point[0] + point[1] + point[2]) % 2, 0);
  return point;
});
const index = new Map(points.map((point, i) => [point.join(), i]));
assert.equal(points.length, 108);
assert.equal(index.size, 108);

// Integer FCC nearest-neighbor stencil. The tests separately enumerate all
// unordered pairs by minimum-image distance in the written XYZ files.
const neighbors = points.map(point => {
  const ids = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const u of [-1, 1]) for (const v of [-1, 1]) {
      const offset = [u, v];
      offset.splice(axis, 0, 0);
      const id = index.get(point.map((p, i) => wrap(p + offset[i])).join());
      assert.notEqual(id, undefined);
      ids.push(id);
    }
  }
  assert.equal(new Set(ids).size, 12);
  return ids;
});
function control(name, symbols, expected) {
  const id = 'fcc_alloy_01_' + name;
  assert.equal(symbols.filter(s => s === 'Co').length, 54);
  assert.equal(symbols.filter(s => s === 'Ni').length, 54);
  const signatures = new Set();
  let pairs = 0, unlike = 0;
  neighbors.forEach((ids, i) => {
    signatures.add(symbols[i] + '/' + ids.map(j => symbols[j]).sort().join());
    for (const j of ids) if (j > i) {
      pairs++;
      if (symbols[i] !== symbols[j]) unlike++;
    }
  });
  assert.deepEqual([pairs, unlike, signatures.size], [648, ...expected]);
  const file = id + '.xyz';
  const header = [
    'Lattice="10.605 0 0 0 10.605 0 0 0 10.605"', 'Properties=species:S:1:pos:R:3',
    'pbc="T T T"', 'units=angstrom', 'record=FCC-ALLOY-01', 'control=' + id,
    'geometry=ideal-fcc', 'bonds=not-provided', 'credit="Lupine Science"', 'license=CC-BY-4.0',
    'provenance=https://lupi.live/' + path + 'provenance.json',
  ].join(' ');
  const xyz = ['108', header, ...points.map((p, i) =>
    [symbols[i], ...p.map(x => (x * pitch).toFixed(4))].join(' ')), ''].join('\n');
  writeFileSync(new URL(file, out), xyz);
  return {
    id, viewer: '/?sim=' + id, xyz: '/' + path + file, sha256: sha(xyz),
    occupations: name === 'random' ? 'Pinned random companion occupations' : 'Co on even z planes, Ni on odd z planes (001)',
    periodicPairs: pairs, unlikePairs: unlike, distinctLocalSignatures: signatures.size,
  };
}
mkdirSync(out, { recursive: true });
const record = {
  schema: 'lupi.fcc-controls.v1', record: 'FCC-ALLOY-01',
  attribution: 'Adapted from Lupine Science, FCC-ALLOY-01 companion occupations. CC BY 4.0.',
  license: 'https://creativecommons.org/licenses/by/4.0/', terms: rhizo + 'LICENSE-DATA.md',
  source: rhizo + 'data/candidates/round1_cloud/manifest.json', sourceSha256: sha(manifest),
  structureId: input.structure_id, transformReference: science + 'scripts/render-alloy-cells.mjs',
  credits: science + 'public/data/alloy-lattice-v1/CREDITS.txt',
  study: 'https://lupine.science/studies/alloy-lattice/',
  evidence: 'https://library.lupine.science/evidence/#fcc-alloy-01',
  change: 'Snap to the nearest half-lattice grid point, wrap indices modulo six and preserve row order. Discard perturbations. Replace occupations only for the layered control.',
  scope: 'Ideal geometry controls only. No DFT, relaxed coordinates, historical solver inputs, six-point pilot inputs, or force predictions.',
  atoms: { Co: 54, Ni: 54 }, latticeAngstrom: 2 * pitch, cubicBoxAngstrom: box, periodic: input.pbc,
  firstShell: { neighborsPerSite: 12, distanceAngstrom: Math.SQRT2 * pitch,
    method: 'Periodic FCC offsets, permutations of (±1, ±1, 0) in half-lattice units. Each undirected pair counted once.',
    signature: 'Central species and unordered multiset of the twelve neighbor species. This does not measure universal complexity or force error.',
    viewer: 'Inferred links start off. The viewer ruler measures direct Cartesian distance without periodic wrapping.',
  },
  controls: [
    control('random', input.symbols, [332, 13]),
    control('layered', points.map(p => p[2] % 2 ? 'Ni' : 'Co'), [432, 2]),
  ],
};
writeFileSync(new URL('provenance.json', out), JSON.stringify(record, null, 2) + '\n');
