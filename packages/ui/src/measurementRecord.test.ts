// @vitest-environment node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseXyzText, summarizeFrames } from '@atlas/parsers';
import { describe, it } from 'vitest';
import { EXAMPLES } from './gallery/catalog';
import { captureMeasurement, measurementValueLabel, resolveMolecularMeasurement } from './measurements';
import { createMeasurementRecord, measurementSource, readMeasurementLink } from './measurementRecord';
import type { LoadedFile } from './store';

function load(id: string): LoadedFile {
  const entry = EXAMPLES.find(item => item.id === id)!;
  const xyz = readFileSync(new URL('../../../apps/web/public/' + entry.file, import.meta.url), 'utf8');
  const { frames } = parseXyzText(xyz);
  return {
    name: 'private-name.xyz', sourceUrl: '/' + entry.file, size: xyz.length, thermo: null,
    trajectory: { frames, totalFrames: frames.length, ...summarizeFrames(frames) },
  };
}

const origin = 'https://lupi.example';
const cases = [
  { id: 'diamond_crystal', atoms: [0, 1], label: '1.545 Å' },
  { id: 'diamond_crystal', atoms: [0, 1, 2], label: '109.47°' },
  { id: 'graphene_ribbon', atoms: [0, 1], label: '1.420 Å' },
  { id: 'water', atoms: [1, 0, 2], label: '103.98°' },
];

