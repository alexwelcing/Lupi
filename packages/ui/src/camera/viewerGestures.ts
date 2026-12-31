import type { GestureMachine, GesturePointer } from './gestureArbiter';
import { GESTURE } from './gestureTokens';

const OVERLAY_CONTROLS =
  'button, a[href], input, select, textarea, label, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [role="slider"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"]';

/** The full viewer portals labels and atom cards into the canvas wrapper.
 * Keep their clicks and scrolling local. A drag on a label is handed to
 * the same gesture machine as the canvas, starting at the original press. */
export function createViewerGestures(element: HTMLElement, machine: GestureMachine) {
  const presses = new Map<number, GesturePointer>();
  let hovering = false;
  let frame = 0;
  let x = 0, y = 0;

  function endHover() {
    if (!hovering) return;
    hovering = false;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    machine.hoverEnd();
  }

  return {
    presses,
    press(target: EventTarget | null, down: GesturePointer) {
      if (down.pointerType === 'mouse' && down.button !== 0) return;
      if (!(target instanceof Element) || !element.contains(target)) return;
      const control = target.closest(OVERLAY_CONTROLS);
      if (!control || !element.contains(control)) presses.set(down.id, down);
    },
    continuePress(e: PointerEvent, take: (down: GesturePointer) => boolean) {
      const down = presses.get(e.pointerId);
      if (!down) return true;
      if (e.buttons === 0) {
        presses.delete(e.pointerId); // Released outside the wrapper.
        return true;
      }
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= GESTURE.slopPx[down.pointerType]) return false;
      presses.delete(e.pointerId);
      return take(down);
    },
    allowsZoom(target: EventTarget | null) {
      if (!(target instanceof Element) || !element.contains(target)) return false;
      for (let node: Element | null = target; node && node !== element; node = node.parentElement) {
        if (node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1) continue;
        const style = getComputedStyle(node);
        if (/auto|scroll/.test(`${style.overflowX} ${style.overflowY}`)) return false;
      }
      return true;
    },
    hover(e: PointerEvent, onCanvas: boolean) {
      if (e.pointerType !== 'mouse' || e.buttons !== 0) return;
      if (!onCanvas) return endHover();
      hovering = true;
      x = e.clientX;
      y = e.clientY;
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (hovering) machine.hover(x, y);
      });
    },
    endHover,
    dispose() {
      if (frame) cancelAnimationFrame(frame);
    },
  };
}
