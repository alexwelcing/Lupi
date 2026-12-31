import type { Frame } from '@atlas/core/types';
import { parseXyzText } from '@atlas/parsers/xyzParser';
import type { DirectModel } from '@atlas/ui/direct/model';

// Both tools need the parser's element and distance semantics. A stable
// frame also lets the inspector subscribe to an already open field worker.
const frames = new WeakMap<DirectModel, Frame>();
export function directFrame(model: DirectModel) {
  const existing = frames.get(model);
  if (existing) return existing;
  const result = parseXyzText(model.source);
  if (result.frames.length !== 1) throw new Error('Expected one XYZ frame.');
  const frame = result.frames[0];
  frames.set(model, frame);
  return frame;
}
