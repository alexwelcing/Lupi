import type { DirectStructure } from '@atlas/ui/direct/model';
import { directSlice, type DirectView } from '@atlas/ui/direct/slice';
import type { createSurface } from '@atlas/ui/direct/surface';
import { mountFieldPanel, type FieldOverlayStatus, type FieldLayer } from '@atlas/ui/subatomic/fieldPanel';
import { canRefine, detailQueue, fieldPixels, rasterSection, rasterSlice, type Slice } from '@atlas/ui/subatomic/fieldSlice';
import { fieldStatus, subscribeVolume, type VolumeSession } from '@atlas/ui/subatomic/volumeSession';
import type { Section } from '@atlas/ui/subatomic/volume';
import { directFrame } from './directFrame';
import '@atlas/ui/app/headerPanels.css';
import './styles/directFields.css';

/** One transparent plane over the atom canvas. The atom renderer can
 * independently refine its cropped image without erasing the field. */
export function openFields(host: HTMLElement, structure: DirectStructure, surface: ReturnType<typeof createSurface>,
  selected: number | null, close: () => void) {
  const frame = directFrame(structure);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Field canvas unavailable');
  canvas.className = 'direct-field';
  canvas.setAttribute('aria-hidden', 'true');
  const button = host.querySelector<HTMLButtonElement>('[data-command=fields]')!;
  button.setAttribute('aria-controls', 'viewer-fields');
  const panel = document.createElement('div');
  const controlsPanel = mountFieldPanel(panel);
  host.querySelector('canvas')!.after(canvas);
  host.querySelector('header')!.after(panel);
  // A phone sheet can be open before the legend arrives, changes height,
  // or closes. Reuse the sheet's existing viewport framing.
  const observer = new ResizeObserver(() => surface.reframe());
  observer.observe(panel);

  let layer: FieldLayer = 'density';
  let status: FieldOverlayStatus | null = null;
  let job: VolumeSession | undefined;
  let index = -1;
  let slice: Slice | null = null;
  let section: Section | null | undefined;
  let width = 0, height = 0, timer = 0, expiry = 0;
  let held = false, pending = false;
  function buffer(w: number, h: number) {
    const image = ctx!.createImageData(w, h);
    return { image, words: new Uint32Array(image.data.buffer) };
  }
  let motion: ReturnType<typeof buffer> | undefined;
  let final: (ReturnType<typeof buffer> & { rows: Float64Array }) | undefined;
  const queue = detailQueue((plane, id) => {
    if (!canRefine(plane)) return queue.receive(id, null);
    void job!.section(plane).then(reply => queue.receive(id, reply));
  }, result => {
    section = result;
    refine(result, slice!);
  });

  function controls(next: FieldOverlayStatus | null) {
    status = next;
    controlsPanel.update({ layer, change, close, status });
  }
  function change(next: FieldLayer) {
    if (next === layer) return;
    layer = next;
    if (slice && job) {
      pending = true;
      preview(slice, job);
      controls(fieldStatus(frame, job.info, index));
      if (!held && section !== undefined) refine(section, slice);
    } else controls(status);
  }
  function show(image: ImageData) {
    if (canvas.width !== image.width || canvas.height !== image.height) {
      canvas.width = image.width;
      canvas.height = image.height;
    }
    ctx!.putImageData(image, 0, 0);
  }
  function preview(view: Slice, session: VolumeSession) {
    const scale = 192 / Math.max(width, height);
    const w = Math.max(1, Math.round(width*scale)), h = Math.max(1, Math.round(height*scale));
    if (motion?.image.width !== w || motion.image.height !== h) motion = buffer(w, h);
    rasterSlice(motion.words, w, h, session.info.grid, layer, view);
    show(motion.image);
  }

  // Interpolate the section or grid at screen resolution so thin
  // contours survive. Input cancels outstanding strips. Only publish a
  // complete image, never a mix of different camera poses or palettes.
  function refine(detail: Section | null, view: Slice) {
    clearTimeout(timer);
    clearTimeout(expiry);
    const scale = Math.min(devicePixelRatio, 1.5, Math.sqrt(1_100_000/(width*height)));
    const w = Math.max(1, Math.round(width*scale)), h = Math.max(1, Math.round(height*scale));
    if (final?.image.width !== w || final.image.height !== h) {
      final = { ...buffer(w, h), rows: new Float64Array(2*w) };
    }
    const output = final;
    const rows = Math.max(1, Math.floor(64000 / w));
    let row = 0;
    function strip() {
      const end = Math.min(h, row + rows);
      if (end < h) timer = window.setTimeout(strip, 0);
      if (detail) rasterSection(output.words, w, h, detail, layer, view, row, end, output.rows);
      else rasterSlice(output.words, w, h, job!.info.grid, layer, view, row, end);
      row = end;
      if (end === h) {
        pending = false;
        show(output.image);
        expiry = window.setTimeout(() => { final = undefined; }, 2000);
        if (detail) controls(fieldStatus(frame, job!.info, index, detail));
      }
    }
    strip();
  }
  // Pauses between pointer events are part of the same gesture. Leave
  // completed frames alone and only resume unfinished work on release.
  function hold(value: boolean) {
    if (held === value) return;
    held = value;
    if (!pending || !slice) return;
    if (held) {
      clearTimeout(timer);
      queue.move();
    } else if (section !== undefined) refine(section, slice);
    else queue.move(slice.plane);
  }
  function update(view: DirectView) {
    clearTimeout(timer);
    // A new gesture may outlast the old image's idle timeout. The next
    // complete frame starts its own timeout once the canvas has copied it.
    if (expiry) {
      clearTimeout(expiry);
      expiry = 0;
    }
    width = view.width;
    height = view.height;
    const info = job!.info;
    const next = selected ?? info.middle;
    const changed = next !== index;
    index = next;
    section = undefined;
    slice = directSlice(view, frame.positions, index, fieldPixels(frame.natoms));
    canvas.hidden = !slice;
    pending = !!slice;
    if (!held) queue.move(slice?.plane);
    if (!slice) {
      final = undefined;
      if (status?.kind !== 'clipped') controls({ kind: 'clipped' });
      return;
    }
    preview(slice, job!);
    if (changed || status?.kind !== 'grid') controls(fieldStatus(frame, info, index));
  }

  controls(null);
  const unsubscribe = subscribeVolume(frame, result => {
    if (typeof result === 'string') {
      clearTimeout(timer);
      clearTimeout(expiry);
      final = undefined;
      surface.overlay();
      queue.move();
      job = undefined;
      canvas.hidden = true;
      controls({ kind: 'error', message: result });
    } else {
      job = result;
      surface.overlay(update, hold);
    }
  });
  return {
    get layer() { return layer; },
    select(value: number | null) {
      if (value === selected) return;
      selected = value;
      if (job) surface.overlay(update, hold);
    },
    dispose(freeze = false) {
      clearTimeout(timer);
      clearTimeout(expiry);
      surface.overlay();
      queue.move();
      unsubscribe();
      observer.disconnect();
      controlsPanel.dispose();
      panel.remove();
      button.removeAttribute('aria-controls');
      if (!freeze) {
        canvas.remove();
        surface.reframe();
        button.focus({ preventScroll: true });
      }
    },
  };
}
