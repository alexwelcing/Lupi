import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import type { Fields, Layer, Region, Site } from './data';
import { createPainter, FIELD_STYLES } from './paint';
import { alignSlice, initialView, probe, project, rotate, type Projection } from './projection';

const labels = {
  cloud: 'Electron density',
  potential: 'Electrostatic potential',
  deformation: 'Density change',
  nucleus: 'Inside the nucleus',
};

interface StageProps {
  region: Region;
  selected: Site;
  select: (index: number) => void;
  fields: Fields | null;
  layer: Layer;
}

export function FieldStage({ region, selected, select, fields, layer }: StageProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scaleBar = useRef<HTMLSpanElement>(null);
  const readout = useRef<HTMLOutputElement>(null);
  const controls = useRef({ zoom: (_factor: number) => {}, reset: () => {}, align: () => {} });
  const [start] = useState(() => {
    const state = useStore.getState();
    return initialView(state.cameraPosition, state.cameraTarget);
  });
  const [view] = useState(() => start.clone());
  const zoom = useRef(1);
  const painter = useRef<ReturnType<typeof createPainter> | null>(null);
  const sliced = layer === 'potential' || layer === 'deformation';

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext('2d')!;
    const paint = painter.current ??= createPainter();
    const bar = scaleBar.current, label = readout.current;
    let frame = 0;
    let settling = 0;
    let projection: Projection;
    let drag: { id: number; x: number; y: number; moved: boolean } | null = null;
    function draw() {
      frame = 0;
      const w = el.clientWidth, h = el.clientHeight;
      if (w < 1 || h < 1) return;
      const dpr = Math.min(window.devicePixelRatio, 2, 2048 / Math.max(w, h));
      if (el.width !== Math.round(w*dpr) || el.height !== Math.round(h*dpr)) {
        el.width = Math.round(w*dpr);
        el.height = Math.round(h*dpr);
      }
      ctx.setTransform(dpr,0,0,dpr,0,0);
      projection = project(region, selected, view, zoom.current, w, h);
      paint(ctx, projection, view, fields, layer, !!drag || !!settling);
      if (bar) {
        const length = 2 ** Math.floor(Math.log2(100/projection.scale));
        bar.style.width = length*projection.scale + 'px';
        bar.textContent = Number(length.toPrecision(3)) + ' Å';
      }
    }
    function invalidate() {
      if (label) label.textContent = '';
      if (!frame) frame = requestAnimationFrame(draw);
    }
    // Wheel, trackpad and repeated keys have no pointerup. Render a smaller
    // intermediate texture and restore full quality once input settles.
    function refreshDuringMotion() {
      window.clearTimeout(settling);
      settling = window.setTimeout(() => {
        settling = 0;
        invalidate();
      }, 150);
      invalidate();
    }
    function magnify(factor: number) {
      if (layer === 'nucleus') return;
      zoom.current = Math.max(.55, Math.min(6, zoom.current*factor));
      refreshDuringMotion();
    }
    controls.current = {
      zoom: magnify,
      align: () => { alignSlice(region, selected, view); invalidate(); },
      reset: () => { view.copy(start); zoom.current = 1; invalidate(); },
    };
    function down(e: PointerEvent) {
      if (drag || e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    }
    function move(e: PointerEvent) {
      if (!drag) {
        if (label && fields?.grid && projection) {
          const value = probe(projection, fields, layer, e.offsetX, e.offsetY);
          label.textContent = Number.isFinite(value) ? Number(value.toPrecision(3)) +
            (layer === 'potential' ? ' V' : ' e/Å³') : '';
        }
        return;
      }
      if (e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx,dy) < 4) return;
      drag.moved = true;
      drag.x = e.clientX; drag.y = e.clientY;
      rotate(view, dx*.009, dy*.009);
      invalidate();
    }
    function up(e: PointerEvent) {
      if (!drag || drag.id !== e.pointerId) return;
      const tap = !drag.moved && e.type === 'pointerup';
      drag = null;
      invalidate();
      if (!tap || !projection || layer === 'nucleus') return;
      let distance = Math.max(19, Math.min(44, projection.scale*.2));
      let hit = -1;
      for (const { x, y, site } of projection.sites) {
        const d = Math.hypot(x - e.offsetX, y - e.offsetY);
        if (d <= distance) { hit = site.index; distance = d; }
      }
      if (hit !== -1) select(hit);
    }
    function wheel(e: WheelEvent) {
      e.preventDefault();
      magnify(Math.exp(-e.deltaY*.001));
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Home') controls.current.reset();
      else if (e.key === '-' || e.key === '+') magnify(e.key === '+' ? 1.2 : 1/1.2);
      else if (e.key.startsWith('Arrow')) {
        rotate(view, e.key === 'ArrowLeft' ? -.16 : e.key === 'ArrowRight' ? .16 : 0,
          e.key === 'ArrowDown' ? .16 : e.key === 'ArrowUp' ? -.16 : 0);
        refreshDuringMotion();
      } else return;
      e.preventDefault();
    }
    const observer = new ResizeObserver(invalidate);
    observer.observe(el);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('keydown', key);
    invalidate();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(settling);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('keydown', key);
    };
  }, [fields, layer, region, select, selected, start, view]);

  return (
    <div className="sub-stage">
      <canvas tabIndex={0} ref={canvas} aria-label={labels[layer] + '. Drag or use the arrow keys to rotate. Home resets the view.'} />
      <div className="sub-caption">
        <h2>{labels[layer]}</h2>
        {layer === 'nucleus' ? 'Enlarged schematic · positions illustrative'
          : sliced ? 'Section through ' + selected.symbol + ' · atom ' + (selected.index + 1)
          : '3D samples · nuclei enlarged'}
        {sliced && <output ref={readout} />}
      </div>
      {layer !== 'nucleus' && (!fields || (sliced && !fields.grid)) &&
        <div className="sub-loading" role="status">Calculating reference…</div>}
      <div className="sub-foot">
        {layer !== 'nucleus' && <span className="sub-scale" ref={scaleBar} />}
        <span className="sub-tip">Drag to rotate{layer !== 'nucleus' && ' · Tap a nucleus'}</span>
        <div className="sub-tools">
          {sliced && region.sites.length > 1 && (
            <button type="button" className="sub-align" title="Include the nearest non-collinear neighbours in this section"
              onClick={() => controls.current.align()}>Align slice</button>
          )}
          {layer !== 'nucleus' && (
            <>
              <button type="button" aria-label="Zoom out" onClick={() => controls.current.zoom(1/1.25)}>−</button>
              <button type="button" aria-label="Zoom in" onClick={() => controls.current.zoom(1.25)}>+</button>
            </>
          )}
          <button type="button" aria-label="Reset view" title="Reset view" onClick={() => controls.current.reset()}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 10a9 9 0 1 1 1.6 7M3 4v6h6" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}

export function Legend({ layer }: { layer: Layer }) {
  if (layer === 'cloud' || layer === 'nucleus') return (
    <div className="sub-legend">
      <span>Protons</span>
      <span>Neutrons</span>
      {layer === 'cloud' && <span>Electrons</span>}
    </div>
  );
  const { positive, negative, limit, units } = FIELD_STYLES[layer];
  return (
    <div className="sub-key">
      <div style={{ background: 'linear-gradient(to right, rgb(' + negative + '), #0a1417, rgb(' + positive + '))' }} />
      <div><span>−{limit}</span><span>0 {units}</span><span>+{limit}</span></div>
    </div>
  );
}
