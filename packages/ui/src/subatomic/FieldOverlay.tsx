import { useEffect, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber/webgpu';
import { Matrix4, type Camera } from 'three';
import type { Frame } from '@atlas/core';
import { LUPI_JOB, LUPI_PHASE, registerCaptureGuard, requestLupiFrames } from '@atlas/scene';
import { canRefine, detailQueue, fieldSlice, type FieldLayer, type Slice } from './fieldSlice';
import type { FieldOverlayStatus } from './fieldPanel';
import { createFieldSurface } from './fieldSurface';
import { fieldStatus, subscribeVolume, type VolumeSession } from './volumeSession';

export type { FieldLayer, FieldOverlayStatus };

interface OverlayProps {
  frame: Frame;
  layer: FieldLayer;
  selected?: number;
  onStatus: (status: FieldOverlayStatus | null) => void;
  suspended?: () => boolean;
}

function presenter(frame: Frame, job: VolumeSession, onStatus: OverlayProps['onStatus']) {
  const { grid, middle } = job.info;
  const surface = createFieldSurface(grid);
  const queue = detailQueue((plane, id) => {
    void job.section(plane).then(section => queue.receive(id, section));
  },
    section => {
      if (!section) return;
      surface.setDetail(section);
      // The mesh is mounted and the texture is ready for the next draw.
      requestLupiFrames(1, 0);
    });
  const world = new Matrix4(), projection = new Matrix4();
  let slice: Slice | null = null;
  let layer: FieldLayer = 'density';
  let index = -1;
  let status: FieldOverlayStatus | null = null;
  function notify(next: FieldOverlayStatus) {
    status = next;
    onStatus(next);
  }
  return {
    frame, mesh: surface.mesh,
    dispose() {
      queue.move();
      surface.dispose();
    },
    drawMotion(event: Event) {
      if (slice) surface.drawMotion((event as CustomEvent<{ ctx: CanvasRenderingContext2D }>).detail.ctx, layer, slice);
    },
    update(camera: Camera, props: OverlayProps, preview: boolean) {
      const selected = props.selected ?? -1;
      const next = Number.isInteger(selected) && selected >= 0 && selected < frame.natoms ? selected : middle;
      const paused = props.suspended?.();
      if (paused) {
        if (slice) queue.move();
        slice = null;
        surface.mesh.visible = false;
        if (status?.kind !== 'paused') notify({ kind: 'paused' });
        return;
      }
      camera.updateMatrixWorld();
      const focusChanged = next !== index;
      if (!slice || focusChanged || !world.equals(camera.matrixWorld) || !projection.equals(camera.projectionMatrix)) {
        index = next;
        world.copy(camera.matrixWorld);
        projection.copy(camera.projectionMatrix);
        const p = frame.positions, i = index*3;
        slice = fieldSlice(camera, [p[i], p[i+1], p[i+2]], surface.pixels);
        surface.mesh.visible = !!slice;
        if (!slice) {
          queue.move();
          if (status?.kind !== 'clipped') notify({ kind: 'clipped' });
          return;
        }
        surface.setPlane(slice);
        // Stay on the anti-aliased volume when individual atomic peaks
        // would be under-sampled or the worker declines excessive work.
        queue.move(canRefine(slice.plane) ? slice.plane : undefined);
      }
      layer = props.layer;
      surface.setLayer(layer);
      // The motion canvas draws the grid even if the direct texture is
      // already ready. Report its spacing until the full draw takes over.
      const direct = surface.refined && !preview;
      const kind = direct ? 'direct' : 'grid';
      if (focusChanged || status?.kind !== kind) {
        notify(fieldStatus(frame, job.info, index, direct ? slice.plane : undefined));
      }
    },
  };
}

/** One worker and one GPU volume per enabled frame. Reuse both on selection,
 * palette changes and navigation. No control, camera or animation loop here. */
export function FieldOverlay(props: OverlayProps) {
  const { frame, onStatus } = props;
  const canvas = useThree(s => s.renderer.domElement);
  const [ready, setReady] = useState<ReturnType<typeof presenter>>();
  useEffect(() => {
    let view: ReturnType<typeof presenter> | undefined;
    function dispose() {
      if (!view) return;
      canvas.removeEventListener('lupi:motion-overlay', view.drawMotion);
      view.dispose();
      view = undefined;
    }
    onStatus(null);
    setReady(undefined);
    const unsubscribe = subscribeVolume(frame, result => {
      if (typeof result === 'string') {
        dispose();
        setReady(undefined);
        onStatus({ kind: 'error', message: result });
        return;
      }
      try {
        view = presenter(frame, result, onStatus);
        canvas.addEventListener('lupi:motion-overlay', view.drawMotion);
        setReady(view);
        requestLupiFrames();
      } catch {
        dispose();
        // A cached grid can notify synchronously, before subscribeVolume returns.
        queueMicrotask(() => unsubscribe());
        onStatus({ kind: 'error', message: 'The field could not be displayed on this device.' });
      }
    });
    return () => { unsubscribe(); dispose(); };
  }, [frame, canvas, onStatus]);

  useEffect(() => { requestLupiFrames(); }, [props.layer, props.selected]);
  const current = ready?.frame === frame ? ready : undefined;
  // This interactive layer is absent from the saved-view format. Keep
  // thumbnails consistent with reopening the saved camera.
  useEffect(() => {
    if (!current) return;
    return registerCaptureGuard({ begin() {
      const visible = current.mesh.visible;
      current.mesh.visible = false;
      return () => { current.mesh.visible = visible; };
    } });
  }, [current]);
  useFrame(({ camera, internal }) => {
    const render = internal.renderOverride;
    current?.update(camera, props, !!render && 'lupiNavigation' in render);
  }, { phase: LUPI_PHASE.overlays, id: LUPI_JOB.fieldOverlay });
  return current ? <primitive object={current.mesh} dispose={null} /> : null;
}
