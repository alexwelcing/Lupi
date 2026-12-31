import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseXyzFile } from './index';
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
