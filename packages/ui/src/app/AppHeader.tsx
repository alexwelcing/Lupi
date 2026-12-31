import { memo, useContext } from 'react';
import { BrowseReturn } from '../viewer/browseHistory';
import { ShareMolecule } from './ShareMolecule';
import './header.css';
import { useStore } from '../store';
import { SavedViewButton } from '../SavedViewButton';
import { LupiAgentDock } from '../LupiAgentDock';
import { moleculePageIdFor, moleculePagePath } from '../moleculePage/pages';

export const AppHeader = memo(function AppHeader({
  isMobile,
  clearLoadedFile,
  inspect,
  fieldsOpen,
  toggleFields,
}: {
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
        <div className="viewer-layers">
          <button className="viewer-action" type="button" onClick={toggleFields} title="Density and potential"
            aria-pressed={fieldsOpen} aria-controls={fieldsOpen ? 'viewer-fields' : undefined} aria-label="Fields">
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
              <path d="m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5" />
            </svg>
            <span>Fields</span>
          </button>
          <button className="viewer-action" type="button" onClick={inspect} title="Subatomic view"
            aria-haspopup="dialog" aria-label="Subatomic view">
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="12" cy="12" r="9.5" strokeDasharray="1.8 2" />
              <circle cx="9" cy="10" r="2.4" fill="currentColor" />
              <circle cx="15.3" cy="11" r="2.6" />
              <circle cx="11" cy="16" r="2.2" />
            </svg>
            <span>Subatomic</span>
          </button>
        </div>
      )}
      {pageId && fileName && <ShareMolecule key={pageId} pageId={pageId} title={fileName} compact={isMobile} />}
      {fileName && <SavedViewButton compact={isMobile} />}
      <LupiAgentDock compact={isMobile} />
    </header>
  );
});
