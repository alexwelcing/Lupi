import { directSettings } from '@atlas/ui/settingsStorage';
import { writeMoleculeUrl, moleculeDepth } from '@atlas/ui/viewer/moleculeHistory';
import type { DirectViewRequest } from '@atlas/ui/direct/handoff';
import html from 'virtual:lupi-home';
import { preview } from '@atlas/ui/landing/hero/preview';
import { attachInkImages } from '@atlas/ui/landing/inkImages';
import { copyEndpoint, siteMenu } from '@atlas/ui/landing/siteControls';
import './styles/home.css';
import '@atlas/ui/landing/student-home.css';
import '@atlas/ui/landing/hero/hero.css';
import '@atlas/ui/landing/finder-explore.css';
import '@atlas/ui/landing/structure-pairs.css';
import '@atlas/ui/landing/omol-shelf.css';
import '@atlas/ui/landing/research-samples.css';
import '@atlas/ui/landing/explore.css';

/** The built LandingShell can browse, spin, navigate, copy and choose a
 * file without starting React. Mount the same tree for the first app task. */
export function showHome(modelUrl: (id: string) => string | null) {
  const root = document.getElementById('root')!;
  root.innerHTML = html;
  const field = root.querySelector<HTMLInputElement>('.finder-box input')!;
  const picker = root.querySelector<HTMLInputElement>('#dropzone input')!;
  const hero = root.querySelector<HTMLElement>('.bucky-hero')!;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const disconnect = [
    preview(hero, () => clickAfterMount(hero.querySelector('.bucky-hero__open')!)),
    siteMenu(root.querySelector('.site-more')!),
    ...Array.from(root.querySelectorAll<HTMLButtonElement>('.server-address button'), copyEndpoint),
    attachInkImages(root),
  ];

  let starting = false;
  let pending: (() => void) | undefined;
  let adopt: (() => void) | undefined;
  const keys: string[] = [];
  function activate(action?: () => void, opening?: DirectViewRequest & { close(): void }) {
    if (action) {
      keys.length = 0;
      pending = action;
    }
    if (starting) return;
    starting = true;
    root.setAttribute('aria-busy', 'true');
    Promise.all([import('./main'), import('@atlas/ui/LandingShell')])
      .then(([app, { LandingShell }]) => app.hydrateHome(LandingShell, ready, opening))
      .catch(error => {
        console.error('[lupi] Could not start the viewer', error);
        if (moleculeDepth()) history.back();
        root.removeAttribute('aria-busy');
        starting = false;
        pending = undefined;
        keys.length = 0;
        document.getElementById('home-retry')?.remove();
        const retry = document.createElement('a');
        retry.id = 'home-retry';
        retry.href = location.href;
        retry.textContent = 'Couldn’t load the viewer. Reload to try again.';
        retry.className = 'finder-error';
        root.before(retry);
        retry.focus();
      });
  }
  function ready(enter: () => void) {
    controller.abort();
    for (const stop of disconnect.splice(0)) stop();
    const action = pending;
    pending = undefined;
    const replay = keys.splice(0);
    document.getElementById('home-retry')?.remove();
    root.removeAttribute('aria-busy');
    // React has adopted the input, menu and drawings. Let the finder commit
    // any text typed during the download before replaying navigation.
    queueMicrotask(async () => {
      if (moleculeDepth() && location.search) {
        adopt?.();
        adopt = undefined;
        return enter();
      }
      for (const key of replay) {
        field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        await Promise.resolve();
      }
      action?.();
    });
  }
  function clickAfterMount(control: HTMLElement) {
    activate(() => control.click());
  }
  function openWall(control: HTMLElement) {
    const image = control.querySelector<HTMLImageElement>('img[data-ink-id]');
    const id = image?.dataset.inkId;
    const url = id && modelUrl(id);
    const settings = directSettings();
    if (starting || !image || !id || !url || !settings || location.search) return clickAfterMount(control);

    const session = new AbortController();
    const { signal } = session;
    const bounds = image.getBoundingClientRect();
    const overflow = document.body.style.overflow;
    image.dataset.lit = '';
    document.body.style.overflow = 'hidden';
    root.inert = true;
    const restore = () => {
      delete image.dataset.lit;
      document.body.style.overflow = overflow;
      root.inert = false;
    };
    const next = new URL(location.href);
    next.searchParams.set('sim', id);
    writeMoleculeUrl(next, 'push');
    const current = () => !signal.aborted && location.href === next.href;
    function close(adopted = false) {
      if (signal.aborted) return;
      session.abort(adopted ? 'adopted' : undefined);
      adopt = undefined;
      if (root.inert) restore();
      if (!location.search) control.focus({ preventScroll: true });
    }
    function navigate() {
      if (!current()) close();
    }
    window.addEventListener('popstate', navigate, { signal });
    window.addEventListener('hashchange', navigate, { signal });

    const model = fetch(url, { signal, priority: 'high' })
      .then(response => response.ok ? response.json() : null).catch(() => null);
    // The drawing can start while the viewer code and data are in flight.
    const viewer = import('./direct').catch(() => null);
    void import('./homeWall').then(({ openTile }) => {
      if (!current()) return;
      delete image.dataset.lit;
      return openTile(id, bounds, model, viewer, settings, signal, request => {
        adopt = () => {
          restore();
          // useBrowseSession records this as the return point before entering.
          control.focus({ preventScroll: true });
        };
        activate(undefined, request && { ...request, isCurrent: current, close: () => close(true) });
      });
    }).catch(() => {
      if (current()) {
        close();
        activate();
      }
    });
  }

  // Forward after closing an unmounted tile belongs to the usual URL router.
  window.addEventListener('popstate', () => {
    if (location.search && moleculeDepth()) activate();
  }, options);

  function files(list: FileList) {
    if (!list.length) return;
    // A drag's FileList expires when the drop event returns.
    const selected = Array.from(list);
    picker.value = '';
    activate(() => {
      const transfer = new DataTransfer();
      for (const file of selected) transfer.items.add(file);
      picker.files = transfer.files;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  picker.addEventListener('change', event => {
    event.stopImmediatePropagation();
    if (picker.files) files(picker.files);
  }, options);
  const drop = root.querySelector<HTMLElement>('#dropzone button')!;
  drop.addEventListener('dragover', event => event.preventDefault(), options);
  drop.addEventListener('drop', event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.dataTransfer) files(event.dataTransfer.files);
  }, options);

  field.addEventListener('focus', () => activate(), options);
  field.addEventListener('input', () => {
    keys.length = 0;
    pending = undefined;
    activate();
  }, options);
  field.addEventListener('keydown', event => {
    if (event.isComposing || !['Enter', 'ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'Escape') {
      pending = undefined;
      keys.length = 0;
      field.value = '';
    } else {
      pending = undefined;
      if (keys.at(-1) === 'Enter') keys.pop();
      keys.push(event.key);
      activate();
    }
  }, options);

  root.addEventListener('click', event => {
    if (!(event.target instanceof Element) || event.button || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
    const control = event.target.closest<HTMLElement>('a, button, summary');
    if (!control || hero.contains(control) || control.closest('.product-features')) return;
    if (control.matches('.site-file, #dropzone button')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      // Native file pickers require a trusted activation in this same task.
      picker.click();
    } else if (control.matches('.wall-grid a, .wall-more, .finder button, .sample-options button, #research-samples summary, .omol-picks summary, a[href="/library/random"], button[aria-haspopup="dialog"]')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (control.matches('.wall-grid a')) openWall(control);
      else clickAfterMount(control);
    }
  }, options);

  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#pair-')) activate();
  }, options);
}
