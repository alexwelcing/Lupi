import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useStore, type AppState } from '../store';
import { clearStreamingFrameCoordinator } from '../streamingFrameCoordinator';
import { endRelay, takeBaton } from '../relay/baton';
import { opensMolecule } from '../relay/preview';
import { cancelViewerLoad } from './loadGuard';
import { BrowseReturn, moleculeDepth } from './browseHistory';

export type MountViewer = (render: (node: ReactNode) => void, state: AppState) => void;

interface ReturnPoint {
  focus: HTMLElement | null;
  scrollY: number;
  label: string;
}

/** Keep the browse tree in an Activity while the viewer is here. React
 * suspends its effects but keeps the filters, finder, scrollable lists and
 * expanded cards. Going back unmounts the renderer entirely. */
export function useBrowseSession(mountViewer: MountViewer, library = false) {
  const [viewer, setViewer] = useState<ReactNode>(null);
  const origin = useRef<ReturnPoint | null>(null);
  const restore = useRef<ReturnPoint | null>(null);
  const leave = useCallback(() => {
    cancelViewerLoad();
    clearStreamingFrameCoordinator();
    useStore.getState().clearFile();
    takeBaton();
    endRelay();
    restore.current = origin.current;
    origin.current = null;
    setViewer(null);
  }, []);
  const enterViewer = useCallback(() => {
    if (origin.current) return;
    const point = {
      focus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      scrollY: window.scrollY,
      label: library || document.querySelector('.student-finder .finder-panel') ? 'Results' : 'Explore',
    };
    origin.current = point;
    const goBack = () => {
      const depth = moleculeDepth();
      if (depth) window.history.go(-depth);
      else leave(); // A file drop has no address to pop.
    };
    mountViewer(node => {
      if (origin.current !== point) return; // Back while the chunk was loading.
      setViewer(<BrowseReturn.Provider value={{ label: point.label, goBack }}>{node}</BrowseReturn.Provider>);
    }, useStore.getState());
  }, [leave, library, mountViewer]);

  useEffect(() => {
    const path = window.location.pathname;
    const onPopState = () => {
      if (window.location.pathname !== path || window.location.hash.startsWith('#/')) return;
      if (opensMolecule()) {
        if (moleculeDepth()) enterViewer(); // Forward after returning to the list.
      } else if (origin.current || useStore.getState().loading) {
        leave();
      }
    };
    window.addEventListener('popstate', onPopState);
    if (useStore.getState().file) enterViewer();
    const unsubscribe = useStore.subscribe(state => state.file, file => {
      if (file) enterViewer();
    });
    return () => {
      unsubscribe();
      window.removeEventListener('popstate', onPopState);
    };
  }, [enterViewer, leave]);

  useLayoutEffect(() => {
    if (viewer || !restore.current) return;
    const point = restore.current;
    restore.current = null;
    point.focus?.focus({ preventScroll: true });
    window.scrollTo(0, point.scrollY);
  }, [viewer]);
  return { viewer, enterViewer };
}