describe('public measurement records', () => {
  for (const { id, atoms, label } of cases) {
    it(`recomputes ${id} ${label} at the same ordered rows in an independent load`, async () => {
      const source = measurementSource(load(id), id)!;
      const measurement = captureMeasurement(source.frame, 0, atoms.length === 3 ? 'angle' : 'distance', atoms);
      const record = await createMeasurementRecord(source, measurement, origin + '/?private=hidden#debug');
      assert.ok(record);
      const url = new URL(record.url);
      assert.deepEqual([...url.searchParams.keys()], ['sim', 'measure']);
      assert.equal(url.hash, '');
      assert.equal(record.text.includes('private'), false);
      assert.ok(record.text.includes(origin + '/' + source.path));
      assert.ok(record.text.includes('No minimum image'));
      assert.ok(record.text.includes('angstroms (format-convention)'));
      assert.ok(record.text.includes(label));
      assert.ok(record.text.endsWith(record.url));
      assert.match(record.frameDigest, /^sha256:[0-9a-f]{64}$/);

      const reloaded = measurementSource(load(id), id)!;
      const reopened = await readMeasurementLink(reloaded, url.searchParams);
      assert.deepEqual(reopened, measurement);
      const resolved = resolveMolecularMeasurement(reloaded.frame, 0, reopened)!;
      assert.equal(measurementValueLabel(resolved), label);
      const json = JSON.parse(record.json);
      assert.equal(json.schema, 'lupi.measurement-record.v1');
      assert.equal(json.reopenUrl, record.url);
      assert.equal(record.json.includes('private'), false);
      assert.deepEqual(json.source, { galleryId: id, title: source.title, url: origin + '/' + source.path, method: source.method ?? null });
      assert.equal(json.frame.decodedFrameDigestV3, record.frameDigest);
      assert.equal(json.frame.decodedTimestep, source.frame.timestep);
      assert.equal(json.frame.xyzLatticeDeclared, source.frame.periodic);
      assert.deepEqual(json.coordinates, { storage: 'Float32', unit: 'angstrom', provenance: 'format-convention', rowBase: 1 });
      assert.deepEqual(json.atoms, atoms.map((row, i) => ({
        role: 'ABC'[i], row: row + 1, label: resolved.atoms[i].label,
        xyz: Array.from(reloaded.frame.positions.subarray(3 * row, 3 * row + 3)),
      })));
      assert.deepEqual(json.measurement, {
        kind: resolved.kind, value: resolved.value, displayValue: label,
        ...(atoms.length === 3 ? { vertex: 'B', unit: 'degrees' } : { unit: 'angstrom' }),
        periodicTreatment: 'displayed-cartesian-no-minimum-image',
      });
      assert.deepEqual(resolved.atoms.map(atom => atom.index), atoms);
      for (const atom of resolved.atoms) {
        assert.ok(record.text.includes(`${atom.label} · (x, y, z) = (${atom.position.join(', ')})`));
      }
      assert.deepEqual(await createMeasurementRecord(reloaded, reopened!, origin), record);
    });
  }

  it('rejects changed geometry anywhere in the frame, unit meaning, identity and source path', async () => {
    const source = measurementSource(load('diamond_crystal'), 'diamond_crystal')!;
    const record = await createMeasurementRecord(source, captureMeasurement(source.frame, 0, 'distance', [0, 1]), origin);
    const params = new URL(record!.url).searchParams;
    const frame = structuredClone(source.frame);
    frame.positions[30] += 0.01; // An unselected atom also belongs to the snapshot.
    assert.equal(await readMeasurementLink({ ...source, frame }, params), null);
    assert.equal(await readMeasurementLink({ ...source, path: 'other.xyz' }, params), null);
    for (const change of [
      { timestep: 1 }, { distanceSemantics: undefined }, { identity: undefined }, { typeSemantics: undefined },
    ]) {
      assert.equal(await readMeasurementLink({ ...source, frame: { ...source.frame, ...change } }, params), null);
    }
  });

  it('rejects edits, malformed rows, conflicting routes and duplicate fields', async () => {
    const source = measurementSource(load('water'), 'water')!;
    const record = await createMeasurementRecord(source, captureMeasurement(source.frame, 0, 'angle', [1, 0, 2]), origin);
    const url = new URL(record!.url);
    const token = url.searchParams.get('measure')!;
    for (const rows of ['1-2-3', '1-1-3', '0-1-3', '2-1-4', '2-1', '-1-2', '2-1-3-4', '2-01-3']) {
      const params = new URLSearchParams({ sim: 'water', measure: token.replace('2-1-3', rows) });
      assert.equal(await readMeasurementLink(source, params), null);
    }
    for (const suffix of ['&sim=water', '&measure=' + token, '&load=/file', '&molecule=cid:962', '&s=state']) {
      assert.equal(await readMeasurementLink(source, new URLSearchParams(url.search + suffix)), null);
    }
    for (const malformed of ['', 'v2' + token.slice(2), token.slice(0, -1), token + 'a']) {
      assert.equal(await readMeasurementLink(source, new URLSearchParams({ sim: 'water', measure: malformed })), null);
    }
    assert.equal(await readMeasurementLink(source, new URLSearchParams('sim=water')), null);
    assert.equal(await readMeasurementLink(measurementSource(load('diamond_crystal'), 'diamond_crystal'), url.searchParams), null);
  });

  it('does not promote private uploads, direct PubChem, foreign or multi-frame sources to the gallery', () => {
    const file = load('water');
    for (const sourceUrl of [undefined, 'pubchem://cid/962', 'https://elsewhere.test' + file.sourceUrl, file.sourceUrl + '?key=secret']) {
      assert.equal(measurementSource({ ...file, name: 'Water', sourceUrl }, 'water'), null);
    }
    assert.equal(measurementSource(file, null), null);
    assert.equal(measurementSource(file, 'diamond_crystal'), null);
    file.trajectory.totalFrames++;
    assert.equal(measurementSource(file, 'water'), null);
  });

  it('withholds incomplete, degenerate and off-frame measurements', async () => {
    const source = measurementSource(load('water'), 'water')!;
    const frame = source.frame;
    assert.equal(await createMeasurementRecord(source, captureMeasurement(frame, 0, 'distance', [0]), origin), null);
    assert.equal(await createMeasurementRecord(source, captureMeasurement(frame, 1, 'distance', [0, 1]), origin), null);
    frame.positions.copyWithin(3, 0, 3);
    assert.equal(await createMeasurementRecord(source, captureMeasurement(frame, 0, 'angle', [1, 0, 2]), origin), null);
  });
});
