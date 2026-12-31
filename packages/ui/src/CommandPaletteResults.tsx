import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { emitIntent } from '@atlas/scene';
import type { CommandAction, CommandPaletteProps } from './CommandPalette';
import { useStore } from './store';
import { askViewerCommand } from './jev/askViewerCommand';
import { openReplaySheet } from './replay/actions';
import { openRemixSheet, rollRemix, undoRemix } from './remix/actions';
import { PLAY_VERB_LABEL, playStore, type PlayVerb } from './play/playStore';
import { setIllustrate } from './ink/illustrate';
import { sceneLookPatch } from './sceneLooks';
import { getComfort } from './motion/comfort';
import { withCameraGlide } from './camera/rigApi';

/**
 * Command-palette fallback: when nothing in the action list matches, ask the
 * edge to interpret the text as one code-owned viewer command. The result is
 * offered as a labeled suggestion and runs only when the user selects it.
 */
async function askPaletteCommand(query: string, signal: AbortSignal): Promise<CommandAction | null> {
  const suggestion = await askViewerCommand(query, signal);
  if (!suggestion) return null;
  const percent = Math.round(suggestion.confidence * 100);
  return {
    id: `ask:${suggestion.action}`,
    label: suggestion.label,
    group: 'Ask',
    note: suggestion.source === 'local' ? 'exact match' : `Jev · ${percent}% · inferred`,
    onSelect: () => {
      void window.__lupiViewerMcp?.execute({ id: `palette-${Date.now()}`, tool: suggestion.command.tool, arguments: suggestion.command.arguments });
    },
  };
}

const ASK_DEBOUNCE_MS = 250;

