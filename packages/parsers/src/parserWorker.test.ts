import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFile, parseXyzFile, parseXyzText } from './index';
import { discardParserWorker, parserWorker, prepareParserWorker } from './parserWorker';

const created: StubWorker[] = [];
class StubWorker {
  onerror: ((event: { message: string }) => void) | null = null;
  onmessage = null;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor() { created.push(this); }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', StubWorker);
});
afterEach(() => {
  for (const worker of created) discardParserWorker(worker as unknown as Worker);
  created.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('file import intent', () => {
  it('reuses the format probe for a complete small XYZ with its source metadata', async () => {
    const text = '3\r\ncharge=0 multiplicity=1\r\nO 0 0 0\r\nH -0.8 0.5 0\r\nH 0.8 0.5 0\r\n';
    const { trajectory } = await parseFile(new File([text], 'water.lammpstrj'));
    expect(created).toHaveLength(0);
    expect(trajectory?.frames).toEqual(parseXyzText(text).frames);
    expect(trajectory?.atomTypes).toEqual([1, 8]);
    expect(trajectory?.globalBounds.min).toEqual([Math.fround(-0.8), 0, 0]);
    expect(trajectory?.globalBounds.max).toEqual([Math.fround(0.8), 0.5, 0]);
  });

  it('accepts the explicit four-column XYZ layout, preserving metadata', async () => {
    const text = '2\nProperties=species:S:1:pos:R:3 pbc="F F F"\nC 0 0 0\nO 1.3 0 0';
    const { trajectory } = await parseFile(new File([text], 'example.xyz'));
    expect(created).toHaveLength(0);
    expect(trajectory?.frames).toEqual(parseXyzText(text).frames);
  });

  it.each([
    ['repeated properties', 'input.xyz', '1\nProperties=species:S:1:pos:R:3 Properties=species:S:1:pos:R:3:q:R:1\nO 0 0 0 0', 'parse-xyz'],
    ['multiple frames', 'input.xyz', '1\n\nC 0 0 0\n1\n\nH 1 1 1', 'parse-xyz'],
    ['extra columns', 'input.xyz', '1\nProperties=species:S:1:pos:R:3:forces:R:3\nC 0 0 0 1 2 3', 'parse-xyz'],
    ['over 512 atoms', 'input.xyz', '513\n\n' + 'C 0 0 0\n'.repeat(513), 'parse-xyz'],
    ['over 16 KiB', 'input.xyz', '1\n\nC 0 0 0'.padEnd(16 * 1024 + 1), 'parse-xyz'],
    ['long comment', 'input.xyz', '1\n' + 'x'.repeat(513) + '\nC 0 0 0', 'parse-xyz'],
    ['long token', 'input.xyz', '1\n\nC ' + '9'.repeat(513) + ' 0 0', 'parse-xyz'],
    ['second frame after probe', 'input.xyz', '512\n\n' + 'H 0 0 0\n'.repeat(512) + '1\n\nO 0 0 0', 'parse-xyz'],
    ['dump marker beyond byte 4096', 'wrong.dump', '1\n' + 'é'.repeat(2048) + '\nITEM: STEP', 'parse-xyz'],
    ['dump by content', 'wrong.xyz', 'ITEM: TIMESTEP\n0\n', 'parse-dump'],
    ['data by content', 'wrong.xyz', '1 atoms\nAtoms\n', 'parse-data'],
    ['log by extension', 'log.lammps', 'Step Temp\n', 'parse-log'],
  ])('keeps %s on the worker', async (_case, name, text, type) => {
    const file = new File([text], name);
    const slice = vi.spyOn(file, 'slice');
    const result = parseFile(file);
    await vi.waitFor(() => expect(created[0]?.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type, payload: file }),
    ));
    created[0].onerror?.({ message: 'worker dispatched' });
    await expect(result).rejects.toThrow('worker dispatched');
    expect(slice).toHaveBeenCalledOnce();
    if (file.size > 16 * 1024) expect(slice).toHaveBeenCalledWith(0, 4096);
  });

  it('does no work before intent, starts once, and releases a cancelled file picker', () => {
    expect(created).toHaveLength(0);
    prepareParserWorker();
    prepareParserWorker();
    expect(created).toHaveLength(1);
    expect(created[0].postMessage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(created[0].terminate).toHaveBeenCalledOnce();
    expect(parserWorker()).toBe(created[1]);
  });

  it('keeps the same worker past the deadline once it has a file', () => {
    prepareParserWorker();
    expect(parserWorker()).toBe(created[0]);
    vi.advanceTimersByTime(60_000);
    prepareParserWorker();
    expect(parserWorker()).toBe(created[0]);
    expect(created[0].terminate).not.toHaveBeenCalled();
  });

  it('rejects in-flight parses and permits retry after a script load error', async () => {
    prepareParserWorker();
    const first = parseXyzFile(new File(['1\n\nH 0 0 0'], 'h.xyz'));
    const second = parseXyzFile(new File(['1\n\nC 0 0 0'], 'c.xyz'));
    expect(created[0].postMessage).toHaveBeenCalledTimes(2);
    created[0].onerror?.({ message: 'load failed' });
    await expect(first).rejects.toThrow('load failed');
    await expect(second).rejects.toThrow('load failed');
    expect(parserWorker()).toBe(created[1]);
  });
});
