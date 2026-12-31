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
 * - requests frames on any pointerdown (window capture phase, before any
 *   handler; the gesture arbiter also wakes on canvas wheel), when the tab
 *   becomes visible again, and on a resize or a device-pixel-ratio change, so
 *   the first touch renders at once. Keys and panel scrolling wake the loop
 *   only through what they change (a store write, a rig glide);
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

/** A cache counter alone is a DOM update. A mixed write must still draw. */
export function isBufferProgressOnly(state: AppState, previous: AppState): boolean {
  if (state.prefetchRevision === previous.prefetchRevision
    && state.streamingTelemetry === previous.streamingTelemetry) return false;
  return (Object.keys(state) as (keyof AppState)[]).every(key =>
    key === 'prefetchRevision' || key === 'streamingTelemetry' || Object.is(state[key], previous[key]),
  );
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
    const capture = { capture: true, passive: true } as const;
    window.addEventListener('pointerdown', wake, capture);
    window.addEventListener('resize', wake);
    document.addEventListener('visibilitychange', onVisibility);

    const offs = [
      // `__lupiPlay` (ref-counted with PlayLayer), so `frames` reads before a molecule opens.
      installPlayDevHooks(),
      useStore.subscribe((state, previous) => {
        if (!isBufferProgressOnly(state, previous)) wake();
      }),
      keepLupiAwake('playback', () => useStore.getState().playing),
      keepLupiAwake('flythrough', () => useStore.getState().flythroughPreview),
      registerPlayDevHook('frames', () => ({ ...lupiFrameStats(), frameloop: get().frameloop })),
    ];
    // Entering demand grants no frame: draw the first ones now.
    requestLupiFrames(3);
    return () => {
      for (const off of offs) off();
      window.removeEventListener('pointerdown', wake, capture);
      window.removeEventListener('resize', wake);
      document.removeEventListener('visibilitychange', onVisibility);
      dprQuery?.removeEventListener('change', onDprChange);
      motionMeter?.pause();
      stopLupiFrameDemand();
    };
  }, [get]);

  return null;
}
