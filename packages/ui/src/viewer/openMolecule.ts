import { writeMoleculeUrl } from './browseHistory';
import { EXAMPLES } from '../gallery/catalog';
import { loadGalleryExample } from '../gallery/loadGalleryExample';
import { useStore } from '../store';
import type { ViewerOpenRequest, ViewerOpenResult } from './openTypes';
import {
  beginViewerLoad,
  assertViewerLoadCurrent,
  ViewerLoadSupersededError,
} from './loadGuard';

export type { ViewerOpenRequest, ViewerOpenResult } from './openTypes';

function syncHistory(request: ViewerOpenRequest): void {
  if (typeof window === 'undefined') return;
  const mode = 'history' in request ? request.history ?? 'push' : 'push';
  if (mode === 'none' || request.kind === 'saved-view') return;

  const url = new URL(window.location.href);
  url.searchParams.delete('molecule');
  if (request.kind === 'gallery') {
    url.searchParams.set('sim', request.id);
    url.searchParams.delete('load');
  } else if (request.kind === 'url') {
    url.searchParams.set('load', request.url);
    url.searchParams.delete('sim');
  }

  writeMoleculeUrl(url, mode);
}

function clearFailedGalleryUrl(id: string): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (url.searchParams.get('sim') !== id) return;
  url.searchParams.delete('sim');
  window.history.replaceState({}, '', url);
}

function resultFromCurrentFile(fallbackMessage: string): ViewerOpenResult {
  const file = useStore.getState().file;
  if (!file) return { ok: false, message: fallbackMessage };
  return {
    ok: true,
    fileName: file.name,
    atomCount: file.trajectory.frames[0]?.natoms ?? 0,
  };
}

export async function openMolecule(request: ViewerOpenRequest): Promise<ViewerOpenResult> {
  const isCurrent = beginViewerLoad();

  if (request.kind === 'gallery') {
    const example = EXAMPLES.find((item) => item.id === request.id);
    if (!example) {
      const message = `No gallery molecule found for "${request.id}".`;
      useStore.getState().setError(message);
      return { ok: false, message };
    }

    syncHistory(request);
    const galleryCurrent = () => isCurrent() && (request.isCurrent?.() ?? true);
    const result = await loadGalleryExample(example, {
      isCurrent: galleryCurrent,
      source: request.source,
      expectedAtoms: request.expectedAtoms,
      maxAtoms: request.maxAtoms,
      includeScience: request.includeScience,
    });
    if (!galleryCurrent()) {
      // An opening canvas can abort before another viewer load starts. Drop
      // its loading marker so the regular viewer can retry even the same id.
      const state = useStore.getState();
      if (isCurrent() && state.activeCardId === request.id) state.clearFile();
      return { ok: false, message: 'Viewer load was superseded by newer navigation.' };
    }
    if (!result.ok && request.history !== 'none') clearFailedGalleryUrl(request.id);
    return result;
  }

  if (request.kind === 'url') {
    syncHistory(request);
    useStore.getState().setActiveCardId(null);
    // Back can cancel the request while its loader is still downloading.
    useStore.getState().setLoading(true, 0);
    try {
      const { loadMoleculeSource } = await import('../loadMoleculeSource');
      assertViewerLoadCurrent(isCurrent);
      await loadMoleculeSource(request.url, {
        strictRemote: request.strictRemote === true,
        isCurrent,
      });
      if (!isCurrent()) return { ok: false, message: 'Viewer load was superseded by newer navigation.' };
      if (request.title) {
        const file = useStore.getState().file;
        if (file) useStore.setState({ file: { ...file, name: request.title } });
      }
      return resultFromCurrentFile(`Loaded ${request.url} but no molecule is active.`);
    } catch (err: unknown) {
      if (err instanceof ViewerLoadSupersededError || !isCurrent()) {
        return { ok: false, message: 'Viewer load was superseded by newer navigation.' };
      }
      const message = err instanceof Error ? err.message : String(err);
      useStore.getState().setError(message);
      return { ok: false, message };
    }
  }

  try {
    useStore.getState().setLoading(true, 0);
    const { loadSavedMolecularView } = await import('../savedViews');
    assertViewerLoadCurrent(isCurrent);
    const saved = await loadSavedMolecularView(request.slug, { isCurrent });
    if (!isCurrent()) return { ok: false, message: 'Viewer load was superseded by newer navigation.' };
    return resultFromCurrentFile(`Loaded saved view "${saved.slug}" but no molecule is active.`);
  } catch (err: unknown) {
    if (err instanceof ViewerLoadSupersededError || !isCurrent()) {
      return { ok: false, message: 'Viewer load was superseded by newer navigation.' };
    }
    const message = err instanceof Error ? err.message : String(err);
    useStore.getState().setError(message);
    return { ok: false, message };
  }
}
