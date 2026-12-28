import { createContext } from 'react';

/** Only an in-app handoff has a list to return to. Deep links start fresh. */
export const BrowseReturn = createContext<{ label: string; goBack(): void } | null>(null);

/** Count consecutive molecule picks, so Switch keeps normal browser history
 * while the viewer's own Back action can still reach the original list. */
export function writeMoleculeUrl(url: URL | string, mode: 'push' | 'replace') {
  const next = new URL(url, window.location.href);
  next.searchParams.delete('measure');
  if (mode === 'replace') {
    window.history.replaceState(window.history.state, '', next);
  } else {
    window.history.pushState({ lupiPicks: moleculeDepth() + 1 }, '', next);
  }
}

export function moleculeDepth(): number {
  const picks = window.history.state?.lupiPicks;
  return Number.isSafeInteger(picks) && picks > 0 ? picks : 0;
}
