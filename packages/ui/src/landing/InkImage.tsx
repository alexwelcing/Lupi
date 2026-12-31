import { useEffect, useRef } from 'react';
import { inkSvgMarkup, type InkModel } from '../moleculePage/ink';
import { moleculeInkPath } from '../moleculePage/pages';
import { loadInkModel } from './inkTiles';

// One observer for the whole gallery. No React updates on scroll.
const waiting = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | undefined;

function observe(image: HTMLImageElement, draw: () => void) {
  observer ??= new IntersectionObserver((entries, self) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      self.unobserve(target);
      waiting.get(target)?.();
      waiting.delete(target);
    }
  }, { rootMargin: '240px' });
  waiting.set(image, draw);
  observer.observe(image);
}

// The question, comparison and gallery can all show the same drawing.
// Keep a single image URL until its last tile leaves or is hidden by Activity.
const drawings = new Map<string, { url: string; users: number }>();

function acquire(id: string, model: InkModel) {
  let drawing = drawings.get(id);
  if (!drawing) {
    const svg = inkSvgMarkup(model, model.opening, {
      idPrefix: 'ink', attrs: { width: '400', height: '400' },
    });
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    drawing = { url, users: 0 };
    drawings.set(id, drawing);
  }
  drawing.users++;
  return drawing;
}

/** Share the interactive preview's model. Isolate SVG markup inside an image. */
export function InkImage({ id, size, className, eager }: {
  id: string; size: number; className?: string; eager?: boolean;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const native = typeof IntersectionObserver === 'undefined' || !URL.createObjectURL;

  useEffect(() => {
    const image = ref.current;
    if (native || !image) return;
    let active = true;
    let drawing: ReturnType<typeof acquire> | undefined;
    const release = () => {
      image.onerror = null;
      image.removeAttribute('src');
      if (drawing && --drawing.users === 0) {
        URL.revokeObjectURL(drawing.url);
        drawings.delete(id);
      }
      drawing = undefined;
    };
    const fallback = () => {
      if (!active) return;
      release();
      image.src = moleculeInkPath(id);
    };
    const draw = () => {
      void loadInkModel(id).then(model => {
        if (!active) return;
        if (!model) return fallback();
        drawing = acquire(id, model);
        image.onerror = fallback;
        image.src = drawing.url;
      }).catch(fallback);
    };
    if (eager) draw();
    else observe(image, draw);
    return () => {
      active = false;
      observer?.unobserve(image);
      waiting.delete(image);
      release();
    };
  }, [id, native, eager]);

  return <img ref={ref} src={native ? moleculeInkPath(id) : undefined} alt="" className={className}
    width={size} height={size} loading={native && !eager ? 'lazy' : undefined} decoding="async" />;
}
