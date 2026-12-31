import type { Frame } from '@atlas/core/types';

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
