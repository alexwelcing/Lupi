import type { ElementCategory, ElementData } from '@atlas/core/elements';

/** Shared by both viewers across a handoff. This preference lasts for the page. */
export const atomCardPreferences = { expanded: false };

/** 'transition-metal' → 'Transition metal'. */
export function humanizeCategory(category: ElementCategory): string {
  const words = category.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Two decimals with a typographic minus, and no "-0.00". */
export function formatCoordinate(value: number): string {
  if (!Number.isFinite(value)) return 'n/a';
  const fixed = value.toFixed(2);
  if (fixed === '-0.00') return '0.00';
  return fixed.replace('-', '−');
}

type Fact = { label: string; value: string; title?: string; rawLabel?: boolean };

export function compactFacts(element: ElementData): Fact[] {
  return [
    { label: '', value: `${element.mass} u`, title: 'Atomic mass' },
    ...(element.electronegativity !== null
      ? [{ label: 'χ', value: String(element.electronegativity), title: 'Pauling electronegativity' }]
      : []),
    { label: 'r', value: `${element.radius} Å`, title: 'Single-bond covalent radius' },
  ];
}

export function elementStats(element: ElementData, mobile: boolean): Fact[][] {
  return [
    [
      { label: 'Mass', value: `${element.mass} u` },
      { label: 'Cov. radius', title: 'Single-bond covalent radius', value: `${element.radius} Å` },
    ],
    [
      { label: 'Group', value: String(element.group ?? '—') },
      { label: 'Period', value: String(element.period ?? '—') },
      { label: mobile ? 'χ Pauling' : 'χ', rawLabel: true, title: 'Pauling electronegativity (χ)', value: String(element.electronegativity ?? '—') },
    ],
  ];
}

/** Top-left in CSS pixels. Keep the atom clear and leave room for the header. */
export function atomCardPosition(
  cx: number, cy: number, radius: number,
  viewWidth: number, viewHeight: number, width = 248, height = 320,
): [number, number] {
  const edge = 8;
  const top = 72;
  const gap = radius + 12;
  const maxLeft = Math.max(edge, viewWidth - width - edge);
  const maxTop = Math.max(top, viewHeight - height - edge);
  const left = Math.max(edge, Math.min(maxLeft, cx - width / 2));
  const above = cy - gap - height;
  const below = cy + gap;
  // Prefer the side away from the centre, where the rest of the structure is.
  if (below <= maxTop && (cy > viewHeight / 2 || above < top)) return [left, Math.max(top, below)];
  if (above >= top) return [left, Math.min(maxTop, above)];

  // On short screens the card can fit beside the atom instead.
  const y = Math.max(top, Math.min(maxTop, cy - height / 2));
  const before = cx - gap - width;
  const after = cx + gap;
  if (after <= maxLeft && (cx > viewWidth / 2 || before < edge)) return [Math.max(edge, after), y];
  if (before >= edge) return [Math.min(maxLeft, before), y];
  return [cx < viewWidth / 2 ? maxLeft : edge, cy < viewHeight / 2 ? maxTop : top];
}
