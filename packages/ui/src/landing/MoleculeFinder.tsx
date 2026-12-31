import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CHIPS } from './finderChips';
import { OMOL25_NEUTRAL_VALIDATION_ROWS } from '@atlas/core/omol25';
import { useStore } from '../store';
import { pubchemAutocomplete } from '../molecules/pubchemAutocomplete';
import { finderQuery, LOCAL_MOLECULES, pubchemCid, searchLocalMolecules, type LocalMolecule } from './moleculeIndex';
import { LandingIntentContext } from './landingIntent';
import { beginRelay, endRelay, peekBaton, setBaton, type RelayBaton } from '../relay/baton';
import { hasFirstFrame } from '../relay/firstFrame';
import { hasMoleculePage, moleculePagePath } from '../moleculePage/pages';
import { inkTileFor, inkTileSrc, inkTileViewDir, prefetchInkModel } from './inkTiles';
import {
  OMOL_INDEXED_ROWS,
  findOmolPicks,
  isFormulaShapedForOmol,
  omolFormulaHandoffHref,
  omolPickDetail,
  omolPickHref,
  omolPickTitle,
  openOmolPick,
  type OmolPick,
  type OmolPickMatches,
} from './omolPicks';
// The relay stage registers itself here, in the landing chunk (no three).
import { setRelayFovReader } from '../relay/stage';
import { InkImage } from './InkImage';
import './finder-explore.css';

setRelayFovReader(() => useStore.getState().cameraFov);

/**
 * The landing page's first fast path: one search box, results on the first
 * keystroke, one click into the molecule.
 *
 *  - Local gallery molecules match instantly (no network).
 *  - Featured OMol25 picks (bundled, no network) follow, matched by formula
 *    or element; picks that merely contain the formula come last, so Enter
 *    never opens an unrelated structure. A formula-shaped query also gets an
 *    explicit link into OMol25's validation index. OMol25 itself is never
 *    queried from here.
 *  - PubChem's compound dictionary fills in names for anything else after a
 *    short debounce, so a couple of letters reach 100M+ compounds.
 *  - Enter opens the top result unless a property or a shared formula
 *    asks the visitor to choose between different structures.
 *
 * Loading goes through the store; LandingShell hands off to the viewer the
 * moment `store.file` is set, so the viewer bundle only loads on a pick.
 */

export type FinderResult =
  | { kind: 'local'; key: string; title: string; detail: string; molecule: LocalMolecule }
  | { kind: 'omol'; key: string; title: string; detail: string; pick: OmolPick }
  | { kind: 'pubchem'; key: string; title: string; detail: string; name: string; cid?: number };

const PUBCHEM_DEBOUNCE_MS = 150;
const LOCAL_LIMIT = 6;
const PUBCHEM_LIMIT = 8;
type FinderFacet = (typeof CHIPS)[number];
const OMOL_INDEX_ROWS = OMOL25_NEUTRAL_VALIDATION_ROWS.toLocaleString('en-US');

let relaySerial = 0;

/**
 * Open a gallery molecule from the landing (or the library) in place. The
 * sage relay covers the page from this call until the viewer's first frame:
 * it grows `fromRect` (the tapped drawing or tile image) into the stage. The
 * home page's drawing leaves a baton with its pose first; any other opener
 * gets a fresh one. An ink tile (`ink`) hands over its drawing's pose, and
 * the viewer opens in ink before the light comes on (Ink-to-Light).
 */
export function openLocalMolecule(
  id: string,
  opts?: { source?: RelayBaton['source']; fromRect?: DOMRect | null; ink?: boolean },
): Promise<void> {
  const source = opts?.source ?? 'finder';
  const held = peekBaton();
  let baton: RelayBaton;
  if (held && held.galleryId === id && held.source === source) {
    baton = held;
  } else {
    const ink = opts?.ink === true && inkTileSrc(id) !== null;
    const tile = ink ? inkTileFor(id) : null;
    baton = {
      galleryId: id,
      source,
      viewDir: tile ? inkTileViewDir(tile) : null,
      bodyOmegaY: 0,
      t: performance.now(),
      ...(ink ? { ink: true } : {}),
    };
    setBaton(baton); // replaces a stale pose for another opener
  }
  const serial = (relaySerial += 1);
  const endMine = () => {
    if (serial === relaySerial) endRelay();
  };
  beginRelay({ baton, fromRect: opts?.fromRect ?? null });
  // Code-split: the gallery loader drags in the streaming/MLIP machinery,
  // which the landing bundle must not pay for until a pick happens.
  return import('../viewer/openMolecule')
    .then(async ({ openMolecule }) => {
      const result = await openMolecule({ kind: 'gallery', id, history: 'push' });
      if (!result.ok) throw new Error(result.message);
      // Already on screen (nothing will draw a first frame for it): hand back now.
      const shown = useStore.getState().file?.trajectory;
      if (!shown || hasFirstFrame(shown)) endMine();
    })
    .catch((error: unknown) => {
      endMine();
      throw error;
    });
}

