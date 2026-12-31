import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useFirebaseAuth } from './auth/useFirebaseAuth';
import { useStore } from './store';
import { LupiPanel, LupiUserTrigger } from './user/LupiUserPrimitives';

const PENDING_SAVE_KEY = 'lupi.pendingSaveViewDraft';

export interface SaveDraft {
  title: string;
  slug: string;
}

function BookmarkGlyph() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  );
}

export function SavedViewButton({ compact = false, requestOpen }: { compact?: boolean; requestOpen?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (requestOpen) setOpen(true); }, [requestOpen]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const auth = useFirebaseAuth(open ? 'account' : 'observe');
  const userId = auth.user?.uid;
  const fileName = useStore(s => s.file?.name);
  const owned = useStore(s => !!userId && s.activeSavedView?.ownerId === userId);
  const [Panel, setPanel] = useState<typeof import('./SavedViewPanel').default>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<SaveDraft | null>(null);

  // An interrupted sign-in can return before either the file or the account.
  useEffect(() => {
    const draft = userId && fileName ? readPendingDraft() : null;
    setPending(draft);
    if (draft) setOpen(true);
  }, [userId, fileName]);

  useEffect(() => {
    if (!pending || !Panel) return;
    // A different tab may have saved a newer draft during the download.
    try {
      const current = readPendingDraft();
      if (current?.title === pending.title && current.slug === pending.slug) localStorage.removeItem(PENDING_SAVE_KEY);
    } catch { /* Storage may become unavailable after sign-in. */ }
  }, [pending, Panel]);

  // Keep the trigger mounted and dismissible even during the first download.
  useEffect(() => {
    if (!open || Panel) return;
    let current = true;
    setFailed(false);
    void import('./SavedViewPanel').then(
      module => { if (current) setPanel(() => module.default); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [open, Panel]);

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) containerRef.current?.querySelector('button')?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // The mobile sheet is portaled to <body>, so it is not inside containerRef.
      if (containerRef.current?.contains(target) || sheetRef.current?.contains(target)) return;
      close();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close(true);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, close]);

  if (!fileName) return null;
  return (
    <div ref={containerRef}>
      <LupiUserTrigger
        active={owned || open}
        compact={compact}
        controls={panelId}
        expanded={open}
        glyph={<BookmarkGlyph />}
        label="Save"
        testId="lupi-save-view-button"
        title="Save view"
        onClick={() => setOpen(current => !current)}
      />
      {Panel ? (
        <Panel open={open} close={close} panelId={panelId} sheetRef={sheetRef} auth={auth} pending={pending}
          signIn={(provider, draft) => {
            try { localStorage.setItem(PENDING_SAVE_KEY, JSON.stringify(draft)); }
            catch { /* Sign-in can still continue without a persisted draft. */ }
            return auth.signIn(provider);
          }}
        />
      ) : open && (
        <div id={panelId} role={failed ? 'alert' : 'status'}>
          <LupiPanel width={256} align="left">
            <p style={{ margin: '12px 16px' }}>{failed ? 'Save could not load. Reopen it to retry.' : 'Loading Save…'}</p>
          </LupiPanel>
        </div>
      )}
    </div>
  );
}

function readPendingDraft(): SaveDraft | null {
  try {
    const raw = localStorage.getItem(PENDING_SAVE_KEY);
    return raw ? (JSON.parse(raw) as SaveDraft) : null;
  } catch {
    return null;
  }
}
