#!/usr/bin/env node
/**
 * Full-position viewer benchmark. Build @atlas/web first, then run
 * node tools/bench-million.mjs [--sizes=1000000,4000000] [--executable=/path/to/chromium]
 * [--out=directory] [--url=http://127.0.0.1:3000] [--timeout=60000] [--picker]
 * --picker clicks the real button and chooses immediately, without a sleep.
 * Default: populate the file input directly for a cold import.
 * Results are single-run latency measurements, one JSON line per frame.
 * Each fresh browser page uses the ordinary XYZ import and the actual viewer.
 * No simulation service, external files, saved state or network access required.
 */
import assert from 'node:assert/strict';
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { chromiumExecutable, LANE_ARGS } from './lib/browser-lanes.mjs';
import {
  assessRender,
  captureCanvas,
  configureHelpers,
  decodePng,
  detectBackend,
  foreground,
  imageStats,
} from './smoke/helpers.mjs';

const { values } = parseArgs({
  options: {
    picker: { type: 'boolean', default: false },
    sizes: { type: 'string', default: '1000000,4000000' },
    executable: { type: 'string' },
    timeout: { type: 'string', default: '60000' },
    out: { type: 'string' },
    url: { type: 'string' },
  },
});
const sizes = values.sizes.split(',').map(Number);
assert.ok(
  sizes.every((n) => [1_000_000, 4_000_000].includes(n)),
  'Expected 1000000 or 4000000 atoms',
);
assert.ok(Number(values.timeout) > 0 && Number.isFinite(Number(values.timeout)));
configureHelpers({ timeout: Number(values.timeout) });
const root = fileURLToPath(new URL('..', import.meta.url));
if (values.out) mkdirSync(values.out, { recursive: true });
const url = values.url && new URL(values.url);
if (url) assert.ok(url.href === 'https://lupi.live/' || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/$/.test(url.href), 'Use a local HTTP origin or https://lupi.live');
else assert.ok(existsSync(join(root, 'apps/web/dist/index.html')), 'Build @atlas/web before benchmarking');

// Tile the shipped Na4Cl4 conventional cell in real Å, with no vacancies,
// proxies or truncation. Write a plane at a time to bound generator memory.
function crystal(dir, atoms) {
  const starter = join(root, 'apps/apple/LupiKit/Sources/LupiData/Resources/starters/salt_cluster.xyz');
  const basis = readFileSync(starter, 'utf8')
    .trim()
    .split('\n')
    .slice(2)
    .map((line) => line.split(/\s+/));
  assert.equal(basis.length, 8);
  const size = atoms === 1_000_000 ? [50, 50, 50] : [100, 100, 50];
  assert.equal(
    size.reduce((n, v) => n * v, basis.length),
    atoms,
  );
  const period = 5.64;
  const [nx, ny, nz] = size;
  const axes = size.map((n, i) =>
    Array.from({ length: n }, (_, k) => basis.map((site) => (period * (k + 0.5) + Number(site[i + 1])).toFixed(2))),
  );
  const file = join(dir, 'rocksalt-' + atoms + '.xyz');
  const output = openSync(file, 'w');
  try {
    writeFileSync(
      output,
      atoms +
        '\nLattice="' +
        [nx * period, 0, 0, 0, ny * period, 0, 0, 0, nz * period].join(' ') +
        '" Properties=species:S:1:pos:R:3 charge=0 multiplicity=1\n',
    );
    for (let z = 0; z < nz; z++) {
      const lines = [];
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++) {
          for (let i = 0; i < basis.length; i++) {
            lines.push(basis[i][0] + ' ' + axes[0][x][i] + ' ' + axes[1][y][i] + ' ' + axes[2][z][i] + '\n');
          }
        }
      writeFileSync(output, lines.join(''));
    }
  } finally {
    closeSync(output);
  }
  return file;
}

