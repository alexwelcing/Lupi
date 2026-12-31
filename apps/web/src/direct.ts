import { scaleReading, formatScaleBarLabel } from '@atlas/scene/scaleReading';
import { unpack, type DirectModel, type DirectStructure } from '@atlas/ui/direct/model';
import type { DirectCommand, DirectViewRequest } from '@atlas/ui/direct/handoff';
import { createSurface } from '@atlas/ui/direct/surface';
import { cameraPreferences } from '@atlas/ui/settingsStorage';
import { MOBILE_MEDIA_QUERY } from '@atlas/ui/hooks/mobile';
import '@atlas/ui/app/commands.css';
import '@atlas/ui/app/header.css';
import '@atlas/ui/play/pillBase.css';
import './styles/direct.css';

declare const __LUPI_DIRECT_CONTROLS__: string;

export function openDirect(
  model: DirectModel,
  delta: Record<string, unknown>,
  signal: AbortSignal,
  activate: (request?: DirectViewRequest) => void,
  drawing?: (structure: DirectStructure, camera: ReturnType<typeof cameraPreferences>) => Parameters<typeof createSurface>[4],
) {
  const structure = unpack(model);
  const camera = cameraPreferences(delta);
  return openStructure(model.title, model.hasPage ? model.id : null, structure,
    drawing ? drawing(structure, camera) : camera, signal, (pose, command) => activate({
      id: model.id, source: new Blob([model.source], { type: 'text/plain' }), pose, command,
    }));
}

