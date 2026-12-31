import { onFirstFrame } from '@atlas/ui/relay/firstFrame';
import { RendererFallbackContext, type OpeningSurface } from '@atlas/ui/relay/rendererFallback';
import { directModelUrl } from '@atlas/ui/direct/modelUrl';
import { peekBaton } from '@atlas/ui/relay/baton';
import type { MountViewer } from '@atlas/ui/viewer/useBrowseSession';
import type { DirectViewRequest } from '@atlas/ui/direct/handoff';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { Suspense, type ReactNode } from 'react';
import { loadApp } from './loadApp';
import {
  currentHashRoute,
  currentPathRoute,
  normalizedPathRoute,
  savedViewSlugFromRoute,
  isBillionAtomsRoute,
  isEmojiRoute,
  isEmbeddedMobileViewerRoute,
  isMcpViewerRoute,
  isScienceDemoRoute,
  isScanRoute,
  isScaleRoute,
  libraryCollectionFromRoute,
  libraryRedirectTarget,
  SEO_EDUCATION_ROUTES,
} from '@atlas/ui/viewer/viewerRoutes';
import { RelayPlate } from '@atlas/ui/relay/RelayPlate';
import { deepLinkGalleryId, opensMolecule } from '@atlas/ui/relay/preview';

/**
 * Entry router. The marketing landing and the 3D viewer are two separately
 * code-split modules:
 *
 *   - LandingShell  — plain marketing visit; imports ZERO three/R3F/drei, so
 *                     the ~1MB-gzip viewer stack stays off the critical path.
 *   - ViewerApp     — the full viewer; loaded on demand the moment a molecule
 *                     is requested (deep link, or LandingShell hand-off).
 * Retired research URLs get an explicit handoff, never a synthetic demo.
 *
 * We decide from the URL ALONE, before importing anything heavy.
 */

const params = new URLSearchParams(window.location.search);
// Pre-reset homepage tabs and the OMol25 education URLs moved into the
// Library (docs/library-restoration-design.md); research execution stays retired.
const libraryRedirect = libraryRedirectTarget(currentPathRoute(), window.location.search);
const retiredResearchRoute =
  params.get('view') === 'compare' ||
  [
    '/materials/million-atom-viewer',
    '/scenes/1m-copper-lattice',
    '/research',
  ].includes(normalizedPathRoute(currentPathRoute())) ||
  currentHashRoute().split('?')[0] === '/system/mlip-flywheel' ||
  params.get('tab') === 'equilibrium';
const libraryCollection = libraryCollectionFromRoute(normalizedPathRoute(currentPathRoute()));
const educationKind = SEO_EDUCATION_ROUTES[normalizedPathRoute(currentPathRoute())] ?? null;
const scanRoute = isScanRoute(currentPathRoute());
const scaleRoute = isScaleRoute(currentPathRoute());

/**
 * URL-only signals to open a molecule, saved state, tool or standalone demo.
 * Retired routes and the scale page have already been handled.
 */
function wantsViewerImmediately(): boolean {
  if (params.has('load') || params.has('sim') || params.has('molecule') || params.has('s') || params.has('fly')) {
    return true;
  }
  if (isEmojiRoute() || isBillionAtomsRoute()) return true;
  if (isScienceDemoRoute()) return true;
  const hashPath = currentHashRoute().split('?')[0] || '/';
  if (isEmbeddedMobileViewerRoute(hashPath)) return true;
  if (isMcpViewerRoute(hashPath)) return true;
  if (savedViewSlugFromRoute(hashPath)) return true;
  return Boolean(savedViewSlugFromRoute(normalizedPathRoute(currentPathRoute())));
}

declare global {
  interface Window {
    /** Preserve the React root when Vite reloads this entry during live visual work. */
    __lupiReactRoot?: Root;
  }
}

const rootElement = document.getElementById('root')!;
let root: Root;

function withSplash(node: ReactNode) {
  return <Suspense fallback={<Splash />}>{node}</Suspense>;
}

/**
 * Shown while the viewer chunk (three/R3F) downloads when no relay covers the
 * page (deep links, saved views, other routes): the viewer's own sage plate
 * with the lime mark, and for `?sim=<id>` the molecule's flat preview, laid
 * out exactly like the viewer's "Opening…" plate that follows it.
 */
function Splash() {
  const opening = opensMolecule();
  return <RelayPlate galleryId={deepLinkGalleryId()} copy={opening ? 'Opening…' : undefined} label="Loading Lupi" />;
}

/** The relay stage (packages/ui/src/relay/stage.ts) covering the page from a tap until the first frame. */
const RELAY_SELECTOR = '[data-lupi-relay]:not([data-ending])';

