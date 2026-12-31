/**
 * <FrameMeter /> — a small read-out of the viewer's frame loop, for checking
 * Quiet Idle by eye on a phone (no console needed). Off unless the URL asks:
 * `?frames=1` (also inside a hash route, `#/mcp?frames=1`).
 *
 * It shows the frames drawn in the last second, the total, and what keeps the
 * loop awake (`camera-rig`, `display-motion`, `settle`, …). A still view
 * reads "idle · 0 fps". A second line keeps the last camera motion's pace.
 * It is DOM only and never asks for a frame itself.
 */
import { useEffect, useState } from 'react';
import { Matrix4 } from 'three';
import { lupiFrameStats } from '@atlas/scene';

const SAMPLE_MS = 250;

/** True when the page URL carries `frames=1` (search or hash query). */
export function frameMeterRequested(
  search: string = typeof location === 'undefined' ? '' : location.search,
  hash: string = typeof location === 'undefined' ? '' : location.hash,
): boolean {
  const hashQuery = hash.includes('?') ? hash.slice(hash.indexOf('?')) : '';
  const value = new URLSearchParams(search).get('frames') ?? new URLSearchParams(hashQuery).get('frames');
  return value === '1' || value === 'true';
}

interface MotionReading {
  hz: number;
  p95: number;
  worst: number;
}

/**
 * Measure intervals between changed views at the end of rendered frames.
 * Fiber can clamp its delta after sleep, so use finish timestamps. A long
 * frame with a new pose counts even if the browser stalled for seconds.
 */
export class MotionMeter {
  private readonly pose = new Matrix4();
  private readonly gaps = new Float64Array(240);
  private count = 0;
  private size = 0;
  private lastChange: number | null = null;
  private stale = false;
  private reading: MotionReading | null = null;

  pause() {
    this.lastChange = null;
    // Retain the last reading until the next gesture has a measurable gap.
    this.count = 0;
  }

  sample(t: number, pose: Matrix4, navigating: boolean) {
    if (!this.pose.equals(pose)) {
      this.pose.copy(pose);
      if (this.lastChange !== null && t > this.lastChange) {
        this.gaps[this.count % this.gaps.length] = t - this.lastChange;
        this.count += 1;
        this.size = Math.min(this.count, this.gaps.length);
        this.stale = true;
      }
      this.lastChange = t;
    } else if (this.lastChange !== null && t - this.lastChange >= SAMPLE_MS) {
      // The user can hold still with a finger on the screen indefinitely.
      this.pause();
    }
    if (!navigating) this.pause();
  }

  read(): MotionReading | null {
    if (!this.stale) return this.reading;
    // Sort a copy only on a meter tick. The ring stays in insertion order.
    const gaps = this.gaps.slice(0, this.size).sort();
    const n = gaps.length;
    this.reading = {
      hz: n * 1000 / gaps.reduce((sum, gap) => sum + gap, 0),
      p95: gaps[Math.ceil(0.95 * n) - 1],
      worst: gaps[n - 1],
    };
    this.stale = false;
    return this.reading;
  }
}

// Only mounted for ?frames=1. The regular finish job skips sampling entirely.
export let motionMeter: MotionMeter | null = null;

interface MeterReading {
  fps: number;
  total: number;
  awakeBy: string[];
  motion: MotionReading | null;
}

export function FrameMeter({ frameloop }: { frameloop: 'always' | 'demand' }) {
  const [reading, setReading] = useState<MeterReading>({ fps: 0, total: 0, awakeBy: [], motion: null });

  useEffect(() => {
    const motion = new MotionMeter();
    motionMeter = motion;
    // A one-second window of (time, rendered) samples.
    const samples: Array<{ t: number; rendered: number }> = [];
    const tick = () => {
      const stats = lupiFrameStats();
      const t = performance.now();
      samples.push({ t, rendered: stats.rendered });
      while (samples.length > 1 && t - samples[0].t > 1000) samples.shift();
      const first = samples[0];
      const span = (t - first.t) / 1000;
      const fps = span > 0 ? Math.round((stats.rendered - first.rendered) / span) : 0;
      setReading({ fps, total: stats.rendered, awakeBy: stats.awake ? stats.awakeBy : [], motion: motion.read() });
    };
    tick();
    const id = setInterval(tick, SAMPLE_MS);
    return () => {
      clearInterval(id);
      if (motionMeter === motion) motionMeter = null;
    };
  }, []);

  const idle = reading.fps === 0 && reading.awakeBy.length === 0;
  const why = frameloop === 'always' ? 'always' : idle ? 'idle' : reading.awakeBy.join(', ') || 'drawing';
  return (
    <div
      role="status"
      aria-label="Frame meter"
      data-lupi-frame-meter=""
      style={{
        position: 'fixed',
        top: 'calc(env(safe-area-inset-top, 0px) + 8px)',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 60,
        pointerEvents: 'none',
        display: 'grid',
        justifyItems: 'center',
        padding: '3px 9px',
        borderRadius: 12,
        background: 'rgba(16, 24, 23, 0.82)',
        border: '1px solid rgba(213, 239, 156, 0.28)',
        color: '#d5ef9c',
        font: '500 11px/1.4 var(--font-mono, ui-monospace, monospace)',
        whiteSpace: 'nowrap',
        maxWidth: 'calc(100vw - 32px)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%', minWidth: 0 }}>
        <span
          aria-hidden="true"
          style={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            background: idle ? 'rgba(213, 239, 156, 0.35)' : '#d5ef9c',
            flex: 'none',
          }}
        />
        <span>{reading.fps} fps</span>
        <span style={{ opacity: 0.6, overflow: 'hidden', textOverflow: 'ellipsis' }}>· {why}</span>
        <span style={{ opacity: 0.45 }}>· {reading.total}</span>
      </div>
      {reading.motion && (
        <span data-lupi-motion-meter="" style={{ fontSize: 'min(11px, 3vw)' }}>
          Motion {Math.round(reading.motion.hz)} Hz · p95 {reading.motion.p95.toFixed(1)} ms · max {reading.motion.worst.toFixed(1)} ms
        </span>
      )}
    </div>
  );
}
