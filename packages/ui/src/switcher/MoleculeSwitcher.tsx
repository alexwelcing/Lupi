import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useStore } from '../store';
import { MOBILE_MEDIA_QUERY, useMediaQuery } from '../hooks/useMediaQuery';
import { trackLibrarySearch } from '../library/trackLibrarySearch';
import { InkImage } from '../landing/InkImage';
import { ElementPicker } from './ElementPicker';
import type { FacetId } from '@atlas/core';
import { applyJudgment, buildJudgePool, judgeSwitch, type SwitchJudgment } from './judgeSwitch';
import { FacetBar } from './FacetBar';
import { EMPTY_CONTROLS, organize, rowBadge, rowReason, type FilterChip, type SearchControls, type SortSpec } from './searchPlan';
import { recentSwitches, rememberSwitch, subscribeRecent } from './recent';
import { findSwitchCandidates, galleryCandidates, galleryPool, omolPickCandidates, type SwitchCandidate } from './switchIndex';
import { SwitchStage } from './SwitchStage';
import './switcher.css';

/**
 * Molecule switcher: the fastest way to change what is on screen.
 *
 * Type a name, formula, or element, or tap elements, and a result list
 * appears immediately from the local index. Enter or a click swaps the
 * molecule in place; the panel stays open so the next switch is one
 * keystroke away, and the last few switches sit at the top as chips. When
 * the edge has Jev configured, its judgment lands a moment later and
 * re-orders the list with a labeled best guess, which may be a molecule the
 * typed text never matched. It also reads property questions: "floats in
 * water" filters, "heaviest metal" ranks by a measured density, "hardest"
 * orders by Jev's own judgment, and each row then shows the value or
 * probability that placed it. Jev's reading of the words shows up as
 * removable filter chips over the library's checked-in facets, next to a
 * picker and a sort that work without Jev at all (`searchPlan.ts`). Without
 * Jev the deterministic list, the facet filters, and the sorts are the
 * whole feature.
 */
const LOCAL_DEBOUNCE_MS = 120;
const JUDGE_DEBOUNCE_MS = 250;
const RESULT_LIMIT = 24;

const SOURCE_LABEL: Record<SwitchCandidate['source'], string | null> = {
  gallery: null,
  omol: 'OMol25',
  pubchem: 'PubChem',
};

