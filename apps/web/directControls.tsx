// This file runs only in Vite. Ship static controls, including the real viewer's
// icons, names and keyboard bindings, without mounting a second React tree.
import { renderToStaticMarkup } from 'react-dom/server';
import { CommandButtons } from '../../packages/ui/src/app/CommandButtons';
import { LayerActions } from '../../packages/ui/src/app/LayerActions';

function Icon({ path }: { path: string }) {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}

export function directControls() {
  return renderToStaticMarkup(<>
    <div className="direct-stage">
      <div className="direct-shadow" />
      <canvas aria-label="3D molecule" tabIndex={0} />
    </div>
    <header className="lupine-status-bar">
      <a className="viewer-action" href="/" aria-label="Return to Lupi home">
        <Icon path="M20 12H4m7-7-7 7 7 7" />
        <span className="viewer-action-label">Explore</span>
      </a>
      <a className="viewer-identity">
        <span className="viewer-name" />
        <span className="viewer-count"><span /><span className="viewer-about"> · About</span></span>
      </a>
      <LayerActions />
      <button data-command="share" className="viewer-action" aria-label="Share">
        <Icon path="M12 15V3m-4 4 4-4 4 4M5 10H3v11h18V10h-2" />
        <span className="viewer-action-label">Share</span>
      </button>
      <button data-command="save" className="viewer-action" aria-label="Save">
        <Icon path="M5 21V5q0-2 2-2h10q2 0 2 2v16l-7-4z" />
        <span className="viewer-action-label">Save</span>
      </button>
      <button data-command="account" className="viewer-action" aria-label="Account">
        <Icon path="M5 21q0-6 7-6t7 6M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0" />
        <span className="viewer-action-label">Account</span>
      </button>
    </header>
    <CommandButtons />
    <div className="direct-scale" title="Scale at the camera target"/>
    <div className="lupi-play-pill">
      <div className="lupi-play-pill__play">
        <button className="lupi-play-pill__play-button" data-command="play" aria-keyshortcuts="p" aria-label="Play: toys and view">
          <span className="lupi-play-pill__dot" aria-hidden="true" />Play
        </button>
      </div>
      <span className="lupi-play-pill__status" role="status" />
      <button className="lupi-play-pill__stow" aria-label="Stow viewer controls">
        <Icon path="M8 3h8q5 0 5 5v8q0 5-5 5H8q-5 0-5-5V8q0-5 5-5M8 10l4 4 4-4" />
        <span className="lupi-play-pill__stow-label">Clear view</span>
      </button>
    </div>
  </>);
}
