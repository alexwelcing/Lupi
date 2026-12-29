import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  OMOL25_ATTRIBUTION_URL,
  OMOL25_MASTHEAD_BOND_SENTENCE,
  OMOL25_PAPER_URL,
  OMOL25_SHELF_LABELS,
  OMOL25_SHELVES,
  omol25Collection,
  omolRecordId,
  omolStructurePath,
  type OmolShelfId,
} from '@atlas/core/omol25';
import { FUNCTIONAL_GROUP_BY_ID, type FunctionalGroupId } from '../organicFunctionalGroups';
import { omolFacets, searchOmolValidationPage, type OmolFacets } from '../molecules/providers/omol';
import {
  FALLBACK_OMOL_COLLECTIONS,
  OmolSlowError,
  RemoteOmolWarmingError,
  remoteOmolHit,
  remoteOmolManifest,
  remoteOmolPage,
  type RemoteOmolCollectionId,
  type RemoteOmolPage,
} from '../molecules/remoteOmol';
import type { MoleculeHit } from '../molecules/types';
import { LibraryCard } from './LibraryCard';
import { openLibraryHit, useLibraryHandoff } from './openHit';
import { ElementChips } from '../switcher/ElementChips';
import { OmolOpenerStatus, OmolPickTiles, useOmolOpener } from '../landing/OmolShelf';
import { OMOL_PICKS } from '../landing/omolShelf.data';
import { trackLibrarySearch } from './trackLibrarySearch';
import { exactOmolTerm, searchTerms } from './omolLookup';
import './omol-catalog.css';
import { useLibraryQuery } from './useLibraryQuery';

const OmolSearch = lazy(() => import('./OmolSearch').then((module) => ({ default: module.OmolSearch })));

// ColabFit landing pages with the complete source files. Never prefetch a shard.
const FULL_SOURCES: Partial<Record<RemoteOmolCollectionId, { dataset: string; size: string }>> = {
  'all-train-preview': { dataset: 'DS_bzcf331ql8ji_0', size: '305.6 GB' },
  'train-4m-preview': { dataset: 'DS_k8m3sm6ves4u_0', size: '12.3 GB' },
  'validation-preview': { dataset: 'DS_lcjsp7ctc1hy_0', size: '14.2 GB' },
};
const PAGE_SIZE = 24;
const FACET_PAGE = 36;
const DEBOUNCE_MS = 260;
const VALIDATION_ROWS = omol25Collection('neutral-validation').sourceRows;

export const OMOL_SLOW_COPY = 'OMol25’s host is slow to answer. Try again in a moment.';
const OMOL_UNREACHABLE_COPY = 'OMol25 could not be reached right now. Try again in a moment.';
const OMOL_OPEN_FAILED_COPY = 'That structure didn’t open. Try again in a moment.';

/**
 * What a failed OMol25 request tells the visitor. The warming sentence keeps
 * the edge's retry hint; a timeout, an abort or anything else gets a plain
 * sentence, never the raw transport text.
 */
export function omolErrorCopy(reason: unknown): string {
  if (reason instanceof RemoteOmolWarmingError) {
    return `The upstream search index is warming. Browsing still works. Retry this query in about ${reason.retryAfterSeconds} seconds.`;
  }
  if (reason instanceof OmolSlowError) return OMOL_SLOW_COPY;
  const name = (reason as { name?: unknown } | null)?.name;
  if (name === 'AbortError' || name === 'TimeoutError') return OMOL_SLOW_COPY;
  return OMOL_UNREACHABLE_COPY;
}

