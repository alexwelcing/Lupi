import { LayerActions } from './LayerActions';
import { memo, useContext } from 'react';
import { BrowseReturn } from '../viewer/browseHistory';
import { ShareMolecule } from './ShareMolecule';
import './header.css';
import './headerPanels.css';
import { useStore } from '../store';
import { SavedViewButton } from '../SavedViewButton';
import { LupiAgentDock } from '../LupiAgentDock';
import { moleculePagePath } from '../moleculePage/pages';
import { moleculePageIdFor } from '../moleculePage/pageLookup';
import type { HeaderCommand } from '../direct/handoff';

export const AppHeader = memo(function AppHeader({
  request,
  isMobile,
  clearLoadedFile,
  inspect,
  fieldsOpen,
  toggleFields,
}: {
  request?: HeaderCommand;
  isMobile: boolean;
  clearLoadedFile: () => void;
  inspect: () => void;
  fieldsOpen: boolean;
  toggleFields: () => void;
}) {
  const browse = useContext(BrowseReturn);
  const fileName = useStore(state => state.file?.name ?? '');
  const atomCount = useStore(state => state.file?.trajectory.frames.find(Boolean)?.natoms ?? 0);
  // A gallery molecule's own page: facts, its ink card, and a desk model on a phone.
  const pageId = useStore(state => moleculePageIdFor(state.activeCardId, state.file?.sourceUrl));
  const identity = (
    <>
      <span className="viewer-name" title={fileName}>{fileName || 'Molecule viewer'}</span>
      {atomCount > 0 && (
        <span className="viewer-count">
          {atomCount.toLocaleString()} {atomCount === 1 ? 'atom' : 'atoms'}
          {pageId && <span className="viewer-about"> · About</span>}
        </span>
      )}
    </>
  );
  const back = browse ? `Back to ${browse.label}` : 'Return to Lupi home';
  return (
    <header className="lupine-status-bar">
      <button
        type="button"
        className="viewer-action"
        onClick={browse?.goBack ?? clearLoadedFile}
        aria-label={back}
        title={back}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
        <span className="viewer-action-label">{browse?.label ?? 'Explore'}</span>
      </button>
      {pageId ? (
        <a className="viewer-identity" href={moleculePagePath(pageId)} data-testid="lupi-molecule-page-link"
          aria-label={`About ${fileName}`} title="Facts, share card and desk model">
          {identity}
        </a>
      ) : <div className="viewer-identity">{identity}</div>}
      {atomCount > 0 && (
        <LayerActions fieldsOpen={fieldsOpen} inspect={inspect} toggleFields={toggleFields} />
      )}
      {pageId && fileName && <ShareMolecule key={pageId} pageId={pageId} title={fileName} compact={isMobile} requestOpen={request === 'share'} />}
      {fileName && <SavedViewButton compact={isMobile} requestOpen={request === 'save'} />}
      <LupiAgentDock compact={isMobile} requestOpen={request === 'account'} />
    </header>
  );
});
