import { MAX_INTERACTIVE_PICKING_ATOMS } from '../deviceCapabilities';

/** Density occlusion starts here. Pixel culling depends on the frame state. */
export const LARGE_SCENE_ATOM_THRESHOLD = 50_000;

/**
 * The cluster material is transparent until three scene diagonals away.
 * A small projected sphere can fall below the pixel threshold much sooner,
 * even at the initial camera fit. Keep every pickable site in the draw and
 * skip the competing cluster layer entirely while that frame is at rest.
 */
export function atomLevelOfDetail({
  atomCount, fullyLoaded, playing, streaming,
}: {
  atomCount: number;
  fullyLoaded: boolean;
  playing: boolean;
  streaming: boolean;
}) {
  const interactive = atomCount <= MAX_INTERACTIVE_PICKING_ATOMS && fullyLoaded && !playing && !streaming;
  if (atomCount < LARGE_SCENE_ATOM_THRESHOLD || interactive) {
    return { buildClusters: false, cullPixelRadius: 0, clusteredPixelRadius: 0 };
  }
  // Preserve the existing subpixel thresholds (device pixels) for playback,
  // partial frames and scenes above the picking budget.
  return { buildClusters: fullyLoaded && !playing, cullPixelRadius: 0.3, clusteredPixelRadius: 0.5 };
}
