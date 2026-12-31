/// <reference path="./vite-env.d.ts" />
import { useLayoutEffect, useMemo, useRef } from 'react';
import { setRenderOverride, useFrame, useStore, useThree } from '@react-three/fiber/webgpu';
import { Matrix4, Vector3 } from 'three';
import type { AtomsOptimizedProps } from './AtomsOptimized';
import type { PickBonds } from './atomPick';
import { navigationMolecule } from './navigationMolecule';
import { sphereSources, sphereStyles } from './sphereRaster';
import { registerCaptureGuard, registerRecordingGuard } from './captureGuards';
import { LUPI_JOB, LUPI_PHASE } from './framePhases';
import { requestLupiFrames } from './frameDemand';
import { drawNavigation, navigationBuffer, navigationLevels, type NavigationCells } from './navigationCells';
import NavigationWorker from './navigation.worker.ts?worker';

interface NavigationProps extends AtomsOptimizedProps {
  background: string;
  active: () => boolean;
  selected: readonly number[];
  /** Omitted for grouped navigation. Null means individual atoms without sticks. */
  bonds?: PickBonds | null;
}

function makeSurface(width: number, height: number, individualAtoms: number) {
  // Budget actual pixels, independent of the panel's device-pixel ratio.
  const scale = Math.min(1, Math.sqrt((individualAtoms ? 220000 : 93000) / Math.max(width*height, 1)));
  const canvas = document.createElement('canvas');
  canvas.dataset.lupiMotion = '';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;inset:0;pointer-events:none;width:100%;height:100%;contain:strict;will-change:transform;';
  const label = individualAtoms ? null : document.createElement('span');
  if (label) {
    label.textContent = 'Grouped atoms';
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText = 'position:absolute;bottom:12%;right:8%;font:11px system-ui;color:#dfebdf;pointer-events:none;background:#11201dcc;border-radius:5px;padding:3px 7px;';
  }
  canvas.width = Math.max(1, Math.round(width*scale));
  canvas.height = Math.max(1, Math.round(height*scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const image = ctx.createImageData(canvas.width, canvas.height);
  const buffer = individualAtoms ? null : navigationBuffer(canvas.width, canvas.height, image.data);
  const molecule = individualAtoms ? navigationMolecule(image, individualAtoms) : null;
  let wake: number | undefined;
  return {
    canvas, ctx, buffer, molecule, image, label, point: new Vector3(),
    wakeAtRest(delay: number, invalidate: () => void) {
      if (wake === undefined) {
        wake = window.setTimeout(() => {
          wake = undefined;
          invalidate();
        }, Math.ceil(delay));
      }
    },
    hide() {
      window.clearTimeout(wake);
      wake = undefined;
      canvas.remove();
      label?.remove();
    },
    lastView: new Matrix4(), lastProjection: new Matrix4(),
    initialized: false, until: 0, wheelUntil: 0, stationary: 0,
    locked: 0, level: 0, fastFrames: 0, drawing: false,
  };
}

/**
 * A second surface, never a second camera. After the rig integrates input
 * and before uniform uploads, select a single render for this root. Fiber
 * still runs its canonical, overlay and finish jobs. A capture, recording,
 * or unsupported view takes the ordinary path.
 */
export function NavigationLayer({
  frame, active, background, selected, bonds, scale, hiddenAtomTypes, atomTypeScales,
  colorMode, uniformColor, elementColorOverrides, atomColorSource, colormap,
}: NavigationProps) {
  const store = useStore();
  const width = useThree(s => s.size.width);
  const height = useThree(s => s.size.height);
  const source = useMemo(() => sphereSources(frame), [frame]);
  const styles = useMemo(() => sphereStyles(source.table, {
    scale, hiddenAtomTypes, atomTypeScales, colorMode, uniformColor, elementColorOverrides, atomColorSource, colormap,
  }), [source, scale, hiddenAtomTypes, atomTypeScales, colorMode, uniformColor, elementColorOverrides, atomColorSource, colormap]);
  const individualAtoms = bonds === undefined ? 0 : frame.natoms;
  const prepared = useMemo(() => ({
    positions: frame.positions, slots: source.slots, styles, levels: null as NavigationCells[] | null,
  }), [frame, source, styles]);
  const previousSource = useRef<typeof source | null>(null);
  useLayoutEffect(() => {
    if (individualAtoms || typeof Worker === 'undefined') return;
    let worker: Worker | undefined;
    // Start alongside the first full render. If a gesture beats these
    // cells each camera change can otherwise queue another full draw.
    // Coalesce slider edits to the same source before copying it again.
    function start() {
      try {
        worker = new NavigationWorker();
        worker.onmessage = ({ data }: MessageEvent<NavigationCells[]>) => {
          prepared.levels = data;
          worker?.terminate();
        };
        worker.onerror = () => worker?.terminate();
        const positions = frame.positions.slice(0, frame.natoms*3);
        const slots = prepared.slots.slice();
        worker.postMessage({ positions, slots, styles: prepared.styles }, [positions.buffer, slots.buffer]);
      } catch {
        worker?.terminate();
      }
    }
    const sameSource = previousSource.current === source;
    previousSource.current = source;
    const timer = sameSource ? setTimeout(start, 80) : undefined;
    if (!sameSource) start();
    return () => {
      clearTimeout(timer);
      worker?.terminate();
      prepared.levels = null;
    };
  }, [prepared, frame, individualAtoms, source]);

  const surface = useMemo(() => makeSurface(width, height, individualAtoms), [width, height, individualAtoms]);
  useLayoutEffect(() => {
    if (!surface) return;
    const lock = () => { surface.locked++; return () => { surface.locked--; }; };
    // Wheel notches can be farther apart than a pointer stream. Avoid
    // queuing a costly full draw between them when delivery is jittery.
    const canvas = store.getState().gl.domElement;
    const wheel = () => {
      surface.wheelUntil = performance.now() + 360;
      surface.until = surface.wheelUntil;
    };
    canvas.addEventListener('wheel', wheel, { passive: true });
    const release = registerCaptureGuard({
      prepare() {
        surface.until = surface.wheelUntil = 0;
        if (surface.canvas.isConnected) store.getState().invalidate();
      },
      begin: lock,
    });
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
    // Never swallow a scene update behind a stationary press. Only take
    // over after actual motion, and keep the final full render scheduled.
    if (!changed && !surface.canvas.isConnected) return;
    const busy = active();
    if (busy && changed) {
      surface.until = Math.max(surface.until, now + 210);
      surface.stationary = 0;
    } else {
      surface.stationary++;
    }
    // A stalled browser can resume animation frames before delivering its
    // queued pointer events. A single long frame is not evidence of rest.
    const settled = now >= surface.until && (!busy || surface.stationary >= 5);
    if (surface.locked || settled) return;
    if (!surface.molecule && !prepared.levels) {
      if (!changed) return;
      // A dense full render can starve the worker's reply while input
      // keeps arriving. Build the same coarse cells once from the live
      // arrays, without copying or sampling. The worker adds detail later.
      prepared.levels = navigationLevels(prepared, true);
    }
    if (!surface.canvas.isConnected) surface.level = surface.fastFrames >= 12 ? 1 : 0;
    // A style change can replace both grids during a fine-level gesture.
    // Stay on the available level until the next gesture.
    if (!prepared.levels?.[surface.level]) surface.level = 0;
    const cells = prepared.levels?.[surface.level];
    const previous = internal.renderOverride ?? null;
    surface.drawing = true;
    const paint = () => {
      setRenderOverride(store, previous);
      if (!changed) return;
      const { canvas, ctx, buffer, image } = surface;
      const start = performance.now();
      let represented: number;
      if (surface.molecule && bonds !== undefined) {
        represented = surface.molecule.draw(frame.positions, source.slots, styles, bonds, view, projection, camera.near, camera.far);
        surface.molecule.upload(ctx);
      } else if (buffer && cells) {
        drawNavigation(buffer, cells, view, projection, camera.near, camera.far);
        ctx.putImageData(image, 0, 0);
        represented = cells.represented;
      } else return;
      root.dispatchEvent(new CustomEvent('lupi:motion-overlay', { detail: { ctx } }));
      // Preserve the exact position of the picked nucleus even inside a cell.
      for (const i of selected) {
        const point = surface.point.fromArray(frame.positions, 3*i).applyMatrix4(view);
        if (-point.z < camera.near || -point.z > camera.far) continue;
        const depth = projection.elements[15] === 0 ? -point.z : 1;
        const radius = surface.molecule
          ? Math.max(4, 1.26 * styles[source.slots[i]].radius * projection.elements[5] * canvas.height / (2*depth))
          : 4;
        const { x: u, y: v } = point.applyMatrix4(projection);
        ctx.strokeStyle = '#d5ef9c';
        ctx.beginPath();
        ctx.arc((1+u)*canvas.width/2, (1-v)*canvas.height/2, radius, 0, Math.PI*2);
        ctx.stroke();
      }
      if (!canvas.isConnected) {
        canvas.style.background = background;
        root.after(canvas);
        if (surface.label) canvas.after(surface.label);
      }
      const elapsed = performance.now() - start;
      // Raise detail only between gestures, back off immediately on a
      // slow draw. The camera and display geometry remain independent.
      if (elapsed > 11) { surface.level = 0; surface.fastFrames = 0; }
      else if (elapsed < 3) surface.fastFrames++;
      window.dispatchEvent(new CustomEvent('lupi:motion-paint', { detail: {
        atomCount: frame.natoms, representedCount: represented, primitives: cells?.counts.length ?? represented, drawMs: elapsed,
      } }));
    };
    // The regular TSL pipeline also installs an override. Let field overlays
    // distinguish this grid preview from a full render before either runs.
    paint.lupiNavigation = true;
    setRenderOverride(store, paint);
    // Preserve the stationary-frame guard during a held drag. Between
    // wheel ticks the rig wakes itself to commit the pose and new input
    // invalidates independently, so sleep until the full draw is due.
    if (busy && now >= surface.wheelUntil && surface.stationary < 5) requestLupiFrames(2, 0);
    else surface.wakeAtRest(surface.until - now, store.getState().invalidate);
  }, { phase: LUPI_PHASE.canonical, id: LUPI_JOB.navigation });

  useFrame(() => {
    if (!surface) return;
    if (!surface.drawing && surface.canvas.isConnected) surface.hide();
    surface.drawing = false;
  }, { phase: LUPI_PHASE.capture, id: LUPI_JOB.navigationRestore });
  return null;
}
