import { useEffect, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber/webgpu';
import { Matrix4, type Camera } from 'three';
import type { Frame } from '@atlas/core';
import { nucleusForAtom } from '@atlas/core/subatomic';
import { LUPI_JOB, LUPI_PHASE, registerCaptureGuard, requestLupiFrames } from '@atlas/scene';
import { detailQueue, fieldSlice, OVERLAY_STYLES, RAMPS, RAMP_SIZE, type FieldLayer, type Slice } from './fieldSlice';
import { createFieldSurface } from './fieldSurface';
import { subscribeVolume, type VolumeSession } from './volumeSession';
import { useMediaQuery } from '../hooks/useMediaQuery';
import './fieldOverlay.css';

export type { FieldLayer };
export type FieldOverlayStatus =
  | { kind: 'error'; message: string }
  | { kind: 'paused' }
  | { kind: 'clipped' }
  | { kind: 'grid' | 'direct'; site: string; nucleus: NonNullable<ReturnType<typeof nucleusForAtom>>; count: number; step: number; sigma: number; periodic: boolean; charged: boolean };

interface OverlayProps {
  frame: Frame;
  layer: FieldLayer;
  selected?: number;
  onStatus: (status: FieldOverlayStatus | null) => void;
  suspended?: () => boolean;
}

function presenter(frame: Frame, job: VolumeSession, onStatus: OverlayProps['onStatus']) {
  const { grid, middle, totals } = job.info;
  const surface = createFieldSurface(grid);
  const queue = detailQueue((plane, id) => {
    void job.section(plane).then(section => queue.receive(id, section));
  },
    section => {
      surface.setDetail(section);
      requestLupiFrames();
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
    update(camera: Camera, props: OverlayProps) {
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
        queue.move(slice.plane.step <= .16 ? slice.plane : undefined);
      }
      layer = props.layer;
      surface.setLayer(layer);
      const kind = surface.refined ? 'direct' : 'grid';
      if (focusChanged || status?.kind !== kind) {
        const nucleus = nucleusForAtom(frame, index)!;
        notify({
          kind, site: nucleus.symbol + ' ' + (index+1), nucleus,
          count: grid.atomCount, step: surface.refined ? slice.plane.step : grid.step,
          sigma: grid.smoothingSigma, periodic: !!frame.periodic, charged: totals.charge !== 0,
        });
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
  useFrame(({ camera }) => current?.update(camera, props), { phase: LUPI_PHASE.overlays, id: LUPI_JOB.fieldOverlay });
  return current ? <primitive object={current.mesh} dispose={null} /> : null;
}

const fmt = (value: number) => Number(value.toPrecision(3));

// Read the actual palette, including the narrow contour highlights.
function gradient(layer: FieldLayer) {
  const bytes = new Uint8Array(RAMPS[layer].buffer);
  const stops: string[] = [];
  for (let i = 0; i < RAMP_SIZE; i += 8) {
    const k = 4*i;
    stops.push(`rgb(${bytes[k]} ${bytes[k+1]} ${bytes[k+2]})`);
  }
  return 'linear-gradient(to right, ' + stops.join(',') + ')';
}
const gradients = { density: gradient('density'), potential: gradient('potential') };

export function FieldLegend({ layer, status }: { layer: FieldLayer; status: FieldOverlayStatus | null }) {
  const shortScreen = useMediaQuery('(max-height: 500px) and (max-width: 900px)');
  if (!status) return <div role="status">Building the whole-frame field…</div>;
  if (status.kind === 'error') return <div role="alert">{status.message}</div>;
  if (status.kind === 'paused') return <div role="status">Field paused while atoms move.</div>;
  if (status.kind === 'clipped') return <div role="status">Slice outside the camera range. Select a visible atom.</div>;
  const style = OVERLAY_STYLES[layer];
  const { symbol, massNumber, protons, neutrons, isotopeSource } = status.nucleus;
  return (
    <details className="sub-live-key" open={!shortScreen} onToggle={event => {
      // A short landscape panel has room for the key or the model notes.
      const panel = event.currentTarget.parentElement;
      if (shortScreen && panel) panel.scrollTop = event.currentTarget.open ? panel.scrollHeight : 0;
    }}>
      <summary>
        <span className="sub-live-title">
          <strong>{layer === 'density' ? 'Electron density' : 'Electrostatic potential'}</strong>
          <span>log · {style.units}</span>
        </span>
        <span className="sub-live-ramp" style={{ background: gradients[layer] }} />
        <span className="sub-live-ticks">
          <span>0</span>
          {style.contours.map(tick => <span key={tick} style={{ left: style.fraction(tick)*100 + '%' }}>{tick}</span>)}
          <span>{style.limit}+</span>
        </span>
        <span className="sub-live-model">Neutral free atoms · {status.count.toLocaleString()} total</span>
      </summary>
      <div>Slice at <strong>{status.site}</strong> · Select an atom to move it.</div>
      <div>{symbol}-{massNumber}{isotopeSource !== 'explicit' && ' example'}
        {' · '}{protons} {protons === 1 ? 'proton' : 'protons'} · {neutrons} {neutrons === 1 ? 'neutron' : 'neutrons'}</div>
      <div>{status.kind === 'direct' ? 'Direct samples' : 'Smoothed grid'} · {fmt(status.step)} Å spacing
        {status.kind === 'grid' && ' · σ ' + fmt(status.sigma) + ' Å'}</div>
      <div>No charge transfer{status.charged && ' or net charge'}.{status.periodic && ' No periodic copies.'}</div>
    </details>
  );
}
