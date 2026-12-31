import { moleculeRaster } from '@atlas/scene/moleculeRaster';
import { fitSphere } from '../camera/fitSphere';
import { attachGestureArbiter, createGestureMachine } from '../camera/gestureArbiter';
import { GESTURE } from '../camera/gestureTokens';
import { createIsotropicCoast } from '../camera/isotropicCoast';
import type { ViewFraming } from '../camera/viewInset';
import type { DirectView } from './slice';
import type { DirectStructure } from './model';

type Vec3 = [number, number, number];
export type Initial = {
  cameraPosition?: readonly number[];
  cameraTarget?: readonly number[];
  cameraFov?: number;
  /** A home tile can shade the first raster before retiring its relay.
   * The next draw, input or disposal releases its patch immediately. */
  firstPaint?: (
    context: CanvasRenderingContext2D, image: ImageData, depth: Float32Array<ArrayBuffer>,
    draw: (raster: ReturnType<typeof moleculeRaster>) => void,
    x: number, y: number, resume: () => void, view: Float64Array, lens: Float64Array,
  ) => (() => void) | undefined;
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const pole = 89 * Math.PI / 180;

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
  onScale: (pixelsPerAngstrom: number, width: number) => void,
  { cameraPosition = [0, 0, 50], cameraTarget = [0, 0, 0], cameraFov = 50, firstPaint }: Initial = {},
) {
  const stage = canvas.parentElement!;
  const floor = stage.querySelector<HTMLElement>('.direct-shadow')!;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A 2D canvas is unavailable.');
  const { positions, slots, styles, center, radius, diagonal } = model;
  const bonds = { pairs: model.bonds, radius: model.bondRadius };
  // For an isolated atom the centres span zero. Use its visible diameter
  // for the zoom range so both wheel and pinch still have room to move.
  const reference = (diagonal || 2 * radius) * 1.4;
  const near = clamp(reference * .002, .01, .1);
  const far = Math.max(10000, reference * 100);
  const minimum = !diagonal ? radius + near : slots.length < 300 ? Math.max(1.8, reference * .28) : Math.max(.5, reference * .04);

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
  const lens = { elements: new Float64Array(16) };
  function projection(w: number, h: number, dx = 0, dy = 0) {
    const p = lens.elements;
    p[0] = height * inset.scale / (w * tangent);
    p[5] = height * inset.scale / (h * tangent);
    p[8] = 2 * (dx - inset.x) / w;
    p[9] = -2 * (dy - inset.y) / h;
    return lens;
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
  let pad = 0;
  function shadow() {
    updateView();
    pad = 0;
    let min = Infinity, max = -Infinity, upper = Infinity, bottom = -Infinity;
    const f = height / (2 * tangent);
    for (let i = 0, j = 0; i < slots.length; i++, j += 3) {
      const x = positions[j], y = positions[j + 1], z = positions[j + 2];
      const depth = -(x*m[2] + y*m[6] + z*m[10] + m[14]);
      const radius = styles[slots[i]].radius;
      if (depth <= radius) pad = Infinity;
      if (depth <= near) {
        if (i === selected) anchor?.(0, 0, 0);
        continue;
      }
      const scale = f / depth;
      // Keep offsets relative to the optical centre until placing the
      // shadow, panel bounds and selected atom in their screen spaces.
      const cx = scale * (x*m[0] + z*m[8] + m[12]);
      const cy = -scale * (x*m[1] + y*m[5] + z*m[9] + m[13]);
      const r = radius * scale;
      // Account for the front of an off-axis sphere, not just its centre
      // plane. Each stick lies inside the convex hull of its endpoint balls.
      const offset = Math.max(Math.abs(cx), Math.abs(cy));
      // With q = radius/depth and t = offset/f, the outer tangent is
      // f*(t + q*sqrt(1 + t² - q²))/(1 - q²). Bounding the root by
      // 1 + (t² - q²)/2 gives the excess over offset + r below.
      pad = r < f ? Math.max(pad, r * (r + offset)**2 / (2*(f*f - r*r))) : Infinity;
      if (i === selected) anchor?.(
        left + width/2 + inset.x + inset.scale * cx,
        top + height/2 + inset.y + inset.scale * cy, inset.scale * r,
      );
      min = Math.min(min, cx - r);
      upper = Math.min(upper, cy - r);
      max = Math.max(max, cx + r);
      bottom = Math.max(bottom, cy + r);
    }
    bounds.left = left + width/2 + min;
    bounds.top = top + height/2 + upper;
    bounds.right = left + width/2 + max;
    bounds.bottom = top + height/2 + bottom;
    const span = (max - min) * inset.scale;
    const sx = width/2 + inset.x + inset.scale * (min + max)/2;
    const sy = height/2 + inset.y + inset.scale * bottom;
    floor.style.transform = span > 0 ? `translate(${sx}px,${sy}px) scale(${span/200})` : 'scale(0)';
  }

  let lastScale = 0;
  let finishOpening: (() => void) | undefined;
  let motion: { image: ImageData; draw: ReturnType<typeof moleculeRaster>; x: number; y: number } | undefined;

  // putImageData copies its input. The next motion patch or supersampled
  // result can share the same allocation, even if a strip was interrupted.
  // The live colour and depth ranges never overlap. Release after a pause.
  let scratch: ArrayBuffer | undefined;
  let expiry = 0;
  function buffers(w: number, h: number, strip?: number) {
    const bytes = 4*w*h;
    clearTimeout(expiry);
    const depth = strip ?? w*h;
    const required = bytes + depth*4;
    if (!scratch || scratch.byteLength < required) {
      // Grow storage independently of the uploaded rectangle.
      const capacity = !strip && scratch ? Math.min(8 * canvas.width * canvas.height, scratch.byteLength * 1.5) : 0;
      scratch = new ArrayBuffer(Math.max(required, capacity));
    }
    return {
      image: new ImageData(new Uint8ClampedArray(scratch, 0, bytes), w, h),
      depth: new Float32Array(scratch, bytes, depth),
    };
  }

  // Round outwards on the full viewport's pixel grid. A moving patch stays
  // put while it remains a good fit for the visible model.
  function axis(length: number, pixels: number, shift: number, lo: number, hi: number,
                previous?: number, start?: number) {
    if (!Number.isFinite(pad)) return [0, pixels];
    const scale = pixels * inset.scale / length;
    const origin = pixels/2 + shift * pixels/length - length/2 * scale;
    const a = clamp(Math.floor(origin + (lo - pad) * scale), 0, pixels-1);
    const b = clamp(Math.ceil(origin + (hi + pad) * scale), a+1, pixels);
    if (previous === undefined) return [a, b-a];
    // Keep a little room for the next few frames. Shrink on zoom-out
    // with one band of slack so an edge oscillating across a boundary
    // does not rebuild the patch on every frame.
    const span = b-a;
    const size = previous >= span && previous - span < 64
      ? previous : Math.min(pixels, 32 * Math.ceil(span / 32));
    if (size === previous && start !== undefined && start <= a && start + size >= b) return [start, size];
    // Share the spare pixels between both edges so a centered zoom can
    // continue for several frames without moving or clearing the patch.
    return [clamp(Math.floor((a+b-size)/2), 0, pixels-size), size];
  }

  function region(budget: number, limit: number) {
    const scale = Math.min(limit, Math.sqrt(budget / (width * height)));
    const w = Math.max(1, Math.floor(width * scale)), h = Math.max(1, Math.floor(height * scale));
    const moving = limit === 1;
    const prior = moving && canvas.width === w && canvas.height === h ? motion : undefined;
    const [x, cols] = axis(width, w, inset.x, bounds.left-left, bounds.right-left,
      moving ? prior?.image.width ?? 0 : undefined, prior?.x);
    const [y, rows] = axis(height, h, inset.y, bounds.top-top, bounds.bottom-top,
      moving ? prior?.image.height ?? 0 : undefined, prior?.y);
    return { w, h, x, y, cols, rows };
  }

  type Region = ReturnType<typeof region>;
  function render(draw: ReturnType<typeof moleculeRaster>, { w, h, x, y, cols, rows }: Region) {
    // Subtract on the integer pixel grid before scaling. A rounding error
    // at a bond's exact midpoint can assign its colour to the wrong half.
    const offset = projection(width*cols/w, height*rows/h,
      width*(x+(cols-w)/2)/w, height*(y+(rows-h)/2)/h);
    draw(positions, slots, styles, bonds, view, offset, near, far);
  }

  let overlay: ((view: DirectView) => void) | undefined;
  let holdOverlay: ((value: boolean) => void) | undefined;
  function projectOverlay() {
    overlay?.({ m, width, height, inset, tangent, near, far });
  }

  function paint() {
    shadow();
    const close = distance < .55 * fit;
    const budget = slots.length >= 300 ? (close ? 72_000 : 220_000) : (close ? 150_000 : 440_000);
    const box = region(budget, 1);
    const { w, h, x, y, cols, rows } = box;
    // A resized viewport can match the previous refined backing dimensions.
    // Without a motion footprint, reset even when those dimensions coincide.
    if (!motion || canvas.width !== w || canvas.height !== h) {
      canvas.style.padding = '';
      canvas.width = w;
      canvas.height = h;
      motion = undefined;
    } else {
      // The new pixels replace the overlap. Only erase exposed edges.
      const { x: l, y: t, image } = motion;
      const { width: w, height: h } = image;
      if (l < x) context!.clearRect(l, t, x-l, h);
      if (l+w > x+cols) context!.clearRect(x+cols, t, l+w-x-cols, h);
      if (t < y) context!.clearRect(l, t, w, y-t);
      if (t+h > y+rows) context!.clearRect(l, y+rows, w, t+h-y-rows);
    }
    if (!motion || motion.image.width !== cols || motion.image.height !== rows) {
      const { image, depth } = buffers(cols, rows);
      if (firstPaint) {
        finishOpening = firstPaint(context!, image, depth, draw => render(draw, box), x, y, schedule, m, lens.elements);
        firstPaint = undefined;
      } else {
        motion = { image, draw: moleculeRaster(image, slots.length, undefined, depth), x, y };
      }
    }
    if (motion) {
      motion.x = x;
      motion.y = y;
      render(motion.draw, box);
      context!.putImageData(motion.image, x, y);
    }
    projectOverlay();
    if (!lastScale) reframe?.();
    const pixels = 1 / units();
    if (lastScale !== pixels) { lastScale = pixels; onScale(pixels, width); }
  }

  // Refine offscreen in short strips. Input cancels the next strip, and
  // only the finished image replaces the current frame. The depth buffer
  // covers one strip instead of a second full-size supersampled image.
  function refine() {
    const box = region(2_000_000, 2);
    const { w, h, x, y, cols, rows } = box;
    const stripRows = Math.min(rows, Math.max(1, Math.floor(96_000 / cols)));
    const { image: result, depth } = buffers(cols, rows, cols * stripRows);
    // Until the final blit, the canvas still contains the motion patch.
    // Retain its footprint so a gesture interrupting a strip can clear it.
    let row = 0;
    function strip() {
      box.y = y + row;
      box.rows = Math.min(stripRows, rows - row);
      // Let the browser's nested timer delay elapse during this strip.
      if (row + box.rows < rows) settle = window.setTimeout(strip, 0);
      const data = result.data.subarray(4*cols*row, 4*cols*(row + box.rows));
      const part = new ImageData(data, cols, box.rows);
      render(moleculeRaster(part, slots.length, undefined, depth), box);
      row += box.rows;
      if (row === rows) {
        settle = 0;
        motion = undefined;
        // Keep the full hit target but back only the visible patch.
        // Trim whole CSS pixels on an integral display grid, leaving
        // a transparent gutter for interpolation. Any fractional scale
        // needs the original canvas to preserve browser pixel rounding.
        const crop = w === 2*width && h === 2*height && Number.isInteger(window.devicePixelRatio);
        const trim = (n: number) => crop ? Math.max(0, Math.floor(n/2)-1) : 0;
        const l = trim(x), r = trim(w-x-cols), t = trim(y), b = trim(h-y-rows);
        if (crop) canvas.style.padding = `${t}px ${r}px ${b}px ${l}px`;
        canvas.width = w - 2*(l+r);
        canvas.height = h - 2*(t+b);
        context!.putImageData(result, x - 2*l, y - 2*t);
        expiry = window.setTimeout(() => { scratch = undefined; }, 2000);
      }
    }
    strip();
  }

  const coast = createIsotropicCoast();
  const turn: [number, number, number, number] = [0, 0, 0, 1];
  let spinning = false, held = false, lastTime = 0;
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
    if (spinning && time > lastTime) {
      spinning = coast.step((time - lastTime) / 1000, turn) > 0;
      lastTime = time;
      const s = Math.hypot(turn[0], turn[1]);
      const a = s ? 2 * Math.atan2(s, turn[3]) / s : 0;
      rotate(turn[0] * a, turn[1] * a);
    }
    paint();
    if (spinning) schedule();
    else if (!held && !raf && !finishOpening) settle = window.setTimeout(refine, 100);
  }
  function schedule() {
    if (disposed) return;
    finishOpening?.();
    finishOpening = undefined;
    if (paused) { dirty = true; return; }
    clearTimeout(settle);
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function resize() {
    const rect = stage.getBoundingClientRect();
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
    const next = clamp(distance * factor, Math.min(minimum, fit), Math.max(reference * 6, fit));
    if (next === distance) return;
    const old = units();
    distance = next;
    if (x !== null && y !== null && Number.isFinite(x) && Number.isFinite(y)) {
      return pan(x - left - width/2 - inset.x, y - top - height/2 - inset.y, units() - old);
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
    beginGesture() {
      held = true;
      clearTimeout(settle);
      holdOverlay?.(true);
    },
    endGesture() {
      held = false;
      holdOverlay?.(paused);
      if (!raf && !paused && !disposed && (motion || settle)) settle = window.setTimeout(refine, 100);
    },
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
      if (dx || dy) pan(dx, dy, pinchUnits || units());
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
  const arbiter = attachGestureArbiter({ element: stage, canvas, machine, onZoom: zoom });
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  resize();
  return {
    allowMotion: allowCoast,
    reframe() { reframe?.(); },
    overlay(listener?: typeof overlay, hold?: typeof holdOverlay) {
      overlay = listener;
      holdOverlay = hold;
      hold?.(held || paused);
      if (listener) {
        updateView();
        projectOverlay();
      }
    },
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
      holdOverlay?.(held || paused);
      if (paused) {
        stop();
        dirty ||= !!(raf || settle || motion);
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
      const cameraPosition = target.map((v, i) => v + m[4*i + 2]*distance) as Vec3;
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
      finishOpening?.();
      overlay = undefined;
      holdOverlay = undefined;
      clearTimeout(expiry);
      scratch = undefined;
      arbiter.dispose();
      observer.disconnect();
      cancelAnimationFrame(raf);
      clearTimeout(settle);
      stop();
      motion = undefined;
    },
  };
}
