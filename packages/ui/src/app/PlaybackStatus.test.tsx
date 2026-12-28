import { createMockTrajectory } from '@atlas/core/test-utils';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../store';
import { resetStore } from '../test-utils';
import { installStreamingFrameCoordinator, requestStreamingFrame } from '../streamingFrameCoordinator';
import { PlaybackStatus } from './PlaybackStatus';

function loadTrajectory(frameCount = 3) {
  useStore.getState().setFile({
    name: 'trajectory.lammpstrj',
    size: 128,
    trajectory: createMockTrajectory(frameCount, 2),
    thermo: null,
  });
}

describe('PlaybackStatus', () => {
  beforeEach(() => resetStore());

  it('keeps the frame overlay on desktop for a fully buffered trajectory', () => {
    loadTrajectory();
    render(<PlaybackStatus frame={0} totalFrames={3} />);

    expect(screen.getByTestId('playback-status').textContent).toMatch(/Frame\s*1 \/ 3/);
    expect(screen.queryByTestId('streaming-frame-status')).toBeNull();
  });

  it('renders no empty overlay on mobile when the trajectory is fully buffered', () => {
    loadTrajectory();
    render(<PlaybackStatus frame={0} totalFrames={3} showFrame={false} />);

    expect(screen.queryByTestId('playback-status')).toBeNull();
  });

  it('announces a prefetched neighbour without republishing the scene, then publishes the selected frame', async () => {
    const trajectory = createMockTrajectory(3, 2);
    const source = trajectory.frames.slice();
    trajectory.frames.fill(undefined, 1);
    useStore.getState().setFile({ name: 'paused.glimbin', size: 128, trajectory, thermo: null });
    const stop = installStreamingFrameCoordinator(
      { fetchFrame: async index => source[index]! },
      { label: 'paused', initialLookahead: 0 },
    );
    try {
      const { rerender } = render(<PlaybackStatus frame={0} totalFrames={3} showFrame={false} />);
      const original = useStore.getState().file;
      expect(screen.getByRole('status').textContent).toContain('1/3');
      await act(async () => { requestStreamingFrame(1); });
      expect(screen.getByRole('status').textContent).toContain('2/3');
      expect(useStore.getState().file).toBe(original);
      expect(trajectory.frames[1]).toBe(source[1]);

      act(() => useStore.getState().setFrame(2));
      rerender(<PlaybackStatus frame={2} totalFrames={3} showFrame={false} />);
      expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
      await act(async () => { await Promise.resolve(); });
      expect(screen.queryByRole('status')).toBeNull();
      expect(useStore.getState().file).not.toBe(original);
      expect(trajectory.frames[2]).toBe(source[2]);
    } finally {
      stop();
    }
  });

  it('keeps streaming state visible on mobile without duplicating the frame readout', () => {
    const trajectory = createMockTrajectory(3, 2);
    trajectory.frames[1] = undefined as never;
    useStore.getState().setFile({
      name: 'streaming.lammpstrj',
      size: 128,
      trajectory,
      thermo: null,
    });
    useStore.getState().setFrame(1);

    render(<PlaybackStatus frame={1} totalFrames={3} showFrame={false} />);

    const status = screen.getByTestId('streaming-frame-status');
    expect(status.textContent).toMatch(/Buffering\s*2\/3/);
    expect(screen.getByTestId('playback-status').textContent).not.toContain('Frame');
  });
});
