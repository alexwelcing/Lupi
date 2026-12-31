import { Activity, useEffect, useMemo } from 'react';
import { useBrowseSession, type MountViewer } from './viewer/useBrowseSession';
import { LandingPage } from './LandingPage';
import { SiteHeader } from './landing/SiteHeader';
import { track, ANALYTICS_EVENTS, ensureAnalyticsSession } from './analytics';
import { LandingIntentContext } from './landing/landingIntent';
import './landing/student-home.css';

/** No renderer, research workbench, configurator, or animated canvas on first visit. */
export function LandingShell({
  onEnterViewer,
  onPrefetchViewer,
  onReady,
}: {
  onEnterViewer: MountViewer;
  onReady?: (enter: () => void) => void;
  /** Warm the viewer chunks in parallel with opening a molecule. */
  onPrefetchViewer?: (galleryId?: string) => void;
}) {
  const { viewer, enterViewer } = useBrowseSession(onEnterViewer);
  const landingIntent = useMemo(
    () => ({ prefetchViewer: (id?: string) => onPrefetchViewer?.(id) }),
    [onPrefetchViewer],
  );
  useEffect(() => {
    ensureAnalyticsSession();
    track(ANALYTICS_EVENTS.APP_LANDED);
  }, []);
  return (
    <LandingIntentContext.Provider value={landingIntent}>
      <div className="student-home" hidden={Boolean(viewer)}>
        <a className="student-skip" href="#main">
          Skip to content
        </a>
        {!viewer && <SiteHeader current="home" />}
        <Activity mode={viewer ? 'hidden' : 'visible'}>
          <LandingPage onReady={onReady && (() => onReady(enterViewer))} />
        </Activity>
      </div>
      {viewer}
    </LandingIntentContext.Provider>
  );
}
export default LandingShell;
