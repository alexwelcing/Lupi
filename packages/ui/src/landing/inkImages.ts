import { fetchInkModel, inkModelPath } from './inkModels';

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
  }, { rootMargin: '64px' });
  waiting.set(image, draw);
  observer.observe(image);
}

// The finder, comparison and gallery can all show the same drawing.
// Keep a single image URL until its last tile leaves or is hidden by Activity.
const drawings = new Map<string, { url: string; users: number }>();

function acquire(id: string, svg: () => string) {
  let drawing = drawings.get(id);
  if (!drawing) {
    const url = URL.createObjectURL(new Blob([svg()], { type: 'image/svg+xml' }));
    drawing = { url, users: 0 };
    drawings.set(id, drawing);
  }
  drawing.users++;
  return drawing;
}

function watch(image: HTMLImageElement, id: string) {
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
    image.src = inkModelPath(id, 'svg');
  };
  const draw = () => {
    void Promise.all([fetchInkModel(id), import('../moleculePage/ink')]).then(([model, { inkSvgMarkup }]) => {
      if (!active) return;
      if (!model) return fallback();
      drawing = acquire(id, () => inkSvgMarkup(model, model.opening, {
        idPrefix: 'ink', attrs: { width: '400', height: '400' },
      }));
      image.onerror = fallback;
      image.src = drawing.url;
    }).catch(fallback);
  };
  if (typeof IntersectionObserver === 'undefined' || !URL.createObjectURL) fallback();
  else if (image.getAttribute('loading') === 'eager') draw();
  else observe(image, draw);
  return () => {
    active = false;
    observer?.unobserve(image);
    waiting.delete(image);
    release();
  };
}

// A static tile can be visible (or downloading) when React takes over the
// same node. Keep its request, object URL and observer until both owners leave.
const attached = new WeakMap<HTMLImageElement, { id: string; users: number; stop(): void }>();

export function attachInkImage(image: HTMLImageElement) {
  const id = image.dataset.inkId!;
  let tile = attached.get(image);
  if (!tile || tile.id !== id) {
    tile?.stop();
    tile = { id, users: 0, stop: watch(image, id) };
    attached.set(image, tile);
  }
  tile.users++;
  return () => {
    if (--tile.users === 0 && attached.get(image) === tile) {
      attached.delete(image);
      tile.stop();
    }
  };
}

export function attachInkImages(root: HTMLElement): () => void {
  const detach = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-ink-id]'), attachInkImage);
  return () => {
    detach.forEach(stop => stop());
    detach.length = 0;
  };
}
