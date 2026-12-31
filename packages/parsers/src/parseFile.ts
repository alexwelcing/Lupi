import type { Trajectory, ThermoData } from '@atlas/core/types';
import { prepareParserWorker } from './parserWorker';
import { summarizeFrames } from './summarizeFrames';
import { parseXyzBytes } from './xyzParser';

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

const FORMAT_PROBE_BYTES = 4096;
const MAX_SYNC_XYZ_BYTES = 16 * 1024;
const MAX_SYNC_XYZ_ATOMS = 512;
const MAX_SYNC_LINE_CHARS = 512;

// Keep main-thread work bounded even for malformed files. Long, unbroken
// comment tokens are expensive for the extended-XYZ key/value scanner.
// Only the explicit four-column layout has a known bounded row width.
function isSmallSingleXyz(text: string): boolean {
  // One extra row is enough to disqualify a second frame.
  const rows = text.trimEnd().split('\n', MAX_SYNC_XYZ_ATOMS + 3);
  const count = Number(rows[0]);
  if (!(count > 0 && count <= MAX_SYNC_XYZ_ATOMS && count === rows.length - 2)) return false;
  if (rows.some(row => row.length > MAX_SYNC_LINE_CHARS)) return false;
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
    // Read a candidate once, but keep format detection on the original
    // 4096-byte window. A marker in a later row must not change the route.
    const limit = file.size > FORMAT_PROBE_BYTES && file.size <= MAX_SYNC_XYZ_BYTES
      ? file.size : FORMAT_PROBE_BYTES;
    const bytes = new Uint8Array(await file.slice(0, limit).arrayBuffer());
    const decoder = new TextDecoder();
    const head = decoder.decode(bytes.subarray(0, FORMAT_PROBE_BYTES));
    sniffed = detectFormatFromContent(head);
    if (sniffed === 'xyz' && bytes.length === file.size) {
      const text = bytes.length <= FORMAT_PROBE_BYTES ? head : decoder.decode(bytes);
      if (isSmallSingleXyz(text)) smallXyz = bytes;
    }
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

  if (type === 'profile') {
    const { parseChunkProfile } = await import('./chunkProfileParser');
    return { profiles: [parseChunkProfile(await file.text())] };
  }

  // Start the worker download in parallel with its dispatch module once
  // the format probe confirms the file needs it.
  prepareParserWorker();
  const { parseXyzFile, parseDumpFile, parseDataFile, parseLogFile } = await import('./workerParsers');
  if (type === 'xyz') return { trajectory: await parseXyzFile(file) };
  if (type === 'dump') return { trajectory: await parseDumpFile(file) };
  if (type === 'data') return { trajectory: await parseDataFile(file) };
  if (type === 'log') return { thermo: await parseLogFile(file) };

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
