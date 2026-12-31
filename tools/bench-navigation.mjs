#!/usr/bin/env node
/**
 * Run against a built @atlas/web or an explicit loopback / public gallery origin.
 * node tools/bench-navigation.mjs --executable=/usr/bin/chromium --out=/tmp/nav --screenshots
 *   [--url=http://127.0.0.1:3000] [--profile=desktop|phone|both] [--duration=1500]
 *   [--timeout=30000] [--xyz=/local/frame.xyz] [--strict]
 *   [--field=density|potential] [--backend=webgl2|webgpu]
 *
 * One JSON line per gesture, with raw input/pose samples under --out.
 * activeHz counts changed camera renders within the scheduled move window.
 * gap statistics include the tail until the camera stops. firstMotionMs uses
 * the first dispatched move and the frame driver's finish timestamp. It
 * excludes physical input and display latency. --strict fails a jump larger
 * than 25% of the net gesture. The ordinary run reports those jumps too.
 */
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdirSync, openSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, devices } from 'playwright';
import { preview } from 'vite';
import { chromiumExecutable, LANE_ARGS } from './lib/browser-lanes.mjs';

const { values } = parseArgs({
  options: {
    executable: { type: 'string' },
    profile: { type: 'string', default: 'both' },
    duration: { type: 'string', default: '1500' },
    timeout: { type: 'string', default: '30000' },
    url: { type: 'string' },
    xyz: { type: 'string' },
    out: { type: 'string' },
    screenshots: { type: 'boolean' },
    strict: { type: 'boolean' },
    field: { type: 'string' },
    backend: { type: 'string', default: 'webgl2' },
  },
});
assert.ok(!values.field || ['density', 'potential'].includes(values.field));
assert.ok(['webgl2', 'webgpu'].includes(values.backend));
const profiles = values.profile === 'both' ? ['desktop', 'phone'] : [values.profile];
const duration = Number(values.duration);
const timeout = Number(values.timeout);
assert.ok(
  profiles.every((p) => ['desktop', 'phone'].includes(p)),
  'Choose desktop, phone or both',
);
assert.ok(Number.isFinite(duration) && duration >= 500 && duration <= 10000);
assert.ok(Number.isFinite(timeout) && timeout > 0);
assert.ok(!values.screenshots || values.out, 'Specify --out to save screenshots');
const url = values.url && new URL(values.url);
const web = fileURLToPath(new URL('../apps/web', import.meta.url));
if (url) {
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/$/.test(url.href);
  assert.ok(
    local || (url.href === 'https://lupi.live/' && !values.xyz),
    'Use loopback or the public lupi.live gallery',
  );
} else assert.ok(existsSync(join(web, 'dist/index.html')), 'Build @atlas/web first');
if (values.out) mkdirSync(values.out, { recursive: true });

function atomCount(file) {
  if (!file) return 953312;
  const fd = openSync(file, 'r');
  const header = Buffer.alloc(80);
  try {
    readSync(fd, header);
  } finally {
    closeSync(fd);
  }
  const count = Number(header.toString().split('\n')[0]);
  assert.ok(Number.isSafeInteger(count) && count > 0 && /\.xyz$/i.test(file), 'Use a single XYZ frame');
  return count;
}
const atoms = atomCount(values.xyz);

// Read the live camera only when Lupi's frame driver advances. Repeated
// requestAnimationFrame callbacks while Lupi sleeps are not rendered frames.
function observe() {
  const trace = (window.navigationTrace = { frames: [], input: [], paints: [] });
  const sample = () => {
    const state = window.__lupiPlay.state();
    if (state.rig && trace.frames.at(-1)?.frame !== state.frames) {
      const { position, target } = state.rig;
      // The finish job runs after rendering. Subtract the age because our
      // observer can run before the app on a slow animation frame.
      const t = performance.now() - state.frameDemand.lastFrameAgoMs;
      trace.frames.push({ t, frame: state.frames, position, target });
    }
  };
  const controller = new AbortController();
  window.addEventListener(
    'lupi:motion-paint',
    ({ detail }) => {
      const { atomCount, representedCount, primitives, drawMs } = detail;
      trace.paints.push({ t: performance.now(), atomCount, representedCount, primitives, drawMs });
    },
    { signal: controller.signal },
  );
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel']) {
    window.addEventListener(
      type,
      (event) => {
        if (type === 'pointermove' && !event.buttons) return;
        trace.input.push({ type, t: event.timeStamp, received: performance.now(), x: event.clientX, y: event.clientY });
      },
      { capture: true, passive: true, signal: controller.signal },
    );
  }
  let id;
  function tick() {
    sample();
    id = requestAnimationFrame(tick);
  }
  tick();
  window.finishTrace = () => {
    cancelAnimationFrame(id);
    controller.abort();
    sample();
    return trace;
  };
  return performance.timeOrigin;
}

