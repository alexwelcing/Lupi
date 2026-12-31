import { expect, it, vi } from 'vitest';
import { frameVideo } from './frameVideo';

function setup() {
  const canvas = document.createElement('canvas');
  const blob = new Blob(['movie']);
  const encoder = {
    encode: vi.fn(async (_canvas: HTMLCanvasElement, _index: number) => {}),
    finish: vi.fn(async () => blob),
    close: vi.fn(),
  };
  const next = vi.fn(), done = vi.fn();
  const video = frameVideo(encoder, 5, next, done);
  return { canvas, blob, encoder, next, done, video };
}

it('encodes exactly 150 consecutive poses even if startup takes longer than five seconds', async () => {
  const { canvas, blob, encoder, video, next, done } = setup();
  const now = vi.spyOn(performance, 'now');
  try {
    for (let i = 0; i < 150; ++i) {
      now.mockReturnValue(i * 6000);
      expect(video.progress).toBeCloseTo(i / 150);
      await video.capture(canvas);
      expect(encoder.encode).toHaveBeenLastCalledWith(canvas, i);
    }
    await video.capture(canvas);
    expect(encoder.encode).toHaveBeenCalledTimes(150);
    expect(next).toHaveBeenCalledTimes(149);
    expect(encoder.finish).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith(blob);
    expect(encoder.close).toHaveBeenCalledTimes(1);
  } finally {
    now.mockRestore();
  }
});

it('does not duplicate a pose or wake a closed viewer when a queued frame drains', async () => {
  const { canvas, encoder, video, next, done } = setup();
  let drain!: () => void;
  encoder.encode.mockImplementationOnce(() => new Promise<void>(resolve => { drain = resolve; }));
  const pending = video.capture(canvas);
  await video.capture(canvas);
  expect(encoder.encode).toHaveBeenCalledTimes(1);
  video.close();
  drain();
  await pending;
  expect(next).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
  expect(encoder.finish).not.toHaveBeenCalled();
});

it('closes an encoder failure once and discards its output', async () => {
  const { canvas, encoder, video, next, done } = setup();
  const failure = new Error('Encoder failed');
  encoder.encode.mockRejectedValueOnce(failure);
  await video.capture(canvas);
  await video.capture(canvas);
  expect(done).toHaveBeenCalledExactlyOnceWith(null, failure);
  expect(encoder.close).toHaveBeenCalledTimes(1);
  expect(next).not.toHaveBeenCalled();
});
