import { Suspense, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { loadApp } from '@atlas/ui/App';
import { waitForBridge } from '@atlas/ui/direct/bridge';
import type { DirectCommand, DirectViewRequest } from '@atlas/ui/direct/handoff';
import { localMolecule } from '@atlas/ui/direct/localFile';
import { localStructure } from '@atlas/ui/direct/localStructure';
import { onFirstFrame } from '@atlas/ui/relay/firstFrame';
import { RendererFallbackContext, type OpeningSurface } from '@atlas/ui/relay/rendererFallback';
import { initSettingsPersistence, useStore, type LoadedFile } from '@atlas/ui/store';
import { BrowseReturn } from '@atlas/ui/viewer/browseHistory';
import { openStructure } from './direct';

/** The browse session owns the file and the Back action throughout. Keep
 * navigation live during the download and hand over the same trajectory. */
export function LocalViewer({ file, fallback }: { file: LoadedFile; fallback: () => void }) {
  const back = useContext(BrowseReturn)?.goBack;
  const [viewer, setViewer] = useState<ReactNode>(null);
  const opening = useRef<OpeningSurface | null>(null);
  useLayoutEffect(() => {
    const state = useStore.getState();
    const { trajectory } = file;
    if (localMolecule(state) !== file || location.search || location.hash) return void fallback();
    const controller = new AbortController();
    const { signal } = controller;
    let direct: ReturnType<typeof openStructure>;
    let stopFrame: (() => void) | undefined;
    let timer: number | undefined;
    let promoted = false;
    const current = () => !signal.aborted && useStore.getState().file?.trajectory === trajectory;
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
        opening.current = { id: '', close };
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
      if (!structure || !back) return void fallback();
      initSettingsPersistence();
      direct = openStructure(file.name, null, structure, state, signal, upgrade);
      direct.host.querySelector('a[href="/"]')!.addEventListener('click', event => {
        event.preventDefault();
        if (!current()) return;
        // As in the full viewer, carry the direction into the next fit.
        const { cameraPosition, cameraTarget } = direct.pose();
        state.setCameraState(cameraPosition, cameraTarget);
        back();
      }, { signal });
    } catch (error) {
      console.warn('[lupi] Opening with the regular viewer', error);
      close();
      fallback();
      return;
    }
    const stopWaiting = waitForBridge(() => direct.upgrade());
    function replace() {
      if (signal.aborted) return;
      if (!promoted) stopWaiting(true);
      close();
      if (!promoted) fallback();
    }
    // Browser Forward can restore a gallery route from before the upload.
    // Let ViewerApp handle that route even while its chunks are in flight.
    const navigate = () => { if (location.search || location.hash) replace(); };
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
  }, [back, fallback, file]);

  return <RendererFallbackContext.Provider value={opening}>
    <Suspense fallback={null}>{viewer}</Suspense>
  </RendererFallbackContext.Provider>;
}
