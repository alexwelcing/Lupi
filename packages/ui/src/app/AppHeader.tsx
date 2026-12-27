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
}: {
  isMobile: boolean;
  clearLoadedFile: () => void;
}) {
  const browse = useContext(BrowseReturn);
  const fileName = useStore(state => state.file?.name ?? '');
  const atomCount = useStore(state => state.file?.trajectory.frames.find(Boolean)?.natoms ?? 0);
  // A gallery molecule's own page: facts, its ink card, and a desk model on a phone.
  const pageId = useStore(state => moleculePageIdFor(state.activeCardId, state.file?.sourceUrl));
  return (
    <header
      className="lupine-status-bar"
      style={{
        display: 'flex',
        gap: isMobile ? 6 : 12,
        alignItems: 'center',
        justifyContent: 'space-between',
        minHeight: 58,
        padding: '8px 12px',
        margin: isMobile ? '8px' : '14px 16px 0',
        borderRadius: 8,
        zIndex: 200,
      }}
    >
      <button
        type="button"
        className="viewer-back"
        onClick={browse?.goBack ?? clearLoadedFile}
        aria-label={browse ? `Back to ${browse.label}` : 'Return to Lupi home'}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
        <span>{browse?.label ?? 'Explore'}</span>
      </button>
      <div style={{ minWidth: isMobile ? 56 : 0, flex: 1 }}>
        <div
          title={fileName}
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 13,
            color: '#eff3e9',
          }}
        >
          {fileName || 'Molecule viewer'}
        </div>
        {atomCount > 0 && (
          <div style={{ fontSize: 11, color: '#afc0b4', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {atomCount.toLocaleString()} atoms
            {pageId && (
              <>
                {' · '}
                <a
                  href={moleculePagePath(pageId)}
                  data-testid="lupi-molecule-page-link"
                  style={{ color: '#d5ef9c', textDecoration: 'none' }}
                  title="Facts, share card and desk model"
                >
                  About
                </a>
              </>
            )}
          </div>
        )}
      </div>
      {pageId && fileName && <ShareMolecule key={pageId} pageId={pageId} title={fileName} compact={isMobile} />}
      {fileName && <SavedViewButton compact={isMobile} />}
      <LupiAgentDock compact={isMobile} />
    </header>
  );
});