export function compactCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 1 : 2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1)}K`;
  return value.toLocaleString();
}

function isRemoteCollection(value: string | null): value is RemoteOmolCollectionId {
  return value !== null && FALLBACK_OMOL_COLLECTIONS.some((collection) => collection.id === value);
}

export function Omol25Collection() {
  const [query, update] = useLibraryQuery();
  const facets = query.view === 'facets';
  const across = query.view === 'search';
  return (
    <div>
      <details className="omol-picks">
        <summary>Featured structures, methods and sources</summary>
        <OmolMasthead />
        <FeaturedShelves />
      </details>
      <div className="student-filters library-chips omol-views" role="group" aria-label="OMol25 view">
        <button type="button" aria-pressed={!facets && !across} onClick={() => update({ view: null, q: across ? '' : query.q, offset: 0 })}>
          Browse
        </button>
        <button type="button" aria-pressed={across} onClick={() => update({ view: 'search', q: across ? query.q : '', offset: 0 })}>
          Search all five
        </button>
        <button type="button" aria-pressed={facets} onClick={() => update({ view: 'facets', q: omolRecordId(query.q) ? '' : query.q, offset: 0 })}>
          Neutral validation filters <small>{compactCount(VALIDATION_ROWS)}</small>
        </button>
      </div>
      {across ? (
        <Suspense fallback={<p role="status">Loading search…</p>}>
          <OmolSearch describeError={omolErrorCopy} />
        </Suspense>
      ) : facets ? <FacetedValidation /> : <RemoteBrowser />}
    </div>
  );
}

export function OmolMasthead() {
  return (
    <header className="library-masthead">
      <p className="student-eyebrow">Meta FAIR Chemistry · CC BY 4.0</p>
      <h2>Open Molecules 2025</h2>
      <p>
        Source DFT coordinates (ωB97M-V/def2-TZVPD) streamed one page at a time from the public ColabFit conversions.
        Lupi pages rows on demand and keeps {OMOL_PICKS.length} hand-picked rows, credited, for its shelves. Nearly all
        OMol25 geometries are snapshots away from a minimum. {OMOL25_MASTHEAD_BOND_SENTENCE}{' '}
        <a href={OMOL25_PAPER_URL} target="_blank" rel="noreferrer">
          Paper ↗
        </a>{' '}
        <a href={OMOL25_ATTRIBUTION_URL} target="_blank" rel="noreferrer">
          Source ↗
        </a>
      </p>
    </header>
  );
}

/** The featured picks, one shelf at a time: ink tiles that open the same-origin copy. */
export function FeaturedShelves() {
  const [shelf, setShelf] = useState<OmolShelfId>(OMOL25_SHELVES[0]);
  const opener = useOmolOpener();
  const counts = useMemo(() => new Map(OMOL25_SHELVES.map((id) => [id, OMOL_PICKS.filter((pick) => pick.shelf === id).length])), []);
  const picks = useMemo(() => OMOL_PICKS.filter((pick) => pick.shelf === shelf), [shelf]);
  return (
    <section className="omol-shelf omol-shelf--library" aria-labelledby="omol-featured-title">
      <div className="library-section-head">
        <h3 id="omol-featured-title">Featured picks</h3>
        <p>{OMOL_PICKS.length} neutral-validation rows kept as credited copies, each with a sha256 receipt.</p>
      </div>
      <div className="student-filters library-chips" role="group" aria-label="OMol25 shelves">
        {OMOL25_SHELVES.filter((id) => (counts.get(id) ?? 0) > 0).map((id) => (
          <button key={id} type="button" aria-pressed={shelf === id} onClick={() => setShelf(id)}>
            {OMOL25_SHELF_LABELS[id]} <small>{counts.get(id)}</small>
          </button>
        ))}
      </div>
      <OmolPickTiles
        picks={picks}
        entry="library"
        opener={opener}
        label={OMOL25_SHELF_LABELS[shelf]}
      />
      <OmolOpenerStatus opener={opener} />
    </section>
  );
}

/** Keep at most four metadata pages in this browser. Never cache an error or coordinates. */
const PAGE_TTL_MS = 5 * 60_000;
const MAX_PAGES = 4;

export function RemoteBrowser() {
  const [query, update] = useLibraryQuery();
  const handoff = useLibraryHandoff();
  const collectionId = isRemoteCollection(query.collection) ? query.collection : 'neutral-train';
  const [collections, setCollections] = useState(FALLBACK_OMOL_COLLECTIONS);
  const [text, setText] = useState(query.q);
  const [result, setResult] = useState<{ key: string; page?: RemoteOmolPage; error?: string }>();
  const [retry, setRetry] = useState(0);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string>();
  const cache = useRef(new Map<string, { expires: number; page: RemoteOmolPage }>());
  const requestId = useRef(0);
  const top = useRef<HTMLDivElement>(null);
  const key = JSON.stringify([collectionId, query.q, query.offset]);
  const collection = collections.find((item) => item.id === collectionId)!;
  const source = omol25Collection(collectionId);
  const full = FULL_SOURCES[collectionId];
  const maxRow = collection.indexedRows - 1;

  useEffect(() => {
    let alive = true;
    remoteOmolManifest().then((manifest) => {
      if (alive) setCollections(FALLBACK_OMOL_COLLECTIONS.map((item) => ({
        ...item, ...manifest.collections.find((live) => live.id === item.id), label: item.label,
      })));
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    setText(query.q);
  }, [query.q]);

  useEffect(() => {
    const id = ++requestId.current;
    setOpenError(undefined);
    setOpening(null);
    const cached = cache.current.get(key);
    if (query.offset > maxRow) {
      setResult({ key, error: 'That position is outside this collection’s public index.' });
    } else if (cached && cached.expires > Date.now()) {
      setResult({ key, page: cached.page });
    } else {
      setResult(undefined);
      remoteOmolPage({ collection: collectionId, offset: query.offset, limit: PAGE_SIZE, ...searchTerms(query.q) })
        .then((page) => {
          if (id !== requestId.current) return;
          if (page.dataset !== collectionId || page.offset !== query.offset || page.rows.length > PAGE_SIZE ||
              page.rows.some((row) => !Number.isSafeInteger(row.rowIndex) || row.rowIndex < 0 || row.rowIndex > maxRow ||
                row.loadUrl !== omolStructurePath(collectionId, row.rowIndex))) {
            throw new Error('Unexpected OMol25 page');
          }
          const pages = cache.current;
          pages.delete(key);
          if (pages.size >= MAX_PAGES) pages.delete(pages.keys().next().value!);
          pages.set(key, { page, expires: Date.now() + PAGE_TTL_MS });
          setResult({ key, page });
          trackLibrarySearch({ collection: 'omol25', source: collectionId, hasQuery: Boolean(query.q), elementCount: 0, resultCount: page.returnedRows });
        })
        .catch((reason: unknown) => {
          if (id === requestId.current) setResult({ key, error: omolErrorCopy(reason) });
        });
    }
    return () => { requestId.current = id + 1; };
  }, [collectionId, key, maxRow, query.offset, query.q, retry]);

  const loading = result?.key !== key;
  const page = loading ? undefined : result?.page;
  const error = loading ? undefined : result?.error;
  const term = text.trim();
  const rowNumber = /^(?:#|row[ =]+)?(\d+|\d{1,3}(?:,\d{3})+)$/i.exec(term);
  const rowIndex = rowNumber ? Number(rowNumber[1].replace(/,/g, '')) : null;
  const exact = exactOmolTerm(term);
  const pending = term !== query.q;
  const filter = pending ? term.toLowerCase() : '';
  const rows = (page?.rows ?? []).filter((row) => !filter || (rowNumber
    ? row.rowIndex === rowIndex
    : [row.formula, row.name, row.configurationId, row.propertyId, ...row.elements]
      .some((value) => value?.toLowerCase().includes(filter))));
  const matches = page?.matchedRows;
  const total = query.q ? matches : collection.indexedRows;
  const pageEnd = query.offset + (page?.rows.length ?? 0);
  const canNext = page && (total == null ? page.rows.length === PAGE_SIZE : query.offset + PAGE_SIZE < total);
  const fromScreen = Boolean(filter) || total == null;
  const randomPool = fromScreen ? rows.length : total;
  const show = (offset: number, q = query.q) => {
    setText(q);
    update({ offset, q });
  };
  const goToPage = (offset: number) => {
    show(offset);
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView({ block: 'start' });
  };
  const validation = () => update({ view: 'facets', collection: 'neutral-validation', elements: [], groups: [], q: exact ?? term, offset: 0 });

  const open = async (hit?: MoleculeHit) => {
    if (opening) return;
    const id = requestId.current;
    setOpening(hit?.id ?? 'random');
    setOpenError(undefined);
    try {
      if (!hit) {
        const { uniformRandomInt } = await import('../molecules/randomOmol');
        if (id !== requestId.current) return;
        const index = uniformRandomInt(randomPool);
        const row = fromScreen ? rows[index] : (await remoteOmolPage({
          collection: collectionId, offset: index, limit: 1, ...searchTerms(query.q),
        })).rows[0];
        if (id !== requestId.current) return;
        if (!row || row.loadUrl !== omolStructurePath(collectionId, row.rowIndex) || (!fromScreen && !query.q && row.rowIndex !== index)) {
          throw new Error('No matching row');
        }
        hit = remoteOmolHit(row);
      }
      await openLibraryHit(hit, handoff);
    } catch (reason) {
      if (id === requestId.current) {
        setOpenError(reason instanceof RemoteOmolWarmingError || reason instanceof OmolSlowError ? omolErrorCopy(reason) : OMOL_OPEN_FAILED_COPY);
      }
    } finally {
      if (id === requestId.current) setOpening(null);
    }
  };

  return (
    <div className="library-browser omol-browser">
      <div className="student-filters library-chips omol-splits" role="group" aria-label="OMol25 collection">
        {collections.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={collectionId === option.id}
            onClick={() => update({ collection: option.id, offset: 0 })}
            title={option.description}
          >
            {option.label} <small>{compactCount(option.indexedRows)}{option.coverage === 'indexed-preview' ? ' preview' : ''}</small>
          </button>
        ))}
      </div>
      <p className="library-coverage">
        <strong>{collection.coverage === 'complete' ? 'Complete split' : 'Indexed preview'}</strong>
        {' · '}{collection.indexedRows.toLocaleString()} of {(collection.sourceRows ?? source.sourceRows).toLocaleString()} rows
        {' · '}<a href={`https://huggingface.co/datasets/${source.repo}`} target="_blank" rel="noreferrer">{source.repo} ↗</a>
        {page?.sourceRevision && (
          <> · <a href={`https://huggingface.co/datasets/${source.repo}/tree/${page.sourceRevision}`} target="_blank" rel="noreferrer">Page revision {page.sourceRevision.slice(0, 8)} ↗</a></>
        )}
        {full && (
          <> · <a href={`https://materials.colabfit.org/id/${full.dataset}`} target="_blank" rel="noreferrer">
            Full source at ColabFit · {full.size} Parquet
          </a></>
        )}
      </p>
      {query.q && page?.partial && <p className="library-coverage">
        Search covers a partial provider index. More matches may exist outside it.
      </p>}
      <form className="omol-find" onSubmit={(event) => {
        event.preventDefault();
        if (rowIndex !== null) show(rowIndex, '');
        else if (collectionId === 'neutral-validation' && term && !omolRecordId(term)) validation();
        else if (term === query.q && error) setRetry((n) => n + 1);
        else show(0, exact ?? term);
      }}>
        <label className="student-search">
          <span>Formula, text or row 0–{maxRow.toLocaleString()}</span>
          <input type="search" value={text} maxLength={80} autoComplete="off" spellCheck={false}
            autoCapitalize="none" placeholder="C6H6 or a row number" onChange={(event) => setText(event.target.value)} />
        </label>
        <button type="submit" className="student-secondary" disabled={rowIndex !== null && rowIndex > maxRow}>
          {rowNumber ? 'Go to row' : 'Search'}
        </button>
      </form>
      {rowIndex !== null && rowIndex > maxRow && <p className="finder-error" role="alert">Last indexed row is {maxRow.toLocaleString()}.</p>}
      {filter && !rowNumber && (
        <p className="library-coverage">
          Filtering this page by formula, text or record ID. Search {collectionId === 'neutral-validation'
            ? 'the full neutral validation index by formula, element or group'
            : 'the collection by exact formula, record ID or text'}.
        </p>
      )}
      <div className="omol-row-actions">
        <button type="button" className="library-clear" onClick={() => void open()} disabled={!page || opening !== null || randomPool <= 0}>
          {opening === 'random' ? 'Opening…' : fromScreen ? 'Random on page' : 'Random row'}
        </button>
        {exact && <button type="button" className="library-clear" onClick={() => update({ view: 'search', q: exact, offset: 0 })}>
          Check all five for {exact}
        </button>}
        {(query.q || filter || query.offset > 0) && <button type="button" className="library-clear" onClick={() => show(0, '')}>Browse from start</button>}
        {!query.q && !filter && <button type="button" className="library-clear" onClick={() => show(maxRow, '')}>Last row</button>}
      </div>
      {error && (
        <div>
          <p className="finder-error" role="alert">{error}</p>
          <button type="button" className="library-clear" onClick={() => setRetry((n) => n + 1)}>Retry</button>
          {query.q && !omolRecordId(term) && <button type="button" className="library-clear" onClick={validation}>Search neutral validation locally</button>}
        </div>
      )}
      {openError && <p className="finder-error" role="alert">{openError}</p>}
      <div className="omol-page" ref={top} tabIndex={-1}>
        <p className="student-result-count" role="status">
          {loading ? 'Loading source rows…' : error ? 'Rows unavailable' : filter ? `${rows.length} matches on this page`
            : rows.length ? `${(query.offset + 1).toLocaleString()}–${pageEnd.toLocaleString()}${total == null ? '' : ' of ' + total.toLocaleString()}`
              : 'No rows'}
        </p>
        {page && (
          <div className="library-pager">
            <button type="button" className="student-secondary" disabled={!query.offset} onClick={() => goToPage(Math.max(0, query.offset - PAGE_SIZE))}>Previous</button>
            <button type="button" className="student-secondary" disabled={!canNext} onClick={() => goToPage(query.offset + PAGE_SIZE)}>Next</button>
          </div>
        )}
      </div>
      {page && !page.rows.length && (
        <div className="student-empty">
          <h3>No matching rows here</h3>
          <p>Try a different formula or the element filters in neutral validation.</p>
        </div>
      )}
      <div className="library-grid">
        {rows.map((row) => {
          const hit = remoteOmolHit(row);
          return <LibraryCard key={hit.id} hit={hit} busy={opening === hit.id} onOpen={open} />;
        })}
      </div>
      {page && rows.length > 0 && (
        <div className="library-pager">
          <button type="button" className="student-secondary" onClick={() => top.current?.focus()}>Back to results</button>
          {canNext && <button type="button" className="student-secondary" onClick={() => goToPage(query.offset + PAGE_SIZE)}>Next page</button>}
        </div>
      )}
    </div>
  );
}

