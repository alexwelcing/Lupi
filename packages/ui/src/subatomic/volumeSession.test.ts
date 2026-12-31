import { afterEach, expect, it, vi } from 'vitest';
import { parseXyzText } from '@atlas/parsers';
import { createNeutralGrid, particleTotals } from '@atlas/core/subatomic';
import type { VolumeReply, VolumeRequest } from './volume';
import { subscribeVolume, type VolumeSession } from './volumeSession';

const frame = parseXyzText('2\nCO\nC 0 0 0\nO 1.1 0 0').frames[0];
const info = {
  grid: createNeutralGrid(frame.positions, new Uint8Array([6, 8]))!,
  totals: particleTotals(frame)!, middle: 0,
};

function mockWorker() {
  const sent: VolumeRequest[] = [];
  let reply!: (data: VolumeReply) => void;
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    terminate = terminate;
    onmessage!: (event: MessageEvent<VolumeReply>) => void;
    postMessage(message: VolumeRequest, transfer: Transferable[] = []) {
      sent.push(structuredClone(message, { transfer }));
      reply = data => this.onmessage(new MessageEvent('message', { data }));
    }
  });
  return { sent, reply: (data: VolumeReply) => reply(data), terminate };
}

afterEach(() => vi.unstubAllGlobals());

it('shares a single build, routes concurrent requests, and frees the worker after the last view closes', async () => {
  const { sent, reply, terminate } = mockWorker();
  const live = vi.fn(), inspector = vi.fn();
  const closeLive = subscribeVolume(frame, live);
  const closeInspector = subscribeVolume(frame, inspector);
  expect(sent.map(m => m.kind)).toEqual(['build']);
  expect(frame.positions.length).toBe(6);
  reply({ kind: 'volume', info });
  const session: VolumeSession = live.mock.calls[0][0];
  expect(inspector.mock.calls[0][0]).toBe(session);
  closeLive();
  expect(terminate).not.toHaveBeenCalled();
  const reopened = vi.fn();
  const closeReopened = subscribeVolume(frame, reopened);
  expect(reopened.mock.calls[0][0]).toBe(session);
  expect(await session.probe([0, Infinity, 0])).toBeNull();
  const first = session.probe([0, 0, 0]), second = session.probe([1, 0, 0]);
  const ids = sent.flatMap(m => m.kind === 'probe' ? [m.id] : []);
  for (const i of [1, 0]) reply({ kind: 'reading', id: ids[i], reading: {
    at: [i,0,0], density: 1, potential: 1, nearest: i,
  } });
  expect((await first)?.nearest).toBe(0);
  expect((await second)?.nearest).toBe(1);
  const pending = session.probe([0, 0, 0]);
  closeInspector();
  closeReopened();
  expect(await pending).toBeNull();
  expect(terminate).toHaveBeenCalledOnce();
  const fresh = subscribeVolume(frame, vi.fn());
  expect(sent.at(-1)?.kind).toBe('build');
  fresh();
});

it('forwards a failed build once and ignores late worker replies', () => {
  const { reply, terminate } = mockWorker();
  const listener = vi.fn();
  const close = subscribeVolume(frame, listener);
  reply({ kind: 'error', message: 'bad frame' });
  reply({ kind: 'volume', info });
  expect(listener.mock.calls).toEqual([['bad frame']]);
  close();
  expect(terminate).toHaveBeenCalledOnce();
});
