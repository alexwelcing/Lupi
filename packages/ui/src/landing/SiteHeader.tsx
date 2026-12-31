import { useEffect, useRef, useState } from 'react';
import { LupiAgentDock } from '../LupiAgentDock';

export type SiteSection = 'home' | 'omol25' | 'library' | 'scan';

export function SiteHeader({ current }: { current: SiteSection }) {
  const home = current === 'home' ? '' : '/';
  const [expanded, setExpanded] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!expanded) return;
    const close = (event: Event) => {
      if (!menu.current?.contains(event.target as Node) && !menu.current?.querySelector('[aria-expanded="true"][aria-haspopup]')) {
        setExpanded(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || menu.current?.querySelector('[aria-expanded="true"][aria-haspopup]')) return;
      setExpanded(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      document.removeEventListener('keydown', escape);
    };
  }, [expanded]);

  const links = (
    <>
      <a href="/" aria-current={current === 'home' ? 'page' : undefined}>Home</a>
      <a href={home + '#features'}>Features</a>
      <a href={home + '#gallery'}>Search</a>
      <a href="/library" aria-current={current === 'library' || current === 'omol25' ? 'page' : undefined}>Library</a>
    </>
  );
  return (
    <header className="student-header student-width">
      <a className="student-wordmark" href="/" aria-label="Lupi home">
        <svg width="34" height="34" viewBox="0 0 36 36" fill="none" aria-hidden="true">
          <circle cx="18" cy="18" r="13.5" stroke="currentColor" strokeWidth="1.6" />
          <ellipse cx="18" cy="18" rx="18" ry="6" stroke="currentColor" strokeWidth="1.5" transform="rotate(-33 18 18)" />
          <circle cx="24" cy="6" r="4" fill="currentColor" />
        </svg>
        Lupi
      </a>
      <nav aria-label="Primary">{links}</nav>
      <a className="site-tool" href="/scan" aria-current={current === 'scan' ? 'page' : undefined}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 7h3l2-3h6l2 3h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" />
          <circle cx="12" cy="13" r="4"/>
        </svg>
        Scan
      </a>
      <a
        className="site-tool site-file"
        href={home + '#dropzone'}
        onClick={event => {
          if (home || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const input = document.querySelector<HTMLInputElement>('#dropzone input[type="file"]');
          if (!input) return;
          event.preventDefault();
          input.click();
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 19V6q0-2 2-2h5l3 3h7q2 0 2 2v1M2 19h17l3-9H5Z" /></svg>
        Open a file
      </a>
      <div className="site-more" ref={menu}>
        <button
          ref={trigger}
          type="button"
          className="site-tool"
          aria-controls="site-links"
          aria-expanded={expanded}
          aria-label="More options"
          onClick={() => setExpanded(on => !on)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={expanded ? 'M5 5l14 14M5 19 19 5' : 'M3 5h18M3 12h18M3 19h18'}/>
          </svg>
        </button>
        <div id="site-links" data-expanded={expanded}>
          <nav aria-label="More" onClick={() => setExpanded(false)}>
            {links}
            <a href="https://github.com/alexwelcing/Lupi">GitHub →</a>
          </nav>
          <LupiAgentDock />
        </div>
      </div>
    </header>
  );
}