export function MoleculeSwitcher() {
  const isMobile = useMediaQuery(MOBILE_MEDIA_QUERY);
  const file = useStore((state) => state.file);
  const recent = useSyncExternalStore(subscribeRecent, recentSwitches, recentSwitches);
  const [query, setQuery] = useState('');
  const [elements, setElements] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<SwitchCandidate[]>(() => galleryCandidates({ query: '', elements: [] }));
  const [judgment, setJudgment] = useState<SwitchJudgment | null>(null);
  const [judging, setJudging] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [controls, setControls] = useState<SearchControls>(EMPTY_CONTROLS);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const searchGeneration = useRef(0);
  const judgeAbort = useRef<AbortController | null>(null);

  const elementsKey = elements.join(',');
  const idle = !query.trim() && elements.length === 0;
  const omolPicks = useMemo(() => omolPickCandidates(), []);

  // A removed Jev reading belongs to the words it was read from.
  useEffect(() => {
    setControls((previous) => (previous.dismissed.length ? { ...previous, dismissed: [] } : previous));
  }, [query]);

  // Local candidates: immediate, deterministic.
  useEffect(() => {
    const generation = ++searchGeneration.current;
    const timer = setTimeout(() => {
      setLoading(true);
      findSwitchCandidates({ query, elements, limit: RESULT_LIMIT })
        .then((results) => {
          if (generation !== searchGeneration.current) return;
          setCandidates(results);
          setActive(0);
          trackLibrarySearch({ collection: 'switcher', source: 'viewer', hasQuery: query.trim().length > 0, elementCount: elements.length, resultCount: results.length });
        })
        .finally(() => {
          if (generation === searchGeneration.current) setLoading(false);
        });
    }, LOCAL_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, elementsKey]);

  // Jev judgment: never blocks, only re-orders once it lands. It starts from
  // the synchronous gallery matches and the gallery pool the moment typing
  // pauses, so a slow OMol25 or PubChem lookup never delays the best guess,
  // and a query with zero local matches still gets one.
  useEffect(() => {
    judgeAbort.current?.abort();
    setJudgment(null);
    if (idle) {
      setJudging(false);
      return;
    }
    const controller = new AbortController();
    judgeAbort.current = controller;
    setJudging(true);
    const timer = setTimeout(() => {
      const shown = galleryCandidates({ query, elements, limit: RESULT_LIMIT });
      judgeSwitch(
        { query: query.trim(), elements, candidates: buildJudgePool(shown, galleryPool(elements)), loaded: file ? { title: file.name } : null, rank: true },
        controller.signal,
      )
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result?.configured) setJudgment(result);
        })
        .finally(() => {
          if (!controller.signal.aborted) setJudging(false);
        });
    }, JUDGE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, elementsKey]);

  const pool = useMemo(() => galleryPool(elements), [elementsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const poolKeys = useMemo(() => pool.map((candidate) => candidate.key), [pool]);
  const organized = useMemo(() => organize(candidates, pool, judgment, controls), [candidates, pool, judgment, controls]);
  const plain = useMemo(() => applyJudgment(candidates, judgment, pool), [candidates, judgment, pool]);
  const ordered = organized ? organized.ordered.slice(0, RESULT_LIMIT) : plain.ordered;
  const bestKey = organized ? null : plain.bestKey;
  const hint = organized ? null : plain.hint;
  const addFilter = (id: FacetId) => setControls((previous) => ({ ...previous, chips: previous.chips.includes(id) ? previous.chips : [...previous.chips, id] }));
  const removeFilter = (chip: FilterChip) =>
    setControls((previous) =>
      chip.source === 'you' ? { ...previous, chips: previous.chips.filter((id) => id !== chip.id) } : { ...previous, dismissed: [...previous.dismissed, chip.id] },
    );
  const setSort = (sort: SortSpec | null) => setControls((previous) => ({ ...previous, sort }));
  const notAMolecule = judgment?.intent?.choice === 'not_a_molecule' && judgment.intent.confidence >= 0.8;

  const open = useCallback(
    async (candidate: SwitchCandidate) => {
      if (opening) return;
      setOpening(candidate.key);
      setError(null);
      try {
        await candidate.open();
        rememberSwitch(candidate);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : `Could not open ${candidate.title}.`);
      } finally {
        setOpening(null);
      }
    },
    [opening],
  );

  const toggleElement = (symbol: string) => {
    setElements((previous) => (previous.includes(symbol) ? previous.filter((item) => item !== symbol) : [...previous, symbol]));
    inputRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => Math.min(index + 1, ordered.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const pick = ordered[active] ?? ordered[0];
      if (pick) void open(pick);
    } else if (event.key === 'Escape' && (!idle || controls.chips.length || controls.sort)) {
      event.preventDefault();
      event.stopPropagation();
      setQuery('');
      setElements([]);
      setControls(EMPTY_CONTROLS);
    }
  };

  const status = loading
    ? 'Searching…'
    : idle && !organized
      ? 'Familiar molecules. Type, filter, or tap an element.'
      : `${ordered.length}${ordered.length >= RESULT_LIMIT ? '+' : ''} ${ordered.length === 1 ? 'match' : 'matches'}${elements.length ? ` containing ${elements.join(' + ')}` : ''}${
          organized?.summary ? ` · ${organized.summary}` : judgment?.configured ? ' · best guess by Jev (inferred)' : judging ? ' · asking for a best guess…' : ''
        }`;

  return (
    <div className="switcher">
      <div className="switcher-now">
        <span>Now</span>
        <strong>{file?.name ?? 'nothing yet'}</strong>
        {recent.filter((item) => item.title !== file?.name).length > 0 && (
          <span className="switcher-recent" role="group" aria-label="Recent molecules">
            {recent
              .filter((item) => item.title !== file?.name)
              .slice(0, 4)
              .map((item) => (
                <button key={item.key} type="button" onClick={() => void open(item)} disabled={opening !== null} aria-label={`Back to ${item.title}`}>
                  ↩ {item.title}
                </button>
              ))}
          </span>
        )}
      </div>
      <input
        ref={inputRef}
        type="search"
        aria-label="Switch molecule"
        role="combobox"
        aria-expanded={ordered.length > 0}
        aria-controls={listId}
        aria-activedescendant={ordered[active] ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        // A phone opens the sheet without the keyboard, so the molecule and
        // the picker show first; a tap on the field brings the keys up.
        autoFocus={!isMobile}
        value={query}
        placeholder={isMobile ? 'caffeine, C6H6, “floats in water”…' : 'caffeine, C6H6, “floats in water”, “heaviest metal”… Enter switches'}
        style={{ textOverflow: 'ellipsis' }}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <SwitchStage query={query} compact={isMobile} />
      <ElementPicker selected={elements} onToggle={toggleElement} />
      <FacetBar
        filters={organized?.filters ?? controls.chips.map((id) => ({ id, source: 'you' as const, weight: 1 }))}
        poolKeys={poolKeys}
        sort={organized?.sort ?? controls.sort}
        sortSource={organized?.sortSource ?? (controls.sort ? 'you' : null)}
        onAdd={addFilter}
        onRemove={removeFilter}
        onSort={setSort}
      />
      {elements.length > 0 && (
        <div className="switcher-chips" aria-live="polite">
          <span>
            Containing <b>{elements.join(' + ')}</b>
          </span>
          <button type="button" className="switcher-clear" onClick={() => setElements([])}>
            Clear elements
          </button>
        </div>
      )}
      <p className="switcher-status" role="status">
        {status}
      </p>
      {error && (
        <p className="switcher-error" role="alert">
          {error}
        </p>
      )}
      {hint && (
        <p className="switcher-hint">
          <span>Maybe</span>
          <button type="button" onClick={() => void open(hint)} disabled={opening !== null} aria-label={`Switch to ${hint.title}`}>
            {hint.title}
            {hint.formula ? ` · ${hint.formula}` : ''}
          </button>
          <span>low confidence, inferred</span>
        </p>
      )}
      {ordered.length === 0 && !loading ? (
        <p className="switcher-empty">
          {judging
            ? 'No direct match. Asking for a best guess…'
            : notAMolecule
              ? 'That does not read as a molecule request. Try a name, a formula, or an element.'
              : organized?.filters.length
                ? 'Nothing in the library has all of these. Remove a filter to widen it.'
                : 'No match in the gallery, OMol25, or PubChem names. Try fewer elements or a name.'}
        </p>
      ) : (
        <ul className="switcher-results" id={listId} role="listbox" aria-label="Molecules to switch to">
          {ordered.map((candidate, index) => {
            const row = organized?.rows[candidate.key];
            const measure = row && organized ? rowBadge(organized, row) : null;
            const reason = row && organized ? rowReason(organized, row) : null;
            const badge = measure?.text ?? (candidate.key === bestKey ? 'Best guess' : SOURCE_LABEL[candidate.source]);
            return (
              <li key={candidate.key} id={`${listId}-${index}`} role="option" aria-selected={index === active} className={index === active ? 'is-active' : undefined}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(index)}
                  onClick={() => void open(candidate)}
                  disabled={opening !== null}
                  aria-busy={opening === candidate.key}
                  aria-label={`Switch to ${candidate.title}`}
                >
                  {candidate.inkId ? (
                    <InkImage className="ink-tile" id={candidate.inkId} size={40} />
                  ) : candidate.image ? (
                    <img src={candidate.image} alt="" width="40" height="40" loading="lazy" decoding="async" />
                  ) : (
                    <span className="switcher-glyph" aria-hidden="true">
                      {candidate.source === 'omol' ? '◇' : candidate.source === 'pubchem' ? '⌕' : '◉'}
                    </span>
                  )}
                  <span className="switcher-text">
                    <strong>{candidate.title}</strong>
                    <small>{candidate.detail}</small>
                    {reason && <small className="switcher-reason">{reason}</small>}
                  </span>
                  {badge && (
                    <span
                      className={`switcher-badge${candidate.key === bestKey ? ' is-best' : ''}${measure ? ` is-measure${measure.kind !== 'measured' ? ' is-inferred' : ''}` : ''}`}
                      title={measure ? { measured: 'Measured or computed value', inferred: 'Judged by Jev (inferred), or no value to sort by', partial: 'Lacks one of the filters Jev read from your words' }[measure.kind] : undefined}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {idle && !organized && omolPicks.length > 0 && (
        <>
          <p className="switcher-status" id={`${listId}-omol`}>
            From OMol25 · today’s featured DFT structures
          </p>
          <ul className="switcher-results" aria-labelledby={`${listId}-omol`}>
            {omolPicks.map((candidate) => (
              <li key={candidate.key}>
                <button
                  type="button"
                  onClick={() => void open(candidate)}
                  disabled={opening !== null}
                  aria-busy={opening === candidate.key}
                  aria-label={`Switch to ${candidate.title}`}
                >
                  <img src={candidate.image} alt="" width="40" height="40" loading="lazy" decoding="async" />
                  <span className="switcher-text">
                    <strong>{candidate.title}</strong>
                    <small>{candidate.detail}</small>
                  </span>
                  <span className="switcher-badge">OMol25</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
