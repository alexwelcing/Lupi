import { Activity, useEffect, useMemo } from 'react';
import { useBrowseSession, type MountViewer } from '../viewer/useBrowseSession';
import { SiteHeader } from '../landing/SiteHeader';
import { LandingFooter } from '../landing/LandingFooter';
import { track, ANALYTICS_EVENTS, ensureAnalyticsSession } from '../analytics';
import { LIBRARY_SEO, useSeo } from '../seo';
import type { LibraryCollectionId } from '../viewer/viewerRoutes';
import { LibraryHandoffContext, type LibraryHandoff } from './openHit';
import { LibraryPage } from './LibraryPage';
import '../landing/student-home.css';

/**
 * Library shell: no renderer on first paint. Like the landing shell, it hands
 * off to the viewer chunk the moment a structure is in the store, and it
 * lets a hit that needs the viewer's resolver request the handoff early.
 */
export function LibraryShell({
  collection,
  onEnterViewer,
}: {
  collection: LibraryCollectionId;
  onEnterViewer: MountViewer;
}) {
  useSeo(LIBRARY_SEO[collection]);
  const { viewer, enterViewer } = useBrowseSession(onEnterViewer, true);
  const handoff = useMemo<LibraryHandoff>(() => ({ enterViewer }), [enterViewer]);

  useEffect(() => {
    ensureAnalyticsSession();
    track(ANALYTICS_EVENTS.APP_LANDED);
  }, []);

  return (
    <LibraryHandoffContext.Provider value={handoff}>
      <div className="student-home" hidden={Boolean(viewer)}>
        <a className="student-skip" href="#main">
          Skip to content
        </a>
        {!viewer && <SiteHeader current={collection === 'omol25' ? 'omol25' : 'library'} />}
        <Activity mode={viewer ? 'hidden' : 'visible'}>
          <LibraryPage collection={collection} />
          <LandingFooter />
        </Activity>
      </div>
      {viewer}
    </LibraryHandoffContext.Provider>
  );
}

export default LibraryShell;
