import { useEffect, useId, useRef, useState } from 'react';
import { ANALYTICS_EVENTS, track } from '../analytics';
import { moleculePageUrl } from '../moleculePage/pages';
import { LupiButton, LupiPanelHeader, LupiSheet, panelBodyStyle } from '../user/LupiUserPrimitives';

/** The public page is safe to share without disclosing the current URL,
 * uploaded file, view settings or account. Save separately retains a pose. */
export function ShareMolecule({ pageId, title, compact, requestOpen }: {
  pageId: string; title: string; compact: boolean; requestOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (requestOpen) setOpen(true); }, [requestOpen]);
  const [status, setStatus] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const url = moleculePageUrl(pageId);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      track(ANALYTICS_EVENTS.VIEW_SHARED, { method: 'molecule_page_copy' });
      setStatus('Link copied.');
    } catch {
      field.current?.focus();
      field.current?.select();
      setStatus('Copy the selected link to share this molecule.');
    }
  }

  async function share() {
    try {
      await navigator.share({ title: 'Lupi', url });
      track(ANALYTICS_EVENTS.VIEW_SHARED, { method: 'molecule_page_share' });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setStatus('Couldn’t open the share sheet. Try copying the link.');
      }
    }
  }

  const native = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const size = compact ? 'touch' : 'default';

  return (
    <>
      <button
        ref={trigger}
        className="viewer-action"
        type="button"
        title="Share molecule"
        aria-label="Share molecule"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { setStatus(''); setOpen(true); }}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 15V3m-4 4 4-4 4 4M5 10H3v11h18V10h-2" />
        </svg>
        <span className="viewer-action-label">Share</span>
      </button>
      {open && (
        <LupiSheet
          testId="lupi-share-molecule-page"
          variant={compact ? 'sheet' : 'dialog'}
          maxWidth={430}
          labelledBy={titleId}
          header={<LupiPanelHeader kicker="Share molecule" title={title} titleId={titleId} onClose={close} />}
          onDismiss={close}
        >
          <div style={panelBodyStyle}>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
              Anyone can open this molecule without signing in. This link omits your view and measurements. Use Data to copy a supported measurement.
            </p>
            <input ref={field} aria-label="Public molecule link" className="viewer-share-link" value={url} readOnly
              onFocus={event => event.currentTarget.select()} />
            <div style={{ display: 'grid', gridTemplateColumns: native ? '1fr 1fr' : '1fr', gap: 8 }}>
              <LupiButton tone="primary" size={size} onClick={copy}>Copy link</LupiButton>
              {native && <LupiButton size={size} onClick={share}>Share…</LupiButton>}
            </div>
            <span role="status" style={{ color: '#d5ef9c', fontSize: 13 }}>{status}</span>
          </div>
        </LupiSheet>
      )}
    </>
  );
}
