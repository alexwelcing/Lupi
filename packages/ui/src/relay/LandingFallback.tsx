/**
 * LandingFallback — what ViewerApp shows with no file. While a deep link
 * (`?sim=`, `?load=`, `?molecule=`) is opening it shows the sage plate with
 * the molecule's preview and "Opening…", never the home page, so the H1 does
 * not flash before the molecule arrives. Anything else gets the landing page.
 * (A failed deep link is ViewerApp's RemoteMoleculeLoadError, not this.)
 */
import { lazy, Suspense } from 'react';
import { RelayPlate } from './RelayPlate';
import { deepLinkGalleryId, opensMolecule } from './preview';

const LandingPage = lazy(() => import('../LandingPage').then(({ LandingPage }) => ({ default: LandingPage })));

export function LandingFallback() {
  const search = typeof window === 'undefined' ? '' : window.location.search;
  if (opensMolecule(search)) return <RelayPlate galleryId={deepLinkGalleryId(search)} copy="Opening…" />;
  return (
    <Suspense fallback={<RelayPlate label="Loading Lupi" />}>
      <LandingPage />
    </Suspense>
  );
}
