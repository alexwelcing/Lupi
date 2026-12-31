/**
 * <FrameDemandDriver /> — Quiet Idle for the viewer canvas.
 *
 * The viewer canvas runs fiber's `demand` frameloop (`?frameloop=always`
 * restores continuous rendering). This component, mounted inside it:
 *
 * - runs the frame-demand driver in `finish` (LUPI_JOB.frameDemand): counts
 *   the drawn frame and invalidates the root while frames are owed, a settle
 *   window is open or a keeper is active (see `@atlas/scene` frameDemand);
 * - requests frames on scene-related app-store writes (camera, look, selection, hover,
 *   bonds, MCP, export requests…): fiber invalidates on its own only for
 *   React prop changes on three objects and for its root store;
 * - keeps the loop awake during trajectory playback (its rAF loop lives
 *   outside the canvas) and the flythrough preview;
 * - redraws on visibility, resize and device-pixel-ratio changes. The rig
 *   wakes the canvas for gestures. Presses and scrolling in the surrounding
 *   UI wake it only through what they change (a store write, an inset…);
 * - asks for frames on mount (entering demand grants none);
 * - installs `window.__lupiPlay` with the `frames` dev hook
 *   (`__lupiPlay.state().frames` and `.frameDemand`).
 */
import { useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber/webgpu';
import {
  LUPI_JOB,
  driveLupiFrameDemand,
  keepLupiAwake,
  lupiFrameStats,
  requestLupiFrames,
  stopLupiFrameDemand,
} from '@atlas/scene';
import { useStore, type AppState } from '../store';
import { installPlayDevHooks, registerPlayDevHook } from '../play/devHooks';
import { getCameraRig } from '../camera/rigApi';
import { motionMeter } from './FrameMeter';

export type ViewerFrameloop = 'always' | 'demand';

/**
 * The viewer's frameloop: `demand` (Quiet Idle), or `always` when the page
 * URL carries `?frameloop=always` (also inside a hash route such as
 * `#/mcp?frameloop=always`). Read once per mount.
 */
export function viewerFrameloop(
  search: string = typeof location === 'undefined' ? '' : location.search,
  hash: string = typeof location === 'undefined' ? '' : location.hash,
): ViewerFrameloop {
  const hashQuery = hash.includes('?') ? hash.slice(hash.indexOf('?')) : '';
  const asked = new URLSearchParams(search).get('frameloop') ?? new URLSearchParams(hashQuery).get('frameloop');
  return asked === 'always' ? 'always' : 'demand';
}

// These report work already done. The bond layer requests its own frames
// when it writes geometry; a count or warning doesn't change that geometry.
const HUD_ONLY = new Set<keyof AppState>([
  'prefetchRevision', 'streamingTelemetry', 'loadProgress', 'rendererWarning',
  'bondSource', 'lastBondCount', 'lastBondDetail', 'gpuBondsStatus',
]);

/** The rig and glow driver keep their own glides and fades awake. Only
 * other scene changes need the full post-commit settling window. */
export function storeFrameDemand(state: AppState, previous: AppState): 'none' | 'once' | 'scene' {
  if (state.frame !== previous.frame || state.file !== previous.file) return 'scene';
  let changed = false;
  for (const name in state) {
    const key = name as keyof AppState;
    if (Object.is(state[key], previous[key]) || HUD_ONLY.has(key)) continue;
    if (key !== 'cameraPosition' && key !== 'cameraTarget' && key !== 'cameraPreset' && key !== 'hoveredAtom') return 'scene';
    changed = true;
  }
  return changed ? 'once' : 'none';
}

export function FrameDemandDriver(): null {
  const get = useThree((state) => state.get);

  useFrame(
    (state) => {
      if (driveLupiFrameDemand()) state.invalidate();
      if (motionMeter && !document.hidden) {
        motionMeter.sample(performance.now(), state.camera.matrixWorld, getCameraRig()?.isBusy?.() ?? false);
      }
    },
    { phase: 'finish', id: LUPI_JOB.frameDemand },
  );

  useEffect(() => {
    const wake = () => requestLupiFrames();
    const onVisibility = () => {
      motionMeter?.pause();
      if (document.visibilityState === 'visible') wake();
    };
    let dprQuery: MediaQueryList | null = null;
    const onDprChange = () => {
      wake();
      watchDpr();
    };
    // A resolution query matches only the current ratio: re-arm on each change.
    const watchDpr = () => {
      dprQuery?.removeEventListener('change', onDprChange);
      dprQuery = typeof window.matchMedia === 'function'
        ? window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
        : null;
      dprQuery?.addEventListener('change', onDprChange);
    };
    watchDpr();
    window.addEventListener('resize', wake);
    document.addEventListener('visibilitychange', onVisibility);

    const offs = [
      // `__lupiPlay` (ref-counted with PlayLayer), so `frames` reads before a molecule opens.
      installPlayDevHooks(),
      useStore.subscribe((state, previous) => {
        const demand = storeFrameDemand(state, previous);
        if (demand === 'once') get().invalidate();
        else if (demand === 'scene') wake();
      }),
      keepLupiAwake('playback', () => useStore.getState().playing),
      keepLupiAwake('flythrough', () => useStore.getState().flythroughPreview),
      registerPlayDevHook('frames', () => ({ ...lupiFrameStats(), frameloop: get().frameloop })),
    ];
    // Entering demand grants no frame: draw the first ones now.
    requestLupiFrames(3);
    return () => {
      for (const off of offs) off();
      window.removeEventListener('resize', wake);
      document.removeEventListener('visibilitychange', onVisibility);
      dprQuery?.removeEventListener('change', onDprChange);
      motionMeter?.pause();
      stopLupiFrameDemand();
    };
  }, [get]);

  return null;
}