// Gallery drawing code stays out of uploads.
function loadBrowseViewer(id?: string | null) {
  return Promise.all([
    import('./BrowseViewer'),
    id ? import('@atlas/ui/direct/homeOpening') : null,
  ]);
}

/** Fetch the controls for the requested opening in parallel with the file.
 * The spinning hero and non-gallery sources use the regular renderer. */
function prefetchViewer(galleryId?: string) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || /2g/.test(connection?.effectiveType ?? '')) return;
  const load = !location.search && plainBrowse() && directModelUrl(galleryId) ? loadBrowseViewer(galleryId) : loadApp();
  void load.catch(() => undefined);
}

function renderError(stage: string, err: any, render: (node: ReactNode) => void = node => root.render(node)) {
  console.error(`[lupi] ${stage} FAILED:`, err);
  render(
    <div
      style={{
        padding: 40,
        background: '#06080d',
        color: '#ff5472',
        height: '100vh',
        fontFamily: 'monospace',
        whiteSpace: 'pre-wrap',
      }}
    >
      <h2 style={{ color: '#00c8f0', marginBottom: 16 }}>LUPI - {stage} Error</h2>
      {err?.message}
      {'\n'}
      {err?.stack}
    </div>,
  );
}

/**
 * Load and mount the full 3D viewer (App). Shows the splash while it
 * downloads, unless the relay already covers the page: then what is under it
 * stays until the viewer replaces it, and the relay hands over at the first frame.
 */
async function mountViewer(render: (node: ReactNode) => void = node => root.render(node)) {
  const relay = document.querySelector(RELAY_SELECTOR);
  if (!relay) render(<Splash />);
  try {
    const mod = await loadApp();
    render(withSplash(<mod.default />));
  } catch (err) {
    relay?.remove();
    renderError('Viewer import', err, render);
  }
}

// A section link such as /#dropzone changes where Home scrolls, not
// how to render the scene. Leave embedded and deep-link routes alone.
function plainBrowse() {
  return window.parent === window && !window.opener &&
    (!location.hash || !!document.getElementById(location.hash.slice(1))?.closest('main.student-home'));
}

const openFromHome: MountViewer = async (render, state) => {
  const { file, activeCardId: id } = state;
  if (!file || file.trajectory.totalFrames !== 1 || state.showCell || !state.showBonds ||
      !plainBrowse()) return mountViewer(render);
  const baton = id ? peekBaton() : null;
  if (id) {
    const query = new URLSearchParams(location.search);
    if (query.size !== 1 || query.get('sim') !== id || !directModelUrl(id) ||
        baton?.galleryId !== id || (baton.source !== 'finder' && baton.source !== 'tile') ||
        baton.bodyOmegaY !== 0) return mountViewer(render);
  } else if (location.search || file.sourceUrl || !/\.(?:ext)?xyz$/i.test(file.name)) {
    return mountViewer(render);
  }

  // Keep the live relay visible until a real frame has been drawn. A local
  // file has no relay, so cover Home with its usual loading plate.
  if (!document.querySelector(RELAY_SELECTOR)) render(<Splash />);
  const href = location.href;
  try {
    const [{ BrowseViewer }, drawing] = await loadBrowseViewer(id);
    render(<BrowseViewer file={file} id={id} href={href} drawing={drawing?.homeOpening}
      fallback={() => mountViewer(render)} />);
  } catch (error) {
    console.warn('[lupi] Opening with the regular viewer', error);
    return mountViewer(render);
  }
};

/** Adopt the built Home DOM, including the focused search box and open disclosures. */
export function hydrateHome(
  LandingShell: typeof import('@atlas/ui/LandingShell').LandingShell,
  ready: (enter: () => void) => void,
  opening?: DirectViewRequest & { close(): void },
) {
  const enter: MountViewer = (render, state) => {
    const first = opening;
    opening = undefined;
    if (first?.isCurrent?.()) void promote(first, render);
    else void openFromHome(render, state);
  };
  root = window.__lupiReactRoot = hydrateRoot(rootElement,
    <LandingShell onEnterViewer={enter} onPrefetchViewer={prefetchViewer} onReady={start => {
      if (!opening?.isCurrent?.()) opening = undefined;
      ready(start);
    }} />);
}

async function mountLanding() {
  try {
    const mod = await import('@atlas/ui/LandingShell');
    const LandingShell = mod.LandingShell;
    // No Suspense fallback needed here: LandingShell and its closure are static
    // imports in this chunk, so the landing paints as soon as the module loads.
    root.render(<LandingShell onEnterViewer={openFromHome} onPrefetchViewer={prefetchViewer} />);
  } catch (err) {
    renderError('Landing import', err);
  }
}

