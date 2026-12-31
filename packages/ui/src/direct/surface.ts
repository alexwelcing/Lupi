import { moleculeRaster } from '@atlas/scene/moleculeRaster';
import { fitSphere } from '../camera/fitSphere';
import { attachGestureArbiter, createGestureMachine } from '../camera/gestureArbiter';
import { GESTURE } from '../camera/gestureTokens';
import { createIsotropicCoast } from '../camera/isotropicCoast';
import type { ViewFraming } from '../camera/viewInset';
import type { DirectStructure } from './model';

type Vec3 = [number, number, number];
type Initial = {
  cameraPosition?: readonly number[];
  cameraTarget?: readonly number[];
  cameraFov?: number;
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const pole = 89 * Math.PI / 180;
const noop = () => {};

function allowCoast() {
  try {
    const stored = localStorage.getItem('lupi.motion');
    if (stored) return stored === 'standard';
  } catch { /* blocked storage follows the OS */ }
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** A perspective canvas in source Å. Keep input in CSS pixels even when changing sample density. */
export function createSurface(
  canvas: HTMLCanvasElement, model: DirectStructure, onTap: (atom: number | null | 'play', shift?: boolean, double?: boolean) => void,
  onScale: (pixelsPerAngstrom: number) => void,
  { cameraPosition = [0, 0, 50], cameraTarget = [0, 0, 0], cameraFov = 50 }: Initial = {},
) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A 2D canvas is unavailable.');
  const { positions, slots, center, radius, diagonal } = model;
  const styles = model.styles.map(({ radius, color }) => ({
    radius, color: [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255),
  }));
  const bonds = { pairs: model.bonds, radius: model.bondRadius };
  const reference = diagonal * 1.4;
  const near = clamp(reference * .002, .01, .1);
  const far = Math.max(10000, reference * 100);
  const minimum = slots.length < 300 ? Math.max(1.8, reference * .28) : Math.max(.5, reference * .04);

  // As in setFile, the previous camera supplies only the direction and FOV.
  const [x, y, z] = cameraPosition.map((v, i) => v - cameraTarget[i]);
  const initialAz = Math.atan2(x, z);
  const initialEl = Math.atan2(y, Math.hypot(x, z));
  const tangent = Math.tan(cameraFov * Math.PI / 360);
  const target: Vec3 = [...center];
  let az = initialAz, el = initialEl;
  let width = 0, height = 0, left = 0, top = 0;
  let distance = 0, fit = 0, edited = false;
  let inset = { x: 0, y: 0, scale: 1 };
  let selected: number | null = null;
  let reframe: (() => void) | undefined;
  let anchor: ((x: number, y: number, r: number) => void) | undefined;
  const units = () => 2 * distance * tangent / (height * inset.scale);

  // Columns of the inverse camera transform, matching Three's +Y lookAt.
  const view = { elements: new Float64Array(16) };
  const m = view.elements;
  function updateView() {
    const sa = Math.sin(az), ca = Math.cos(az), se = Math.sin(el), ce = Math.cos(el);
    m[0] = ca;       m[4] = 0;  m[8] = -sa;
    m[1] = -sa * se; m[5] = ce; m[9] = -ca * se;
    m[2] = sa * ce;  m[6] = se; m[10] = ca * ce;
    for (let j = 0; j < 3; j++) m[12 + j] = -target[0]*m[j] - target[1]*m[4+j] - target[2]*m[8+j];
    m[14] -= distance;
  }

  // The rasterizer only reads perspective scales and view offsets.
  function projection(w: number, h: number, dx = 0, dy = 0) {
    const p = new Float64Array(16);
    p[0] = height * inset.scale / (w * tangent);
    p[5] = height * inset.scale / (h * tangent);
    p[8] = 2 * (dx - inset.x) / w;
    p[9] = -2 * (dy - inset.y) / h;
    return { elements: p };
  }

  // Render the same front surfaces just around the pointer. No full-screen
  // ID texture, Three raycaster or readback, even on high-DPR screens.
  let first: number | null = null;
  function pick(clientX: number, clientY: number, tolerance: number, double: boolean) {
    updateView();
    const side = tolerance * 2 + 1;
    const hits = new Uint32Array(side * side);
    const offset = projection(side, side, clientX - left - width/2, clientY - top - height/2);
    const draw = moleculeRaster(new ImageData(side, side), slots.length, hits);
    draw(positions, slots, styles, bonds, view, offset, near, far);
    let nearest = tolerance ** 2 + 1, atom = null;
    for (let i = 0; i < hits.length; i++) {
      if (!hits[i]) continue;
      const d = (i % side - tolerance) ** 2 + (Math.floor(i / side) - tolerance) ** 2;
      // A second tap can graze the same atom even over a neighbour.
      if (double && hits[i] - 1 === first && d <= tolerance ** 2) return first;
      if (d < nearest) { nearest = d; atom = hits[i] - 1; }
    }
    return atom;
  }

  // Measure the unframed subject once while projecting the floor shadow.
  // A phone sheet can then move the projection without changing the pose.
  const bounds = { left: 0, top: 0, right: 0, bottom: 0 };
  function shadow() {
    let min = Infinity, max = -Infinity, upper = Infinity, bottom = -Infinity;
    const f = height / (2 * tangent);
    for (let i = 0, j = 0; i < slots.length; i++, j += 3) {
      const x = positions[j], y = positions[j + 1], z = positions[j + 2];
      const depth = -(x*m[2] + y*m[6] + z*m[10] + m[14]);
      if (depth <= near) {
        if (i === selected) anchor?.(0, 0, 0);
        continue;
      }
      const scale = f / depth;
      const cx = width/2 + scale * (x*m[0] + z*m[8] + m[12]);
      const cy = height/2 - scale * (x*m[1] + y*m[5] + z*m[9] + m[13]);
      const r = styles[slots[i]].radius * scale;
      if (i === selected) anchor?.(
        left + width/2 + inset.x + inset.scale * (cx - width/2),
        top + height/2 + inset.y + inset.scale * (cy - height/2), inset.scale * r,
      );
      min = Math.min(min, cx - r);
      upper = Math.min(upper, cy - r);
      max = Math.max(max, cx + r);
      bottom = Math.max(bottom, cy + r);
    }
    bounds.left = left + min;
    bounds.top = top + upper;
    bounds.right = left + max;
    bounds.bottom = top + bottom;
    const span = (max - min) * inset.scale;
    const sx = width/2 + inset.x + inset.scale * (min + max - width)/2;
    const sy = height/2 + inset.y + inset.scale * (bottom - height/2);
    canvas.style.backgroundImage = span > 0
      ? `radial-gradient(ellipse ${span*.75}px ${span*.055}px at ${sx}px ${sy}px,#0005,transparent)`
      : 'none';
  }

  let image: ImageData | undefined;
  let draw: ReturnType<typeof moleculeRaster> | undefined;
  let lastScale = 0;
  function size(budget: number, limit: number) {
    const scale = Math.min(limit, Math.sqrt(budget / (width * height)));
    return [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale))];
  }

  // Retain only the motion buffer, and keep its resolution steady within a
  // zoom band. Dense close-ups cover more pixels with overlapping surfaces.
  function paint() {
    updateView();
    const close = distance < .55 * fit;
    const budget = slots.length >= 300 ? (close ? 72_000 : 220_000) : (close ? 150_000 : 440_000);
    const [w, h] = size(budget, 1);
    if (!draw || !image || image.width !== w || image.height !== h) {
      canvas.width = w;
      canvas.height = h;
      image = new ImageData(w, h);
      draw = moleculeRaster(image, slots.length);
    }
    draw(positions, slots, styles, bonds, view, projection(width, height), near, far);
    context!.putImageData(image, 0, 0);
    shadow();
    if (!lastScale) reframe?.();
    const pixels = 1 / units();
    if (lastScale !== pixels) { lastScale = pixels; onScale(pixels); }
  }

  // Refine offscreen in short strips. Input cancels the next strip, and
  // only the finished image replaces the current frame. The depth buffer
  // covers one strip instead of a second full-size supersampled image.
  function refine() {
    const [w, h] = size(2_000_000, 2);
    const result = new ImageData(w, h);
    const rows = Math.min(h, Math.max(1, Math.floor(96_000 / w)));
    // putImageData has copied the motion pixels to the canvas. Recycle
    // their storage for strip depth until this pass completes or is cancelled.
    const depth = image && image.data.length >= 4*w*rows
      ? new Float32Array(image.data.buffer, 0, w*rows)
      : new Float32Array(w*rows);
    image = undefined;
    draw = undefined;
    let y = 0;
    function strip() {
      const n = Math.min(rows, h - y);
      const part = new ImageData(result.data.subarray(4*w*y, 4*w*(y+n)), w, n);
      const p = projection(width, height*n/h, 0, height*((y+n/2)/h - .5));
      moleculeRaster(part, slots.length, undefined, depth)(positions, slots, styles, bonds, view, p, near, far);
      y += n;
      if (y < h) {
        settle = window.setTimeout(strip, 0);
      } else {
        settle = 0;
        canvas.width = w;
        canvas.height = h;
        context!.putImageData(result, 0, 0);
      }
    }
    strip();
  }

  const coast = createIsotropicCoast();
  const turn: [number, number, number, number] = [0, 0, 0, 1];
  let spinning = false, lastTime = 0;
  let raf = 0, settle = 0, disposed = false, paused = false, dirty = false;
  function stop() {
    spinning = false;
    coast.stop();
  }
  function rotate(yaw: number, pitch: number) {
    az -= yaw;
    el = clamp(el + pitch, -pole, pole);
  }
  function tick(time: number) {
    raf = 0;
    if (spinning) {
      spinning = coast.step(Math.max(0, time - lastTime) / 1000, turn) > 0;
      lastTime = time;
      const s = Math.hypot(turn[0], turn[1]);
      const a = s ? 2 * Math.atan2(s, turn[3]) / s : 0;
      rotate(turn[0] * a, turn[1] * a);
    }
    paint();
    if (spinning) schedule();
    else settle = window.setTimeout(refine, 100);
  }
  function schedule() {
    if (disposed) return;
    if (paused) { dirty = true; return; }
    clearTimeout(settle);
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function resize() {
    const rect = canvas.getBoundingClientRect();
    left = rect.left;
    top = rect.top;
    if (rect.width === width && rect.height === height) return;
    width = rect.width || 1;
    height = rect.height || 1;
    fit = fitSphere(radius, cameraFov, width / height).distance;
    if (!edited) distance = fit;
    lastScale = 0;
    schedule();
  }

  function pan(dx: number, dy: number, scale: number) {
    updateView();
    for (let i = 0; i < 3; i++) target[i] += (-dx * m[4*i] + dy * m[4*i+1]) * scale;
    edited = true;
    schedule();
  }
  function zoom(factor: number, x: number | null, y: number | null) {
    if (paused || !(factor > 0) || !Number.isFinite(factor)) return;
    const old = units();
    distance = clamp(distance * factor, Math.min(minimum, fit), Math.max(reference * 6, fit));
    if (x !== null && y !== null && Number.isFinite(x) && Number.isFinite(y)) {
      pan(x - left - width/2 - inset.x, y - top - height/2 - inset.y, units() - old);
    }
    edited = true;
    schedule();
  }
  let pinchUnits = 0;
  const machine = createGestureMachine(GESTURE, {
    verb: () => 'orbit',
    canManipulate: () => !disposed && !paused,
    isMoving: () => spinning,
    isIdle: () => !spinning,
    catchMotion: stop,
    beginGesture: noop,
    endGesture: noop,
    startDrag: () => { canvas.style.cursor = 'grabbing'; },
    orbitBy(dx, dy) {
      rotate(Math.PI * dx / height, Math.PI * dy / height);
      schedule();
    },
    dollyBy: dy => zoom(Math.exp(2 * dy / height), null, null),
    zoomBy(log, x, y) {
      // The arbiter reports the new midpoint first, then its translation.
      pinchUnits = units();
      zoom(Math.exp(log), x, y);
    },
    panBy(dx, dy) {
      pan(dx, dy, pinchUnits || units());
      pinchUnits = 0;
    },
    endDrag(velocity) {
      pinchUnits = 0;
      canvas.style.cursor = 'grab';
      if (!velocity || !allowCoast()) return;
      const speed = Math.hypot(velocity.vx, velocity.vy);
      if (speed * Math.PI / height < GESTURE.flickMinRadPerSec) return;
      const k = Math.min(Math.PI / height, GESTURE.maxOmega / speed);
      coast.begin([velocity.vx * k, velocity.vy * k, 0]);
      lastTime = performance.now();
      spinning = true;
      schedule();
    },
    emit(event) {
      if (event.type === 'play.toggleTray') onTap('play');
      if (event.type === 'canvas.tap' || event.type === 'canvas.doubleTap') {
        const double = event.type === 'canvas.doubleTap';
        const tolerance = event.pointerType === 'touch' ? 14 : event.pointerType === 'pen' ? 8 : 5;
        const atom = pick(event.clientX, event.clientY, tolerance, double);
        if (double && first === atom) {
          if (atom === null) zoom(.5, event.clientX, event.clientY);
          else onTap(atom, false, true);
        } else {
          first = atom;
          onTap(atom, !double && event.shiftKey);
        }
      }
    },
  });

  canvas.style.cursor = 'grab';
  const arbiter = attachGestureArbiter({ element: canvas, canvas, machine, onZoom: zoom });
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return {
    allowMotion: allowCoast,
    bounds,
    frame(next: ViewFraming) {
      if (inset.x === next.x && inset.y === next.y && inset.scale === next.scale) return;
      inset = next;
      schedule();
    },
    select(index: number | null, place: typeof anchor, resize: () => void) {
      reframe = resize;
      selected = index;
      anchor = place;
      if (index !== null) shadow();
    },
    pause(value: boolean) {
      paused = value;
      if (paused) {
        stop();
        dirty ||= !!(raf || settle);
        cancelAnimationFrame(raf);
        clearTimeout(settle);
        raf = settle = 0;
      } else if (dirty) {
        dirty = false;
        schedule();
      }
    },
    pose() {
      updateView();
      const cameraPosition: Vec3 = [target[0] + m[2]*distance, target[1] + m[6]*distance, target[2] + m[10]*distance];
      return { cameraPosition, cameraTarget: [...target] as Vec3, cameraFov, cameraViewportAspect: width / height };
    },
    reset() {
      stop();
      target.splice(0, 3, ...center);
      az = initialAz;
      el = initialEl;
      distance = fit;
      edited = false;
      schedule();
    },
    dispose() {
      disposed = true;
      arbiter.dispose();
      observer.disconnect();
      cancelAnimationFrame(raf);
      clearTimeout(settle);
      stop();
      image = undefined;
      draw = undefined;
    },
  };
}
