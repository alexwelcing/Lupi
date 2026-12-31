import { act, renderHook } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseXyzText } from '@atlas/parsers';
import { interpolate, regionFor, type Grid, type Region } from './data';
import type { ReferenceRequest } from './reference.worker';
import { useReference } from './useReference';

type Reply = { method?: string; points?: Float32Array; grid?: Grid; abstained?: true; reason?: string };
const replies: Reply[] = [];

beforeAll(async () => {
  // Only replace the worker transport. Run the production handler and
  // transfer the requested buffer.
  vi.stubGlobal('self', {
    location: window.location,
    postMessage: (msg: Reply, options?: StructuredSerializeOptions) => replies.push(structuredClone(msg, options)),
  });
  await import('./reference.worker');
});
afterAll(() => vi.unstubAllGlobals());

function request(region: Region, charge = 0, mode: 'auto' | 'neutral' = 'auto', task: ReferenceRequest['task'] = 'cloud') {
  replies.length = 0;
  self.onmessage!(new MessageEvent('message', { data: { region, charge, mode, task } }));
  expect(replies).toHaveLength(1);
  return replies[0];
}

function region(xyz: string) {
  return regionFor(parseXyzText(xyz).frames[0], 0)!;
}

// Translate the acceptor water along the donor O–H axis. Only the
// intermolecular H···O distance changes. The probe stays by the donor.
function dimer(r: number) {
  return region(`6
Water dimer
O -0.957 0 0
H 0 0 0
H -1.197 0.927 0
O ${r} 0 0
H ${r + 0.586} 0 0.757
H ${r + 0.586} 0 -0.757`);
}

function probe(input: Region, mode: 'auto' | 'neutral' = 'auto') {
  const { grid, points } = request(input, 0, mode, 'potential');
  expect(points).toBeUndefined();
  if (!grid) throw new Error('Missing potential grid.');
  return interpolate(grid, grid.potential, -2.5, -1, 0);
}

describe('atomic reference worker', () => {
  it('abstains at the EEQ connectivity cutoff until neutral atoms are requested', () => {
    const near = dimer(1.834);
    const cloud = request(near);
    expect(cloud.method).toMatch(/^EEQ/);
    expect(cloud.points).toHaveLength(180_000);
    expect(cloud.grid).toBeUndefined();
    expect(probe(near)).toBeCloseTo(-1.309558, 5);

    const far = dimer(1.835);
    const abstained = { abstained: true, reason: expect.stringMatching(/EEQ.*fragments/) };
    expect(request(far)).toEqual(abstained);
    expect(request(far, 0, 'auto', 'potential')).toEqual(abstained);

    const neutral = request(far, 0, 'neutral');
    expect(neutral.method).toBe('Neutral free atoms');
    const value = probe(far, 'neutral');
    expect(value).toBeCloseTo(0.044681, 5);
    expect(probe(near, 'neutral')).toBeCloseTo(value, 5);
  });

  it('withholds unstable or coincident fits and makes deliberate charge omission explicit', () => {
    const oh = region('2\nOH\nO 0 0 0\nH 0.96 0 0');
    expect(request(oh, 3)).toEqual({ abstained: true, reason: expect.stringMatching(/stable charge/) });
    expect(request(oh, 3, 'neutral').method).toMatch(/net charge omitted/);
    const overlap = region('2\nOverlap\nH 0 0 0\nH 0 0 0');
    expect(request(overlap)).toEqual({ abstained: true, reason: expect.stringMatching(/same position/) });
  });

  it('keeps neutral references for excluded systems and charge scaling for a single ion', () => {
    const pair = dimer(1.835);
    for (const [input, reason] of [
      [{ ...pair, periodic: true }, 'periodic copies omitted'],
      [{ ...pair, cropped: true }, 'cropped region'],
      [{ ...pair, isolationUnknown: true }, 'boundaries unknown'],
      [region('2\nUnsupported\nOg 0 0 0\nO 1.7 0 0'), 'EEQ unavailable'],
    ] as const) {
      const preview = request(input, -1);
      expect(preview.method).toContain('Neutral free atoms · net charge omitted');
      expect(preview.method).toContain(reason);
      expect(request(input, -1, 'auto', 'potential').grid?.potential.length).toBeGreaterThan(0);
    }
    const hydrogen = region('1\nIon\nH 0 0 0');
    const ion = request(hydrogen, 1);
    expect(ion.method).toBe('Charge-scaled atom');
    expect(ion.points).toHaveLength(0);
    expect(request(hydrogen, 1, 'auto', 'potential').grid?.potential.length).toBeGreaterThan(0);
  });

  it('requests a grid only on demand, reuses the cloud, and discards superseded replies', () => {
    const jobs: ReferenceRequest[] = [];
    const workers: TestWorker[] = [];
    class TestWorker {
      terminate = vi.fn();
      onmessage!: (event: MessageEvent) => void;
      postMessage(job: ReferenceRequest) { jobs.push(job); workers.push(this); }
      reply(data: Reply) { act(() => this.onmessage(new MessageEvent('message', { data }))); }
    }
    vi.stubGlobal('Worker', TestWorker);
    const input = dimer(1.834);
    const { result, rerender, unmount } = renderHook(
      ({ charge, potential }) => useReference(input, charge, 'auto', potential),
      { initialProps: { charge: 0, potential: false } },
    );
    const cloud = request(input);
    workers[0].reply(cloud);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(jobs.map(job => job.task)).toEqual(['cloud']);

    rerender({ charge: 0, potential: true });
    const grid = request(input, 0, 'auto', 'potential');
    workers[1].reply(grid);
    rerender({ charge: 0, potential: false });
    rerender({ charge: 0, potential: true });
    expect(jobs.map(job => job.task)).toEqual(['cloud', 'potential']);
    expect(result.current?.fields?.points).toBe(cloud.points);
    expect(result.current?.fields?.grid).toBe(grid.grid);

    rerender({ charge: 1, potential: true });
    workers[2].reply(request(input, 1));
    expect(jobs[3]).toMatchObject({ charge: 1, task: 'potential' });
    rerender({ charge: 0, potential: false });
    expect(workers[3].terminate).toHaveBeenCalledOnce();
    workers[3].reply(grid);
    expect(result.current).toBeUndefined();
    unmount();
    expect(workers[4].terminate).toHaveBeenCalledOnce();
  });
});
