import { discardParserWorker, parserWorker } from './parserWorker';
import { summarizeFrames } from './summarizeFrames';
import { hasUsableSourceIds } from '@atlas/core';
import type { Frame, Trajectory, ThermoData } from '@atlas/core/types';
import { deserializeDumpParseError } from './dumpStreamParser';
import {
  extractFrameDistanceSemantics,
  extractFrameIdentity,
  extractFrameTypeSemantics,
  frameProvenanceFields,
} from './workers/frameTransfer';

let messageId = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

function getWorker(): Worker {
  const worker = parserWorker();
  if (!worker.onmessage) {
    worker.onerror = event => {
      discardParserWorker(worker);
      for (const job of pending.values()) job.reject(new Error(event.message || 'Parser worker failed to start.'));
      pending.clear();
    };
    worker.onmessage = (e) => {
      const { type, id } = e.data;
      if (type === 'progress') {
        // Emit progress events (consumed by store)
        window.dispatchEvent(new CustomEvent('atlas:parse-progress', {
          detail: { total: e.data.total, parsed: e.data.parsed },
        }));
        return;
      }
      const p = pending.get(id);
      if (!p) return;
      if (type === 'error') {
        p.reject(deserializeDumpParseError(e.data));
      } else {
        p.resolve(e.data);
      }
      pending.delete(id);
    };
  }
  return worker;
}

function send(type: string, payload: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = ++messageId;
    const worker = getWorker();
    pending.set(id, { resolve, reject });
    try {
      worker.postMessage({ type, payload, id });
    } catch (error) {
      pending.delete(id);
      reject(error);
    }
  });
}

/** Rehydrate a structured-cloned parser-worker frame without inferring
 * provenance from its numeric ID buffer. The worker transferred ownership
 * of the typed arrays. Reuse those views and convert only legacy payloads. */
export function hydrateWorkerFrame(f: any): Frame {
  return {
    timestep: f.timestep,
    natoms: f.natoms,
    boxBounds: new Float64Array(f.boxBounds),
    boxTilt: new Float64Array(f.boxTilt),
    triclinic: f.triclinic,
    columns: f.columns,
    ids: f.ids instanceof Int32Array ? f.ids : new Int32Array(f.ids),
    types: f.types instanceof Int32Array ? f.types : new Int32Array(f.types),
    positions: f.positions instanceof Float32Array ? f.positions : new Float32Array(f.positions),
    bonds: f.bonds instanceof Int32Array ? f.bonds : new Int32Array(f.bonds),
    properties: new Map(
      f.properties.map((p: any) => [p.name, p.data instanceof Float32Array ? p.data : new Float32Array(p.data)]),
    ),
    identity: extractFrameIdentity(f),
    typeSemantics: extractFrameTypeSemantics(f),
    distanceSemantics: extractFrameDistanceSemantics(f),
    ...frameProvenanceFields(f),
  };
}

/** Index frame-0 IDs. Compact non-negative ID ranges (the LAMMPS norm) use a
 * dense Int32Array lookup instead of one Map entry per atom. */
function buildIdIndex(ids: Int32Array, natoms: number): (id: number) => number {
  let minId = Infinity;
  let maxId = -Infinity;
  for (let i = 0; i < natoms; i++) {
    const id = ids[i];
    if (id < minId) minId = id;
    if (id > maxId) maxId = id;
  }
  if (natoms > 0 && maxId - minId < natoms * 4 + 1024) {
    const dense = new Int32Array(maxId - minId + 1).fill(-1);
    for (let i = 0; i < natoms; i++) dense[ids[i] - minId] = i;
    return (id: number) => {
      const offset = id - minId;
      return offset >= 0 && offset < dense.length ? dense[offset] : -1;
    };
  }
  const map = new Map<number, number>();
  for (let i = 0; i < natoms; i++) map.set(ids[i], i);
  return (id: number) => map.get(id) ?? -1;
}

/** Add displacement only when source-provided unique IDs support a truthful
 * cross-frame join. Synthetic row IDs and partial atom sets do not produce a
 * deceptively numeric property. */
export function addSourceIdDisplacement(frames: Frame[]): void {
  const f0 = frames[0];
  if (!f0 || !hasUsableSourceIds(f0)) return;

  const f0IndexOf = buildIdIndex(f0.ids, f0.natoms);

  for (const frame of frames) {
    // A per-frame scalar named "Displacement" implies a complete join to the
    // reference population. Do not silently publish a subset when atoms were
    // added or removed between frames.
    if (!hasUsableSourceIds(frame) || frame.natoms !== f0.natoms) continue;
    const displacement = new Float32Array(frame.natoms);
    let completeJoin = true;
    for (let i = 0; i < frame.natoms; i++) {
      const f0Index = f0IndexOf(frame.ids[i]);
      if (f0Index < 0) {
        completeJoin = false;
        break;
      }
      const dx = frame.positions[i * 3] - f0.positions[f0Index * 3];
      const dy = frame.positions[i * 3 + 1] - f0.positions[f0Index * 3 + 1];
      const dz = frame.positions[i * 3 + 2] - f0.positions[f0Index * 3 + 2];
      displacement[i] = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    if (completeJoin) frame.properties.set('Displacement', displacement);
  }
}

/** Parse a LAMMPS dump file and return a Trajectory */
export async function parseDumpFile(file: File): Promise<Trajectory> {
  const result = await send('parse-dump', file);
  if (!result.frames || result.frames.length === 0) {
    throw new Error('No frames parsed; possibly wrong format.');
  }

  const frames: Frame[] = result.frames.map(hydrateWorkerFrame);

  // Trajectory-level bounds/types come from the worker's per-frame stats;
  // structural properties (e.g. Displacement) are derived here.
  const summary = summarizeFrames(frames, result.frames);
  addSourceIdDisplacement(frames);

  return {
    frames,
    totalFrames: frames.length,
    ...summary,
  };
}

/** Parse a LAMMPS log file and return ThermoData */
export async function parseLogFile(file: File): Promise<ThermoData> {
  const result = await send('parse-log', file);
  if (!result.runs || result.runs.length === 0) {
    throw new Error('No thermo runs parsed; possibly wrong format.');
  }

  return {
    numRuns: result.runs.length,
    runs: result.runs.map((r: any) => ({
      columns: r.columns,
      nrows: r.nrows,
      getColumn: (name: string) => r.data[name] ? new Float64Array(r.data[name]) : null,
    })),
  };
}

/** Parse an XYZ file and return a Trajectory */
export async function parseXyzFile(file: File): Promise<Trajectory> {
  const result = await send('parse-xyz', file);
  if (!result.frames || result.frames.length === 0) {
    throw new Error('No frames parsed; possibly wrong format.');
  }

  const frames: Frame[] = result.frames.map(hydrateWorkerFrame);

  // Trajectory-level bounds/types come from the worker's per-frame stats;
  // structural properties (e.g. Displacement) are derived here.
  const summary = summarizeFrames(frames, result.frames);
  addSourceIdDisplacement(frames);

  return {
    frames,
    totalFrames: frames.length,
    ...summary,
  };
}

/** Parse a LAMMPS data file and return a Trajectory of 1 frame */
export async function parseDataFile(file: File): Promise<Trajectory> {
  const result = await send('parse-data', file);
  if (!result.frames || result.frames.length === 0) {
    throw new Error('No frames parsed; possibly wrong format.');
  }

  const frames: Frame[] = result.frames.map(hydrateWorkerFrame);

  return {
    frames,
    totalFrames: frames.length,
    ...summarizeFrames(frames, result.frames),
  };
}
