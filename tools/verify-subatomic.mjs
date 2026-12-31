#!/usr/bin/env node
/**
 * Smoke an already-running Lupi + Rhizo deployment with public gallery water.
 * Fresh browser context, one explicit solve and one profile. No file input.
 *
 * node tools/verify-subatomic.mjs --url=http://127.0.0.1:3000
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { chromiumExecutable, LANE_ARGS } from './lib/browser-lanes.mjs';

const { values } = parseArgs({ options: {
  url: { type: 'string' },
  executable: { type: 'string' },
  evidence: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} });
if (values.help || !values.url) {
  console.log('Usage: node tools/verify-subatomic.mjs --url=<origin> [--executable=<chromium>] [--evidence=<directory>]');
  process.exit(values.help ? 0 : 2);
}
const url = new URL(values.url);
assert.ok(['http:', 'https:'].includes(url.protocol) && url.href === url.origin + '/',
  'Supply a bare HTTP(S) origin without credentials, path, query or fragment');
const endpoint = url.origin + '/v1/subatomic';
const solve = 'lupine.fields.v1', measure = 'lupine.probes.v1';
const water = {
  schema: solve, numbers: [8, 1, 1], charge: 0, multiplicity: 1,
  positions: [[0, 0, 0], [.2774, .8929, .2544], [.6068, -.2383, -.7169]].map(p => p.map(Math.fround)),
};
// The shorter of the two O–H axes starts at H 3 and ends at the origin.
// Permit only its public 10–90% and 1.0–3.5 Å sample points.
const hydrogen = water.positions[2];
const length = Math.hypot(...hydrogen);
const probes = Array.from({ length: 43 }, (_, i) => {
  const fraction = i < 17 ? 1 - (i + 2)/20 : -(i - 7)/(10*length);
  return hydrogen.map(x => x*fraction);
});

const browser = await chromium.launch({
  args: LANE_ARGS.webgl2,
  executablePath: chromiumExecutable(values.executable) ?? undefined,
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(90_000);
  const errors = [], posts = [];
  let allowed = null, profileHandle;
  page.on('pageerror', e => errors.push(e.message));
  // Block unrelated traffic and check the actual UI request before forwarding.
  await page.route('**/*', async route => {
    const request = route.request();
    const target = new URL(request.url());
    if (target.origin !== url.origin) return route.abort();
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (target.href !== endpoint || request.method() !== 'POST') return route.abort();
    try {
      const body = request.postDataJSON();
      assert.equal(body.schema, allowed);
      assert.equal(request.headers().authorization, undefined, 'Public water must work anonymously');
      if (allowed === solve) {
        assert.deepEqual(body, water);
      } else {
        assert.equal(allowed, measure);
        const { probes: points, schema, ...handle } = body;
        assert.equal(schema, measure);
        assert.deepEqual(handle, profileHandle);
        assert.equal(points.length, probes.length);
        assert.ok(points.every((p, i) => p.length === 3 &&
          p.every((x, j) => Number.isFinite(x) && Math.abs(x - probes[i][j]) < 1e-8)));
      }
      allowed = null;
      posts.push(body.schema);
    } catch {
      errors.push('Blocked unexpected subatomic submission');
      return route.abort();
    }
    return route.continue();
  });

  const button = name => page.getByRole('button', { name, exact: true });
  const click = name => button(name).click();
  const dialog = page.getByRole('dialog', { name: 'Subatomic view' });
  const stage = dialog.locator('.sub-stage canvas');
  const direct = dialog.getByLabel('Direct reading');
  const slider = dialog.getByRole('slider', { name: 'Probe position' });
  const pressed = async name => assert.equal(await button(name).getAttribute('aria-pressed'), 'true', name);
  const frames = () => stage.evaluate(canvas => [window.__lupiPlay.state().frames, canvas.smokeDraws]);
  async function submit(control, schema, result) {
    allowed = schema;
    await control.click();
    const failure = dialog.getByRole('alert');
    await result.or(failure).first().waitFor();
    assert.deepEqual(errors, []);
    if (await failure.isVisible()) throw new Error(await failure.innerText());
    assert.equal(posts.at(-1), schema);
  }

  await page.goto(url.origin + '/?sim=water&renderer=webgl2', { waitUntil: 'domcontentloaded' });
  await click('Subatomic view');
  await dialog.getByText('Water', { exact: true }).waitFor();
  await dialog.getByText('EEQ · scaled free atoms', { exact: true }).waitFor();
  await pressed('Electrons');
  assert.deepEqual(await dialog.locator('.sub-counts b').allTextContents(), ['8', '8', '10']);
  assert.equal(await dialog.getByRole('spinbutton').inputValue(), '0');
  assert.equal(await dialog.getByLabel('Spin multiplicity').inputValue(), '1');

  // Count actual stage paints as well as the underlying viewer's frame clock.
  await stage.evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const clear = ctx.clearRect.bind(ctx);
    canvas.smokeDraws = 0;
    ctx.clearRect = (...args) => { canvas.smokeDraws++; clear(...args); };
  });
  await click('Potential');
  await dialog.locator('.sub-stage .sub-outside-grid').waitFor();
  await pressed('Potential');
  assert.deepEqual([posts, errors], [[], []], 'Atomic preview must stay local');

  console.log('PASS · gallery water · local EEQ reference');
  const solved = page.waitForResponse(r => r.url() === endpoint && r.request().method() === 'POST');
  await submit(button('Calculate with Rhizo'), solve, dialog.getByText('SCF converged', { exact: true }));
  // Accept only the ephemeral handle for this solve, never an unrelated payload.
  const bytes = await (await solved).body();
  const end = 4 + bytes.readUInt32LE();
  const { calculationId, continuationBytes } = JSON.parse(bytes.toString('utf8', 4, end));
  assert.match(calculationId, /^[a-f0-9]{32}$/);
  profileHandle = { calculationId };
  if (continuationBytes !== undefined) {
    assert.ok(Number.isInteger(continuationBytes) && continuationBytes > 0 && continuationBytes <= 1_505_600);
    profileHandle.continuation = bytes.subarray(-continuationBytes).toString('base64url');
  }
  await pressed('Density change');
  assert.match(await dialog.locator('.sub-source').innerText(), /DF-RHF\/STO-3G/);
  console.log('PASS · neutral singlet · SCF converged');
  const axis = dialog.getByRole('button', { name: /^Measure axis/ });
  await submit(axis, measure, direct);
  assert.equal(await dialog.getByLabel('Measure from atom').inputValue(), '2');
  assert.match(await slider.getAttribute('aria-valuetext'), /^50%/);
  const midpoint = await direct.innerText();
  assert.equal(midpoint, '−0.5953 e/Å³');
  const pendingCsv = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /^Save CSV/ }).click();
  const download = await pendingCsv;
  const csv = await readFile(await download.path(), 'utf8');
  const rows = csv.trim().split(/\r?\n/).slice(1);
  assert.equal(rows.length, probes.length);
  assert.ok(rows.every(row => row.startsWith('3,H,1,O,') && row.includes('DF-RHF/STO-3G')));
  assert.ok(Math.abs(Number(rows[8].split(',')[11]) + .5953) < .00005);
  for (const value of Object.values(profileHandle)) assert.ok(!csv.includes(value));
  console.log('PASS · 43 CSV measurements · no solve handle');
  await click('Align slice');
  await dialog.locator('.sub-pin-guide').waitFor();
  if (values.evidence) {
    await download.saveAs(join(values.evidence, 'water-H3-O1.csv'));
    await dialog.locator('.sub-source').evaluate(el => el.closest('section').scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: join(values.evidence, 'water.png'), animations: 'disabled' });
  }
  await click('Potential');
  assert.match(await direct.innerText(), /^\+43\.37\d{2} V$/);
  await click('Beyond O 1');
  assert.match(await slider.getAttribute('aria-valuetext'), /^1\.8 Å/);
  assert.match(await direct.innerText(), /^−0\.741\d V$/);
  await slider.press('End');
  assert.match(await slider.getAttribute('aria-valuetext'), /^3\.5 Å/);
  await click('Between');
  await click('Density change');
  assert.equal(await direct.innerText(), midpoint);
  await click('Potential');
  await click('Show atomic reference');
  await pressed('Potential');
  assert.equal(await direct.isVisible(), false);
  await click('Show calculated fields');
  await pressed('Potential');
  await axis.click();
  assert.match(await direct.innerText(), /^\+43\.37\d{2} V$/);

  await page.waitForTimeout(300);
  const idle = await frames();
  assert.ok(Number.isFinite(idle[0]) && idle[1] > 0, 'Expected a rendered stage and a live viewer frame counter');
  await page.waitForTimeout(750);
  assert.deepEqual(await frames(), idle, 'A stationary view kept rendering');
  await dialog.getByRole('spinbutton').fill('1');
  await button('Calculate with Rhizo').waitFor();
  assert.equal(await direct.isVisible(), false, 'Changing charge must invalidate the solved state');
  await click('Back to molecule');
  await dialog.waitFor({ state: 'detached' });
  await button('Subatomic view').waitFor();
  await page.waitForFunction(previous => window.__lupiPlay.state().frames > previous, idle[0]);
  assert.deepEqual(errors, []);
  assert.deepEqual(posts, [solve, measure]);
  console.log('PASS · gallery water · midpoint ' + midpoint + ' · one solve, one profile · idle and exit verified');
} finally {
  await browser.close();
}