export function FacetedValidation() {
  const [query, update] = useLibraryQuery();
  const handoff = useLibraryHandoff();
  const [facets, setFacets] = useState<OmolFacets | null>(null);
  const [facetError, setFacetError] = useState(false);
  const [indexError, setIndexError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [text, setText] = useState(query.q);
  const [debounced, setDebounced] = useState(query.q);
  const [hits, setHits] = useState<MoleculeHit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const requestId = useRef(0);
  const groups = useMemo(
    () => query.groups.filter((id): id is FunctionalGroupId => Object.prototype.hasOwnProperty.call(FUNCTIONAL_GROUP_BY_ID, id)),
    [query.groups],
  );

  useEffect(() => {
    let alive = true;
    omolFacets()
      .then((result) => {
        if (!alive) return;
        setFacets(result);
        setFacetError(result.total === 0);
      })
      .catch(() => {
        if (alive) setFacetError(true);
      });
    return () => {
      alive = false;
    };
  }, [retry]);

  useEffect(() => {
    setText(query.q);
  }, [query.q]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = text.trim();
      setDebounced(next);
      if (next !== query.q) update({ q: next, offset: 0 });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const filters = useMemo(
    () => ({
      text: debounced,
      elements: query.elements.length ? query.elements : undefined,
      functionalGroups: groups.length ? groups : undefined,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [debounced, query.elements.join(','), groups.join(',')],
  );

  useEffect(() => {
    const id = ++requestId.current;
    setLoading(true);
    setHits([]);
    searchOmolValidationPage({ ...filters, limit: FACET_PAGE }, query.offset)
      .then((result) => {
        if (id !== requestId.current) return;
        setIndexError(Boolean(result.unavailable));
        setHits(result.hits);
        setTotal(result.total);
        trackLibrarySearch({ collection: 'omol25', source: 'neutral-validation-facets', hasQuery: filters.text.length > 0, elementCount: query.elements.length + groups.length, resultCount: result.total });
      })
      .catch(() => {
        if (id !== requestId.current) return;
        setIndexError(true);
        setHits([]);
        setTotal(0);
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, query.offset, retry]);

  const elementChips = useMemo(() => (facets?.elementCounts ?? []).map((entry) => ({ symbol: entry.element, count: entry.count })), [facets]);

  const toggleElement = (symbol: string) =>
    update({
      elements: query.elements.includes(symbol) ? query.elements.filter((item) => item !== symbol) : [...query.elements, symbol],
      offset: 0,
    });
  const toggleGroup = (id: FunctionalGroupId) =>
    update({ groups: groups.includes(id) ? groups.filter((item) => item !== id) : [...groups, id], offset: 0 });

  const open = async (hit: MoleculeHit) => {
    if (opening) return;
    const key = `${hit.source}:${hit.id}`;
    setOpening(key);
    setOpenError(null);
    try {
      await openLibraryHit(hit, handoff);
    } catch {
      setOpenError(OMOL_OPEN_FAILED_COPY);
    } finally {
      setOpening(null);
    }
  };

  /** Open one uniformly chosen structure among everything this filter matches. */
  const randomInFilter = async () => {
    if (opening || total <= 0) return;
    setOpening('random');
    setOpenError(null);
    try {
      const { uniformRandomInt } = await import('../molecules/randomOmol');
      const { hits: [hit] } = await searchOmolValidationPage({ ...filters, limit: 1 }, uniformRandomInt(total));
      if (!hit) throw new Error('no match');
      await openLibraryHit(hit, handoff);
    } catch {
      setOpenError(OMOL_OPEN_FAILED_COPY);
    } finally {
      setOpening(null);
    }
  };

  const filterLabel = [
    query.elements.length ? `containing ${query.elements.join(' + ')}` : '',
    groups.length ? `with ${groups.map((id) => FUNCTIONAL_GROUP_BY_ID[id]?.label ?? id).join(' + ')}` : '',
  ]
    .filter(Boolean)
    .join(' and ');
  const pageEnd = query.offset + hits.length;
  const noun = total === 1 ? 'structure' : 'structures';
  const canPrevious = query.offset > 0;
  const canNext = query.offset + FACET_PAGE < total;

  return (
    <div className="library-browser">
      {(facetError || indexError) && (
        <p className="finder-error" role="alert">
          The neutral validation index could not be loaded.{' '}
          <button type="button" className="library-clear" onClick={() => setRetry((n) => n + 1)}>Retry</button>
        </p>
      )}
      <details className="omol-picks" open={!query.q || query.elements.length > 0 || groups.length > 0}>
        <summary>Elements and functional groups · Neutral validation</summary>
        <div className="library-stats">
          <div>
            <strong>{facets ? facets.total.toLocaleString() : '…'}</strong>
            <span>structures in this slice</span>
          </div>
          <div>
            <strong>{facets ? facets.elementCounts.length : '…'}</strong>
            <span>elements present</span>
          </div>
          <div>
            <strong>{facets ? `${facets.natoms.min}–${facets.natoms.max}` : '…'}</strong>
            <span>atoms per structure{facets ? ` (median ${facets.natoms.median})` : ''}</span>
          </div>
        </div>
        <section aria-labelledby="omol-space">
          <div className="library-section-head">
            <h3 id="omol-space">Elements</h3>
            <p>
              Tap elements to filter (AND).{' '}
              {query.elements.length > 0 && (
                <button type="button" className="library-clear" onClick={() => update({ elements: [], offset: 0 })}>
                  Clear {query.elements.length}
                </button>
              )}
            </p>
          </div>
          <ElementChips counts={elementChips} selected={query.elements} onToggle={toggleElement} quick={16} ariaLabel="Elements in this slice" />
        </section>
        {facets && facets.functionalGroupCounts.length > 0 && (
          <section aria-labelledby="omol-groups">
            <div className="library-section-head">
              <h3 id="omol-groups">Functional group screen</h3>
              <p>Lupi geometry screen over source coordinates; not OMol25 bond topology.</p>
            </div>
            <div className="student-filters library-chips" role="group" aria-label="Functional group">
              {facets.functionalGroupCounts.map((group) => (
                <button key={group.id} type="button" aria-pressed={groups.includes(group.id)} onClick={() => toggleGroup(group.id)}>
                  {group.label} <small>{group.count.toLocaleString()}</small>
                </button>
              ))}
            </div>
          </section>
        )}
      </details>
      <div className="library-inline">
        <label className="student-search library-search">
          <span>Filter by formula or element</span>
          <input type="search" value={text} onChange={(event) => setText(event.target.value)} placeholder="C6H6" autoComplete="off" spellCheck={false} />
        </label>
        <button type="button" className="student-secondary" onClick={() => void randomInFilter()} disabled={loading || text.trim() !== debounced || opening !== null || total <= 0}>
          {opening === 'random' ? 'Opening…' : 'Random in this filter'}
        </button>
      </div>
      <p className="student-result-count" role="status">
        {loading
          ? 'Searching…'
          : indexError ? 'Rows unavailable' : total > 0
            ? `${(query.offset + 1).toLocaleString()}–${pageEnd.toLocaleString()} of ${total.toLocaleString()} ${noun}${filterLabel ? ` ${filterLabel}` : ''}`
            : `0 structures${filterLabel ? ` ${filterLabel}` : ''}`}
      </p>
      {openError && (
        <p className="finder-error" role="alert">
          {openError}
        </p>
      )}
      {!loading && !indexError && hits.length === 0 ? (
        <div className="student-empty">
          <h3>No structures match</h3>
          <p>Try fewer filters or a different formula.</p>
        </div>
      ) : (
        <div className="library-grid" aria-busy={loading}>
          {hits.map((hit) => {
            const key = `${hit.source}:${hit.id}`;
            return <LibraryCard key={key} hit={hit} busy={opening === key} onOpen={open} activeElements={query.elements} />;
          })}
        </div>
      )}
      {total > FACET_PAGE && (
        <div className="library-pager">
          <button type="button" className="student-secondary" disabled={!canPrevious || loading} onClick={() => update({ offset: Math.max(0, query.offset - FACET_PAGE) })}>
            Previous
          </button>
          <span>
            {(query.offset + 1).toLocaleString()}–{pageEnd.toLocaleString()} of {total.toLocaleString()}
          </span>
          <button type="button" className="student-secondary" disabled={!canNext || loading} onClick={() => update({ offset: query.offset + FACET_PAGE })}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}
