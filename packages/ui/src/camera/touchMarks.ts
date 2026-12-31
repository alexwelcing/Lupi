/**
 * touchMarks.ts — a lime ring under each finger on the viewer canvas.
 *
 * One `<svg>` (pointer-events: none) laid over R3F's connected element. Each
 * touch or pen contact gets a 28 px ring that follows it and fades over
 * 200 ms after the finger lifts. A catch draws a ring that collapses into
 * the point. Under the Still comfort level nothing animates: rings appear
 * and disappear.
 *
 * Pure DOM decoration. It never receives events and is not part of any
 * capture (captures render the scene, not the page).
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
const LIME = '#d5ef9c';
const RADIUS = 14;
const FADE_MS = 200;
const CATCH_MS = 260;

export interface TouchMarks {
  down(id: number, clientX: number, clientY: number): void;
  move(id: number, clientX: number, clientY: number): void;
  up(id: number): void;
  catchAt(clientX: number, clientY: number): void;
  clear(): void;
  dispose(): void;
}

export function createTouchMarks(host: HTMLElement, { still }: { still(): boolean }): TouchMarks {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('data-lupi-touch-marks', '');
  Object.assign(svg.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    overflow: 'visible',
    zIndex: '4',
  } satisfies Partial<CSSStyleDeclaration>);
  host.appendChild(svg);

  const rings = new Map<number, { ring: SVGCircleElement; x: number; y: number; moved: boolean }>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let pending: number | null = null;

  // The camera receives each pointer event immediately. Only the decoration
  // waits for paint, sharing one layout read across all moving contacts.
  function paint() {
    pending = null;
    const rect = host.getBoundingClientRect();
    for (const mark of rings.values()) {
      if (!mark.moved) continue;
      mark.ring.setAttribute('cx', String(mark.x - rect.left));
      mark.ring.setAttribute('cy', String(mark.y - rect.top));
      mark.moved = false;
    }
  }

  function clear() {
    if (pending !== null) cancelAnimationFrame(pending);
    pending = null;
    for (const { ring } of rings.values()) ring.remove();
    rings.clear();
  }

  const local = (clientX: number, clientY: number): [number, number] => {
    const rect = host.getBoundingClientRect();
    return [clientX - rect.left, clientY - rect.top];
  };

  const circle = (x: number, y: number, r: number): SVGCircleElement => {
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', String(x));
    c.setAttribute('cy', String(y));
    c.setAttribute('r', String(r));
    c.setAttribute('fill', 'none');
    c.setAttribute('stroke', LIME);
    c.setAttribute('stroke-width', '1.5');
    svg.appendChild(c);
    return c;
  };

  const later = (ms: number, fn: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  };

  return {
    down(id, clientX, clientY) {
      const [x, y] = local(clientX, clientY);
      rings.get(id)?.ring.remove();
      rings.set(id, { ring: circle(x, y, RADIUS), x: clientX, y: clientY, moved: false });
    },
    move(id, clientX, clientY) {
      const mark = rings.get(id);
      if (!mark) return;
      mark.x = clientX;
      mark.y = clientY;
      mark.moved = true;
      pending ??= requestAnimationFrame(paint);
    },
    up(id) {
      const mark = rings.get(id);
      if (!mark) return;
      // A release can beat the next frame. Fade at the last move.
      if (mark.moved && pending !== null) {
        cancelAnimationFrame(pending);
        paint();
      }
      const { ring } = mark;
      rings.delete(id);
      if (still()) {
        ring.remove();
        return;
      }
      ring.style.transition = `opacity ${FADE_MS}ms ease-out`;
      // Commit the start state, then fade.
      void ring.getBoundingClientRect();
      ring.style.opacity = '0';
      later(FADE_MS + 20, () => ring.remove());
    },
    catchAt(clientX, clientY) {
      if (still()) return;
      const [x, y] = local(clientX, clientY);
      const ring = circle(x, y, RADIUS * 1.8);
      ring.style.transformBox = 'fill-box';
      ring.style.transformOrigin = 'center';
      ring.style.transition = `transform ${CATCH_MS}ms cubic-bezier(0.3, 0, 0.2, 1), opacity ${CATCH_MS}ms ease-in`;
      void ring.getBoundingClientRect();
      ring.style.transform = 'scale(0.15)';
      ring.style.opacity = '0';
      later(CATCH_MS + 20, () => ring.remove());
    },
    clear,
    dispose() {
      clear();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      svg.remove();
    },
  };
}
