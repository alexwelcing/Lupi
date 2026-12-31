// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseXyzText } from '@atlas/parsers';
import { interpolate, regionFor, type Grid, type Region } from './data';

type Reply = { method?: string; points?: Float32Array; grid?: Grid; abstained?: true; reason?: string };
const replies: Reply[] = [];

beforeAll(async () => {
  // Only replace the worker transport. Run the production handler and
  // transfer its real cloud and potential buffers for every request.
  vi.stubGlobal('self', {
    postMessage: (msg: Reply, options?: StructuredSerializeOptions) => replies.push(structuredClone(msg, options)),
  });
  await import('./reference.worker');
});
afterAll(() => vi.unstubAllGlobals());

function request(region: Region, charge = 0, mode?: 'auto' | 'neutral') {
  replies.length = 0;
  self.onmessage!(new MessageEvent('message', { data: { region, charge, mode } }));
  return replies.slice();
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

function probe(messages: Reply[]) {
  expect(messages).toHaveLength(2);
  expect(messages[0].points).toHaveLength(180_000);
  const grid = messages[1].grid!;
  return interpolate(grid, grid.potential, -2.5, -1, 0);
}

describe('atomic reference worker', () => {
  it('abstains at the EEQ connectivity cutoff until neutral atoms are requested', () => {
    const near = request(dimer(1.834));
    expect(near[0].method).toMatch(/^EEQ/);
    expect(probe(near)).toBeCloseTo(-1.309558, 5);

    const far = dimer(1.835);
    expect(request(far)).toEqual([{ abstained: true, reason: expect.stringMatching(/EEQ.*fragments/) }]);

    const neutral = request(far, 0, 'neutral');
    expect(neutral[0].method).toBe('Neutral free atoms');
    expect(probe(neutral)).toBeCloseTo(0.044681, 5);
    expect(probe(request(dimer(1.834), 0, 'neutral'))).toBeCloseTo(probe(neutral), 5);
  });

  it('withholds unstable or coincident fits and makes deliberate charge omission explicit', () => {
    const oh = region('2\nOH\nO 0 0 0\nH 0.96 0 0');
    expect(request(oh, 3)).toEqual([{ abstained: true, reason: expect.stringMatching(/stable charge/) }]);
    expect(request(oh, 3, 'neutral')[0].method).toMatch(/net charge omitted/);
    const overlap = region('2\nOverlap\nH 0 0 0\nH 0 0 0');
    expect(request(overlap)).toEqual([{ abstained: true, reason: expect.stringMatching(/same position/) }]);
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
      expect(preview[0].method).toContain('Neutral free atoms · net charge omitted');
      expect(preview[0].method).toContain(reason);
      expect(preview[1].grid?.potential.length).toBeGreaterThan(0);
    }
    const ion = request(region('1\nIon\nH 0 0 0'), 1);
    expect(ion[0].method).toBe('Charge-scaled atom');
    expect(ion[0].points).toHaveLength(0);
    expect(ion[1].grid?.potential.length).toBeGreaterThan(0);
  });
});
