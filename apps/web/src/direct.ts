import { scaleReading, formatScaleBarLabel } from '@atlas/scene/scaleReading';
import { unpack, type DirectModel } from '@atlas/ui/direct/model';
import type { AtomAction, DirectCommand, DirectViewRequest } from '@atlas/ui/direct/handoff';
import { createSurface } from '@atlas/ui/direct/surface';
import { cameraPreferences } from '@atlas/ui/settingsStorage';
import { MOBILE_MEDIA_QUERY } from '@atlas/ui/hooks/mobile';
import { canCreateWebGL2Context } from '@atlas/ui/webglProbe';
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
) {
  // navigator.gpu can exist even when no adapter is available. Without
  // WebGL2, let the regular viewer resolve WebGPU or show its recovery UI.
  if (!canCreateWebGL2Context()) {
    activate();
    return;
  }
  const structure = unpack(model);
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
  let picked: AtomAction | undefined;
  let frozen = false;
  identity.querySelector('.viewer-name')!.textContent = model.title;
  identity.querySelector('.viewer-count span')!.textContent = count.toLocaleString() + (count === 1 ? ' atom' : ' atoms');
  canvas.setAttribute('aria-label', model.title + ' in 3D');
  if (model.hasPage) {
    identity.href = '/m/' + encodeURIComponent(model.id);
    identity.setAttribute('aria-label', 'About ' + model.title);
  } else {
    identity.querySelector('.viewer-about')!.remove();
    host.querySelector('[data-command=share]')!.remove();
  }

  function display() {
    host.dataset.mobile = String(media.matches);
    host.querySelector('nav')!.dataset.compact = String(media.matches);
    if (!starting) status.textContent = 'Drag to spin · ' + (media.matches ? 'Tap' : 'Click') + ' an atom';
  }
  display();
  media.addEventListener('change', display, { signal });
  function toggleChrome() {
    const hidden = pill.dataset.stowed !== 'true';
    pill.dataset.stowed = host.dataset.uiStowed = String(hidden);
    stow.setAttribute('aria-label', hidden ? 'Restore viewer controls' : 'Stow viewer controls');
    stow.querySelector('span')!.textContent = hidden ? 'Restore' : 'Clear view';
  }
  stow.addEventListener('click', toggleChrome);
  function run(command?: DirectCommand) {
    if (starting) return;
    starting = true;
    host.setAttribute('aria-busy', 'true');
    const atom = picked && structure.styles[structure.slots[picked.atom]];
    status.textContent = atom ? atom.symbol + ' · Opening atom…' : 'Opening…';
    activate({
      id: model.id, source: new Blob([model.source], { type: 'text/plain' }), command,
      pose() {
        // Navigation stays live through the download. Sample only once the
        // renderer is ready to adopt this exact frame.
        const pose = surface.pose();
        freeze();
        return pose;
      },
    });
  }
  host.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-command]');
    if (button) run(button.dataset.command as DirectCommand);
  });

  function keydown(event: KeyboardEvent) {
    if (starting || event.defaultPrevented || event.repeat) return;
    const { key, metaKey, ctrlKey, shiftKey, altKey } = event;
    const palette = (metaKey || ctrlKey) && key.toLowerCase() === 'k';
    if (!palette && (metaKey || ctrlKey || altKey || (event.target as Element).closest?.('button,a'))) return;
    if (key === 'Home') {
      event.preventDefault();
      surface.reset();
    } else if (palette || /^(?:[1-57prmivxbt ]|Arrow(?:Up|Down|Right|Left))$/i.test(key)) {
      event.preventDefault();
      run({ key, metaKey, ctrlKey, shiftKey, altKey });
    }
  }
  function updateScale(pixelsPerAngstrom: number) {
    const next = scaleReading(innerWidth, 1 / pixelsPerAngstrom);
    if (!next) return;
    const label = formatScaleBarLabel(next.length, true);
    if (scale.textContent !== label) scale.textContent = label;
    scale.style.width = next.pixels + 'px';
  }
  document.body.append(host);
  let surface: ReturnType<typeof createSurface>;
  try {
    surface = createSurface(canvas, structure, (atom, shift, double) => {
      if (atom === 'play') return run(atom);
      if (picked && !frozen) {
        picked.focus = double && atom === picked.atom;
        picked.atom = atom;
      } else if (!starting) {
        picked = { atom, annotate: shift };
        run(picked);
      }
    }, updateScale, cameraPreferences(delta));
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
    surface.dispose();
  }
  return {
    upgrade: () => run(),
    close() {
      freeze();
      host.remove();
    },
  };
}
