import { useEffect, useRef, useState } from 'react';
import { Quaternion } from 'three';
import { useStore } from '../store';
import type { Fields, Layer, Region, Site, Vec3 } from './data';
import { createPainter, FIELD_STYLES } from './paint';
import { alignSlice, initialView, pickSite, probeReadout, project, rotate, SLICE_TOLERANCE, type Projection } from './projection';
import './fieldStage.css';

const labels = {
  cloud: 'Electron density',
  potential: 'Electrostatic potential',
  deformation: 'Density change',
  nucleus: 'Inside the nucleus',
};

interface Pin { from: Site; at: Vec3 }

interface StageProps {
  region: Region;
  selected: Site;
  select: (index: number) => void;
  fields: Fields | null;
  layer: Layer;
  pin?: Pin;
}

/** A moving profile cursor should never resample the field image. */
function PinGuide({ projection, pin, onFit }: { projection: Projection; pin: Pin; onFit: () => void }) {
  const { anchor, screen, inPlane, w, h } = projection;
  const from = screen(pin.from.at), point = screen(pin.at);
  if (!inPlane(from) || !inPlane(point)) return (
    <span className="sub-pin-hint">Align slice to see probe</span>
  );
  // Stop the dashes at the rims so the two element symbols stay legible.
  const dx = anchor.x-from.x, dy = anchor.y-from.y;
  const distance = Math.hypot(dx, dy);
  const ux = dx/(distance || 1), uy = dy/(distance || 1);
  const beyond = (point.x-anchor.x)*ux + (point.y-anchor.y)*uy;
  const outside = point.x < 8 || point.y < 8 || point.x > w-8 || point.y > h-8;
  return (
    <>
      <svg className="sub-pin-guide" aria-hidden="true">
        {distance > 28 && <line x1={from.x+12*ux} y1={from.y+12*uy} x2={anchor.x-16*ux} y2={anchor.y-16*uy} />}
        {beyond > 22 && <line x1={anchor.x+16*ux} y1={anchor.y+16*uy} x2={point.x-6*ux} y2={point.y-6*uy} />}
        <circle cx={point.x} cy={point.y} r="6" />
      </svg>
      {outside && <button type="button" className="sub-pin-hint" onClick={onFit}>Fit probe</button>}
    </>
  );
}

export function FieldStage({ region, selected, select, fields, layer, pin }: StageProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scaleBar = useRef<HTMLSpanElement>(null);
  const readout = useRef<HTMLOutputElement>(null);
  const controls = useRef({ zoom: (_factor: number) => {}, reset: () => {}, align: (_partner?: Site) => {}, fit: (_at: Vec3) => {} });
  const [start] = useState(() => {
    const state = useStore.getState();
    return initialView(state.cameraPosition, state.cameraTarget);
  });
  const [moleculeView] = useState(() => start.clone());
  const [nucleusView] = useState(() => new Quaternion());
  const view = layer === 'nucleus' ? nucleusView : moleculeView;
  const zoom = useRef(1);
  const painter = useRef<ReturnType<typeof createPainter> | null>(null);
  const sliced = layer === 'potential' || layer === 'deformation';
  const showGuide = sliced && !!pin;
  const [guideView, setGuideView] = useState<Projection>();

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
      if (showGuide) setGuideView(projection);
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
      zoom.current = Math.max(Math.min(.55, zoom.current), Math.min(6, zoom.current*factor));
      refreshDuringMotion();
    }
    controls.current = {
      zoom: magnify,
      align: partner => { alignSlice(region, selected, view, partner); invalidate(); },
      fit: at => {
        // At zoom ≤ 1 the camera stays centered on the region. Reserve room
        // for the caption, controls and marker without rotating the slice.
        const w = el.clientWidth, h = el.clientHeight;
        if (!w || !h) return;
        const point = project(region, selected, view, 1, w, h).screen(at);
        zoom.current = Math.min(1,
          (w/2 - Math.min(24, w/4)) / Math.max(1, Math.abs(point.x-w/2)),
          (h/2 - Math.min(84, h/4)) / Math.max(1, Math.abs(point.y-h/2)));
        invalidate();
      },
      reset: () => {
        if (layer === 'nucleus') view.identity();
        else { view.copy(start); zoom.current = 1; }
        invalidate();
      },
    };
    function down(e: PointerEvent) {
      if (drag || e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    }
    function read(e: PointerEvent) {
      if (label && fields?.grid && projection && sliced) {
        label.textContent = probeReadout(projection, fields, layer, e.offsetX, e.offsetY);
      }
    }
    function leave(e: PointerEvent) {
      if (label && e.pointerType !== 'touch') label.textContent = '';
    }
    function move(e: PointerEvent) {
      if (!drag) {
        read(e);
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
      if (!tap || !projection) return invalidate();
      const hit = pickSite(projection, layer, e.offsetX, e.offsetY);
      if (hit !== -1) select(hit);
      else read(e);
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
    el.addEventListener('pointerleave', leave);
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
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('keydown', key);
    };
  }, [fields, layer, region, select, selected, showGuide, sliced, start, view]);

  return (
    <div className="sub-stage">
      <canvas tabIndex={0} ref={canvas} className={sliced && fields?.grid ? 'sub-outside-grid' : undefined}
        aria-label={labels[layer] + '. Drag or use the arrow keys to rotate. Home resets the view.'} />
      {sliced && pin && guideView && <PinGuide pin={pin} projection={guideView} onFit={() => controls.current.fit(pin.at)} />}
      <div className="sub-caption">
        <h2>{labels[layer]}</h2>
        {layer === 'nucleus' ? 'Enlarged schematic · positions illustrative'
          : sliced ? `Section through ${selected.symbol} ${selected.index + 1} · markers ±${SLICE_TOLERANCE} Å`
          : fields ? `${(fields.points.length/3).toLocaleString()} density samples · nuclei enlarged` : 'Nuclei enlarged'}
        {sliced && <output ref={readout} />}
      </div>
      {layer !== 'nucleus' && (!fields || (sliced && !fields.grid)) &&
        <div className="sub-loading" role="status">Calculating reference…</div>}
      <div className="sub-foot">
        {layer !== 'nucleus' && <span className="sub-scale" ref={scaleBar} />}
        <span className="sub-tip">Drag to rotate{layer !== 'nucleus' && ' · Tap a nucleus'}</span>
        <div className="sub-tools">
          {sliced && region.sites.length > 1 && (
            <button type="button" className="sub-align"
              title={pin ? 'Include the probe axis in this section' : 'Include the nearest non-collinear neighbours in this section'}
              onClick={() => controls.current.align(pin?.from)}>Align slice</button>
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
      {layer === 'cloud' && <span>Density</span>}
    </div>
  );
  return <SliceKey layer={layer} />;
}

function SliceKey({ layer }: { layer: 'potential' | 'deformation' }) {
  const { colors, contours, limit, scale, units } = FIELD_STYLES[layer];
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    const pixels = ctx.createImageData(colors.length, 1);
    new Uint32Array(pixels.data.buffer).set(colors);
    ctx.putImageData(pixels, 0, 0);
  }, [colors]);
  return (
    <div className="sub-slice-key" title={`Symmetric scale · log(1 + magnitude / ${scale} ${units})`}>
      <canvas aria-hidden="true" ref={canvas} width={colors.length} height={1} />
      <div><span>≤ −{limit}</span><span>0 {units}</span><span>≥ +{limit}</span></div>
      <div>Contours {contours.map(level => '±' + level).join(', ')} {units}</div>
      <div><span>Symmetric log · clipped</span><span><i className="sub-outside-grid" />No data</span></div>
    </div>
  );
}