// All timestamps use the same page clock. Observe worker delivery before the
// app handles the returned, transferred frame, without copying its buffers.
function instrument(atoms) {
  const report = (window.bench = { paints: {}, clicks: {}, draws: 0 });
  const now = () => performance.now();
  window.addEventListener(
    'change',
    (event) => {
      if (event.target.matches('#dropzone input[type=file]')) report.file = now();
    },
    true,
  );
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', ({ data }) => {
        if (data?.kind === 'volume') {
          report.volume = now();
          window.benchGrid = data.info.grid;
          report.gridAtoms = data.info.grid.atomCount;
          report.electrons = data.info.grid.electronCount;
          report.gridShape = data.info.grid.shape;
        }
        if (data?.kind === 'section' && data.section) {
          report.section = now();
          report.spacing = data.section.step;
        }
        if (data?.kind === 'reading') {
          report.reading = now();
          report.measurement = data.reading;
        }
        const frame = data?.type === 'frames' && data.frames?.[0];
        if (frame?.natoms !== atoms || report.frame != null) return;
        report.frame = now();
        report.source = {
          coords: frame.positions.length,
          types: frame.types.length,
          atomic: frame.typeSemantics.kind,
          units: frame.distanceSemantics.kind,
          periodic: frame.periodic,
        };
      });
    }
  };
  const progress = (label) =>
    console.debug('Lupi benchmark', label, Math.round(now() - report.frame), 'ms since frame delivery');
  window.addEventListener('lupi:diagram-ready', ({ detail }) => {
    if (report.diagram || detail.atomCount !== atoms) return;
    report.diagram = { time: now(), representedCount: detail.representedCount };
    // Retain the temporary canvas across the WebGL handoff. Read its pixels
    // only after measuring both the diagram and the complete viewer.
    window.benchDiagram = document.querySelector(`canvas[data-lupi-opening-atoms="${atoms}"]`);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        report.diagram.present = now();
      }),
    );
    progress('opening diagram');
  });
  window.addEventListener('lupi:first-frame', () => {
    if (report.frame == null) return;
    report.first ??= now();
    progress('first-frame event');
  });
  window.addEventListener('lupi:viewer-paint', ({ detail }) => {
    if (report.software || detail.atomCount !== atoms) return;
    report.software = { ...detail, time: now() };
    progress('software paint');
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        report.present = now();
      }),
    );
  });
  for (const name of ['drawElementsInstanced', 'drawArraysInstanced']) {
    const draw = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...args) {
      // A batch contains actual indexed quads. Only the final batch may
      // include padding, never count a reduced point or thumbnail draw.
      const quads = (name === 'drawElementsInstanced' ? args[1] : args[2]) / 6;
      const instances = args.at(-1);
      const atomDraw =
        report.frame &&
        args[0] === this.TRIANGLES &&
        Number.isInteger(quads) &&
        quads >= 1 &&
        quads <= 512 &&
        instances === Math.ceil(atoms / quads);
      if (atomDraw && !report.draw) progress('submitting ' + instances + ' × ' + quads + ' quads');
      const result = draw.apply(this, args);
      if (!atomDraw) return result;
      report.draws++;
      if (report.draw) return result;
      report.draw = now();
      report.instances = instances;
      report.quadsPerInstance = quads;
      progress('submitted');
      const fence = this.fenceSync(this.SYNC_GPU_COMMANDS_COMPLETE, 0);
      this.flush();
      const poll = () => {
        const status = this.clientWaitSync(fence, 0, 0);
        if (status === this.TIMEOUT_EXPIRED) return setTimeout(poll, 8);
        if (status === this.WAIT_FAILED || this.isContextLost()) throw new Error('Atom draw fence failed');
        report.gpu = now();
        progress('GPU fence signaled');
        this.deleteSync(fence);
      };
      setTimeout(poll, 0);
      return result;
    };
  }
  window.addEventListener(
    'click',
    (e) => {
      if (e.target.closest('#dropzone button')) report.picker = now();
      if (e.target.closest('button[aria-label="Subatomic view"]')) report.open ??= now();
      if (e.target.closest('.sub-measure')) report.resolve ??= now();
      const layer = e.target.closest('.sub-tabs button');
      if (layer) report.clicks[layer.textContent.trim().toLowerCase()] = now();
    },
    true,
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      if (e.target.matches('.sub-stage canvas')) report.tap = now();
    },
    true,
  );
  const observer = new MutationObserver(() => {
    if (report.open && document.querySelector('dialog.subatomic[open]')) {
      report.dialog = now();
      observer.disconnect();
    }
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
  window.addEventListener('lupi:subatomic-paint', ({ detail }) => {
    report.paints[detail.layer] ??= { ...detail, time: now() };
    if (detail.layer === 'cloud')
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          report.cloudPresent ??= now();
        }),
      );
  });
}

