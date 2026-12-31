// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axis, measure, profileCsv } from './profile';
import { regionFor } from './data';
import { parseXyzText } from '@atlas/parsers';
import { readFileSync } from 'node:fs';

function gallery(name: string) {
  const path = new URL('../../../../apps/web/public/gallery/curated/' + name + '.xyz', import.meta.url);
  return regionFor(parseXyzText(readFileSync(path, 'utf8')).frames[0], 0)!;
}

const water = gallery('popular/water');
const [o, h] = water.sites;
const pair = axis(h, o);
const id = 'ab'.repeat(16);
const fields = { calculationId: id, points: new Float32Array(), method: 'test' };
const response = {
  schema: 'lupine.probes.v1', calculationId: id, probes: pair.probes,
  potential: pair.probes.map(() => 2), deformation: pair.probes.map(() => -0.1),
};

describe('atom-defined direct measurements', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('covers the midpoint and the same 1.8 Å exterior point used in the nitrile test', () => {
    expect(pair.probes.length).toBeLessThanOrEqual(64);
    expect(pair.probes[pair.midpoint]).toEqual(h.at.map(v => v / 2));
    for (const [file, carbon] of [['acetonitrile', 3], ['benzonitrile', 8]] as const) {
      const { sites } = gallery('organic/' + file);
      const scan = axis(sites[carbon - 1], sites[0]);
      const p = scan.probes[scan.exterior + 8];
      const r = p.map((v, i) => v - sites[0].at[i]);
      expect(Math.hypot(...r)).toBeCloseTo(1.8, 10);
      expect(p[0]).toBeGreaterThan(sites[0].at[0]);
    }
  });

  it('requests both properties together and excludes the cache ID from the exported data', async () => {
    const fetch = vi.fn(async () => Response.json(response));
    vi.stubGlobal('fetch', fetch);
    const data = await measure(fields, pair.probes, new AbortController().signal);
    expect(data.potential[pair.midpoint]).toBe(2);
    expect(data.deformation[pair.midpoint]).toBe(-0.1);
    const csv = profileCsv(pair, data, 'DF-RHF/STO-3G (aux, fit)', 0, 1);
    expect(csv.trim().split('\n')).toHaveLength(pair.probes.length + 1);
    expect(csv).toContain('"DF-RHF/STO-3G (aux, fit)"');
    expect(csv).toContain('potential_V');
    expect(csv).not.toContain(id);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('drops stale states, shuffled positions, malformed batches and bad numbers', async () => {
    for (const change of [{ schema: 'other' }, { calculationId: '0'.repeat(32) },
      { probes: [...pair.probes].reverse() }, { potential: [3] },
      { deformation: pair.probes.map(() => null) }, { potential: pair.probes.map(() => 'NaN') }]) {
      vi.stubGlobal('fetch', async () => Response.json({ ...response, ...change }));
      await expect(measure(fields, pair.probes, new AbortController().signal)).rejects.toThrow();
    }
  });
});
