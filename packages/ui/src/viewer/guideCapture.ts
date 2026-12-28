import { registerCaptureGuard, registerRecordingGuard } from '@atlas/scene';
import type { Group } from 'three';

// A still can overlap an ordinary recording, and a question can be revealed
// or dismissed while either is active. Only the last release restores it.
const highlights = new Map<Group, boolean>();
let hidden = 0;

function hideHighlights() {
  if (hidden++ === 0) {
    for (const group of highlights.keys()) {
      highlights.set(group, group.visible);
      group.visible = false;
    }
  }
  return () => {
    if (--hidden === 0) {
      for (const [group, visible] of highlights) group.visible = visible;
    }
  };
}

registerCaptureGuard({ begin: hideHighlights });
registerRecordingGuard(({ illustrative }) => illustrative ? () => {} : hideHighlights());

/** Only the temporary answer, never the user's selections or measurements. */
export function registerGuideHighlights(group: Group) {
  highlights.set(group, group.visible);
  if (hidden) group.visible = false;
  return () => {
    if (hidden) group.visible = highlights.get(group) ?? group.visible;
    highlights.delete(group);
  };
}
