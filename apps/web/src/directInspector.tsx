import { createRoot } from 'react-dom/client';
import { parseXyzText } from '@atlas/parsers/xyzParser';
import type { DirectPose } from '@atlas/ui/direct/handoff';
import type { DirectModel } from '@atlas/ui/direct/model';
import SubatomicView from '@atlas/ui/subatomic/SubatomicView';

/** Mount the same inspector as ViewerApp, without a second scene or a store file. */
export function openInspector(model: DirectModel, pose: DirectPose, onClose: () => void): () => void {
  const { frames } = parseXyzText(model.source);
  if (frames.length !== 1) throw new Error('A direct inspector requires one XYZ frame.');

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
    root.render(<SubatomicView name={model.title} frame={frames[0]} pose={pose} onClose={onClose} />);
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}
