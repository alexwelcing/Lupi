import { chooseClipCodec, createClipEncoder, type ClipEncoder } from '../replay/clipEncoder';
import { clipFrameCount } from '../replay/clipSchedule';

/** Share Instant Replay's bounded encoder and its 30 fps timestamps. */
export async function openVideoEncoder(width: number, height: number) {
  const codec = await chooseClipCodec(width, height);
  if (!codec) return null;
  return createClipEncoder({ ...codec, config: { ...codec.config, bitrate: 12_000_000 } }, width, height);
}

/**
 * One pose per encoded frame. Drawing may take longer than the whole movie
 * on a software renderer. Keep that time out of the exported camera motion.
 */
export function frameVideo(
  encoder: Pick<ClipEncoder, 'encode' | 'finish' | 'close'>,
  seconds: number,
  next: () => void,
  complete: (blob: Blob | null, error?: unknown) => void,
) {
  const count = clipFrameCount(seconds);
  let index = 0, busy = false, closed = false;

  function close() {
    if (closed) return;
    closed = true;
    encoder.close();
  }
  async function capture(canvas: HTMLCanvasElement) {
    if (busy || closed) return;
    busy = true;
    let blob: Blob;
    try {
      // encode() snapshots now, before the drawing buffer is discarded.
      // Wait for queue capacity before advancing the camera.
      await encoder.encode(canvas, index);
      if (closed) return;
      if (++index < count) {
        busy = false;
        next();
        return;
      }
      blob = await encoder.finish();
    } catch (error) {
      if (closed) return;
      close();
      complete(null, error);
      return;
    }
    if (closed) return;
    close();
    complete(blob);
  }
  return { get progress() { return index / count; }, capture, close };
}

export type FrameVideo = ReturnType<typeof frameVideo>;