async function verifyDiagram(page, atoms) {
  const url = await page.evaluate(() => {
    const canvas = window.benchDiagram;
    delete window.benchDiagram;
    return canvas?.toDataURL();
  });
  assert.ok(url?.startsWith('data:image/png;base64,'), 'Missing opening canvas for ' + atoms + ' atoms');
  const png = Buffer.from(url.split(',')[1], 'base64');
  if (values.out) writeFileSync(join(values.out, atoms + '-diagram.png'), png);
  const image = decodePng(png);
  const stats = imageStats(image);
  const coverage = foreground(image).fraction;
  assert.ok(coverage >= 0.05 && stats.luminanceStd > 1, 'Opening diagram is blank or too small');
  return {
    size: [image.width, image.height],
    coverage: +coverage.toFixed(4),
    luminanceStd: +stats.luminanceStd.toFixed(2),
    colors: stats.distinctColors,
  };
}

// Compare the actual canvas with a capture where it is hidden. Do this
// after the timings so the CDP capture never contributes to a load metric.
async function verifyPixels(page, canvas, atoms, name) {
  assert.ok(canvas, name + ' canvas missing');
  await canvas.evaluate((el) => (el.dataset.smokeMain = '1'));
  try {
    const { image, png } = await captureCanvas(page, canvas);
    const stats = await assessRender(page, canvas, image, 0.05);
    if (values.out) writeFileSync(join(values.out, atoms + '-' + name + '.png'), png);
    assert.ok(
      stats.nonBlank && stats.foregroundFraction >= stats.minForeground,
      name + ' blank or below minimum pixel coverage: ' + JSON.stringify(stats),
    );
    let glRenderer;
    if (name === 'viewer') {
      const backend = await detectBackend(page);
      assert.equal(backend.probe, 'webgl2');
      glRenderer = backend.glRenderer;
    }
    return {
      glRenderer,
      size: stats.size,
      coverage: +stats.foregroundFraction.toFixed(4),
      contribution: +stats.canvasContribution.toFixed(4),
      luminanceStd: +stats.luminanceStd.toFixed(2),
      colors: stats.distinctColors,
    };
  } finally {
    await canvas.evaluate((el) => el.removeAttribute('data-smoke-main'));
  }
}

