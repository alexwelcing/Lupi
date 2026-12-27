import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { parseFrameData, parseFrameIndex, parseHeader } from '../packages/core/src/glimbin.ts';

test('the viewer can decode every frame of the oscillation gallery trajectory', () => {
  const file = new URL('../apps/web/public/gallery/trajectories/oscillation_timeseries.glimbin', import.meta.url);
  const bytes = Uint8Array.from(readFileSync(file));
  const header = parseHeader(bytes.buffer);
  assert.equal(header.totalFrames, 30);
  assert.equal(header.atomsPerFrame, 1000);

  const index = bytes.buffer.slice(Number(header.frameIndexOffset));
  const { entries } = parseFrameIndex(index, header.totalFrames);
  assert.equal(entries.length, header.totalFrames);
  for (const [i, frame] of entries.entries()) {
    assert.equal(frame.timestep, i * 100);
    assert.equal(frame.natoms, header.atomsPerFrame);
    const start = Number(frame.offset);
    const data = bytes.subarray(start, start + frame.compressedSize);
    const raw = header.compressed ? gunzipSync(data) : data;
    assert.equal(raw.byteLength, frame.rawSize);
    const { positions } = parseFrameData(Uint8Array.from(raw).buffer, frame.natoms, header.flags);
    assert.equal(positions.length, frame.natoms * 3);
    assert.ok(positions.every(Number.isFinite));
  }
});
