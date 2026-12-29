// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseXyzText, summarizeFrames } from '@atlas/parsers';
import { describe, it, expect } from 'vitest';
import { EXAMPLES } from './catalog';
import { FCC_CONTROLS, FCC_PROVENANCE, isFccControl } from './fccAlloy';
import { captureMeasurement } from '../measurements';
import { createMeasurementRecord, measurementSource, readMeasurementLink } from '../measurementRecord';
import { hasMoleculePage } from '../moleculePage/pages';

const read = (path: string) => readFileSync(new URL('../../../../apps/web/public' + path, import.meta.url));
const manifest = JSON.parse(read(FCC_PROVENANCE).toString());
const origin = 'https://lupi.example';

describe('FCC-ALLOY-01 matched periodic controls', () => {
  const cells = FCC_CONTROLS.map(({ id }) => {
    const entry = EXAMPLES.find(item => item.id === id)!;
    const bytes = read('/' + entry.file);
    const { frames } = parseXyzText(bytes.toString());
    const frame = frames[0];
    const trajectory = { frames, totalFrames: frames.length, ...summarizeFrames(frames) };
    const file = { name: entry.title, sourceUrl: '/' + entry.file, size: bytes.length, trajectory, thermo: null };
    return { bytes, frame, entry, file };
  });

  it('keeps identical sites, matching rows and a fixed (001) parity in the constructed cell', () => {
    expect(cells[0].frame.positions).toEqual(cells[1].frame.positions);
    const { types, positions } = cells[1].frame;
    expect(Array.from(types)).toEqual(Array.from(types, (_, i) =>
      Math.round(positions[3 * i + 2] / 1.7675) % 2 ? 28 : 27));
    expect(Array.from(cells[0].frame.types)).not.toEqual(Array.from(types));
    expect(createHash('sha256').update(cells[0].bytes).digest('hex')).toBe('5a6bdf8d916610163a242e6bc0f3234a18f5eed82dfedb859036fd539024cf2a');
  });

  it.each(FCC_CONTROLS)('checks $id against all Cartesian minimum-image pairs', async control => {
    const { bytes, frame, entry, file } = cells.find(c => c.entry.id === control.id)!;
    const record = manifest.controls.find((c: { id: string }) => c.id === control.id);
    expect(record.xyz).toBe(file.sourceUrl);
    expect(record.viewer).toBe('/?sim=' + control.id);
    expect(record.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(hasMoleculePage(entry.id)).toBe(false);
    expect(entry.initialShowBonds).toBe(false);
    expect(frame.periodic).toBe(true);
    expect(frame.natoms).toBe(108);
    expect(frame.distanceSemantics?.kind).toBe('angstrom');
    expect(frame.bonds.length).toBe(0);
    for (const z of [27, 28]) expect(frame.types.filter(t => t === z)).toHaveLength(54);
    const counts = Array(6).fill(0);
    frame.types.forEach((type, i) => {
      if (type === 27) counts[Math.round(frame.positions[3 * i + 2] / 1.7675)]++;
    });
    expect(counts).toEqual(control.cobaltPerPlane);
    const edge = 10.605;
    for (const k of [0, 2, 4]) expect(frame.boxBounds[k + 1] - frame.boxBounds[k]).toBeCloseTo(edge, 6);
    const shells = Array.from({ length: frame.natoms }, () => [] as number[]);
    let unlike = 0;
    for (let i = 0; i < frame.natoms; i++) for (let j = i + 1; j < frame.natoms; j++) {
      const length = Math.hypot(...[0, 1, 2].map(k => {
        const delta = frame.positions[i * 3 + k] - frame.positions[j * 3 + k];
        return delta - edge * Math.round(delta / edge);
      }));
      if (length > 3) continue;
      expect(length).toBeCloseTo(3.535 / Math.SQRT2, 5);
      shells[i].push(frame.types[j]);
      shells[j].push(frame.types[i]);
      if (frame.types[i] !== frame.types[j]) unlike++;
    }
    expect(shells.every(s => s.length === 12)).toBe(true);
    const pairs = shells.flat().length / 2;
    const signatures = new Set(shells.map((s, i) => [frame.types[i], ...s.sort()].join())).size;
    expect([pairs, unlike, signatures]).toEqual(control.label === 'Random' ? [648, 332, 13] : [648, 432, 2]);
    expect(record).toMatchObject({ periodicPairs: pairs, unlikePairs: unlike, distinctLocalSignatures: signatures });
    expect([control.unlike, control.signatures]).toEqual([unlike, signatures]);

    const source = measurementSource(file, control.id)!;
    const ruler = captureMeasurement(frame, 0, 'distance', [0, 1]);
    const receipt = (await createMeasurementRecord(source, ruler, origin))!;
    expect(JSON.parse(receipt.json)).toMatchObject({
      source: { galleryId: control.id, url: origin + record.xyz, provenanceUrl: origin + FCC_PROVENANCE },
      measurement: { displayValue: '2.500 Å', periodicTreatment: 'displayed-cartesian-no-minimum-image' },
    });
    const params = new URL(receipt.url).searchParams;
    expect(await readMeasurementLink(source, params)).toEqual(ruler);
    const other = cells.find(c => c.entry.id !== control.id)!;
    params.set('sim', other.entry.id);
    expect(await readMeasurementLink(measurementSource(other.file, other.entry.id), params)).toBeNull();
    expect(measurementSource({ ...file, sourceUrl: undefined }, control.id)).toBeNull();
    expect(isFccControl(control.id, other.entry.file)).toBe(false);
  });
});