export default function CommandPaletteResults({
  query, hasFile, hasPanel, totalFrames, inspect, clearLoadedFile, onClose,
}: CommandPaletteProps & { query: string }) {
  const onAsk = hasFile ? askPaletteCommand : undefined;
  const actions = useMemo<CommandAction[]>(() => {
    const { setActivePanel, togglePlay } = useStore.getState();
    return [
      {
        id: 'gallery',
        label: 'Open gallery',
        group: 'Discover',
        shortcut: 'G',
        onSelect: () => {
          const el = document.getElementById('gallery');
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          else window.location.href = '/#gallery';
        },
      },
      {
        id: 'daily',
        label: 'Play Lupi Daily: name today’s mystery molecule',
        group: 'Discover',
        onSelect: () => {
          window.location.href = '/daily/';
        },
      },
      {
        id: 'omol25-browse',
        label: 'Browse OMol25 · 34.3M DFT structures',
        group: 'Discover',
        onSelect: () => {
          window.location.href = '/library/omol25';
        },
      },
      {
        id: 'omol25-random',
        label: 'Open a random OMol25 structure',
        group: 'Discover',
        onSelect: () => {
          // One row of the 34.3M neutral split, opened in place; a failure lands in the store's error.
          void Promise.all([import('./analytics/openEntry'), import('./molecules/randomOmol')]).then(
            ([{ markOpenEntry }, { openRandomOmol25Molecule }]) => {
              markOpenEntry('palette');
              return openRandomOmol25Molecule();
            },
          );
        },
      },
      {
        id: 'controls-molecule',
        label: 'Open Style',
        group: 'Panels',
        shortcut: 'V',
        disabled: !hasFile,
        onSelect: () => {
          useStore.getState().setViewMenuOpen(false);
          useStore.getState().setStudioDeck('molecule');
          useStore.getState().setActivePanel('studio');
        },
      },
      {
        id: 'export-panel',
        label: 'Open figure export',
        group: 'Panels',
        shortcut: 'X',
        disabled: !hasFile,
        onSelect: () => setActivePanel('export'),
      },
      {
        id: 'subatomic',
        label: 'Subatomic view · electrons, nuclei and fields',
        group: 'Panels',
        disabled: !hasFile,
        onSelect: inspect,
      },
      {
        id: 'study-lens',
        label: 'Toggle Study Guide',
        group: 'Panels',
        disabled: !hasFile,
        onSelect: () => useStore.getState().toggleStudyLens(),
      },
      {
        id: 'telemetry-panel',
        label: 'Open Data and measurements',
        group: 'Panels',
        shortcut: 'T',
        disabled: !hasFile,
        onSelect: () => setActivePanel('telemetry'),
      },
      {
        id: 'flythrough-panel',
        label: 'Open Camera',
        group: 'Panels',
        disabled: !hasFile,
        onSelect: () => setActivePanel('flythrough'),
      },
      {
        id: 'settings-panel',
        label: 'Open settings',
        group: 'Panels',
        // Panels mount with a molecule (PanelHost needs a file).
        disabled: !hasFile,
        onSelect: () => setActivePanel('settings'),
      },
      {
        id: 'play-tray',
        label: 'Open Play',
        group: 'Scene',
        shortcut: 'P',
        disabled: !hasFile,
        onSelect: () => emitIntent({ type: 'play.toggleTray', source: 'palette' }),
      },
      {
        id: 'play-replay',
        label: 'Replay the last moment (link and clip)',
        group: 'Scene',
        shortcut: 'R',
        disabled: !hasFile,
        onSelect: () => {
          openReplaySheet();
        },
      },
      {
        id: 'remix-roll',
        label: 'Remix: roll a new look (a code you can share)',
        group: 'Scene',
        shortcut: 'M',
        disabled: !hasFile,
        onSelect: () => {
          rollRemix('palette');
        },
      },
      {
        id: 'remix-undo',
        label: 'Remix: back to the previous look',
        group: 'Scene',
        shortcut: '⇧M',
        disabled: !hasFile,
        onSelect: () => {
          undoRemix();
        },
      },
      {
        id: 'remix-codes',
        label: 'Remix codes: copy, share or type a look code',
        group: 'Scene',
        disabled: !hasFile,
        onSelect: () => openRemixSheet(),
      },
      {
        id: 'play-reset',
        label: 'Reset illustrative motion',
        group: 'Scene',
        disabled: !hasFile,
        onSelect: () => emitIntent({ type: 'play.reset' }),
      },
      {
        id: 'look-ink',
        label: 'Ink: draw it like the Lupi drawings (Illustrate look)',
        group: 'Scene',
        shortcut: 'I',
        disabled: !hasFile,
        onSelect: () => setIllustrate(true, { flash: true }),
      },
      {
        id: 'look-sketch',
        label: 'Ink: hatched sketch on paper (Sketch look)',
        group: 'Scene',
        disabled: !hasFile,
        onSelect: () => useStore.setState(sceneLookPatch('sketch', useStore.getState().file?.trajectory.frames[0]?.natoms ?? 0)),
      },
      {
        id: 'look-engrave',
        label: 'Ink: banknote line engraving on paper (Engrave look)',
        group: 'Scene',
        disabled: !hasFile,
        onSelect: () => useStore.setState(sceneLookPatch('engrave', useStore.getState().file?.trajectory.frames[0]?.natoms ?? 0)),
      },
      {
        id: 'look-halftone',
        label: 'Ink: halftone print dots on paper (Halftone look)',
        group: 'Scene',
        disabled: !hasFile,
        onSelect: () => useStore.setState(sceneLookPatch('halftone', useStore.getState().file?.trajectory.frames[0]?.natoms ?? 0)),
      },
      {
        id: 'look-chalk',
        label: 'Chalk: a chalkboard drawing on the dark plate (Chalk look)',
        group: 'Scene',
        disabled: !hasFile,
        onSelect: () => useStore.setState(sceneLookPatch('chalk', useStore.getState().file?.trajectory.frames[0]?.natoms ?? 0)),
      },
      {
        id: 'look-lit',
        label: 'Lit: turn the light back on (leave the ink look)',
        group: 'Scene',
        disabled: !hasFile,
        onSelect: () => setIllustrate(false, { flash: true }),
      },
      ...(['orbit', 'poke', 'tug', 'burst', 'heat'] as PlayVerb[]).map((verb) => ({
        id: `play-verb-${verb}`,
        label: verb === 'orbit'
          ? 'One finger: Orbit'
          : `One finger: ${PLAY_VERB_LABEL[verb]} (illustrative)`,
        group: 'Scene',
        disabled: !hasFile || (verb !== 'orbit' && getComfort() === 'still'),
        onSelect: () => playStore.getState().setVerb(verb),
      })),
      {
        id: 'camera-top',
        label: 'Camera top view',
        group: 'Camera',
        disabled: !hasFile,
        onSelect: () => withCameraGlide(() => useStore.getState().setCameraPreset('top')),
      },
      {
        id: 'camera-side',
        label: 'Camera side view',
        group: 'Camera',
        disabled: !hasFile,
        onSelect: () => withCameraGlide(() => useStore.getState().setCameraPreset('side')),
      },
      {
        id: 'camera-front',
        label: 'Camera front view',
        group: 'Camera',
        disabled: !hasFile,
        onSelect: () => withCameraGlide(() => useStore.getState().setCameraPreset('front')),
      },
      {
        id: 'camera-iso',
        label: 'Camera isometric view',
        group: 'Camera',
        disabled: !hasFile,
        onSelect: () => withCameraGlide(() => useStore.getState().setCameraPreset('iso')),
      },
      {
        id: 'toggle-bonds',
        label: 'Toggle bond guides',
        group: 'Scene',
        disabled: !hasFile,
        onSelect: () => useStore.getState().toggleBonds(),
      },
      {
        id: 'toggle-playback',
        label: 'Play / pause trajectory',
        group: 'Scene',
        disabled: !hasFile || totalFrames <= 1,
        onSelect: () => togglePlay(),
      },
      {
        id: 'close-file',
        label: 'Close current molecule',
        group: 'Scene',
        disabled: !hasFile,
        onSelect: clearLoadedFile,
      },
      {
        id: 'close-panel',
        label: 'Close tool panel',
        group: 'Scene',
        disabled: !hasPanel,
        onSelect: () => setActivePanel(null),
      },
    ];
  }, [hasFile, hasPanel, totalFrames, clearLoadedFile, inspect]);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [suggestion, setSuggestion] = useState<{ query: string; action: CommandAction | null; pending: boolean } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const matched = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions.filter(a => !a.disabled);
    return actions
      .filter(a => !a.disabled)
      .filter(a =>
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q)
      );
  }, [actions, query]);

  const trimmedQuery = query.trim();
  const askable = Boolean(onAsk) && matched.length === 0 && trimmedQuery.length >= 3;

  useEffect(() => {
    if (!askable || !onAsk) {
      setSuggestion(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSuggestion({ query: trimmedQuery, action: null, pending: true });
      onAsk(trimmedQuery, controller.signal)
        .then((action) => {
          if (!controller.signal.aborted) setSuggestion({ query: trimmedQuery, action, pending: false });
        })
        .catch(() => {
          if (!controller.signal.aborted) setSuggestion({ query: trimmedQuery, action: null, pending: false });
        });
    }, ASK_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [askable, onAsk, trimmedQuery]);

  const filtered = useMemo(() => {
    if (matched.length > 0) return matched;
    return suggestion?.action && suggestion.query === trimmedQuery ? [suggestion.action] : [];
  }, [matched, suggestion, trimmedQuery]);
  const asking = askable && suggestion?.pending === true && suggestion.query === trimmedQuery;

  const grouped = useMemo(() => {
    const map = new Map<string, CommandAction[]>();
    for (const action of filtered) {
      const list = map.get(action.group) ?? [];
      list.push(action);
      map.set(action.group, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const execute = useCallback((action: CommandAction) => {
    action.onSelect();
    onClose();
  }, [onClose]);

  // Accept Enter as soon as the first result is visible.
  useLayoutEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(i => Math.min(i + 1, filtered.length - 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(i => Math.max(i - 1, 0));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const action = filtered[selectedIndex];
        if (action) execute(action);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [filtered, selectedIndex, execute]);

  useEffect(() => {
    const selectedEl = listRef.current?.querySelector('[data-selected="true"]') as HTMLElement | null;
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [selectedIndex]);

  let flatIndex = 0;
  return (
    <div
      ref={listRef}
      style={{
        flex: 1,
        overflowY: 'auto',
        padding: '8px',
      }}
      className="lupine-scroll"
    >
      {filtered.length === 0 && (
        <div
          role="status"
          style={{
            padding: '32px 16px',
            textAlign: 'center',
            color: 'var(--text-muted)',
            fontSize: 14,
          }}
        >
          {asking ? <>Asking about “{query}”…</> : <>No commands match “{query}”</>}
        </div>
      )}

      {grouped.map(([group, items]) => (
        <div key={group} style={{ marginBottom: 8 }}>
          <div style={{
            padding: '6px 10px 4px',
            fontSize: 10,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
            color: 'var(--text-dim)',
          }}>
            {group}
          </div>
          {items.map((action) => {
            const isSelected = flatIndex === selectedIndex;
            const index = flatIndex++;
            return (
              <button
                key={action.id}
                data-selected={isSelected}
                onClick={() => execute(action)}
                onMouseEnter={() => setSelectedIndex(index)}
                className="lupine-menu-item"
                style={{
                  background: isSelected ? 'rgba(30, 220, 224, 0.10)' : undefined,
                  borderColor: isSelected ? 'rgba(30, 220, 224, 0.25)' : 'transparent',
                  color: isSelected ? '#1edce0' : 'var(--text-secondary)',
                }}
              >
                {action.icon && (
                  <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 18, opacity: 0.9 }}>
                    {action.icon}
                  </span>
                )}
                <span style={{ fontWeight: 500 }}>{action.label}</span>
                {action.note && (
                  <span className="lupine-menu-item__note" style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{action.note}</span>
                )}
                {action.shortcut && (
                  <span className="lupine-menu-item__shortcut">{action.shortcut}</span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
