import type { Nucleus } from '@atlas/core/subatomic';
import { OVERLAY_STYLES, RAMPS, RAMP_SIZE, type FieldLayer } from './fieldSlice';
import './fieldOverlay.css';

export type { FieldLayer };
export type FieldOverlayStatus =
  | { kind: 'error'; message: string }
  | { kind: 'paused' }
  | { kind: 'clipped' }
  | { kind: 'grid' | 'direct'; site: string; nucleus: Nucleus; count: number; step: number; sigma: number; periodic: boolean; charged: boolean };

const fmt = (value: number) => Number(value.toPrecision(3));

// Read the actual palette, including the narrow contour highlights.
function gradient(layer: FieldLayer) {
  const bytes = new Uint8Array(RAMPS[layer].buffer);
  const stops: string[] = [];
  for (let i = 0; i < RAMP_SIZE; i += 8) {
    const k = 4*i;
    stops.push(`rgb(${bytes[k]} ${bytes[k+1]} ${bytes[k+2]})`);
  }
  return 'linear-gradient(to right, ' + stops.join(',') + ')';
}
const gradients = { density: gradient('density'), potential: gradient('potential') };

export interface FieldControlsProps {
  layer: FieldLayer;
  change: (layer: FieldLayer) => void;
  close: () => void;
  status: FieldOverlayStatus | null;
}

function element<T extends keyof HTMLElementTagNameMap>(tag: T, className?: string, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** Shared by the direct surface and the React viewer. Keep controls and
 * disclosure state intact across camera moves, worker replies and picks. */
export function mountFieldPanel(host: HTMLElement) {
  const panel = element('section', 'viewer-fields');
  panel.id = 'viewer-fields';
  panel.setAttribute('aria-label', 'Field slice');
  const actions = element('div', 'viewer-fields-actions');
  const density = element('button', '', 'Density'), potential = element('button', '', 'Potential');
  const close = element('button');
  close.setAttribute('aria-label', 'Close fields');
  close.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
  for (const button of [density, potential, close]) button.type = 'button';
  actions.append(density, potential, close);
  panel.append(actions);
  host.append(panel);

  const message = element('div');
  const details = element('details', 'sub-live-key');
  const summary = element('summary');
  const title = element('span', 'sub-live-title'), label = element('strong'), units = element('span');
  const ramp = element('span', 'sub-live-ramp'), ticks = element('span', 'sub-live-ticks');
  const model = element('span', 'sub-live-model');
  const site = element('strong'), plane = element('div');
  const isotope = element('div'), spacing = element('div'), limits = element('div');
  title.append(label, units);
  summary.append(title, ramp, ticks, model);
  plane.append('Slice at ', site, ' · Select an atom to move it.');
  details.append(summary, plane, isotope, spacing, limits);
  const short = window.matchMedia?.('(max-height: 500px) and (max-width: 900px)');
  const resize = () => { details.open = !short?.matches; };
  resize();
  short?.addEventListener('change', resize);
  details.ontoggle = () => {
    if (short?.matches) panel.scrollTop = details.open ? panel.scrollHeight : 0;
  };

  let current: FieldLayer | undefined;
  function update({ layer, status, change, close: dismiss }: FieldControlsProps) {
    density.onclick = () => change('density');
    potential.onclick = () => change('potential');
    close.onclick = () => dismiss();
    if (layer !== current) {
      current = layer;
      density.ariaPressed = String(layer === 'density');
      potential.ariaPressed = String(layer === 'potential');
      const style = OVERLAY_STYLES[layer];
      label.textContent = layer === 'density' ? 'Electron density' : 'Electrostatic potential';
      units.textContent = 'log · ' + style.units;
      ramp.style.background = gradients[layer];
      ticks.replaceChildren(element('span', '', '0'));
      for (const tick of style.contours) {
        const mark = element('span', '', String(tick));
        mark.style.left = style.fraction(tick)*100 + '%';
        ticks.append(mark);
      }
      ticks.append(element('span', '', style.limit + '+'));
    }
    if (!status || status.kind === 'error' || status.kind === 'paused' || status.kind === 'clipped') {
      details.remove();
      message.setAttribute('role', status?.kind === 'error' ? 'alert' : 'status');
      message.textContent = !status ? 'Building the whole-frame field…'
        : status.kind === 'error' ? status.message
        : status.kind === 'paused' ? 'Field paused while atoms move.'
        : 'Slice outside the camera range. Select a visible atom.';
      if (!message.parentNode) panel.append(message);
      return;
    }
    message.remove();
    const { symbol, massNumber, protons, neutrons, isotopeSource } = status.nucleus;
    model.textContent = 'Neutral free atoms · ' + status.count.toLocaleString() + ' total';
    site.textContent = status.site;
    isotope.textContent = symbol + '-' + massNumber + (isotopeSource === 'explicit' ? '' : ' example')
      + ' · ' + protons + (protons === 1 ? ' proton' : ' protons')
      + ' · ' + neutrons + (neutrons === 1 ? ' neutron' : ' neutrons');
    spacing.textContent = (status.kind === 'direct' ? 'Direct samples' : 'Smoothed grid')
      + ' · ' + fmt(status.step) + ' Å spacing'
      + (status.kind === 'grid' ? ' · σ ' + fmt(status.sigma) + ' Å' : '');
    limits.textContent = 'No charge transfer' + (status.charged ? ' or net charge' : '') + '.'
      + (status.periodic ? ' No periodic copies.' : '');
    if (!details.parentNode) panel.append(details);
  }
  return {
    update,
    dispose() {
      short?.removeEventListener('change', resize);
      panel.remove();
    },
  };
}