/** The preview image inside a clicked row or tile: where the relay grows from. */
export function previewRectIn(element: Element | null | undefined): DOMRect | null {
  const art = element?.querySelector('img, .wall-mark, .finder-glyph');
  return art ? art.getBoundingClientRect() : null;
}

/** Light the tapped ink drawing (a lime glow while the relay takes it); harmless on other art. */
export function lightInkTile(element: Element | null | undefined): void {
  const art = element?.querySelector<HTMLElement>('.ink-tile');
  if (!art) return;
  art.dataset.lit = '';
  window.setTimeout(() => delete art.dataset.lit, 1600);
}

function formatAtoms(atoms: number): string {
  if (atoms >= 1_000_000) return `${(atoms / 1_000_000).toFixed(atoms % 1_000_000 === 0 ? 0 : 1)}M atoms`;
  if (atoms >= 10_000) return `${Math.round(atoms / 1000)}k atoms`;
  return `${atoms.toLocaleString()} atoms`;
}

function localResult(molecule: LocalMolecule): FinderResult {
  return {
    kind: 'local',
    key: `local:${molecule.id}`,
    title: molecule.title,
    detail: [molecule.formula, molecule.atoms ? formatAtoms(molecule.atoms) : null].filter(Boolean).join(' · '),
    molecule,
  };
}

/**
 * Merge instant local matches, the featured OMol25 picks a query names and
 * PubChem names: gallery first, then OMol25, then PubChem, no duplicates.
 * Picks that only contain the formula follow PubChem's rows.
 */
export function mergeFinderResults(
  query: string,
  local: LocalMolecule[],
  remote: string[],
  picks: OmolPickMatches = findOmolPicks(query),
): FinderResult[] {
  const omolRow = (pick: OmolPick): FinderResult => ({
    kind: 'omol',
    key: `omol:${pick.id}`,
    title: omolPickTitle(pick),
    detail: `OMol25 · ${omolPickDetail(pick)}`,
    pick,
  });
  const results = local.map(localResult);
  const cid = pubchemCid(query);
  if (cid !== undefined) {
    if (!results.length) {
      const name = `PubChem CID ${cid}`;
      results.push({ kind: 'pubchem', key: `cid:${cid}`, title: name, detail: 'Look up on PubChem', name, cid });
    }
    return results;
  }
  for (const pick of picks.named) results.push(omolRow(pick));
  const seen = new Set(local.map((m) => m.title.toLowerCase()));
  for (const name of remote) {
    const lower = name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    results.push({ kind: 'pubchem', key: `pubchem:${lower}`, title: name, detail: 'PubChem', name });
  }
  const q = query.trim().toLowerCase();
  if (q.length >= 2 && !seen.has(q)) {
    results.push({
      kind: 'pubchem',
      key: `pubchem:${q}`,
      title: query.trim(),
      detail: 'Look up on PubChem',
      name: query.trim(),
    });
  }
  for (const pick of picks.containing) results.push(omolRow(pick));
  return results;
}

function FinderArrow() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M5 19 19 5M7 5h12v12" />
    </svg>
  );
}

// Warm the turntable model only when a pointer or keyboard reaches a result.
function warmDrawing(result: FinderResult | undefined) {
  if (result?.kind === 'local') prefetchInkModel(result.molecule.id);
}

function finderRowContent(result: FinderResult) {
  const ink =
    result.kind === 'local' ? inkTileSrc(result.molecule.id) : result.kind === 'omol' ? result.pick.ink : null;
  return (
    <>
      {ink && result.kind === 'local' ? (
        <InkImage className="ink-tile" id={result.molecule.id} size={40} />
      ) : ink ? (
        <img className="ink-tile" src={ink} alt="" width="40" height="40" loading="lazy" decoding="async" />
      ) : result.kind === 'local' && result.molecule.image ? (
        <img src={result.molecule.image} alt="" width="40" height="40" loading="lazy" decoding="async" />
      ) : (
        <span className="finder-glyph" aria-hidden="true">
          {result.kind === 'local' ? '◉' : '⌕'}
        </span>
      )}
      <span className="finder-text">
        <strong>{result.title}</strong>
        <small>{result.detail}</small>
      </span>
      <FinderArrow />
    </>
  );
}

