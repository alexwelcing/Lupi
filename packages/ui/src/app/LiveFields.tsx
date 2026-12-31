import { lazy, Suspense, useCallback, useState } from 'react';
import type { Frame } from '@atlas/core/types';
import { useStore, type LoadedFile } from '../store';
import { playStore } from '../play/playStore';
import type { FieldControlsProps, FieldLayer, FieldOverlayStatus } from '../subatomic/fieldPanel';

export type { FieldLayer, FieldOverlayStatus };
const Overlay = lazy(() => import('../subatomic/FieldOverlay').then(module => ({ default: module.FieldOverlay })));
const Controls = lazy(() => import('../subatomic/FieldControls').then(module => ({ default: module.FieldControls })));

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

export function FieldControls(props: FieldControlsProps) {
  return (
    <Suspense fallback={<div id="viewer-fields" className="viewer-fields" role="status">Loading field…</div>}>
      <Controls {...props} />
    </Suspense>
  );
}