export function openStructure(
  title: string, pageId: string | null, structure: DirectStructure,
  camera: Parameters<typeof createSurface>[4], signal: AbortSignal,
  activate: (pose: DirectViewRequest['pose'], command?: DirectCommand) => void,
) {
  // The direct surface needs only Canvas2D. Probe graphics capabilities
  // in ViewerApp if a command actually requests the full renderer.
  const host = document.createElement('main');
  host.className = 'lupine-app-root lupine-main-viewport direct-view';
  // A trusted Vite build constant. All data from the model is text only.
  host.innerHTML = __LUPI_DIRECT_CONTROLS__;
  const canvas = host.querySelector('canvas')!;
  const identity = host.querySelector<HTMLAnchorElement>('.viewer-identity')!;
  const status = host.querySelector<HTMLElement>('[role=status]')!;
  const scale = host.querySelector<HTMLElement>('.direct-scale')!;
  const pill = host.querySelector<HTMLElement>('.lupi-play-pill')!;
  const stow = host.querySelector<HTMLButtonElement>('.lupi-play-pill__stow')!;
  const media = matchMedia(MOBILE_MEDIA_QUERY);
  const count = structure.slots.length;
  let starting = false;
  let selectedAtom: number | null = null;
  let card: ReturnType<typeof import('./inspectAtom').inspectAtom> | undefined;
  let closeInspector: (() => void) | undefined;
  const fieldButton = host.querySelector<HTMLButtonElement>('[data-command=fields]')!;
  let fieldsOpen = false;
  let fields: ReturnType<typeof import('./directFields').openFields> | undefined;
  let frozen = false;
  identity.querySelector('.viewer-name')!.textContent = title;
  identity.querySelector('.viewer-count span')!.textContent = count.toLocaleString() + (count === 1 ? ' atom' : ' atoms');
  canvas.setAttribute('aria-label', title + ' in 3D');
  if (pageId) {
    identity.href = '/m/' + encodeURIComponent(pageId);
    identity.setAttribute('aria-label', 'About ' + title);
  } else {
    identity.querySelector('.viewer-about')!.remove();
    host.querySelector('[data-command=share]')!.remove();
  }

  function display() {
    host.dataset.mobile = String(media.matches);
    if (!starting) status.textContent = 'Drag to spin · ' + (media.matches ? 'Tap' : 'Click') + ' an atom';
  }
  display();
  media.addEventListener('change', display, { signal });
  function toggleChrome() {
    const hidden = pill.dataset.stowed !== 'true';
    pill.dataset.stowed = host.dataset.uiStowed = String(hidden);
    stow.setAttribute('aria-label', hidden ? 'Restore viewer controls' : 'Stow viewer controls');
    card?.resize();
    stow.querySelector('span')!.textContent = hidden ? 'Restore' : 'Clear view';
  }
  stow.addEventListener('click', toggleChrome);
  function pose() { return { ...surface.pose(), selectedAtom, fieldLayer: fieldsOpen ? fields?.layer ?? 'density' : undefined }; }

  async function select(atom: number | null) {
    selectedAtom = atom;
    fields?.select(atom);
    if (atom !== null && !card) {
      try {
        const inspector = await import('./inspectAtom');
        if (starting || frozen || selectedAtom === null) return;
        card ??= inspector.inspectAtom(host, structure, media, surface, () => select(null));
      } catch {
        if (!frozen && !closeInspector && selectedAtom !== null) run({ atom: selectedAtom });
        return;
      }
    }
    card?.show(selectedAtom);
  }

  function closeFields() {
    fields?.dispose();
    fields = undefined;
    fieldsOpen = false;
    fieldButton.ariaPressed = 'false';
  }
  async function toggleFields() {
    if (fieldsOpen) return closeFields();
    fieldsOpen = true;
    fieldButton.ariaPressed = 'true';
    try {
      const panel = await import('./directFields');
      if (starting || frozen || fields || !fieldsOpen) return;
      fields = panel.openFields(host, structure, surface, selectedAtom, closeFields);
    } catch {
      if (!frozen && fieldsOpen) run();
    }
  }

  async function inspect() {
    if (closeInspector || starting) return;
    surface.pause(true);
    function close() {
      dispose?.();
      closeInspector = undefined;
      surface.pause(false);
      host.removeAttribute('aria-busy');
      display();
    }
    let dispose: (() => void) | undefined;
    closeInspector = close;
    host.setAttribute('aria-busy', 'true');
    status.textContent = 'Opening Subatomic…';
    try {
      const inspector = await import('./directInspector');
      if (closeInspector === close) dispose = inspector.openInspector(title, structure, pose(), close);
    } catch {
      if (closeInspector !== close) return;
      close();
      run('subatomic');
    }
  }

  function run(command?: DirectCommand) {
    if (starting) return;
    closeInspector?.();
    starting = true;
    host.setAttribute('aria-busy', 'true');
    status.textContent = 'Opening…';
    // Keep navigation live until the renderer can adopt the current pose.
    activate(() => {
      const view = pose();
      freeze();
      return view;
    }, command);
  }
  host.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-command]');
    if (starting || !button) return;
    if (button === fieldButton) void toggleFields();
    else if (button.dataset.command === 'subatomic') void inspect();
    else run(button.dataset.command as DirectCommand);
  });

  function keydown(event: KeyboardEvent) {
    if (starting || event.defaultPrevented || event.repeat) return;
    const { key, metaKey, ctrlKey, shiftKey, altKey } = event;
    if (key === 'Escape') {
      if (closeInspector) closeInspector();
      else if (selectedAtom === null) closeFields();
      else void select(null);
      return;
    }
    if (closeInspector) return;
    const palette = (metaKey || ctrlKey) && key.toLowerCase() === 'k';
    if (!palette && (metaKey || ctrlKey || altKey || (event.target as Element).closest?.('button,a,summary'))) return;
    if (key === 'Home') {
      event.preventDefault();
      surface.reset();
    } else if (palette || /^(?:[1-57prmivxbt ]|Arrow(?:Up|Down|Right|Left))$/i.test(key)) {
      event.preventDefault();
      run({ key, metaKey, ctrlKey, shiftKey, altKey });
    }
  }
  function updateScale(pixelsPerAngstrom: number, width: number) {
    const next = scaleReading(width, 1 / pixelsPerAngstrom);
    if (!next) return;
    const label = formatScaleBarLabel(next.length, true);
    if (scale.textContent !== label) scale.textContent = label;
    scale.style.setProperty('--span', String(next.pixels / 100));
  }
  document.body.append(host);
  let surface: ReturnType<typeof createSurface>;
  try {
    surface = createSurface(canvas, structure, (atom, shift, double) => {
      if (starting || closeInspector) return;
      if (atom === 'play') return run(atom);
      // Escape or the card's close button can break a rapid pair of taps.
      if (atom !== null && (shift || (double && atom === selectedAtom))) {
        return run({ atom, annotate: shift, focus: double });
      }
      void select(atom);
    }, updateScale, camera);
  } catch (error) {
    host.remove();
    throw error;
  }
  const splash = document.querySelector<HTMLElement>('#lupi-splash');
  if (splash) splash.hidden = true;
  window.addEventListener('keydown', keydown, { signal });
  function freeze() {
    if (frozen) return;
    frozen = true;
    // During renderer warm-up only the live controls can own focus and
    // the accessibility tree. Keep the last bitmap until its first frame.
    host.inert = true;
    host.setAttribute('aria-hidden', 'true');
    host.classList.remove('lupine-main-viewport');
    window.removeEventListener('keydown', keydown);
    fields?.dispose(true);
    fields = undefined;
    surface.dispose();
    closeInspector?.();
    card?.dispose();
  }
  return {
    host, pose, upgrade: () => run(),
    close() {
      freeze();
      host.remove();
    },
  };
}
