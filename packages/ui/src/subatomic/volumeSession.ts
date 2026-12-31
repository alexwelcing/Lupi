import type { Frame } from '@atlas/core';
import { nucleusForAtom } from '@atlas/core/subatomic';
import type { FieldOverlayStatus } from './fieldPanel';
import type { Vec3 } from './data';
import { snapshot, type Reading, type Section, type SectionPlane, type VolumeInfo, type VolumeReply, type VolumeRequest } from './volume';

export interface VolumeSession {
  info: VolumeInfo;
  section(plane: SectionPlane): Promise<Section | null>;
  probe(at: Vec3): Promise<Reading | null>;
}

export function fieldStatus(frame: Frame, { grid, totals }: VolumeInfo, index: number,
  detail?: SectionPlane): FieldOverlayStatus {
  const nucleus = nucleusForAtom(frame, index)!;
  return {
    kind: detail ? 'direct' : 'grid', site: nucleus.symbol + ' ' + (index+1), nucleus,
    count: grid.atomCount, step: detail?.step ?? grid.step,
    sigma: grid.smoothingSigma, periodic: !!frame.periodic, charged: totals.charge !== 0,
  };
}

type Listener = (result: VolumeSession | string) => void;
const active = new WeakMap<Frame, ReturnType<typeof createSession>>();
const failure = 'The field could not be built on this device.';

function createSession(frame: Frame) {
  const listeners = new Set<Listener>();
  const pending = new Map<number, (reply: VolumeReply | null) => void>();
  let worker: Worker | undefined;
  let result: VolumeSession | string | undefined;
  let nextId = 0;

  function stop() {
    worker?.terminate();
    worker = undefined;
    for (const resolve of pending.values()) resolve(null);
    pending.clear();
  }

  function publish(value: VolumeSession | string) {
    result = value;
    if (typeof value === 'string') stop();
    for (const notify of listeners) notify(value);
  }

  // Section and point requests from either view share one sequence.
  function request(message: VolumeRequest & { id: number }): Promise<VolumeReply | null> {
    return new Promise(resolve => {
      if (!worker) return resolve(null);
      pending.set(message.id, resolve);
      try { worker.postMessage(message); } catch { publish(failure); }
    });
  }

  function start() {
    try {
      const source = snapshot(frame);
      if (!source) return publish('This field requires known elements, valid isotope labels and coordinates in Å.');
      worker = new Worker(new URL('./volume.worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = () => { if (worker) publish(failure); };
      worker.onmessage = ({ data }: MessageEvent<VolumeReply>) => {
        if (!worker) return;
        if (data.kind === 'error') return publish(data.message);
        if (data.kind === 'volume') return publish({
          info: data.info,
          async section(plane) {
            const reply = await request({ kind: 'section', id: ++nextId, plane });
            return reply?.kind === 'section' ? reply.section : null;
          },
          async probe(at) {
            if (!at.every(Number.isFinite)) return null;
            const reply = await request({ kind: 'probe', id: ++nextId, at });
            return reply?.kind === 'reading' ? reply.reading : null;
          },
        });
        pending.get(data.id)?.(data);
        pending.delete(data.id);
      };
      const transfer = [source.positions.buffer, source.types.buffer];
      if (source.isotope) transfer.push(source.isotope.buffer);
      worker.postMessage({ kind: 'build', frame: source } satisfies VolumeRequest, transfer);
    } catch { publish(failure); }
  }

  return (listener: Listener) => {
    listeners.add(listener);
    if (result !== undefined) listener(result);
    else if (!worker) start();
    return () => {
      if (!listeners.delete(listener) || listeners.size) return;
      active.delete(frame);
      stop();
    };
  };
}

/** The live layer and large-frame inspector use the same neutral model.
 * Share both an in-flight build and its grid, only while a view is open. */
export function subscribeVolume(frame: Frame, listener: Listener) {
  let subscribe = active.get(frame);
  if (!subscribe) {
    subscribe = createSession(frame);
    active.set(frame, subscribe);
  }
  return subscribe(listener);
}
