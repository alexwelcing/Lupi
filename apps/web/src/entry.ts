import type { DirectModel } from '@atlas/ui/direct/model';
import { directModelUrl } from '@atlas/ui/direct/modelUrl';
import { readSettingsStorage } from '@atlas/ui/settingsStorage';
import { peekBaton } from '@atlas/ui/relay/baton';
import type { DirectViewRequest } from '@atlas/ui/direct/handoff';
import { waitForBridge } from '@atlas/ui/direct/bridge';

type Opening = DirectViewRequest & { close(): void };

async function full(opening?: Opening) {
  try {
    const app = await import('./main');
    await app.start(opening);
  } catch (error) {
    opening?.close();
    console.error('[lupi] Startup failed', error);
    const retry = document.createElement('a');
    retry.href = location.href;
    retry.style.cssText = 'display:block;margin:20vh auto;text-align:center;color:#d5ef9c;font:16px system-ui';
    retry.textContent = 'Couldn’t load Lupi. Retry';
    document.querySelector('#root')!.replaceChildren(retry);
  }
}

async function start() {
  // Leave saved views, renderer options, drawing handoffs, embeds, URL tools
  // and files with any non-default chemistry to the regular viewer.
  const params = new URLSearchParams(location.search);
  const id = params.get('sim');
  if (location.pathname !== '/' || location.hash || params.size !== 1 || !id ||
      window.parent !== window || window.opener || peekBaton()) return full();
  const url = directModelUrl(id);
  if (!url) return full();
  const settings = readSettingsStorage();
  const delta = settings?.persist ? settings.delta : {};
  if (delta.ink || delta.eco || delta.bt || delta.bc || delta.brp) return full();

  const href = location.href;
  const controller = new AbortController();
  const { signal } = controller;
  let direct: { close(): void; upgrade(): void } | undefined;
  let upgrading = false;
  function activate(request?: DirectViewRequest) {
    if (upgrading) return;
    upgrading = true;
    stopWaiting();
    if (!request) controller.abort();
    void full(request && { ...request, isCurrent: () => !signal.aborted && location.href === href, close: dispose });
  }
  function dispose() {
    controller.abort();
    direct?.close();
    direct = undefined;
  }
  function navigate() {
    if (location.href === href) return;
    dispose();
    // The React router takes over once its own route handlers are installed.
    if (upgrading) location.reload();
    else activate();
  }
  const stopWaiting = waitForBridge(() => direct ? direct.upgrade() : activate());
  window.addEventListener('popstate', navigate, { signal });
  window.addEventListener('hashchange', navigate, { signal });
  try {
    const [module, model] = await Promise.all([
      import('./direct'),
      fetch(url, { signal, priority: 'high' }).then(async response => {
        if (!response.ok) throw new Error('Missing gallery model');
        return await response.json() as DirectModel;
      }),
    ]);
    if (signal.aborted) return;
    if (model.id !== id || location.href !== href) return activate();
    direct = module.openDirect(model, delta, signal, activate);
  } catch (error) {
    if (!signal.aborted) {
      console.warn('[lupi] Opening with the regular viewer', error);
      dispose();
      activate();
    }
  }
}

void start();
