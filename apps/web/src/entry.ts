import type { DirectModel } from '@atlas/ui/direct/model';
import { directModelUrl } from '@atlas/ui/direct/modelUrl';
import { directSettings } from '@atlas/ui/settingsStorage';
import { peekBaton } from '@atlas/ui/relay/baton';
import type { DirectViewRequest } from '@atlas/ui/direct/handoff';
import { waitForBridge } from '@atlas/ui/direct/bridge';

type Opening = DirectViewRequest & { close(): void };

async function full(opening?: Opening) {
  try {
    const [app] = await Promise.all([import('./main'), import('./styles/global.css')]);
    await app.start(opening);
  } catch (error) {
    opening?.close();
    console.error('[lupi] Startup failed', error);
    document.getElementById('root')!.innerHTML =
      '<a href="" style="display:block;margin:20vh auto;text-align:center;color:#d5ef9c">Couldn’t load Lupi. Retry</a>';
  }
}

async function start() {
  if (location.pathname !== '/' || location.hash || window.parent !== window || window.opener) return full();
  if (import.meta.env.PROD && !location.search) {
    try {
      const home = await import('./home');
      if (!location.search && !location.hash) return home.showHome(directModelUrl);
    } catch (error) {
      console.warn('[lupi] Starting the regular Home page', error);
    }
    return full();
  }
  // Leave saved views, renderer options, drawing handoffs, embeds, URL tools
  // and files with any non-default chemistry to the regular viewer.
  const params = new URLSearchParams(location.search);
  const id = params.get('sim');
  if (params.size !== 1) return full();
  const url = directModelUrl(id);
  if (!url || peekBaton()) return full();
  const delta = directSettings();
  if (!delta) return full();

  const href = location.href;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const { signal } = options;
  let direct: { close(): void; upgrade(): void } | undefined;
  let upgrading = false;
  function activate(request?: DirectViewRequest) {
    if (upgrading) return;
    upgrading = true;
    stopWaiting();
    if (!request) dispose();
    void full(request && { ...request, isCurrent: () => !signal.aborted && location.href === href, close: dispose });
  }
  function dispose() {
    controller.abort();
    direct?.close();
    direct = undefined;
  }
  function navigate() {
    if (location.href === href) return;
    // The React router takes over once its own route handlers are installed.
    if (!upgrading) return activate();
    dispose();
    location.reload();
  }
  const stopWaiting = waitForBridge(() => direct ? direct.upgrade() : activate());
  window.addEventListener('popstate', navigate, options);
  window.addEventListener('hashchange', navigate, options);
  try {
    const [module, model] = await Promise.all([
      import('./direct'),
      fetch(url, { signal, priority: 'high' }).then(response =>
        response.ok ? response.json() as Promise<DirectModel> : null),
    ]);
    if (signal.aborted) return;
    if (!model || model.id !== id || location.href !== href) return activate();
    direct = module.openDirect(model, delta, signal, activate);
  } catch (error) {
    if (!signal.aborted) {
      console.warn('[lupi] Opening with the regular viewer', error);
      activate();
    }
  }
}

void start();
