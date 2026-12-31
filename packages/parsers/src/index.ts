import type { Frame, Trajectory } from '@atlas/core/types';
import { parseDumpStream, parseDumpStreamFromBytes, readableStreamToAsyncIterable } from './dumpStreamParser';
import { parseDumpFile } from './workerParsers';

export { detectFileType, detectFormatFromContent, parseFile } from './parseFile';
export { summarizeFrames, type WorkerFrameStats } from './summarizeFrames';
export {
  addSourceIdDisplacement,
  hydrateWorkerFrame,
  parseDataFile,
  parseDumpFile,
  parseLogFile,
  parseXyzFile,
} from './workerParsers';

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
