import type { DirectStructure } from '@atlas/ui/direct/model';
import { atomCardPosition, atomCardPreferences, compactFacts, elementStats, formatCoordinate, humanizeCategory } from '@atlas/ui/atomCard';
import './styles/directAtom.css';

declare const __LUPI_DIRECT_ELEMENTS__: typeof import('@atlas/core/elements').ELEMENT_DATA;

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text?: string) {
  const child = document.createElement(tag);
  if (text !== undefined) child.textContent = text;
  parent.append(child);
  return child;
}

function stat(row: HTMLElement, label: string, value: string, title?: string, rawLabel?: boolean) {
  const cell = add(row, 'div');
  if (title) cell.title = title;
  add(cell, rawLabel ? 'span' : 'small', label);
  add(cell, 'div', value);
}

/** The direct models have XYZ indices, Å positions and no per-atom properties. */
export function createAtomCard(
  host: HTMLElement,
  structure: DirectStructure,
  media: MediaQueryList,
  dismiss: () => void,
  resized: (height: number) => void,
) {
  const card = document.createElement('div');
  card.className = 'direct-atom';
  card.dataset.testid = 'atom-info-card';
  let selected: number | null = null;
  let x = 0, y = 0, radius = 0;
  let width = 0, height = 0, sheetHeight = 0;

  // Only the transform changes during camera motion. Measure after content
  // changes or resizing, never on every frame of a drag.
  function place(cx: number, cy: number, r: number) {
    x = cx;
    y = cy;
    radius = r;
    if (selected === null || media.matches) return;
    const w = window.innerWidth, h = window.innerHeight;
    const hidden = r <= 0 || x < -r || y < -r || x > w + r || y > h + r;
    if (card.hidden !== hidden) card.hidden = hidden;
    if (hidden) return;
    // The desktop command deck is 64px wide and inset by 12px.
    const right = host.dataset.uiStowed === 'true' ? w : w - 76;
    const [left, top] = atomCardPosition(x, y, r, right, h, width, height);
    card.style.transform = `translate(${left}px, ${top}px)`;
  }

  function measure() {
    if (selected !== null && !card.hidden) {
      width = card.offsetWidth;
      height = card.offsetHeight;
      place(x, y, radius);
    }
    const next = selected !== null && media.matches ? height : 0;
    if (sheetHeight === next) return;
    sheetHeight = next;
    resized(next);
  }
  const observer = new ResizeObserver(measure);

  function render() {
    if (selected === null) return;
    const index = selected;
    const style = structure.styles[structure.slots[index]];
    const { z } = style;
    const element = style.element ?? __LUPI_DIRECT_ELEMENTS__[z];
    const { color } = element;
    const mobile = media.matches;
    const { expanded } = atomCardPreferences;
    card.replaceChildren();
    card.hidden = false;
    card.style.transform = '';
    card.dataset.atomIndex = String(index);
    card.dataset.layout = mobile ? 'sheet' : 'anchored';
    if (mobile) card.dataset.expanded = String(expanded);
    else delete card.dataset.expanded;

    const header = add(card, 'div');
    header.className = 'direct-atom-id';
    const tile = add(header, 'strong');
    tile.setAttribute('aria-hidden', 'true');
    tile.style.background = color;
    tile.style.boxShadow = `0 0 20px ${color}66, inset 0 1px 0 #ffffff59`;
    add(tile, 'span', String(z));
    tile.append(element.symbol);
    const name = add(header, 'div');
    add(name, 'b', element.name);
    const subtitle = add(name, 'div');
    add(subtitle, 'span', humanizeCategory(element.category));
    add(subtitle, 'span', ' · ').setAttribute('aria-hidden', 'true');
    add(subtitle, 'span', element.role).title = 'Chemical role in this structure';

    if (mobile) {
      const toggle = add(header, 'button', expanded ? 'Less' : 'Details');
      add(toggle, 'span', expanded ? ' ▴' : ' ▾').setAttribute('aria-hidden', 'true');
      toggle.type = 'button';
      toggle.dataset.cardToggle = '';
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.setAttribute('aria-label', expanded ? 'Show fewer atom details' : 'Show all atom details');
      toggle.onclick = () => {
        atomCardPreferences.expanded = !expanded;
        render();
        card.querySelector<HTMLButtonElement>('[data-card-toggle]')?.focus({ preventScroll: true });
      };
    }
    const close = add(header, 'button', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss atom details');
    close.onclick = dismiss;

    if (mobile && !expanded) {
      const facts = add(card, 'div');
      facts.dataset.testid = 'atom-info-facts';
      facts.className = 'direct-atom-facts';
      const items = compactFacts(element);
      items.push({ label: 'index', value: String(index) });
      for (const { label, title, value } of items) {
        const fact = add(facts, 'span');
        if (title) fact.title = title;
        if (label) add(fact, 'small', label);
        fact.append(value);
      }
    } else {
      const chips = add(card, 'div');
      chips.className = 'direct-atom-chips';
      for (const chip of [`index ${index}`, `id ${index + 1}`, `type ${z}`, `Z ${z}`]) add(chips, 'span', chip);
      const stats = add(card, 'section');
      for (const items of elementStats(element, mobile)) {
        const row = add(stats, 'div');
        for (const item of items) stat(row, item.label, item.value, item.title, item.rawLabel);
      }
      const position = add(card, 'section');
      add(position, 'small', 'Position · Å');
      const row = add(position, 'div');
      for (let i = 0; i < 3; i++) stat(row, 'xyz'[i], formatCoordinate(structure.positions[index * 3 + i]));
    }
    // Keep touch scrolling in the sheet out of the orbit gesture handler.
    const parent = mobile ? host : host.querySelector('.direct-stage')!;
    if (card.parentNode !== parent) parent.append(card);
    measure();
  }

  function show(index: number | null) {
    if (selected === index) return;
    selected = index;
    if (index === null) {
      if (card.contains(document.activeElement)) host.querySelector('canvas')?.focus({ preventScroll: true });
      observer.disconnect();
      card.remove();
      measure();
    } else {
      render();
      observer.observe(card);
    }
  }

  media.addEventListener('change', render);
  return {
    show,
    place,
    dispose() {
      media.removeEventListener('change', render);
      show(null);
    },
  };
}
