/**
 * Parser orchestration layer
 * 
 * Coordinates file reading → web worker parsing → store hydration.
 * Handles drag-drop, file input, and URL-loaded example files.
 */

import { discardParserWorker, parserWorker } from './parserWorker';
import { parseXyzBytes } from './xyzParser';
import { hasUsableSourceIds } from '@atlas/core';
import type { Frame, Trajectory, ThermoData } from '@atlas/core/types';
import {
  deserializeDumpParseError,
  parseDumpStream,
  parseDumpStreamFromBytes,
  readableStreamToAsyncIterable,
} from './dumpStreamParser';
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

/** Per-frame summary the parser worker ships alongside each frame so the main
 * thread can build trajectory-level bounds and type lists in O(frames). */
export interface WorkerFrameStats {
  bounds: [number, number, number, number, number, number];
  types: number[];
}

function isWorkerFrameStats(value: unknown): value is WorkerFrameStats {
  const stats = value as Partial<WorkerFrameStats> | null;
  return Boolean(
    stats
    && Array.isArray(stats.bounds)
    && stats.bounds.length === 6
    && stats.bounds.every((n) => typeof n === 'number')
    && Array.isArray(stats.types),
  );
}

/** Build trajectory bounds and the sorted type list from worker-provided
 * per-frame stats, scanning atoms only for frames that did not carry them. */
