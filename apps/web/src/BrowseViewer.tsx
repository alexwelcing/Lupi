import { Suspense, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { loadApp } from '@atlas/ui/App';
import { waitForBridge } from '@atlas/ui/direct/bridge';
import type { DirectCommand, DirectViewRequest } from '@atlas/ui/direct/handoff';
import { localMolecule, galleryMolecule } from '@atlas/ui/direct/localFile';
import { hasMoleculePage } from '@atlas/ui/moleculePage/pages';
import { markArrivalSeen } from '@atlas/ui/play/arrivalRules';
import { endRelay, peekBaton, takeBaton } from '@atlas/ui/relay/baton';
import { localStructure } from '@atlas/ui/direct/localStructure';
import { onFirstFrame } from '@atlas/ui/relay/firstFrame';
import { RendererFallbackContext, type OpeningSurface } from '@atlas/ui/relay/rendererFallback';
import { initSettingsPersistence, useStore, type LoadedFile } from '@atlas/ui/store';
import { BrowseReturn } from '@atlas/ui/viewer/browseHistory';
import { openStructure } from './direct';

/** The browse session owns the file and the Back action throughout. Keep
 * navigation live during the download and hand over the same trajectory. */
export function BrowseViewer({ file, id, href, drawing, fallback }: {
  file: LoadedFile;
  id: string | null;
  drawing?: typeof import('@atlas/ui/direct/homeOpening').homeOpening;
  href: string;
  fallback: () => void;
}) {
  const browse = useContext(BrowseReturn);
  const [viewer, setViewer] = useState<ReactNode>(null);
  const opening = useRef<OpeningSurface | null>(null);
  useLayoutEffect(() => {
    const state = useStore.getState();
    const { trajectory } = file;
    // While code loads, the relay can acquire its model or be turned.
    // Adopt its latest stationary pose. A flick needs the full camera rig.
    const baton = id ? peekBaton() : null;
    const candidate = id ? galleryMolecule(state, id) : localMolecule(state);
    if (!browse || candidate !== file || href !== location.href ||
        (id && (!drawing || baton?.galleryId !== id || baton.bodyOmegaY !== 0))) {
      return void fallback();
    }
    const controller = new AbortController();
    const { signal } = controller;
    let direct: ReturnType<typeof openStructure>;
    let stopFrame: (() => void) | undefined;
    let timer: number | undefined;
    let promoted = false;
    const current = () => !signal.aborted && useStore.getState().file?.trajectory === trajectory;
    // The relay belongs to the clicked drawing. Three's first-frame event
    // must remain available for command delivery if the user upgrades.
    function showDrawing() {
      if (!baton || !current()) return;
      const latest = peekBaton();
      if (latest && latest !== baton && (latest.galleryId !== id || latest.bodyOmegaY ||
          latest.viewDir?.some((value, i) => Math.abs(value - (baton.viewDir?.[i] ?? 0)) > 1e-5))) {
        replace();
        return;
      }
      takeBaton();
      markArrivalSeen(baton.galleryId);
      endRelay();
    }
    function close() {
      if (signal.aborted) return;
      controller.abort();
      opening.current = null;
      stopFrame?.();
      window.clearTimeout(timer);
      direct?.close();
    }
    async function upgrade(pose: DirectViewRequest['pose'], command?: DirectCommand) {
      stopWaiting();
      try {
        const [app, handoff] = await Promise.all([loadApp(), import('@atlas/ui/direct/handoff')]);
        if (!current()) return;
        handoff.adoptDirectPose(trajectory, pose, command);
        opening.current = { id: id ?? '', close };
        stopFrame = onFirstFrame(key => { if (key === trajectory) close(); });
        timer = window.setTimeout(close, 12_000);
        promoted = true;
        setViewer(<app.default />);
      } catch (error) {
        if (!current()) return;
        console.warn('[lupi] Retrying with the regular viewer', error);
        close();
        fallback();
      }
    }
    try {
      const structure = localStructure(trajectory, state.bondTolerance);
      if (!structure) return void fallback();
      initSettingsPersistence();
      const camera = baton && drawing ? drawing(structure, state, baton, signal, showDrawing) : state;
      direct = openStructure(file.name, hasMoleculePage(id) ? id : null, structure, camera, signal, upgrade);
      const back = direct.host.querySelector('a[href="/"]')!;
      back.setAttribute('aria-label', 'Back to ' + browse.label);
      back.querySelector('span')!.textContent = browse.label;
      back.addEventListener('click', event => {
        event.preventDefault();
        if (!current()) return;
        // As in the full viewer, carry the direction into the next fit.
        const { cameraPosition, cameraTarget } = direct.pose();
        state.setCameraState(cameraPosition, cameraTarget);
        browse.goBack();
      }, { signal });
    } catch (error) {
      console.warn('[lupi] Opening with the regular viewer', error);
      close();
      fallback();
      return;
    }
    const stopWaiting = waitForBridge(direct.upgrade);
    function replace() {
      if (signal.aborted) return;
      if (!promoted) stopWaiting(true);
      close();
      if (!promoted) fallback();
    }
    // Browser Forward can restore a gallery route from before the upload.
    // Let ViewerApp handle that route even while its chunks are in flight.
    const navigate = () => { if (current() && location.href !== href) replace(); };
    window.addEventListener('popstate', navigate, { signal });
    window.addEventListener('hashchange', navigate, { signal });
    const stopFile = useStore.subscribe(s => s.file?.trajectory, next => {
      if (next && next !== trajectory) replace();
    });
    signal.addEventListener('abort', stopFile, { once: true });
    return () => {
      if (!signal.aborted) stopWaiting(true);
      close();
    };
  }, [browse, drawing, fallback, file, href, id]);

  return <RendererFallbackContext.Provider value={opening}>
    <Suspense fallback={null}>{viewer}</Suspense>
  </RendererFallbackContext.Provider>;
}