async function run(browser, origin, dir, atoms) {
  const file = crystal(dir, atoms);
  const page = await browser.newPage({ viewport: { width: 1024, height: 720 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(Number(values.timeout));
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on('console', (msg) => {
    if (msg.text().startsWith('Lupi benchmark')) console.error(atoms, msg.text());
    if (msg.type() === 'error' && /shader|WebGL|context lost/i.test(msg.text())) {
      errors.push(msg.text().slice(0, 500));
      console.error(errors.at(-1));
    }
  });
  page.on('crash', () => console.error('Chromium renderer crashed'));
  const read = () => page.evaluate(() => window.bench);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const ms = (end, start) => {
    assert.ok(Number.isFinite(end - start) && end >= start, 'Missing or out-of-order timing');
    return Math.round((end - start) * 10) / 10;
  };
  try {
    await page.addInitScript(instrument, atoms);
    await page.route('**/*', (route) => {
      const request = route.request();
      const target = new URL(request.url());
      if (target.origin !== origin || request.method() !== 'GET') return route.abort();
      if (target.pathname === '/v1/subatomic') return route.fulfill({ json: { configured: false } });
      return route.continue();
    });
    await page.goto(origin + '/?renderer=webgl2', { waitUntil: 'domcontentloaded' });
    console.error(atoms, 'selecting', statSync(file).size, 'XYZ bytes');
    if (values.picker) {
      const pending = page.waitForEvent('filechooser');
      await button('Choose molecular data files').click();
      await (await pending).setFiles(file);
    } else {
      await page.locator('#dropzone input[type=file]').setInputFiles(file);
    }
    await page.waitForFunction(() => window.bench.frame, null, { polling: 100 });
    const received = await read();
    assert.deepEqual(received.source, {
      coords: 3 * atoms,
      types: atoms,
      atomic: 'atomic-number',
      units: 'angstrom',
      periodic: true,
    });
    console.error(atoms, 'file to data', ms(received.frame, received.file), 'ms');
    await page.waitForFunction(() => window.bench.first && (window.bench.present || window.bench.gpu), null, {
      polling: 100,
    });
    await page.waitForFunction(() => window.bench.diagram?.present);
    const ready = await read();
    assert.equal(ready.diagram.representedCount, atoms, 'Opening diagram must cover the entire frame');
    if (ready.software) assert.equal(ready.software.representedCount, atoms);
    const viewer = await page.evaluate(async () => {
      const res = await window.__lupiViewerMcp.execute({ id: 'bench-state', tool: 'lupi.viewer_state', arguments: {} });
      const { atomCount, atomScale, rendererBackend } = res.result.viewer;
      return { atomCount, atomScale, rendererBackend };
    });
    assert.equal(viewer.atomCount, atoms);
    assert.equal(viewer.rendererBackend, 'webgl2');
    assert.equal(viewer.atomScale, 1);
    const canvas = page.locator('#lupi-viewer-canvas canvas:not([data-lupi-opening-atoms])');
    const pixels = {
      diagram: await verifyDiagram(page, atoms),
      viewer: await verifyPixels(page, canvas, atoms, 'viewer'),
    };
    await button('Subatomic view').click();
    await page.locator('dialog.subatomic[open]').waitFor();
    await page.waitForFunction(() => window.bench.cloudPresent || document.querySelector('.sub-empty[role=alert]'));
    const stage = page.locator('.sub-stage canvas');
    await stage.evaluate((canvas) => {
      const ctx = canvas.getContext('2d');
      const clear = ctx.clearRect.bind(ctx);
      canvas.benchDraws = 0;
      ctx.clearRect = (...args) => {
        canvas.benchDraws++;
        clear(...args);
      };
    });
    const field = await read();
    assert.equal(field.gridAtoms, atoms, 'Worker did not return a whole-frame volume');
    assert.equal(field.electrons, 14 * atoms, 'NaCl electron inventory disagrees');
    for (const layer of ['cloud', 'potential', 'density']) {
      if (layer !== 'cloud') await button(layer === 'potential' ? 'Potential' : 'Density').click();
      await page.waitForFunction((key) => !!window.bench.paints[key], layer);
      const painted = (await read()).paints[layer];
      assert.equal(painted.representedCount, atoms);
      assert.equal(
        painted.pointCount,
        field.gridShape.reduce((a, b) => a * b, 1),
      );
      pixels[layer] = await verifyPixels(page, stage, atoms, layer);
    }
    // Verify refinement through the public UI and tap away from a nucleus.
    // Report worker turnaround separately from the whole-frame layer paints.
    await page.getByRole('button', { name: /^Resolve around / }).click();
    await page
      .locator('.sub-caption output')
      .filter({ hasText: /^Direct ·/ })
      .waitFor();
    await button('Show whole frame').waitFor();
    pixels.direct = await verifyPixels(page, stage, atoms, 'direct');
    const box = await stage.boundingBox();
    await stage.click({ position: { x: box.width * 0.55, y: box.height * 0.51 } });
    const measurement = page.getByRole('region', { name: 'Direct measurement' });
    await measurement.waitFor();
    const b = await read();
    const { nearest, density, at } = b.measurement;
    assert.ok(Number.isInteger(nearest) && nearest >= 0 && nearest < atoms);
    assert.ok(at.length === 3 && at.every(Number.isFinite));
    assert.ok(Number.isFinite(density) && density > 0);
    assert.equal(await measurement.locator('output').textContent(), Number(density.toPrecision(5)) + ' e/Å³');
    assert.ok(b.spacing > 0 && b.spacing < 0.5);
    // Check the actual returned volume after all timed interactions.
    const integrals = await page.evaluate(() => {
      const grid = window.benchGrid;
      delete window.benchGrid;
      function integral(values) {
        let sum = 0;
        for (let i = 0; i < values.length; i++) sum += values[i];
        return sum * grid.step ** 3;
      }
      return {
        electrons: integral(grid.density),
        potentialRelativeError: integral(grid.potential) / grid.integratedPotential - 1,
      };
    });
    assert.ok(Math.abs(integrals.electrons / (14 * atoms) - 1) < 1e-6, 'Integrated electron count disagrees');
    assert.ok(Math.abs(integrals.potentialRelativeError) < 1e-6, 'Screened potential integral disagrees');
    const frames = () => stage.evaluate((canvas) => [window.__lupiPlay.state().frames, canvas.benchDraws]);
    await page.waitForTimeout(300);
    const idle = await frames();
    assert.ok(Number.isFinite(idle[0]) && idle[1] > 0);
    await page.waitForTimeout(750);
    assert.deepEqual(await frames(), idle, 'Stationary direct view kept rendering');
    await button('Show whole frame').click();
    await page.getByRole('button', { name: /^Resolve around / }).waitFor();
    // first-frame may be raised by a fallback timer. Require independent
    // evidence of a draw and either two frame boundaries or a GPU fence.
    const dataReady = Math.max(b.first, b.present ?? b.gpu);
    const cloud = b.paints.cloud;
    const result = {
      ...viewer,
      chromium: browser.version(),
      path: b.software?.backend ?? 'gpu',
      instances: b.instances,
      quadsPerInstance: b.quadsPerInstance,
      draws: b.draws,
      fileBytes: statSync(file).size,
      importMode: values.picker ? 'picker' : 'cold',
      pickerToFileMs: values.picker ? ms(b.file, b.picker) : undefined,
      pickerToDiagramPresentMs: values.picker ? ms(b.diagram.present, b.picker) : undefined,
      fileToDataMs: ms(b.frame, b.file),
      fileToDiagramMs: ms(b.diagram.time, b.file),
      fileToDiagramPresentMs: ms(b.diagram.present, b.file),
      diagramRepresentedCount: b.diagram.representedCount,
      dataToSoftwarePaintMs: b.software && ms(b.software.time, b.frame),
      dataToSoftwarePresentMs: b.software && ms(b.present, b.frame),
      dataToSubmitMs: b.draw && ms(b.draw, b.frame),
      dataToFenceMs: b.gpu && ms(b.gpu, b.frame),
      dataToFirstFrameMs: ms(b.first, b.frame),
      dataToReadyMs: ms(dataReady, b.frame),
      fileToReadyMs: ms(dataReady, b.file),
      openToDialogMs: ms(b.dialog, b.open),
      openToDataMs: ms(b.volume, b.open),
      openToCloudMs: ms(cloud.time, b.open),
      openToCloudPresentMs: ms(b.cloudPresent, b.open),
      potentialMs: ms(b.paints.potential.time, b.clicks.potential),
      densityMs: ms(b.paints.density.time, b.clicks.density),
      resolveToDataMs: ms(b.section, b.resolve),
      tapToDataMs: ms(b.reading, b.tap),
      directSpacingAngstrom: b.spacing,
      densityPerCubicAngstrom: density,
      representedCount: cloud.representedCount,
      integrals,
      gridShape: b.gridShape,
      pointCount: cloud.pointCount,
      pixels,
    };
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(
      'Timing snapshot',
      await read().catch(() => null),
      errors,
      await page
        .locator('body')
        .innerText({ timeout: 2000 })
        .then((t) => t.slice(-450))
        .catch(() => null),
    );
    throw error;
  } finally {
    await page.close();
    rmSync(file);
  }
}

const server = url
  ? null
  : await preview({ configFile: false, root: join(root, 'apps/web'), preview: { host: '127.0.0.1', port: 0 } });
const dir = mkdtempSync(join(tmpdir(), 'lupi-full-frame-'));
try {
  const origin = url ? url.origin : 'http://127.0.0.1:' + server.httpServer.address().port;
  const browser = await chromium.launch({
    args: LANE_ARGS.webgl2,
    executablePath: chromiumExecutable(values.executable) ?? undefined,
  });
  try {
    for (const atoms of sizes) await run(browser, origin, dir, atoms);
  } finally {
    await browser.close();
  }
} finally {
  await server?.close();
  rmSync(dir, { recursive: true, force: true });
}
