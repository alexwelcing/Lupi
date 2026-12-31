/**
 * The input and Escape are available immediately, even on a slow first
 * import. Only the results need the command list and suggestion client.
 */
import { lazy, Suspense, useEffect, useState } from 'react';

const CommandPaletteResults = lazy(() => import('./CommandPaletteResults'));

export interface CommandAction {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  /** Small trailing note, e.g. how a suggestion was produced. */
  note?: string;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  hasFile: boolean;
  hasPanel: boolean;
  totalFrames: number;
  inspect: () => void;
  clearLoadedFile: () => void;
  onClose: () => void;
}

export function DeferredCommandPalette(props: CommandPaletteProps & { open: boolean }) {
  return props.open ? <CommandPalette {...props} /> : null;
}

function CommandPalette(props: CommandPaletteProps) {
  const { onClose } = props;
  const [query, setQuery] = useState('');

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // The viewer's window shortcuts also use Escape to clear selection.
      // Consume it before those handlers run, even while results are loading.
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [onClose]);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '12vh',
        background: 'rgba(0, 0, 0, 0.45)',
        backdropFilter: 'blur(2px)',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="lupine-glass animate-menu-in"
        style={{
          width: 'min(640px, calc(100vw - 32px))',
          maxHeight: '60vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: 0,
        }}
      >
        {/* Search input */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '16px 18px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ color: 'var(--text-muted)', flexShrink: 0 }}>
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands, views, and actions..."
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--text-primary)',
              fontSize: 16,
              fontWeight: 500,
              letterSpacing: '-0.01em',
            }}
          />
          <kbd style={{
            display: 'inline-flex',
            alignItems: 'center',
            padding: '4px 8px',
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
            color: 'var(--text-dim)',
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: 6,
          }}>ESC</kbd>
        </div>

        <Suspense fallback={<div role="status" style={{ padding: 16 }}>Loading commands…</div>}>
          <CommandPaletteResults {...props} query={query} />
        </Suspense>

        {/* Footer hints */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          padding: '10px 16px',
          borderTop: '1px solid rgba(255,255,255,0.06)',
          fontSize: 11,
          color: 'var(--text-dim)',
        }}>
          <span><kbd style={{ fontFamily: 'var(--font-mono)', padding: '1px 5px', background: 'rgba(255,255,255,0.06)', borderRadius: 4 }}>↑↓</kbd> navigate</span>
          <span><kbd style={{ fontFamily: 'var(--font-mono)', padding: '1px 5px', background: 'rgba(255,255,255,0.06)', borderRadius: 4 }}>↵</kbd> select</span>
          <span><kbd style={{ fontFamily: 'var(--font-mono)', padding: '1px 5px', background: 'rgba(255,255,255,0.06)', borderRadius: 4 }}>esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
