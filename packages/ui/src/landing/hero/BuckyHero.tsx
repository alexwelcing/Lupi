import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { LandingIntentContext } from '../landingIntent';
import { openLocalMolecule } from '../MoleculeFinder';
import { setBaton } from '../../relay/baton';
import { preview } from './preview';
import './hero.css';

const GALLERY_ID = 'c60_buckyball';
// The preview owns the SVG and the live announcement before and after
// hydration. No HTML from the page or from the user is injected.
const managed = { suppressHydrationWarning: true, dangerouslySetInnerHTML: { __html: '' } };
const LABEL = 'Buckyball, C60. Drag or use the arrow keys to turn. Press Enter to open it in 3D.';

type Face = 'Hexagon' | 'Pentagon';

/** A small outline of the face the ball clicked onto. */
function FaceMark({ face }: { face: Face }) {
  const sides = face === 'Hexagon' ? 6 : 5;
  const points = Array.from({ length: sides }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
    return `${(7 + 5.6 * Math.cos(a)).toFixed(2)},${(7 + 5.6 * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
  return (
    <svg className="bucky-hero__face" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" focusable="false">
      <polygon points={points} />
    </svg>
  );
}

/**
 * The home page's ink buckyball: still until touched. A drag spins it, a
 * release clicks it onto a hexagon or pentagon and names the face, and a tap
 * (or Enter/Space) opens C60 in the 3D viewer, handing over the pose and spin
 * the visitor left on it. Pure DOM/SVG: the landing page keeps zero canvases.
 */
export function BuckyHero() {
  const figure = useRef<HTMLElement>(null);
  const { prefetchViewer } = useContext(LandingIntentContext);
  const [opening, setOpening] = useState(false);

  useLayoutEffect(() => {
    let busy = false;
    return preview(figure.current!, (stage, host) => {
      if (busy) return;
      busy = true;
      setOpening(true);
      prefetchViewer();
      setBaton({
        galleryId: GALLERY_ID,
        source: 'hero',
        viewDir: stage.viewDir(),
        bodyOmegaY: stage.getBodyOmegaY(),
        t: performance.now(),
      });
      openLocalMolecule(GALLERY_ID, { source: 'hero', fromRect: host.getBoundingClientRect() })
        .catch(() => undefined) // the store carries the readable error
        .finally(() => {
          busy = false;
          setOpening(false);
        });
    });
  }, [prefetchViewer]);

  return (
    <figure ref={figure} className="bucky-hero" data-opening={opening || undefined}>
      <svg className="bucky-hero__orbit" viewBox="60 0 300 300" fill="none" stroke="currentColor" aria-hidden="true">
        <circle cx="210" cy="150" r="146" strokeDasharray="1 8"/>
        <path d="M60 150h15m270 0h15M210 0v14m0 272v14"/>
      </svg>
      <div
        {...managed}
        className="bucky-hero__stage"
        role="button"
        tabIndex={0}
        aria-label={LABEL}
        aria-busy={opening || undefined}
      />
      <button
        type="button"
        className="bucky-hero__toss"
        aria-label="Spin the buckyball"
        disabled={opening}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M8 8C4 8 2 10 2 12c0 3 5 5 10 5s10-2 10-5-5-5-10-5m3-3-3 3 3 3"/>
        </svg>
      </button>
      <figcaption className="bucky-hero__caption">
        <span className="bucky-hero__slot">
          <span className="bucky-hero__name">
            C<sub>60</sub><span className="bucky-hero__extra"> · Buckyball</span>
          </span>
          {(['Pentagon', 'Hexagon'] as const).map(face => (
            <span key={face} className="bucky-hero__flash" data-label={face} aria-hidden="true">
              <FaceMark face={face} />
              {face}<span className="bucky-hero__extra"> · 1 of {face === 'Pentagon' ? 12 : 20}</span>
            </span>
          ))}
          <span className="bucky-hero__flash" data-on={opening || undefined} aria-hidden="true">
            Opening…
          </span>
        </span>
        <button type="button" className="bucky-hero__open" disabled={opening}>
          Open in 3D <span aria-hidden="true">→</span>
        </button>
      </figcaption>
      <span {...managed} className="bucky-hero__live" role="status" aria-live="polite" />
    </figure>
  );
}