export function MoleculeFinder({ onOpen }: { onOpen?: (result: FinderResult) => void } = {}) {
  const [text, setText] = useState('');
  const [facet, setFacet] = useState<FinderFacet | null>(null);
  const [showList, setShowList] = useState(false);
  const [remote, setRemote] = useState<string[]>([]);
  const [selection, setSelection] = useState<number | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const loading = useStore((state) => state.loading);
  const error = useStore((state) => state.error);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const intent = useContext(LandingIntentContext);
  const busy = loading || opening !== null;

  const query = finderQuery(text);
  const local = useMemo(() => {
    if (!showList) return [];
    const pool = facet
      ? LOCAL_MOLECULES.filter((m) => facet.matches.includes(m.id))
      : LOCAL_MOLECULES;
    if (!query) return facet ? pool : pool.slice(0, LOCAL_LIMIT);
    return searchLocalMolecules(query, facet ? pool.length : LOCAL_LIMIT, pool);
  }, [query, facet, showList]);
  const sameFormula = local.filter((m) => m.formula?.toLowerCase() === query.toLowerCase());
  const ambiguous = sameFormula.length > 1;
  const galleryOnly = ambiguous || Boolean(facet) || !query;
  const results = galleryOnly
    ? (ambiguous ? sameFormula : local).map(localResult)
    : mergeFinderResults(query, local, remote);
  const active = selection ?? (galleryOnly && results.length !== 1 ? -1 : 0);

  useEffect(() => {
    if (!showList || galleryOnly || query.length < 2 || pubchemCid(query)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void pubchemAutocomplete(query, PUBCHEM_LIMIT).then((names) => {
        if (!cancelled) setRemote(names);
      });
    }, PUBCHEM_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, galleryOnly, showList]);

  useEffect(() => {
    if (!showList || busy) return;
    const dismiss = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) setShowList(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [showList, busy]);

  const open = useCallback(
    async (result: FinderResult, fromRect: DOMRect | null = null) => {
      if (busy) return;
      setOpening(result.key);
      onOpen?.(result);
      // A pick is intent: fetch the viewer while the molecule loads.
      intent.prefetchViewer(result.kind === 'local' ? result.molecule.id : undefined);
      try {
        if (result.kind === 'local') {
          await openLocalMolecule(result.molecule.id, {
            source: 'finder',
            fromRect,
            ink: inkTileSrc(result.molecule.id) !== null,
          });
        } else if (result.kind === 'omol') {
          await openOmolPick(result.pick, 'finder');
        } else {
          const loader = await import('../molecules/pubchemLoad').catch(() => null);
          if (!rootRef.current) return;
          if (!loader) {
            useStore.getState().setError('Couldn’t start the PubChem lookup. Please try again.');
            return;
          }
          await loader.openPubChemMolecule(result.cid ? { cid: result.cid } : { name: result.name });
        }
      } catch {
        // The store carries the readable error; keep the finder usable.
      } finally {
        setOpening(null);
      }
    },
    [intent, onOpen, busy],
  );

  const update = (value: string, filter: FinderFacet | null) => {
    setText(value);
    setFacet(filter);
    setShowList(Boolean(value.trim() || filter));
    setSelection(null);
    setRemote([]);
    if (panelRef.current) panelRef.current.scrollTop = 0;
  };

  // A focused server-rendered field may already contain a query. Adopt its
  // live value without replacing the node or moving the keyboard focus.
  useLayoutEffect(() => {
    const value = inputRef.current?.value;
    if (value) {
      setText(value);
      setShowList(true);
    }
  }, []);

  const clear = () => {
    inputRef.current?.focus();
    update('', null);
  };

  const submit = () => {
    if (!showList) {
      setShowList(true);
      return;
    }
    const pick = results[active];
    if (!pick) {
      // Keep the choices visible without implicitly accepting the first isomer.
      panelRef.current?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const row = document.getElementById(`${listId}-${active}`);
    lightInkTile(row);
    void open(pick, previewRectIn(row));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setShowList(true);
      const index = Math.max(0, Math.min(active + (event.key === 'ArrowDown' ? 1 : -1), results.length - 1));
      setSelection(index);
      warmDrawing(results[index]);
      document.getElementById(`${listId}-${index}`)?.scrollIntoView?.({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    }
  };

  const resultNote = () => {
    if (busy) return 'Opening…';
    if (ambiguous) return 'Same formula, different structures. Pick one to explore.';
    if (facet && !results.length) return 'No matches here. Remove the filter to search all sources.';
    if (facet) return `${results.length} gallery ${results.length === 1 ? 'match' : 'matches'}`;
    if (!query) return 'Quick picks';
    return results.length ? null : 'Try a molecule name or formula.';
  };

  return (
    <div
      className="finder student-finder"
      role="search"
      ref={rootRef}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        clear();
      }}
    >
      <div className="finder-box">
        <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </svg>
        <input
          ref={inputRef}
          id={`${listId}-input`}
          type="search"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          value={text}
          placeholder="Name, formula or CID"
          aria-label="Type a molecule"
          aria-description="Search by name, formula or PubChem CID. Use the arrow keys to choose a match."
          onChange={(event) => update(event.target.value, facet)}
          onFocus={() => {
            if (query || facet) setShowList(true);
          }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={showList}
          aria-controls={showList ? `${listId}-list` : undefined}
          aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
        />
        {(text || facet || showList) && (
          <button type="button" className="finder-clear" aria-label="Clear search" onClick={clear}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path d="m6 6 12 12M6 18 18 6" />
            </svg>
          </button>
        )}
        <button type="button" className="finder-submit" aria-label="Search molecules" onClick={submit} disabled={busy}>
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 12h16M13 5l7 7-7 7" />
          </svg>
        </button>
      </div>
      <div className="finder-chips" role="group" aria-label="Gallery filters">
        {CHIPS.map(chip => (
          <button
            key={chip.id}
            type="button"
            aria-pressed={facet === chip}
            onClick={() => update(text, facet === chip ? null : chip)}
          >
            {chip.label}
          </button>
        ))}
      </div>
      <nav className="finder-research" aria-label="Research shortcuts">
        <a href="#omol25">OMol25 · {Math.floor(OMOL_INDEXED_ROWS / 1e6)}M rows <FinderArrow /></a>
        <a href="#samples-title">Research samples <FinderArrow /></a>
      </nav>
      {showList && (
        <div className="finder-panel" ref={panelRef}>
          {error && !loading && (
            <p className="finder-error" role="alert">
              {error}
            </p>
          )}
          <p className="finder-note" role="status">
            {resultNote()}
          </p>
          {facet?.id === 'floats' && <p className="finder-note">This describes the bulk material near 25 °C and 1 atm.</p>}
          <ul className="finder-results" id={`${listId}-list`} role="listbox" aria-label="Molecule matches">
            {results.map((result, index) => (
              <li
                key={result.key}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={index === active ? 'is-active' : undefined}
              >
                {(result.kind === 'local' && hasMoleculePage(result.molecule.id)) || result.kind === 'omol' ? (
                  // A gallery molecule with a page, or an OMol25 pick: a real link
                  // (new tab, copy link and crawlers reach /m/<id> or the viewer);
                  // a plain click opens it in place.
                  <a
                    className="finder-row"
                    href={result.kind === 'omol' ? omolPickHref(result.pick) : moleculePagePath(result.molecule.id)}
                    aria-disabled={busy || undefined}
                    onPointerEnter={() => warmDrawing(result)}
                    onFocus={() => warmDrawing(result)}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
                        return;
                      event.preventDefault();
                      if (busy) return;
                      lightInkTile(event.currentTarget);
                      void open(result, previewRectIn(event.currentTarget));
                    }}
                  >
                    {finderRowContent(result)}
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={(event) => void open(result, previewRectIn(event.currentTarget))}
                    disabled={busy}
                  >
                    {finderRowContent(result)}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {query && (
            <p className="finder-more">
              <a href={`/library?q=${encodeURIComponent(query.trim())}`}>
                Search the full library for “{query}” <FinderArrow />
              </a>
            </p>
          )}
          {isFormulaShapedForOmol(query) && (
            <p className="finder-more">
              <a href={omolFormulaHandoffHref(query)}>
                Find {query} in OMol25’s {OMOL_INDEX_ROWS}-structure index <FinderArrow />
              </a>
            </p>
          )}
        </div>
      )}
      {!showList && error && !loading && (
        <p className="finder-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
