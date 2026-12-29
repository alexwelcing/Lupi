import { useEffect, useState } from 'react';
import {
  OMOL25_COLLECTIONS, omol25Collection, omolRecordId, omolStructurePath, parseOmolStructurePath,
  type Omol25CollectionId,
} from '@atlas/core/omol25';
import { omolRecords, omolStructureUrl } from '../molecules/providers/omol';
import { remoteOmolPage } from '../molecules/remoteOmol';
import { useLibraryQuery } from './useLibraryQuery';
import { exactOmolTerm, searchTerms } from './omolLookup';

type Id = Omol25CollectionId;
type Match = { rowIndex: number; formula: string; atomCount: number };
type Result = { rows: Match[]; total: number | null; partial: boolean; local?: boolean } | { error: string };
const PREVIEW = 3;
const VALIDATION_ROWS = omol25Collection('neutral-validation').sourceRows;

async function localFormula(term: string): Promise<Result> {
  const records = await omolRecords();
  if (records.length !== VALIDATION_ROWS) return { error: 'The complete neutral validation index is unavailable.' };
  const rows: Match[] = [];
  for (const record of records) {
    if (record.formula !== term) continue;
    const ref = parseOmolStructurePath(omolStructureUrl(record.id));
    if (ref?.collection !== 'neutral-validation') return { error: 'This index has no verified row links.' };
    rows.push({ rowIndex: ref.row, formula: record.formula, atomCount: record.natoms });
  }
  return { rows, total: rows.length, partial: false, local: true };
}

async function remoteMatches(collection: Id, term: string, signal: AbortSignal): Promise<Result> {
  const page = await remoteOmolPage({ collection, limit: PREVIEW, ...searchTerms(term), signal });
  const id = omolRecordId(term);
  if (page.dataset !== collection || page.offset !== 0 || page.rows.length > PREVIEW ||
      (page.matchedRows !== null && (!Number.isSafeInteger(page.matchedRows) ||
        page.rows.length !== Math.min(PREVIEW, page.matchedRows))) ||
      page.rows.some((row) => {
        const ref = parseOmolStructurePath(row.loadUrl);
        return ref?.collection !== collection || ref.row !== row.rowIndex ||
          (id ? row.configurationId !== id && row.propertyId !== id : row.formula !== term);
      })) {
    return { error: 'The provider returned inconsistent records.' };
  }
  return { rows: page.rows, total: page.matchedRows, partial: page.partial };
}

function Results({ term, describeError }: { term: string; describeError: (reason: unknown) => string }) {
  const [results, setResults] = useState<Partial<Record<Id, Result>>>({});
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const save = (id: Id, result: Result) => {
      if (!signal.aborted) setResults((old) => ({ ...old, [id]: result }));
    };
    const local = !omolRecordId(term);
    if (local) {
      void localFormula(term).then((result) => save('neutral-validation', result))
        .catch(() => save('neutral-validation', { error: 'The neutral validation index is unavailable.' }));
    }
    // Two independent requests at a time. An unavailable provider cannot
    // hold back local results or discard successes from other collections.
    const queue = OMOL25_COLLECTIONS.filter((c) => !local || c.id !== 'neutral-validation');
    async function search() {
      while (!signal.aborted) {
        const next = queue.shift();
        if (!next) return;
        try {
          save(next.id, await remoteMatches(next.id, term, signal));
        } catch (reason) {
          save(next.id, { error: describeError(reason) });
        }
      }
    }
    void search();
    void search();
    return () => controller.abort();
  }, [term, describeError]);

  const done = Object.keys(results).length;
  return (
    <section className="omol-cross-results" aria-label="Results by collection">
      <p className="student-result-count" role="status">{term} · {done} of {OMOL25_COLLECTIONS.length} collections checked</p>
      {OMOL25_COLLECTIONS.map(({ id, label, coverage }) => {
        const result = results[id];
        const browse = `/library/omol25?collection=${id}`;
        const more = `${browse}&q=${encodeURIComponent(term)}`;
        return (
          <section key={id} className="omol-cross-group" aria-label={label} aria-busy={!result}>
            <h3>{label} <small>{coverage === 'complete' ? 'All rows browsable' : 'Indexed preview'}</small></h3>
            {!result ? <p>Checking…</p> : 'error' in result ? (
              <p>{result.error} <a href={id === 'neutral-validation' && !omolRecordId(term)
                ? `${more}&view=facets` : more}>Try this collection</a></p>
            ) : (
              <>
                <p>
                  {result.total === null ? result.rows.length : result.total.toLocaleString()} {(result.total ?? result.rows.length) === 1 ? 'match' : 'matches'}{result.total === null ? ' shown' : ''}
                  {' · '}{result.local ? 'Complete local index' : result.partial || coverage === 'indexed-preview'
                    ? 'Partial provider index' : 'Provider index'}
                </p>
                {result.rows.slice(0, PREVIEW).map(({ rowIndex, formula, atomCount }) => {
                  const xyz = omolStructurePath(id, rowIndex);
                  return (
                    <div className="omol-cross-row" key={rowIndex}>
                      <a href={`${browse}&offset=${rowIndex}`}>{formula} · {atomCount} atoms · Row {rowIndex}</a>
                      <a href={`/?load=${encodeURIComponent(xyz)}`} aria-label={`Open ${label} row ${rowIndex}`}>Open</a>
                      <a href={xyz} download={`omol25-${id}-${rowIndex}.xyz`} aria-label={`Download XYZ for ${label} row ${rowIndex}`}>XYZ</a>
                    </div>
                  );
                })}
                {(result.total === null ? result.rows.length === PREVIEW : result.total > PREVIEW) && <a href={result.local ? `${more}&view=facets` : more}>
                  {result.local ? 'All exact matches and related formulas' : 'Browse matches'}
                </a>}
              </>
            )}
          </section>
        );
      })}
    </section>
  );
}

export function OmolSearch({ describeError }: { describeError: (reason: unknown) => string }) {
  const [query, update] = useLibraryQuery();
  const [text, setText] = useState(query.q);
  const term = exactOmolTerm(query.q);
  const next = exactOmolTerm(text);
  useEffect(() => { setText(query.q); }, [query.q]);

  return (
    <div className="omol-cross">
      <form className="omol-find" onSubmit={(event) => {
        event.preventDefault();
        if (next) update({ q: next, offset: 0 });
      }}>
        <label className="student-search">
          <span>Exact formula or ColabFit CO_ / PO_ ID</span>
          <input type="search" value={text} onChange={(event) => setText(event.target.value)} maxLength={80}
            placeholder="C₄H₁₄N₄OS₃" autoCapitalize="none" autoComplete="off" spellCheck={false} />
        </label>
        <button type="submit" className="student-secondary" disabled={!next}>Search</button>
      </form>
      {text.trim() && !next && <p role="alert">Use element symbols with correct capitalization, or a full record ID.</p>}
      <p className="library-coverage">
        Formulas search all {VALIDATION_ROWS.toLocaleString()} neutral validation rows locally. Other searches use Hugging Face indexes,
        which can cover only the first 5 GB, even for a browsable full split.
        A partial search can miss matches. Source coordinates in Å. Lupi infers bond lines.
      </p>
      {term ? <Results key={term} term={term} describeError={describeError} /> : (
        <button className="library-clear" type="button" onClick={() => update({ q: 'C4H14N4OS3' })}>
          Try the off-equilibrium sample
        </button>
      )}
    </div>
  );
}
