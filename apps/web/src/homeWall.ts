import type { DirectViewRequest } from '@atlas/ui/direct/handoff';
import type { DirectModel } from '@atlas/ui/direct/model';
import { waitForBridge } from '@atlas/ui/direct/bridge';
import { homeOpening } from '@atlas/ui/direct/homeOpening';
import { inkTileFor, inkTileViewDir } from '@atlas/ui/landing/inkTiles';
import { markArrivalSeen } from '@atlas/ui/play/arrivalRules';
import { beginRelay, endRelay, peekBaton, setBaton, takeBaton } from '@atlas/ui/relay/baton';
import '@atlas/ui/relay/stage';

/** Use the same verified model, controls and source handoff as a direct link.
 * Keep the live drawing in front until the canvas takes over its last pose. */
export async function openTile(
  id: string, fromRect: DOMRect, model: Promise<DirectModel | null>,
  viewer: Promise<typeof import('./direct') | null>, delta: Record<string, unknown>,
  signal: AbortSignal, promote: (request?: DirectViewRequest) => void,
) {
  const tile = inkTileFor(id);
  if (!tile) return promote();
  const initial = { galleryId: id, source: 'tile' as const, viewDir: inkTileViewDir(tile), ink: true, bodyOmegaY: 0, t: performance.now() };
  setBaton(initial);
  beginRelay({ baton: initial, fromRect });
  let direct: ReturnType<typeof import('./direct').openDirect> | undefined;
  let upgrading = false;
  const stop = waitForBridge(() => direct ? direct.upgrade() : upgrade());
  function upgrade(request?: DirectViewRequest) {
    if (upgrading || signal.aborted) return;
    upgrading = true;
    stop();
    if (!request) direct?.close();
    promote(request);
  }
  signal.addEventListener('abort', () => {
    // A cancelled download has no viewer to consume queued MCP messages.
    if (signal.reason !== 'adopted') stop(true);
    direct?.close();
    if (peekBaton()?.galleryId === id) {
      takeBaton();
      endRelay();
    }
  }, { once: true });
  const [data, module] = await Promise.all([model, viewer]);
  if (signal.aborted || upgrading) return;
  const baton = peekBaton();
  if (!module || data?.id !== id || baton?.galleryId !== id || baton.bodyOmegaY) return upgrade();

  direct = module.openDirect(data, delta, signal, upgrade, (structure, camera) =>
    homeOpening(structure, camera, baton, signal, () => {
      const latest = peekBaton();
      if (latest && latest !== baton && (latest.bodyOmegaY ||
          latest.viewDir?.some((value, i) => Math.abs(value - (baton.viewDir?.[i] ?? 0)) > 1e-5))) {
        return upgrade();
      }
      takeBaton();
      markArrivalSeen(id);
      endRelay();
    }));
  const back = direct.host.querySelector('a[href="/"]')!;
  back.setAttribute('aria-label', 'Back to Explore');
  back.addEventListener('click', event => {
    event.preventDefault();
    history.back();
  }, { signal });
}
