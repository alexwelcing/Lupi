import { GESTURE } from '@atlas/ui/camera/gestureTokens';
import { chromeRects, freeArea, IDENTITY_FRAMING, insetFraming } from '@atlas/ui/camera/viewInset';
import type { DirectStructure } from '@atlas/ui/direct/model';
import type { createSurface } from '@atlas/ui/direct/surface';
import { createAtomCard } from './directAtom';

export function inspectAtom(
  host: HTMLElement, structure: DirectStructure, media: MediaQueryList,
  surface: ReturnType<typeof createSurface>, dismiss: () => void,
) {
  const ring = document.createElement('div');
  ring.className = 'direct-selection';
  (host.querySelector('.direct-field') ?? host.querySelector('canvas')!).after(ring);
  let timeout = 0, animation = 0, sheet = false;
  let current = IDENTITY_FRAMING;
  let top = 0;
  function place(x: number, y: number, r: number) {
    top = y - r;
    ring.hidden = r <= 0;
    // A 100px ring with the same 1.26 × radius as the full selection marker.
    ring.style.transform = `translate(${x}px,${y}px) scale(${r * .0252})`;
    card.place(x, y, r);
  }

  // Reframe only when the sheet changes, never chase a moving molecule.
  function layout() {
    timeout = 0;
    cancelAnimationFrame(animation);
    const panel = sheet && host.querySelector('.direct-atom');
    host.classList.remove('direct-hold');
    const canvas = host.getBoundingClientRect();
    const fields = host.querySelector('.viewer-fields')?.getBoundingClientRect();
    const next = panel ? insetFraming({
      canvas, subject: surface.bounds,
      free: freeArea(canvas, [panel.getBoundingClientRect(), ...(fields?.height ? [fields] : [])], [
        ...chromeRects(host), host.querySelector('.direct-scale')!.getBoundingClientRect(),
      ]),
    }) : IDENTITY_FRAMING;
    const start = current;
    const t = performance.now();
    function step(now: number) {
      const u = 1 - Math.max(0, 1 - (now - t) / 160) ** 3;
      current = u >= 1 ? next : {
        x: start.x + u * (next.x - start.x),
        y: start.y + u * (next.y - start.y),
        scale: start.scale + u * (next.scale - start.scale),
      };
      surface.frame(current);
      if (u < 1) animation = requestAnimationFrame(step);
    }
    if (surface.allowMotion()) animation = requestAnimationFrame(step);
    else {
      current = next;
      surface.frame(next);
    }
  }
  const card = createAtomCard(host, structure, media, dismiss, height => {
    const changed = !!height !== sheet;
    sheet = !!height;
    if (!changed && timeout) return;
    clearTimeout(timeout);
    // Keep a second tap over the same atom during the double-tap window.
    if (changed && sheet && top < host.querySelector('.direct-atom')!.getBoundingClientRect().bottom) {
      host.classList.add('direct-hold');
    }
    timeout = window.setTimeout(layout, changed ? GESTURE.doubleTapMs + 60 : 0);
  });
  function resize() { if (sheet && !timeout) layout(); }
  return {
    show(index: number | null) {
      ring.hidden = index === null;
      surface.select(index, place, resize);
      card.show(index);
    },
    resize,
    dispose() {
      card.dispose();
      clearTimeout(timeout);
      cancelAnimationFrame(animation);
      ring.remove();
    },
  };
}
