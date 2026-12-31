import { describe, expect, it } from 'vitest';
import { atomLevelOfDetail } from './atomLevelOfDetail';
import { MAX_INTERACTIVE_PICKING_ATOMS } from '../deviceCapabilities';

describe('viewer atom detail', () => {
  const paused = { fullyLoaded: true, playing: false, streaming: false };
  it.each([50_000, 1_000_000, 4_000_000, MAX_INTERACTIVE_PICKING_ATOMS])(
    'keeps every paused pickable site and skips the cluster job at %i atoms', count => {
      expect(atomLevelOfDetail({ ...paused, atomCount: count })).toEqual({
        buildClusters: false, cullPixelRadius: 0, clusteredPixelRadius: 0,
      });
    },
  );

  it('does not cull small-scale copper sites at a fitted 4M-atom camera', () => {
    // 100³ FCC cells, 3.61 Å lattice, 0.24× scale and 720 device pixels.
    const halfFov = 25 * Math.PI / 180;
    const halfDiagonal = 99.5 * 3.61 * Math.sqrt(3) / 2;
    const camera = (1.36 * halfDiagonal + 0.66) * 1.12 / Math.sin(halfFov);
    const radiusPx = (z: number) => 0.24 * 0.66 * 360 / (z * Math.tan(halfFov));
    expect(radiusPx(camera - halfDiagonal)).toBeLessThan(0.3);
    expect(radiusPx(camera + halfDiagonal)).toBeGreaterThan(
      atomLevelOfDetail({ ...paused, atomCount: 4_000_000 }).cullPixelRadius,
    );
  });

  it('retains the loading, playback and oversized-frame budgets', () => {
    const loaded = { ...paused, atomCount: 4_000_000 };
    const pending = { buildClusters: false, cullPixelRadius: 0.3, clusteredPixelRadius: 0.5 };
    const far = { ...pending, buildClusters: true };
    expect(atomLevelOfDetail({ ...loaded, fullyLoaded: false })).toEqual(pending);
    expect(atomLevelOfDetail({ ...loaded, playing: true })).toEqual(pending);
    expect(atomLevelOfDetail({ ...loaded, streaming: true })).toEqual(far);
    expect(atomLevelOfDetail({ ...paused, atomCount: MAX_INTERACTIVE_PICKING_ATOMS + 1 })).toEqual(far);
    expect(atomLevelOfDetail({ ...paused, atomCount: 1000, playing: true }).cullPixelRadius).toBe(0);
  });
});