export function summarizeFrames(
  frames: Frame[],
  workerFrames: Array<{ stats?: unknown }> = [],
): { atomTypes: number[]; globalBounds: { min: [number, number, number]; max: [number, number, number] } } {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const allTypes = new Set<number>();

  frames.forEach((frame, index) => {
    const stats = workerFrames[index]?.stats;
    if (isWorkerFrameStats(stats) && frame.natoms > 0) {
      const [bMinX, bMaxX, bMinY, bMaxY, bMinZ, bMaxZ] = stats.bounds;
      if (bMinX < minX) minX = bMinX; if (bMaxX > maxX) maxX = bMaxX;
      if (bMinY < minY) minY = bMinY; if (bMaxY > maxY) maxY = bMaxY;
      if (bMinZ < minZ) minZ = bMinZ; if (bMaxZ > maxZ) maxZ = bMaxZ;
      for (const t of stats.types) allTypes.add(t);
      return;
    }
    for (let i = 0; i < frame.natoms; i++) {
      const x = frame.positions[i * 3], y = frame.positions[i * 3 + 1], z = frame.positions[i * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      allTypes.add(frame.types[i]);
    }
  });

  return {
    atomTypes: Array.from(allTypes).sort((a, b) => a - b),
    globalBounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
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

/** Detect file type from extension */
export function detectFileType(filename: string): 'dump' | 'log' | 'data' | 'xyz' | 'unknown' {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.lammpstrj') || lower.includes('dump.') || lower.endsWith('.dump')
      || lower.endsWith('.lammpstrj.gz')) {
    return 'dump';
  }
  if (lower.startsWith('log.') || lower.endsWith('.log')) {
    return 'log';
  }
  if (lower.startsWith('data.') || lower.endsWith('.data') || lower.endsWith('.lmp')) {
    return 'data';
  }
  if (lower.endsWith('.xyz')) {
    return 'xyz';
  }
  return 'unknown';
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

/**
 * Streaming dump parser entry. Yields a `header` event first (with the
 * Frame's TypedArrays pre-allocated to natoms but populated to 0), then
 * `progress` events as atom batches land, then a final `complete`.
 *
 * Suitable for the within-frame progressive rendering path: callers
 * mount the Frame in the store on `header`, then bump a
 * `loadedAtomCount` field on each `progress` so the renderer can grow
 * `geometry.instanceCount` without waiting for the whole file to finish.
 *
 * The streaming parser handles only orthogonal-box, simple-column LAMMPS
 * dumps (id type x y z, any order). Triclinic boxes, scaled coordinates,
 * and per-atom properties fall back to the WASM all-at-once path —
 * `canStreamDump()` checks the file head and reports whether streaming
 * is safe before we commit to it. Caller is expected to read the
 * file's text once (via `file.text()` or fetched stream) and pass it in
 * — we don't try to be clever with FileReader.
 *
 * The Trajectory wrapper is mounted on `header` with a single
 * partial-frame, then mutated in-place as atoms arrive — keeping the
 * render path's "Frame is fixed-natoms" invariant intact while the
 * `loadedAtomCount` gates visible work.
 */
export async function* parseDumpFileStreaming(text: string): AsyncGenerator<
  | { type: 'header'; trajectory: Trajectory; frame: Frame }
  | { type: 'progress'; loadedAtoms: number }
  | { type: 'complete'; loadedAtoms: number; hasMoreFrames: boolean }
> {
  let trajectory: Trajectory | null = null;
  for await (const event of parseDumpStream(text)) {
    if (event.type === 'header') {
      trajectory = {
        frames: [event.frame],
        totalFrames: 1,
        atomTypes: [], // populated lazily by the renderer/store as atoms arrive
        globalBounds: {
          min: [event.frame.boxBounds[0], event.frame.boxBounds[2], event.frame.boxBounds[4]],
          max: [event.frame.boxBounds[1], event.frame.boxBounds[3], event.frame.boxBounds[5]],
        },
      };
      yield { type: 'header', trajectory, frame: event.frame };
    } else if (event.type === 'progress') {
      yield { type: 'progress', loadedAtoms: event.loadedAtoms };
    } else if (event.type === 'complete') {
      yield { type: 'complete', loadedAtoms: event.loadedAtoms, hasMoreFrames: event.hasMoreFrames };
    }
  }
}

/** Stream-parse from a network Response. Atoms render before the file
 *  finishes downloading — the dominant network-bound case for the
 *  gallery's huge fixtures. The Trajectory wrapper is mounted on the
 *  `header` event with a single partial-frame, then mutated in place
 *  as bytes arrive (same contract as `parseDumpFileStreaming`).
 *
 *  Falls back to fully-buffered text parsing if `response.body` is
 *  unavailable (older runtimes, or after `.text()` has already
 *  consumed the body upstream). Caller is expected to have called
 *  `canStreamDump()` on a peeked head; if the stream turns out to be
 *  unsupported (triclinic, missing columns), the underlying parser
 *  throws and the caller falls back to the WASM path. */
export async function* parseDumpResponseStreaming(
  response: Response,
): AsyncGenerator<
  | { type: 'header'; trajectory: Trajectory; frame: Frame }
  | { type: 'progress'; loadedAtoms: number }
  | { type: 'complete'; loadedAtoms: number; hasMoreFrames: boolean }
> {
  if (!response.body) {
    const text = await response.text();
    yield* parseDumpFileStreaming(text);
    return;
  }
  const byteIter = readableStreamToAsyncIterable(response.body);
  let trajectory: Trajectory | null = null;
  for await (const event of parseDumpStreamFromBytes(byteIter)) {
    if (event.type === 'header') {
      trajectory = {
        frames: [event.frame],
        totalFrames: 1,
        atomTypes: [],
        globalBounds: {
          min: [event.frame.boxBounds[0], event.frame.boxBounds[2], event.frame.boxBounds[4]],
          max: [event.frame.boxBounds[1], event.frame.boxBounds[3], event.frame.boxBounds[5]],
        },
      };
      yield { type: 'header', trajectory, frame: event.frame };
    } else if (event.type === 'progress') {
      yield { type: 'progress', loadedAtoms: event.loadedAtoms };
    } else if (event.type === 'complete') {
      yield { type: 'complete', loadedAtoms: event.loadedAtoms, hasMoreFrames: event.hasMoreFrames };
    }
  }
}

/** Stream-parse from a `File`'s `.stream()`. Same contract as the
 *  Response variant; used by FileDropZone for big drag-dropped dumps.
 *  Note: in many browsers `File.stream()` actually delivers the whole
 *  blob in one chunk (no progressive read for local files), but the
 *  parser progress events still drive the renderer's incremental
 *  upload — the network round-trip win disappears, but the parse-
 *  blocks-everything regression we saw with `.text()` is gone. */
export async function* parseDumpFileStreamingFromFile(
  file: File,
): AsyncGenerator<
  | { type: 'header'; trajectory: Trajectory; frame: Frame }
  | { type: 'progress'; loadedAtoms: number }
  | { type: 'complete'; loadedAtoms: number; hasMoreFrames: boolean }
> {
  const stream = file.stream() as ReadableStream<Uint8Array>;
  const byteIter = readableStreamToAsyncIterable(stream);
  let trajectory: Trajectory | null = null;
  for await (const event of parseDumpStreamFromBytes(byteIter)) {
    if (event.type === 'header') {
      trajectory = {
        frames: [event.frame],
        totalFrames: 1,
        atomTypes: [],
        globalBounds: {
          min: [event.frame.boxBounds[0], event.frame.boxBounds[2], event.frame.boxBounds[4]],
          max: [event.frame.boxBounds[1], event.frame.boxBounds[3], event.frame.boxBounds[5]],
        },
      };
      yield { type: 'header', trajectory, frame: event.frame };
    } else if (event.type === 'progress') {
      yield { type: 'progress', loadedAtoms: event.loadedAtoms };
    } else if (event.type === 'complete') {
      yield { type: 'complete', loadedAtoms: event.loadedAtoms, hasMoreFrames: event.hasMoreFrames };
    }
  }
}

/** Re-export the executable dump compatibility contract. Every accepted dump
 *  route now resolves to the canonical byte decoder. */
export { canStreamDump } from './dumpStreamParser';
export {
  analyzeDumpHead,
  readDumpHead,
  RECOMMENDED_DUMP_COMMAND,
  type DumpCompatibility,
  type DumpFinding,
  type DumpFindingCode,
  type DumpTier,
} from './dumpContract';
export {
  transcodeDumpFile,
  type TranscodeResult,
  type TranscodeCallbacks,
  type TranscodeFrame0Header,
  type TranscodeFrame0Chunk,
  type TranscodeProgress,
} from './transcodeDump';
export {
  detectPotentialFormat,
  isPotentialFile,
  guessPairStyle,
  type PotentialFormat,
} from './potentialDetector';
export {
  parseChunkProfile,
  looksLikeChunkProfile,
  type ChunkProfileData,
  type ChunkProfileSnapshot,
} from './chunkProfileParser';

/**
 * Sniff the molecular format from the file's head, independent of its name.
 * Filenames lie — e.g. several gallery fixtures are extended-XYZ content saved
 * as `*.lammpstrj` — and trusting the extension routes them to the wrong parser,
 * which is how a perfectly good structure surfaces as "No frames parsed" / "No
 * valid XYZ frames found". Returns null when the head is inconclusive, so the
 * caller can fall back to the extension.
 */
export function detectFormatFromContent(head: string): 'dump' | 'xyz' | 'data' | 'profile' | null {
  const text = head.replace(/^﻿/, ''); // strip BOM
  // LAMMPS dump — the section markers are unmistakable.
  if (/^\s*ITEM:\s/m.test(text)) return 'dump';
  // fix ave/chunk profile output — unmistakable first-line header.
  if (/^\s*#\s*Chunk-averaged data for fix\s+\S+/m.test(text)) return 'profile';
  // LAMMPS data file — atom count plus a section keyword near the top.
  if (/^\s*\d+\s+atoms\b/m.test(text) && /^\s*(Atoms|Masses|Velocities)\b/m.test(text)) {
    return 'data';
  }
  // XYZ / extended-XYZ — first non-empty line is a bare atom count, and the
  // next line is a comment (anything that is not another ITEM: marker).
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2 && /^\d+$/.test(lines[0]) && !/^ITEM:/.test(lines[1])) {
    return 'xyz';
  }
  return null;
}

// The existing format probe contains most small molecules in full. Require
// exactly one frame and a bounded row count before parsing on this thread.
// An explicit XYZ layout still has four tokens. Other Properties declarations
// can request arbitrary widths even in a tiny file.
function isSmallSingleXyz(text: string): boolean {
  const rows = text.trimEnd().split('\n');
  const count = Number(rows[0]);
  if (!(count > 0 && count <= 256 && count === rows.length - 2)) return false;
  return !/properties\s*=(?!species:S:1:pos:R:3(?:\s|$))/i.test(rows[1]);
}

/** Auto-parse a file: sniff content first, fall back to the filename. */
export async function parseFile(file: File): Promise<{
  trajectory?: Trajectory;
  thermo?: ThermoData;
  profiles?: import('./chunkProfileParser').ChunkProfileData[];
}> {
  // Content beats extension. Extensions are frequently wrong in the corpus
  // (extended-XYZ stored as .lammpstrj), so route by what the bytes actually are.
  let sniffed: 'dump' | 'xyz' | 'data' | 'profile' | null = null;
  let smallXyz: Uint8Array | undefined;
  try {
    const bytes = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    const head = new TextDecoder().decode(bytes);
    sniffed = detectFormatFromContent(head);
    if (sniffed === 'xyz' && bytes.length === file.size && isSmallSingleXyz(head)) smallXyz = bytes;
  } catch {
    // non-text / unreadable head — fall back to the extension below
  }
  if (smallXyz) {
    // Same parser and per-frame statistics as parse.worker. XYZ identity is
    // synthetic, so a single frame has no source-ID displacement to derive.
    const { frames, stats } = parseXyzBytes(smallXyz);
    return { trajectory: { frames, totalFrames: frames.length, ...summarizeFrames(frames, [{ stats: stats[0] }]) } };
  }
  const type = sniffed ?? detectFileType(file.name);

  if (type === 'xyz') return { trajectory: await parseXyzFile(file) };
  if (type === 'dump') return { trajectory: await parseDumpFile(file) };
  if (type === 'data') return { trajectory: await parseDataFile(file) };
  if (type === 'log') return { thermo: await parseLogFile(file) };
  if (type === 'profile') {
    const { parseChunkProfile } = await import('./chunkProfileParser');
    return { profiles: [parseChunkProfile(await file.text())] };
  }

  // Unknown: try each parser, but surface a clear, format-agnostic error rather
  // than letting the last attempt's misleading "No valid XYZ frames found" win.
  try { return { trajectory: await parseDumpFile(file) }; } catch { /* not a dump */ }
  try { return { thermo: await parseLogFile(file) }; } catch { /* not a log */ }
  try { return { trajectory: await parseXyzFile(file) }; } catch { /* not xyz */ }
  throw new Error(
    `Unrecognized molecular file format: ${file.name}. Supported: LAMMPS dump ` +
    `(.lammpstrj/.dump), XYZ / extended-XYZ (.xyz), LAMMPS data (.data), LAMMPS ` +
    `thermo logs, fix ave/chunk profiles, and .glimbin.`,
  );
}

/**
 * Two-Phase Loading — Phase 1: Parse rest frame
 * 
 * Sends the file to the worker, waits for the full parse,
 * but returns ONLY frame 0 immediately. The full frame array
 * is cached internally for Phase 2 streaming.
 */
let _cachedFullParse: { file: File; trajectory: Trajectory } | null = null;

export async function parseDumpFileRest(file: File): Promise<{
  restFrame: Frame;
  totalFrames: number;
  atomTypes: number[];
  globalBounds: { min: [number, number, number]; max: [number, number, number] };
}> {
  const trajectory = await parseDumpFile(file);
  // Cache for Phase 2
  _cachedFullParse = { file, trajectory };
  const restFrame = trajectory.frames[0];
  if (!restFrame) throw new Error('LAMMPS dump did not contain a resident first frame.');

  return {
    restFrame,
    totalFrames: trajectory.totalFrames,
    atomTypes: trajectory.atomTypes,
    globalBounds: trajectory.globalBounds as { min: [number, number, number]; max: [number, number, number] },
  };
}

/**
 * Two-Phase Loading — Phase 2: Stream remaining frames
 * 
 * Uses the cached full parse from Phase 1 to deliver remaining
 * frames in chunks via the onChunk callback. Each chunk is yielded
 * via microtask to avoid blocking the main thread.
 */
export async function streamDumpFrames(
  _restFrame: Frame,
  onChunk: (frames: Frame[], progress: number) => void,
): Promise<void> {
  if (!_cachedFullParse) {
    throw new Error('streamDumpFrames called before parseDumpFileRest');
  }

  const { trajectory } = _cachedFullParse;
  const allFrames = trajectory.frames.filter((frame): frame is Frame => frame !== undefined);
  const total = allFrames.length;

  if (total <= 1) {
    onChunk([], 1);
    return;
  }

  // Deliver remaining frames in chunks of ~10 to avoid blocking
  const CHUNK_SIZE = 10;
  for (let i = 1; i < total; i += CHUNK_SIZE) {
    const chunk = allFrames.slice(i, Math.min(i + CHUNK_SIZE, total));
    const progress = Math.min(i + CHUNK_SIZE, total) / total;
    onChunk(chunk, progress);
    // Yield to main thread between chunks
    await new Promise(r => setTimeout(r, 0));
  }

  // Release cache
  _cachedFullParse = null;
}
export {
  parseXyzBytes,
  parseXyzText,
  parseXyzProperties,
  xyzElementToType,
  XyzParseError,
  type XyzFrameStats,
  type XyzParseResult,
  type XyzParseOptions,
} from './xyzParser';
export {
  parseLammpsDataBytes,
  parseLammpsDataText,
  LammpsDataParseError,
  type LammpsDataParseResult,
  type LammpsDataFrameStats,
} from './lammpsDataParser';