// Dispatch at a fixed cadence independent of renderer acknowledgements.
// Awaiting every move would slow the test input whenever rendering stalls.
async function perform(cdp, gesture, { x, y, width }, origin) {
  const rotation = gesture === 'rotate' || gesture === 'drag';
  const pan = gesture === 'pan' || gesture === 'twoFingerPan';
  const touch = ['drag', 'pinch', 'twoFingerPan'].includes(gesture);
  // A mouse wheel produces a train of discrete notches, unlike the
  // continuous pointer stream used for the other five gestures.
  const steps = Math.round((duration * (gesture === 'wheel' ? 8 : 60)) / 1000);
  const travel = Math.round(Math.min(width * (rotation ? 0.34 : 0.14), rotation ? 300 : 104));
  const inputs = [];
  const dispatch = (phase, u) => {
    const stamp = Date.now();
    if (phase === 'move') inputs.push(stamp - origin);
    const timestamp = stamp / 1000;
    const dx = rotation || pan ? Math.round(travel * (u - 0.5)) : 0;
    if (touch) {
      const p = (offset, id) => ({ x: x + dx + offset, y, id, radiusX: 4, radiusY: 4, force: 0.7 });
      const distance = gesture === 'pinch' ? 50 + 32 * u : 50;
      const touchPoints = phase === 'end' ? [] : rotation ? [p(0, 1)] : [p(-distance, 1), p(distance, 2)];
      return cdp.send('Input.dispatchTouchEvent', {
        type: { start: 'touchStart', move: 'touchMove', end: 'touchEnd' }[phase],
        touchPoints,
        timestamp,
      });
    }
    if (gesture === 'wheel') {
      return cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x,
        y,
        deltaX: 0,
        deltaY: -300 / (steps + 1),
        timestamp,
      });
    }
    return cdp.send('Input.dispatchMouseEvent', {
      type: { start: 'mousePressed', move: 'mouseMoved', end: 'mouseReleased' }[phase],
      x: x + dx,
      y,
      button: 'left',
      buttons: phase === 'end' ? 0 : 1,
      modifiers: pan ? 8 : 0,
      clickCount: phase === 'move' ? 0 : 1,
      timestamp,
    });
  };
  const tasks = [];
  const schedule = (delay, phase, u) =>
    tasks.push(
      new Promise((resolve, reject) => {
        setTimeout(() => dispatch(phase, u).then(resolve, reject), delay);
      }),
    );
  if (gesture !== 'wheel') schedule(0, 'start', 0);
  for (let i = 0; i <= steps; i++) schedule(32 + (duration * i) / steps, 'move', i / steps);
  // Hold beyond the flick window to separate an intentional coast from drift.
  if (gesture !== 'wheel') schedule(duration + 192, 'end', 1);
  let timer;
  try {
    await Promise.race([
      Promise.all(tasks),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Input backlog exceeded timeout')), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  const maxDispatchGapMs = Math.max(...inputs.slice(1).map((time, i) => time - inputs[i]));
  return { start: inputs[0], end: inputs.at(-1), sent: inputs.length, maxDispatchGapMs };
}

const delta = (a, b) => a.map((v, i) => v - b[i]);
const norm = (v) => Math.hypot(...v);
const radius = (f) => norm(delta(f.position, f.target));
const direction = (f) => delta(f.position, f.target).map((v) => v / radius(f));
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const round = (v) => Math.round(10 * v) / 10;
function percentile(values, p) {
  if (!values.length) return null;
  return round([...values].sort((a, b) => a - b)[Math.ceil(p * values.length) - 1]);
}

function summarize(gesture, { frames, input, start, end, sent, paints, maxDispatchGapMs }) {
  const a = frames[0],
    b = frames.at(-1);
  const rotation = gesture === 'rotate' || gesture === 'drag';
  const pan = gesture === 'pan' || gesture === 'twoFingerPan';
  const value = rotation ? direction : pan ? (f) => f.target : (f) => [Math.log(radius(f))];
  const net = delta(value(b), value(a));
  const length = norm(net);
  const response = rotation
    ? (2 * Math.asin(Math.min(1, length / 2)) * 180) / Math.PI
    : pan
      ? (100 * length) / radius(a)
      : 100 * (1 - radius(b) / radius(a));
  const changed = [],
    gaps = [];
  let last = value(a),
    largest = 0,
    jumps = 0,
    reverse = 0;
  for (const frame of frames.slice(1)) {
    const current = value(frame);
    const step = delta(current, last);
    if (norm(step) <= 1e-7 * Math.max(1, length)) continue;
    const fraction = norm(step) / length;
    largest = Math.max(largest, fraction);
    if (fraction > 0.25) jumps++;
    reverse += Math.max(0, -dot(step, net) / (length * length));
    if (changed.length) gaps.push(frame.t - changed.at(-1).t);
    last = current;
    changed.push(frame);
  }
  const active = changed.filter((f) => f.t >= start && f.t <= end);
  const delivered = input.filter((event) => event.type === 'pointermove' || event.type === 'wheel');
  const firstPaint = paints.find((p) => p.t >= start);
  const drift = rotation ? norm(delta(a.target, b.target)) / radius(a) : norm(delta(direction(a), direction(b)));
  return {
    gesture,
    maxDispatchGapMs,
    motionPaints: paints.length,
    drawP95Ms: percentile(paints.map((p) => p.drawMs).filter(Number.isFinite), 0.95),
    firstPaintMs: firstPaint ? round(firstPaint.t - start) : null,
    minRepresented: paints.length ? Math.min(...paints.map((p) => p.representedCount)) : null,
    maxPrimitives: paints.length ? Math.max(...paints.map((p) => p.primitives)) : null,
    durationMs: round(end - start),
    sent,
    delivered: delivered.length,
    inputP95Ms: percentile(
      delivered.map((e) => e.received - e.t),
      0.95,
    ),
    firstMotionMs: changed.length ? round(changed[0].t - start) : null,
    activeHz: round((1000 * active.length) / (end - start)),
    activeFrames: active.length,
    motionFrames: changed.length,
    gapMedianMs: percentile(gaps, 0.5),
    gapP95Ms: percentile(gaps, 0.95),
    gapMaxMs: percentile(gaps, 1),
    over50Ms: gaps.filter((n) => n > 50).length,
    over100Ms: gaps.filter((n) => n > 100).length,
    lastMotionAfterInputMs: changed.length ? round(Math.max(0, changed.at(-1).t - end)) : null,
    largestStepPct: round(largest * 100),
    jumpsOver25Pct: jumps,
    reversePct: round(reverse * 100),
    response: round(response),
    unit: rotation ? 'deg' : pan ? '% of radius' : '% closer',
    radiusChangePct: round(100 * (radius(b) / radius(a) - 1)),
    // Unintended change of orbit center or view direction during flat gestures.
    driftPct: round(100 * Math.max(drift, rotation || pan ? Math.abs(radius(b) / radius(a) - 1) : 0)),
  };
}

function idle() {
  const s = window.__lupiPlay?.state();
  const visible = (canvas) => canvas?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  return (
    s?.firstFrame &&
    s.rig &&
    !s.rig.moving &&
    !s.frameDemand.awake &&
    visible(document.querySelector('#lupi-viewer-canvas canvas:not([data-lupi-motion])')) &&
    !visible(document.querySelector('canvas[data-lupi-motion]'))
  );
}

async function run(browser, base, profile) {
  const phone = profile === 'phone';
  const viewport = phone ? { width: 390, height: 844 } : { width: 1366, height: 768 };
  const page = await browser.newPage({
    viewport,
    serviceWorkers: 'block',
    ...(phone
      ? {
          screen: viewport,
          deviceScaleFactor: 3,
          hasTouch: true,
          isMobile: true,
          userAgent: devices['iPhone 13'].userAgent,
        }
      : {}),
  });
  page.setDefaultTimeout(timeout);
  const cdp = await page.context().newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const capture = (name) =>
    values.screenshots && page.screenshot({ path: join(values.out, profile + '-' + name + '.png') });
  try {
    await page.route('**/*', (route) => {
      const request = route.request();
      if (new URL(request.url()).origin !== base || request.method() !== 'GET') return route.abort();
      return route.continue();
    });
    await page.addInitScript(() => {
      window.addEventListener('lupi:viewer-paint', (e) => (window.navigationPaint = e.detail));
    });
    await page.goto(base + '/?renderer=' + values.backend + (values.xyz ? '' : '&sim=massive_1m'), {
      waitUntil: 'domcontentloaded',
    });
    if (values.xyz) {
      assert.equal(new URL(page.url()).origin, base, 'Local viewer redirected');
      await page.locator('#dropzone input[type=file]').setInputFiles(values.xyz);
    }
    await page.waitForFunction(idle, null, { polling: 100 });
    if (values.field) {
      await page.getByRole('button', { name: 'Fields', exact: true }).click();
      const panel = page.getByRole('region', { name: 'Field slice' });
      if (values.field === 'potential') await panel.getByRole('button', { name: 'Potential' }).click();
      await panel.getByText(values.field === 'potential' ? 'Electrostatic potential' : 'Electron density').waitFor();
      await page.waitForFunction(idle, null, { polling: 100 });
    }
    const info = await page.evaluate(() => {
      const canvas = document.querySelector('#lupi-viewer-canvas canvas:not([data-lupi-motion])');
      const rect = canvas.getBoundingClientRect();
      const gl = canvas.getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      const { atomCount, rendererBackend } = window.__lupiViewerMcp.status();
      return {
        atomCount,
        rendererBackend,
        adapter: gl?.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
        paint: window.navigationPaint,
        dpr: devicePixelRatio,
        canvas: [canvas.width, canvas.height],
        point: { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2), width: rect.width },
      };
    });
    assert.equal(info.atomCount, atoms);
    assert.equal(info.rendererBackend, values.backend);
    info.field = values.field;
    if (info.paint) assert.equal(info.paint.representedCount, atoms);
    console.error(profile, JSON.stringify({ ...info, viewport, chromium: browser.version() }));
    await capture('start');
    const actions = phone ? ['drag', 'twoFingerPan', 'pinch'] : ['rotate', 'pan', 'wheel'];
    for (const gesture of actions) {
      const timeOrigin = await page.evaluate(observe);
      const timing = await perform(cdp, gesture, info.point, timeOrigin);
      await page.waitForFunction(idle, null, { polling: 100 });
      const trace = { ...(await page.evaluate(() => window.finishTrace())), ...timing };
      const result = summarize(gesture, trace);
      console.log(JSON.stringify({ profile, field: values.field, atomCount: atoms, ...result }));
      if (values.out)
        writeFileSync(
          join(values.out, profile + '-' + gesture + '.json'),
          JSON.stringify({
            info: { ...info, profile, viewport, chromium: browser.version() },
            trace,
            result,
          }),
        );
      if (!(result.response > 1 && result.delivered > 0 && Number.isFinite(result.largestStepPct)))
        errors.push(gesture + ' did not move');
      if (trace.paints.some((p) => p.atomCount !== atoms || p.representedCount !== atoms || !(p.primitives > 0)))
        errors.push(gesture + ' invalid motion paint');
      if (result.reversePct > 3 || result.driftPct > 1) errors.push(gesture + ' reversed or drifted off axis');
      if (values.strict && !trace.paints.length) errors.push(gesture + ' did not use navigation layer');
      if (values.strict && result.lastMotionAfterInputMs > 250) errors.push(gesture + ' input queue exceeded 250 ms');
      if (values.strict && result.jumpsOver25Pct) errors.push(gesture + ' moved >25% in one step');
      await capture(gesture);
    }
    const pose = () =>
      page.evaluate(() => {
        const {
          frames,
          rig: { position, target },
        } = window.__lupiPlay.state();
        return { frames, position, target };
      });
    const before = await pose();
    await page.waitForTimeout(750);
    const after = await pose();
    assert.deepEqual(after, before, 'Idle camera drifted or viewer kept rendering');
    assert.deepEqual(errors, []);
    console.error(profile, 'idle OK');
  } finally {
    await page.close();
  }
}

const server = url ? null : await preview({ configFile: false, root: web, preview: { host: '127.0.0.1', port: 0 } });
try {
  const origin = url ? url.origin : 'http://127.0.0.1:' + server.httpServer.address().port;
  const browser = await chromium.launch({
    args: LANE_ARGS[values.backend],
    executablePath: chromiumExecutable(values.executable) ?? undefined,
  });
  try {
    for (const profile of profiles) await run(browser, origin, profile);
  } finally {
    await browser.close();
  }
} finally {
  await server?.close();
}
