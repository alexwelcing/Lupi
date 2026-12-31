import { expect, it, vi } from 'vitest';
import { parseFile } from './parseFile';
import { parseXyzText, XyzParseError } from './xyzParser';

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

it('preserves the full frame and statistics at the 512-atom and 16 KiB bounds', async () => {
  const xyz = ('\uFEFF512\r\nProperties=species:S:1:pos:R:3 charge=0 multiplicity=1\r\n'
    + 'O -0.245 0.8 0.05\r\nC 1.15 0 -0.4\r\n'.repeat(256)).padEnd(16 * 1024 - 2);
  const file = new File([xyz], 'renamed.dump');
  expect(file.size).toBe(16 * 1024);
  const slice = vi.spyOn(file, 'slice');

  const { trajectory } = await parseFile(file);

  expect(slice).toHaveBeenCalledExactlyOnceWith(0, file.size);
  expect(trajectory?.frames).toEqual(parseXyzText(xyz).frames);
  expect(trajectory?.atomTypes).toEqual([6, 8]);
  expect(trajectory?.globalBounds).toEqual({
    min: [-0.245, 0, -0.4].map(Math.fround),
    max: [1.15, 0.8, 0.05].map(Math.fround),
  });
});

it('reports a bad coordinate at the end of a medium file without retrying another parser', async () => {
  const xyz = '512\n\n' + 'H 0 0 0\n'.repeat(511) + 'C bad 1 2';
  const result = parseFile(new File([xyz], 'invalid.xyz'));
  await expect(result).rejects.toBeInstanceOf(XyzParseError);
  await expect(result).rejects.toThrow('Invalid x coordinate at line 514');
});
