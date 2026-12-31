import { createRoot } from 'react-dom/client';
import { directFrame } from './directFrame';
import type { DirectPose } from '@atlas/ui/direct/handoff';
import type { DirectStructure } from '@atlas/ui/direct/model';
import SubatomicView from '@atlas/ui/subatomic/SubatomicView';

/** Mount the same inspector as ViewerApp, without a second scene or a store file. */
export function openInspector(name: string, structure: DirectStructure, pose: DirectPose, onClose: () => void): () => void {
  const frame = directFrame(structure);

  const host = document.createElement('div');
  const opener = document.activeElement;
  let disposed = false;
  const root = createRoot(host, {
    onUncaughtError(error) {
      console.error('[lupi] Subatomic view failed', error);
      // Let React finish its commit before the owner unmounts this root.
      queueMicrotask(() => { if (!disposed) onClose(); });
    },
  });
  function dispose() {
    if (disposed) return;
    disposed = true;
    root.unmount();
    host.remove();
    if (opener instanceof HTMLElement && opener.isConnected && document.activeElement === document.body) {
      opener.focus({ preventScroll: true });
    }
  }

  document.body.append(host);
  try {
    root.render(<SubatomicView name={name} frame={frame} pose={pose} onClose={onClose} />);
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}
