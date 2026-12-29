// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { OMOL25_FEATURED_FILE_PATH, type OmolFeaturedFileV1 } from '@atlas/core/omol25';
import { parseXyzText, summarizeFrames } from '@atlas/parsers';
import { createMeasurementRecord, measurementSource, readMeasurementLink } from '../measurementRecord';
import { captureMeasurement } from '../measurements';
import type { LoadedFile } from '../store';

const origin = 'https://lupi.example';
const read = (path: string) => readFileSync(new URL('../../../../apps/web/public' + path, import.meta.url), 'utf8');
const manifest: OmolFeaturedFileV1 = JSON.parse(read(OMOL25_FEATURED_FILE_PATH));
const sample = manifest.picks.find(pick => pick.row === 1008)!;

function file(path = sample.xyz): LoadedFile {
  const xyz = read(path);
  const { frames } = parseXyzText(xyz);
  const featuredOmolXyz = new Blob([xyz]);
  return { name: 'unrelated-name.xyz', size: featuredOmolXyz.size, sourceUrl: path, featuredOmolXyz,
    trajectory: { frames, totalFrames: 1, ...summarizeFrames(frames) }, thermo: null };
}
const serve = (receipt = manifest) => {
  const fetch = vi.fn(async () => Response.json(receipt));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
afterEach(() => { vi.unstubAllGlobals(); });

it('round-trips the real featured set with one-based XYZ rows, exact IDs and explicit units', async () => {
  const fetch = serve();
  for (const pick of manifest.picks) {
    const source = measurementSource(file(pick.xyz), null)!;
    const measurement = captureMeasurement(source.frame, 0, 'distance', [1, 2]);
    const record = (await createMeasurementRecord(source, measurement, origin))!;
    const params = new URL(record.url).searchParams;
    expect(params.get('load')).toBe(pick.xyz);
    expect(params.has('sim')).toBe(false);
    expect(await readMeasurementLink(source, params)).toEqual(measurement);
    expect(JSON.parse(record.json)).toMatchObject({
      schema: 'lupi.measurement-record.v2', source: {
        id: pick.id, url: origin + pick.xyz, row: pick.row, dataset: pick.dataset, collection: pick.collection,
        configurationId: pick.configurationId, propertyId: pick.propertyId, sha256: pick.sha256,
        license: manifest.license, citation: manifest.citation,
      },
      atoms: [{ row: 2 }, { row: 3 }], coordinates: { rowBase: 1, unit: 'angstrom' },
      measurement: { unit: 'angstrom', periodicTreatment: 'displayed-cartesian-no-minimum-image' },
      reopenUrl: record.url,
    });
    expect(record.text).toContain(pick.configurationId);
    expect(record.text).not.toContain('Gallery XYZ');
    if (pick === sample) expect(JSON.parse(record.json).measurement.displayValue).toBe('1.526 Å');
  }
  expect(fetch).toHaveBeenCalledTimes(manifest.picks.length);
  expect(fetch).toHaveBeenCalledWith(OMOL25_FEATURED_FILE_PATH, expect.objectContaining({ redirect: 'error' }));
});

it('rejects mismatched routes, manifest identities, coordinates and edits to the source comment alone', async () => {
  serve();
  const source = measurementSource(file(), null)!;
  const angle = captureMeasurement(source.frame, 0, 'angle', [0, 1, 2]);
  const record = (await createMeasurementRecord(source, angle, origin))!;
  const params = new URL(record.url).searchParams;
  expect(await readMeasurementLink(measurementSource(file(), null), params)).toEqual(angle);
  for (const extra of ['sim=water', 'load=' + sample.xyz, 'measure=x', 'molecule=x', 'view=y', 'replay=z']) {
    expect(await readMeasurementLink(source, new URLSearchParams(params + '&' + extra))).toBeNull();
  }
  const altered = new URLSearchParams(params);
  altered.set('measure', params.get('measure')!.replace('1-2-3', '1-3-2'));
  expect(await readMeasurementLink(source, altered)).toBeNull();
  const edited = file();
  edited.trajectory.frames[0].positions[1] += 0.25;
  const wrongBytes = new Blob([read(sample.xyz).replace('data_id=ani2x', 'data_id=other')]);
  for (const f of [edited, { ...file(), featuredOmolXyz: wrongBytes }]) {
    expect(await readMeasurementLink(measurementSource(f, null), params)).toBeNull();
  }
  const wrong = structuredClone(manifest);
  wrong.picks.find(p => p.row === 1008)!.propertyId = 'PO_73';
  serve(wrong);
  expect(await createMeasurementRecord(measurementSource(file(), null)!, angle, origin)).toBeNull();
});

it('never promotes a local upload, unpinned edge row or an unrelated URL to public data', () => {
  const fetch = serve();
  const f = file();
  for (const sourceUrl of [undefined, 'https://untrusted.invalid' + sample.xyz, sample.xyz + '?foo', sample.edge, '/gallery/curated/other.xyz']) {
    expect(measurementSource({ ...f, sourceUrl }, null)).toBeNull();
  }
  expect(measurementSource({ ...f, featuredOmolXyz: undefined }, null)).toBeNull();
  expect(measurementSource(f, 'water')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('fails closed on an unavailable receipt and can verify a later retry', async () => {
  const fetch = serve();
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const source = measurementSource(file(), null)!;
  const measurement = captureMeasurement(source.frame, 0, 'distance', [1, 2]);
  expect(await createMeasurementRecord(source, measurement, origin)).toBeNull();
  const valid = await createMeasurementRecord(source, measurement, origin);
  expect(valid?.url).toContain('measure=v2.');
  source.frame.positions[0] += 1;
  expect(await createMeasurementRecord(source, measurement, origin)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});