async function mountLibrary(collection: NonNullable<typeof libraryCollection>) {
  try {
    // Only federated search needs the full provider registry, including Firebase.
    const [page, mod] = await Promise.all([
      collection === 'all'
        ? import('@atlas/ui/molecules').then(({ MOLECULE_PROVIDERS }) => ({ collection, providers: MOLECULE_PROVIDERS }))
        : { collection },
      import('@atlas/ui/library/LibraryShell'),
    ]);
    root.render(<mod.LibraryShell {...page} onEnterViewer={mountViewer} />);
  } catch (err) {
    renderError('Library import', err);
  }
}

async function mountScan() {
  try {
    const mod = await import('@atlas/ui/scan/ScanShell');
    root.render(<mod.ScanShell onEnterViewer={mountViewer} />);
  } catch (err) {
    renderError('Scanner import', err);
  }
}

/** /scale: its own chunk (LupiScale, three, the impostors) and canvas; nothing else on the site loads it. */
async function mountScale() {
  try {
    const mod = await import('@atlas/ui/scale/ScaleShell');
    root.render(withSplash(<mod.ScaleShell />));
  } catch (err) {
    renderError('Scale page import', err);
  }
}

async function mountEducation(kind: NonNullable<typeof educationKind>) {
  try {
    const mod = await import('@atlas/ui/landing/SeoEducationShell');
    root.render(withSplash(<mod.SeoEducationShell kind={kind} />));
  } catch (err) {
    renderError('Education page import', err);
  }
}

/** The gallery surface remains in front until the exact trajectory has painted. */
async function promote(opening: DirectViewRequest & { close(): void }, render: (node: ReactNode) => void = node => root.render(node)) {
  try {
    const [viewer, handoff] = await Promise.all([loadApp(), import('@atlas/ui/direct/handoff')]);
    if (opening.isCurrent && !opening.isCurrent()) return;
    const file = await handoff.prepareDirectView(opening);
    if (opening.isCurrent && !opening.isCurrent()) return;
    if (!file) {
      opening.close();
      return mountViewer(render);
    }
    const finish = (key?: object) => {
      if (key && key !== file) return;
      // Release the reference to the opening file on either outcome.
      fallback.current = null;
      stop();
      window.clearTimeout(timeout);
      opening.close();
    };
    const fallback: { current: OpeningSurface | null } = { current: { id: opening.id, close: finish } };
    const stop = onFirstFrame(finish);
    const timeout = window.setTimeout(finish, 12_000);
    render(withSplash(
      <RendererFallbackContext.Provider value={fallback}>
        <viewer.default />
      </RendererFallbackContext.Provider>,
    ));
  } catch (error) {
    if (opening.isCurrent && !opening.isCurrent()) return;
    opening.close();
    console.warn('[lupi] Retrying with the regular viewer', error);
    await mountViewer(render);
  }
}

export function start(opening?: DirectViewRequest & { close(): void }) {
  root = window.__lupiReactRoot ??= createRoot(rootElement);
  if (opening) return promote(opening);
  if (libraryRedirect) {
    window.location.replace(libraryRedirect);
  } else if (retiredResearchRoute) {
    document.title = 'Retired workspace | Lupi';
    document.querySelector('meta[name="robots"]')?.setAttribute('content', 'noindex,follow');
    root.render(
      <div
        style={{
          minHeight: '100vh',
          padding: '64px 24px',
          background: '#101817',
          color: '#eff3e9',
          font: '16px/1.6 system-ui',
        }}
      >
        <main style={{ maxWidth: 600, margin: 'auto' }}>
          <p>Lupi</p>
          <h1>This research workspace has retired from Lupi.</h1>
          <p>
            Lupi now focuses on exploring and learning from molecular structures. Research execution is separate
            from the learning app; large datasets, OMol25 among them, are browsed in the Library.
          </p>
          <p>
            <a style={{ color: '#d5ef9c' }} href="/">
              Explore the learning collection
            </a>
          </p>
          <p>
            <a style={{ color: '#d5ef9c' }} href="/library/omol25">
              Browse OMol25 in the Library
            </a>
          </p>
          <p>
            <a style={{ color: '#d5ef9c' }} href="https://lupine.science">
              Visit Lupine Science ↗
            </a>
          </p>
        </main>
      </div>,
    );
  } else if (scaleRoute) {
    void mountScale();
  } else if (wantsViewerImmediately()) {
    void mountViewer();
  } else if (scanRoute) {
    void mountScan();
  } else if (libraryCollection) {
    void mountLibrary(libraryCollection);
  } else if (educationKind) {
    void mountEducation(educationKind);
  } else {
    void mountLanding();
  }
}
