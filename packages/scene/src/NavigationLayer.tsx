/// <reference path="./vite-env.d.ts" />
import { useEffect, useLayoutEffect, useMemo } from 'react';
import { setRenderOverride, useFrame, useStore, useThree } from '@react-three/fiber/webgpu';
import { Matrix4, Vector3 } from 'three';
import type { AtomsOptimizedProps } from './AtomsOptimized';
import { sphereSources, sphereStyles } from './sphereRaster';
import { registerCaptureGuard, registerRecordingGuard } from './captureGuards';
import { LUPI_JOB, LUPI_PHASE } from './framePhases';
import { requestLupiFrames } from './frameDemand';
import { drawNavigation, navigationBuffer, type NavigationCells } from './navigationCells';
import NavigationWorker from './navigation.worker.ts?worker';

interface NavigationProps extends AtomsOptimizedProps {
  background: string;
  active: () => boolean;
  selected: readonly number[];
}

function makeSurface(width: number, height: number) {
  // Budget actual pixels, independent of the panel's device-pixel ratio.
  const scale = Math.min(1, Math.sqrt(93000 / Math.max(width*height, 1)));
  const canvas = document.createElement('canvas');
  canvas.dataset.lupiMotion = '';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;inset:0;pointer-events:none;width:100%;height:100%;contain:strict;will-change:transform;';
  const label = document.createElement('span');
  label.textContent = 'Grouped atoms';
  label.setAttribute('aria-hidden', 'true');
  label.style.cssText = 'position:absolute;bottom:12%;right:8%;font:11px system-ui;color:#dfebdf;pointer-events:none;background:#11201dcc;border-radius:5px;padding:3px 7px;';
  canvas.width = Math.max(1, Math.round(width*scale));
  canvas.height = Math.max(1, Math.round(height*scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const buffer = navigationBuffer(canvas.width, canvas.height);
  const image = ctx.createImageData(canvas.width, canvas.height);
  buffer.rgba = image.data;
  return {
    canvas, ctx, buffer, image, label, point: new Vector3(),
    hide() { canvas.remove(); label.remove(); },
    lastView: new Matrix4(), lastProjection: new Matrix4(),
    initialized: false, until: 0, busy: false, stationary: 0,
    locked: 0, level: 0, fastFrames: 0, drawing: false,
  };
}

/**
 * A second surface, never a second camera. After the rig integrates input
 * and before uniform uploads, select a single render for this root. Fiber
 * still runs its canonical, overlay and finish jobs. A capture, recording,
 * unsupported view or unavailable worker takes the ordinary path.
 */
export function NavigationLayer({
  frame, active, background, selected, scale, hiddenAtomTypes, atomTypeScales,
  colorMode, uniformColor, elementColorOverrides, atomColorSource, colormap,
}: NavigationProps) {
  const store = useStore();
  const width = useThree(s => s.size.width);
  const height = useThree(s => s.size.height);
  const source = useMemo(() => sphereSources(frame), [frame]);
  const styles = useMemo(() => sphereStyles(source.table, {
    scale, hiddenAtomTypes, atomTypeScales, colorMode, uniformColor, elementColorOverrides, atomColorSource, colormap,
  }), [source, scale, hiddenAtomTypes, atomTypeScales, colorMode, uniformColor, elementColorOverrides, atomColorSource, colormap]);
  const prepared = useMemo(() => ({ source, styles, levels: null as NavigationCells[] | null }), [source, styles]);
  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    let worker: Worker | undefined;
    // A color or size slider can emit every input tick. Coalesce changes
    // before copying a potentially multi-million-site source.
    const timer = setTimeout(() => {
      try {
        worker = new NavigationWorker();
        worker.onmessage = ({ data }: MessageEvent<NavigationCells[]>) => {
          prepared.levels = data;
          worker?.terminate();
        };
        worker.onerror = () => worker?.terminate();
        const positions = frame.positions.slice(0, frame.natoms*3);
        const slots = prepared.source.slots.slice();
        worker.postMessage({ positions, slots, styles: prepared.styles }, [positions.buffer, slots.buffer]);
      } catch {
        worker?.terminate();
      }
    }, 80);
    return () => {
      clearTimeout(timer);
      worker?.terminate();
      prepared.levels = null;
    };
  }, [prepared, frame]);

  const surface = useMemo(() => makeSurface(width, height), [width, height]);
  useLayoutEffect(() => {
    if (!surface) return;
    const lock = () => { surface.locked++; return () => { surface.locked--; }; };
    // Wheel notches can be farther apart than a pointer stream. Avoid
    // queuing a costly full draw between them when delivery is jittery.
    const canvas = store.getState().gl.domElement;
    const wheel = () => { surface.until = performance.now() + 360; };
    canvas.addEventListener('wheel', wheel, { passive: true });
    const release = registerCaptureGuard({ prepare: () => { surface.until = 0; }, begin: lock });
    const stop = registerRecordingGuard(lock);
    return () => {
      canvas.removeEventListener('wheel', wheel);
      release();
      stop();
      surface.hide();
    };
  }, [surface, store]);

  useFrame(({ gl, camera, internal }) => {
    if (!surface) return;
    const root = gl.domElement;
    if (!(root instanceof HTMLCanvasElement) || !root.parentElement) return;
    camera.updateMatrixWorld();
    const view = camera.matrixWorldInverse, projection = camera.projectionMatrix;
    const changed = surface.initialized && (!surface.lastView.equals(view) || !surface.lastProjection.equals(projection));
    surface.initialized = true;
    surface.lastView.copy(view);
    surface.lastProjection.copy(projection);
    const now = performance.now();
    // A down event wakes the root before the first drag delta. Keep the
    // current image for that short interval. A stationary finger must not
    // hide selections, field changes or a finished refinement indefinitely.
    const busy = active();
    if (busy && (changed || !surface.busy)) {
      surface.until = Math.max(surface.until, now + (changed ? 210 : 500));
      surface.stationary = 0;
    } else {
      surface.stationary++;
    }
    surface.busy = busy;
    // A stalled browser can resume animation frames before delivering its
    // queued pointer events. A single long frame is not evidence of rest.
    const settled = now >= surface.until && (!busy || surface.stationary >= 5);
    if (!prepared.levels || surface.locked || settled) return;
    // Keep the old presentation on a press. No visual jump before a drag.
    if (!surface.canvas.isConnected) surface.level = surface.fastFrames >= 12 ? 1 : 0;
    const cells = prepared.levels[surface.level];
    const previous = internal.renderOverride ?? null;
    surface.drawing = true;
    const paint = () => {
      setRenderOverride(store, previous);
      if (!changed) return;
      const { canvas, ctx, buffer, image } = surface;
      const start = performance.now();
      drawNavigation(buffer, cells, view, projection, camera.near, camera.far);
      ctx.putImageData(image, 0, 0);
      root.dispatchEvent(new CustomEvent('lupi:motion-overlay', { detail: { ctx } }));
      // Preserve the exact position of the picked nucleus even inside a cell.
      for (const i of selected) {
        const point = surface.point.fromArray(frame.positions, 3*i).applyMatrix4(view);
        if (-point.z < camera.near || -point.z > camera.far) continue;
        const { x: u, y: v } = point.applyMatrix4(projection);
        ctx.strokeStyle = '#d5ef9c';
        ctx.beginPath();
        ctx.arc((1+u)*canvas.width/2, (1-v)*canvas.height/2, 4, 0, Math.PI*2);
        ctx.stroke();
      }
      if (!canvas.isConnected) {
        canvas.style.background = background;
        root.after(canvas, surface.label);
      }
      const elapsed = performance.now() - start;
      // Raise detail only between gestures, back off immediately on a
      // slow draw. The camera and display geometry remain independent.
      if (elapsed > 11) { surface.level = 0; surface.fastFrames = 0; }
      else if (elapsed < 3) surface.fastFrames++;
      window.dispatchEvent(new CustomEvent('lupi:motion-paint', { detail: {
        atomCount: frame.natoms, representedCount: cells.represented, primitives: cells.counts.length, drawMs: elapsed,
      } }));
    };
    setRenderOverride(store, paint);
    // Quiet Idle must run a full frame at rest, even after one wheel tick.
    if (changed || surface.canvas.isConnected) requestLupiFrames(2, 0);
  }, { phase: LUPI_PHASE.canonical, id: LUPI_JOB.navigation });

  useFrame(() => {
    if (!surface) return;
    if (!surface.drawing && surface.canvas.isConnected) surface.hide();
    surface.drawing = false;
  }, { phase: LUPI_PHASE.capture, id: LUPI_JOB.navigationRestore });
  return null;
}
