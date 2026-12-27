/** Refresh gallery judgments via Lupi's existing Jev switcher when the key is on the Worker. */
import { FACETS, subjectHash, type FactsSubject, type EntryFacts, type PropertyEvidence } from '../packages/core/src/index';

export const EDGE_METHOD = 'switch-fit-v1';
const MAX_FITS = 24; // apps/mcp-worker/src/jev.ts
const ENDPOINT = 'https://lupi.live/v1/switch/judge';

export interface EdgeSubject {
  key: string;
  subject: FactsSubject;
  evidence?: PropertyEvidence;
}

/** Transpose the usual one-entry/many-facets request. Ask for an independent
 * fit per entry, never the single "best" choice or the query's intent. */
export async function edgeJudgments(inputs: EdgeSubject[], fetcher = fetch) {
  let model: string | undefined;
  const scores = new Map<string, EntryFacts['facts']>();
  for (let i = 0; i < inputs.length; i += MAX_FITS) {
    const batch = inputs.slice(i, i + MAX_FITS);
    const candidates = batch.map(({ key, subject, evidence }) => ({
      // The switch cache keys on candidate IDs, not on titles or formulas.
      key: `${key}:${subjectHash(subject)}`,
      title: [subject.title, subject.subtitle].filter(Boolean).join(' · ').slice(0, 120),
      formula: subject.formula, category: subject.category, atoms: subject.atoms,
      evidence, source: 'gallery', fit: true,
    }));
    for (const { key } of batch) scores.set(key, {});
    for (const { id, predicate, group } of FACETS) {
      const query = group === 'library'
        ? `Which gallery entry ${predicate}?`
        : `Which substance ${predicate}? Use the represented substance in ordinary conditions.`;
      if (query.length > 200) throw new Error(`Query too long for switcher: ${id}`);
      const response = await fetcher(ENDPOINT, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, candidates }), redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error(`Switcher failed on ${id} (HTTP ${response.status})`);
      const result = await response.json() as { configured?: boolean; model?: string; fit?: Record<string, number> };
      if (!result.configured || typeof result.model !== 'string' || !result.model || (model && result.model !== model)) {
        throw new Error(`Missing or inconsistent Jev model for ${id}`);
      }
      model = result.model;
      for (const [index, { key }] of batch.entries()) {
        const value = result.fit?.[candidates[index].key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
          throw new Error(`Missing or invalid Jev fit: ${key} / ${id}`);
        }
        scores.get(key)![id] = Math.round(value * 100) / 100;
      }
    }
  }
  return { scores, model };
}
