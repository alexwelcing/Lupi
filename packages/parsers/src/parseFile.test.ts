import { expect, it, vi } from 'vitest';
import { parseFile } from './parseFile';

// Fail on module evaluation, even if no worker is constructed or decoder called.
vi.mock('./workerParsers', () => { throw new Error('unexpected worker dispatch import'); });
vi.mock('./dumpStreamParser', () => { throw new Error('unexpected dump decoder import'); });
vi.mock('./chunkProfileParser', () => { throw new Error('unexpected profile decoder import'); });

it('parses a complete 256-atom XYZ from one probe without loading other formats', async () => {
  const xyz = '256\n\n' + 'C 0 0 0\n'.repeat(256);
  const file = new File([xyz.padEnd(4096)], 'legacy.lammpstrj');
  const slice = vi.spyOn(file, 'slice');

  const { trajectory } = await parseFile(file);

  expect(slice).toHaveBeenCalledExactlyOnceWith(0, 4096);
  expect(trajectory?.frames[0]?.natoms).toBe(256);
  expect(trajectory?.atomTypes).toEqual([6]);
});
