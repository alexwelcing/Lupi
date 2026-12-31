import { useEffect, useState } from 'react';
import { beginViewerLoad, type ViewerLoadGuard } from '../viewer/loadGuard';

type SavedRoute = typeof import('./SavedViewLoadState').default;

/** A newer file open can win while the saved-view code is still in flight. */
export function SavedViewEntry({ slug, visible }: { slug: string; visible: boolean }) {
  const [route, setRoute] = useState<{ Page: SavedRoute; current: ViewerLoadGuard } | null>();
  useEffect(() => {
    const current = beginViewerLoad();
    let disposed = false;
    void import('./SavedViewLoadState').then(
      page => { if (!disposed && current()) setRoute({ Page: page.default, current }); },
      () => { if (!disposed && current()) setRoute(null); },
    );
    return () => { disposed = true; };
  }, [slug]);

  if (route) return <route.Page slug={slug} visible={visible} current={route.current} />;
  if (!visible) return null;
  return (
    <div style={{ position: 'relative', width: '100%', zIndex: 10, textAlign: 'center', marginTop: '18vh', color: '#f8fafc' }}>
      {route === null ? (
        <p role="alert">Could not open this saved view. <button type="button" onClick={() => window.location.reload()}>Retry</button></p>
      ) : <p role="status" aria-label="Saved view loading">Opening view…</p>}
    </div>
  );
}
