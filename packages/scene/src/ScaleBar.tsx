import { useImperativeHandle, useState, type Ref, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber/webgpu';
import type { Camera, Vector3 } from 'three';
import { hasAngstromDistances } from '@atlas/core';
import type { Frame } from '@atlas/core/types';
import { LUPI_JOB } from './framePhases';

type Target = Pick<Vector3, 'x' | 'y' | 'z'>;
type Reading = { length: number; pixels: number };
export type ScaleBarHandle = (reading: Reading | null) => void;

interface ScaleBarProps {
  frame: Frame;
  ref: Ref<ScaleBarHandle>;
  visible?: boolean;
  position?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
  color?: string;
}

export function formatScaleBarLabel(length: number, angstrom: boolean): string {
  if (!angstrom) return `${length} source units`;
  return length >= 1000 ? `${(length / 10).toFixed(1)} nm` : `${length} \u00c5`;
}

/** One screen-parallel length at the camera target's depth. Use the live
 * projection, including FOV, zoom and view offsets, in CSS pixels. */
export function scaleAtTarget(camera: Camera, target: Target, width: number, height: number): Reading | null {
  const view = camera.matrixWorldInverse.elements;
  const projection = camera.projectionMatrix.elements;
  const viewZ = view[2]*target.x + view[6]*target.y + view[10]*target.z + view[14];
  // Clip w is −viewZ in perspective and 1 for an orthographic camera.
  const clipW = projection[11]*viewZ + projection[15];
  const unitsPerPixel = 2 * clipW / (height * Math.abs(projection[5]));
  const goal = Math.min(width * 0.24, 160) * unitsPerPixel;
  if (!(goal > 0) || !Number.isFinite(goal)) return null;
  const decade = 10 ** Math.floor(Math.log10(goal));
  const length = Number(((goal >= 5*decade ? 5 : goal >= 2*decade ? 2 : 1) * decade).toPrecision(1));
  return { length, pixels: Math.round(100 * length / unitsPerPixel) / 100 };
}

/** Read the camera after controls and rendering, only on already drawn frames. */
export function ScaleBarTracker({ output, center }: {
  output: RefObject<ScaleBarHandle | null>;
  center: [number, number, number];
}) {
  const fallback = { x: center[0], y: center[1], z: center[2] };
  useFrame(({ camera, controls, size }) => {
    const target = (controls as { target?: Target } | null)?.target ?? fallback;
    output.current?.(scaleAtTarget(camera, target, size.width, size.height));
  }, { phase: 'finish', id: LUPI_JOB.scaleBar });
  return null;
}

export function ScaleBar({
  frame,
  ref,
  visible = true,
  position = 'bottom-left',
  color = 'white',
}: ScaleBarProps) {
  const [reading, setReading] = useState<Reading | null>(null);
  useImperativeHandle(ref, () => {
    let previous: Reading | null = null;
    return next => {
      if (next?.length === previous?.length && next?.pixels === previous?.pixels) return;
      previous = next;
      setReading(next);
    };
  }, []);
  if (!visible || !reading) return null;
  const label = formatScaleBarLabel(reading.length, hasAngstromDistances(frame));

  // Position styles. The page can raise a bottom-anchored bar with the
  // `--lupi-scalebar-lift` CSS variable (the Play pill owns the desktop
  // bottom-left corner below it).
  const liftedBottom = 'calc(24px + var(--lupi-scalebar-lift, 0px))';
  const positionStyles: Record<string, React.CSSProperties> = {
    'bottom-left': { left: 24, bottom: liftedBottom },
    'bottom-right': { right: 24, bottom: liftedBottom },
    'top-left': { left: 24, top: 24 },
    'top-right': { right: 24, top: 24 },
  };

  const barHeight = 4;
  const fontSize = 12;

  return (
    <div
      role="img"
      aria-label={`${label} at the camera target plane`}
      title="Scale at the camera target plane"
      style={{
        position: 'absolute',
        ...positionStyles[position],
        display: 'flex',
        flexDirection: 'column',
        alignItems: position.includes('right') ? 'flex-end' : 'flex-start',
        gap: 4,
        pointerEvents: 'none',
        zIndex: 50,
      }}
    >
      {/* The bar */}
      <div
        style={{
          width: reading.pixels,
          height: barHeight,
          background: color,
          borderRadius: 2,
          boxShadow: '0 1px 3px rgba(0,0,0,0.5)',
        }}
      />
      {/* The label */}
      <span
        style={{
          fontSize,
          fontWeight: 600,
          color,
          textShadow: '0 1px 3px rgba(0,0,0,0.5)',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          letterSpacing: '0.02em',
        }}
      >
        {label}
      </span>
    </div>
  );
}
