import { lazy, Suspense, useCallback, useState } from 'react';
import type { Frame } from '@atlas/core/types';
import { useStore, type LoadedFile } from '../store';
import { playStore } from '../play/playStore';
import type { FieldLayer, FieldOverlayStatus } from '../subatomic/FieldOverlay';

export type { FieldLayer, FieldOverlayStatus };
const load = () => import('../subatomic/FieldOverlay');
const Overlay = lazy(() => load().then(module => ({ default: module.FieldOverlay })));
const Legend = lazy(() => load().then(module => ({ default: module.FieldLegend })));

export function useLiveFields(file: LoadedFile | null | undefined, playing: boolean) {
  const [active, setActive] = useState<{ file: LoadedFile; layer: FieldLayer } | null>(null);
  const [status, setStatus] = useState<FieldOverlayStatus | null>(null);
  const change = useCallback((layer: FieldLayer | null) => {
    const source = useStore.getState();
    if (layer && source.playing) source.togglePlay();
    const file = source.file;
    setActive(current => {
      if (!layer || !file) return null;
      return current?.file === file && current.layer === layer ? current : { file, layer };
    });
    if (!layer) setStatus(null);
  }, []);
  const toggle = useCallback(() => change(active ? null : 'density'), [change, active]);
  // A new file or resumed playback invalidates the entire inspection.
  if (active && (active.file !== file || playing)) {
    setActive(null);
    setStatus(null);
  }
  return { layer: active?.layer ?? null, change, toggle, status, setStatus };
}

const displaced = () => playStore.getState().displaced;

export function LiveField(props: {
  frame: Frame;
  layer: FieldLayer;
  selected?: number;
  onStatus: (status: FieldOverlayStatus | null) => void;
}) {
  return (
    <Suspense fallback={null}>
      <Overlay {...props} suspended={displaced} />
    </Suspense>
  );
}

export function FieldControls({ layer, change, close, status }: {
  layer: FieldLayer;
  change: (layer: FieldLayer) => void;
  close: () => void;
  status: FieldOverlayStatus | null;
}) {
  return (
    <section id="viewer-fields" className="viewer-fields" aria-label="Field slice">
      <div className="viewer-fields-actions">
        <button type="button" aria-pressed={layer === 'density'} onClick={() => change('density')}>Density</button>
        <button type="button" aria-pressed={layer === 'potential'} onClick={() => change('potential')}>Potential</button>
        <button type="button" aria-label="Close fields" onClick={close}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m3 3 10 10M13 3 3 13" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </button>
      </div>
      <Suspense fallback="Loading field…">
        <Legend status={status} layer={layer} />
      </Suspense>
    </section>
  );
}
