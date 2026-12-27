import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { FACETS } from '../packages/core/src/index';
import { edgeJudgments } from './enrich-edge.mts';

const inputs = Array.from({ length: 36 }, (_, i) => ({
  key: `gallery:item${i}`,
  subject: { title: `Item ${i}`, subtitle: 'Sample', formula: 'H2O' },
  evidence: { phase: 'liquid' as const, density: 0.997 },
}));

test('asks every facet within the switcher limit and reads the fit for the right entry', async () => {
  const seen = new Map<string, Set<string>>();
  const { scores, model } = await edgeJudgments(inputs, async (_url, options) => {
    const { query, candidates } = JSON.parse(String(options?.body));
    assert.ok(candidates.length <= 24);
    const fit: Record<string, number> = {};
    for (const c of candidates) {
      assert.equal(c.fit, true);
      assert.equal(c.evidence.density, 0.997);
      const key = c.key.slice(0, c.key.lastIndexOf(':'));
      const questions = seen.get(key) ?? new Set();
      questions.add(query);
      seen.set(key, questions);
      fit[c.key] = key === 'gallery:item35' ? 0.873 : 0.125;
    }
    return Response.json({ configured: true, model: 'test', fit });
  });
  assert.equal(model, 'test');
  assert.equal(scores.size, inputs.length);
  for (const { key } of inputs) assert.equal(seen.get(key)?.size, FACETS.length);
  assert.equal(scores.get('gallery:item0')?.solvent, 0.13);
  assert.equal(scores.get('gallery:item35')?.solvent, 0.87);
});

test('rejects partial, invalid or mixed-version results before a cache can be written', async () => {
  for (const value of [undefined, 1.1, -0.2, '0.7', null]) {
    await assert.rejects(edgeJudgments(inputs.slice(0, 1), async (_url, options) => {
      const { candidates } = JSON.parse(String(options?.body));
      return Response.json({ configured: true, model: 'test', fit: { [candidates[0].key]: value } });
    }), /invalid Jev fit/);
  }
  let count = 0;
  await assert.rejects(edgeJudgments(inputs.slice(0, 1), async (_url, options) => {
    const { candidates } = JSON.parse(String(options?.body));
    return Response.json({ configured: true, model: String(++count), fit: { [candidates[0].key]: 0.8 } });
  }), /inconsistent Jev model/);
  await assert.rejects(edgeJudgments(inputs, async () => new Response(null, { status: 503 })), /HTTP 503/);
});
