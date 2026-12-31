import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { FrameMeter, MotionMeter, frameMeterRequested, motionMeter } from './FrameMeter';

const pose = (x: number) => new Matrix4().makeTranslation(x, 0, 10);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('on-device motion meter', () => {
  it('runs only while mounted, preserves the idle readout and keeps the last motion visible', () => {
    expect(frameMeterRequested('', '')).toBe(false);
    expect(frameMeterRequested('?frames=1', '')).toBe(true);
    expect(frameMeterRequested('', '#/mcp?frames=1')).toBe(true);
    expect(motionMeter).toBeNull();
    vi.useFakeTimers();
    const { unmount } = render(<FrameMeter frameloop="demand" />);
    const status = screen.getByRole('status', { name: 'Frame meter' });
    expect(status.textContent).toContain('0 fps');
    expect(status.textContent).not.toContain('Motion');
    motionMeter!.sample(0, pose(1), true);
    motionMeter!.sample(20, pose(2), true);
    motionMeter!.sample(40, pose(2), false);
    act(() => vi.advanceTimersByTime(1500));
    expect(status.textContent).toContain('idle');
    expect(status.textContent).toContain('Motion 50 Hz · p95 20.0 ms · max 20.0 ms');
    unmount();
    expect(motionMeter).toBeNull();
  });

  it('counts changed poses, including a real stall and the final release frame', () => {
    const meter = new MotionMeter();
    const camera = pose(0);
    meter.sample(0, camera, true);
    for (let i = 1; i <= 19; i++) {
      meter.sample(i * 10 - 5, camera, true); // additional unchanged draw
      camera.makeRotationY(i / 10);
      meter.sample(i * 10, camera, true);
    }
    meter.sample(600, pose(1), false);
    const reading = meter.read()!;
    expect(reading.hz).toBeCloseTo(20 * 1000 / 600);
    expect(reading.p95).toBe(10);
    expect(reading.worst).toBe(410);
  });

  it('skips static holds, background time and unrelated camera changes', () => {
    const meter = new MotionMeter();
    meter.sample(0, pose(0), false);
    meter.sample(1000, pose(1), false);
    meter.sample(1010, pose(2), true);
    meter.sample(1500, pose(2), true);
    meter.sample(5000, pose(3), true);
    expect(meter.read()).toBeNull();
    meter.sample(5025, pose(4), true);
    meter.pause();
    meter.sample(9000, pose(5), true);
    expect(meter.read()).toEqual({ hz: 40, p95: 25, worst: 25 });
    meter.sample(9010, pose(6), true);
    expect(meter.read()).toEqual({ hz: 100, p95: 10, worst: 10 });
  });

  it('bounds the window during a continuous gesture', () => {
    const meter = new MotionMeter();
    meter.sample(0, pose(-1), true);
    for (let i = 0; i <= 240; i++) meter.sample(1000 + i * 10, pose(i), true);
    expect(meter.read()).toEqual({ hz: 100, p95: 10, worst: 10 });
  });
});
