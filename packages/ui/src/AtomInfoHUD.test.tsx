import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockFrame } from '@atlas/core/test-utils';
import { AtomInfoHUD } from './AtomInfoHUD';
import { resetStore } from './test-utils';
import { useStore } from './store';

vi.mock('@react-three/drei/webgpu', () => ({
  Html: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

function stubMatchMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

describe('AtomInfoHUD chemistry truth', () => {
  beforeEach(() => resetStore());
  afterEach(() => {
    cleanup();
    // @ts-expect-error jsdom has no matchMedia; restore the "no match" default.
    delete window.matchMedia;
  });

  it('skips card setup and empty highlight writes without a valid selection', () => {
    stubMatchMedia(false);
    const frame = createMockFrame({ natoms: 1, types: [6] });
    const empty = useStore.getState().highlightedNeighbors;
    const { rerender } = render(<AtomInfoHUD frame={frame} selectedAtoms={[]} />);
    for (const index of [-1, 1, 0.5]) {
      rerender(<AtomInfoHUD frame={frame} selectedAtoms={[index]} />);
    }
    expect(window.matchMedia).not.toHaveBeenCalled();
    expect(screen.queryByTestId('atom-info-card')).toBeNull();
    expect(useStore.getState().highlightedNeighbors).toBe(empty);
  });

  it('keeps highlights with the visible card across toggles, frame changes and reselection', () => {
    const frame = createMockFrame({ natoms: 2, types: [6, 8] });
    const smaller = createMockFrame({ natoms: 1, types: [6] });
    useStore.getState().setKnowledgeLabels([
      { id: 'node', kind: 'node', text: 'Node', atomIndex: 1, neighbors: [0], position: [0, 0, 0] },
    ]);
    const highlights = () => useStore.getState().highlightedNeighbors;
    const empty = highlights();
    const card = <AtomInfoHUD frame={frame} selectedAtoms={[1]} />;
    const { rerender, unmount } = render(card);
    expect(highlights()).toBe(empty);
    fireEvent.click(screen.getByRole('button', { name: 'Off' }));
    expect(highlights()).toEqual(new Set([0]));
    fireEvent.click(screen.getByRole('button', { name: 'On' }));
    expect(highlights().size).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Off' }));
    rerender(<AtomInfoHUD frame={smaller} selectedAtoms={[1]} />);
    expect(screen.queryByTestId('atom-info-card')).toBeNull();
    expect(highlights().size).toBe(0);
    rerender(card);
    expect(highlights()).toEqual(new Set([0]));
    rerender(<AtomInfoHUD frame={frame} selectedAtoms={[0]} />);
    expect(highlights().size).toBe(0);
    rerender(card);
    expect(highlights()).toEqual(new Set([0]));
    unmount();
    expect(highlights().size).toBe(0);
  });

  it('shows opaque raw types without element roles or Ångström labels', () => {
    const frame = createMockFrame({ natoms: 1, types: [6] });
    frame.typeSemantics = { kind: 'opaque', provenance: 'legacy-unknown' };
    frame.distanceSemantics = { kind: 'unknown', provenance: 'legacy-unknown' };

    render(<AtomInfoHUD frame={frame} selectedAtoms={[0]} />);

    expect(screen.getByText('Type 6')).toBeTruthy();
    expect(screen.queryByText('Framework')).toBeNull();
    expect(screen.queryByText('Mass')).toBeNull();
    expect(screen.getByText(/source units$/)).toBeTruthy();
  });

  it('shows mapped element identity and Ångström units when both are declared', () => {
    const frame = createMockFrame({ natoms: 1, types: [6] });
    frame.typeSemantics = { kind: 'atomic-number', provenance: 'source-element-symbol' };
    frame.distanceSemantics = { kind: 'angstrom', provenance: 'format-convention' };

    render(<AtomInfoHUD frame={frame} selectedAtoms={[0]} />);

    expect(screen.getByText('Carbon')).toBeTruthy();
    expect(screen.getByText('Framework')).toBeTruthy();
    // Å-suffixed cells: the covalent radius tile and the position section title.
    expect(screen.getAllByText(/Å$/).length).toBeGreaterThan(0);
  });

  it('lays element facts out as labelled tiles instead of packed rows', () => {
    const frame = createMockFrame({ natoms: 1, types: [8] });
    frame.typeSemantics = { kind: 'atomic-number', provenance: 'source-element-symbol' };
    frame.distanceSemantics = { kind: 'angstrom', provenance: 'format-convention' };
    frame.positions.set([7.2, -1.25, -0.001], 0);

    render(<AtomInfoHUD frame={frame} selectedAtoms={[0]} />);

    expect(screen.getByText('Oxygen')).toBeTruthy();
    expect(screen.getByText('Mass')).toBeTruthy();
    expect(screen.getByText('15.999 u')).toBeTruthy();
    expect(screen.getByText('Cov. radius')).toBeTruthy();
    expect(screen.getByText('0.66 Å')).toBeTruthy();
    expect(screen.getByText('χ')).toBeTruthy();
    expect(screen.getByText('3.44')).toBeTruthy();
    expect(screen.getByText('Group')).toBeTruthy();
    expect(screen.getByText('16')).toBeTruthy();
    // Category and role read as a subtitle, not as tiles.
    expect(screen.getByText('Nonmetal')).toBeTruthy();
    expect(screen.getByText('Framework')).toBeTruthy();
    expect(screen.queryByText('Role')).toBeNull();
    // Coordinates get their own cells: typographic minus, no "-0.00".
    expect(screen.getByText('Position · Å')).toBeTruthy();
    expect(screen.getByText('7.20')).toBeTruthy();
    expect(screen.getByText('−1.25')).toBeTruthy();
    expect(screen.getByText('0.00')).toBeTruthy();
    // Identity chips replace the "atom #4 / id 5 / type 8" run-on line.
    expect(screen.getByText('index 0')).toBeTruthy();
    expect(screen.getByText('type 8')).toBeTruthy();
  });

  it('anchors to the atom on desktop and docks as a sheet on phones', () => {
    const frame = createMockFrame({ natoms: 1, types: [6] });

    render(<AtomInfoHUD frame={frame} selectedAtoms={[0]} />);
    expect(screen.getByTestId('atom-info-card').getAttribute('data-layout')).toBe('anchored');
    cleanup();

    stubMatchMedia(true);
    render(<AtomInfoHUD frame={frame} selectedAtoms={[0]} />);
    expect(screen.getByTestId('atom-info-card').getAttribute('data-layout')).toBe('sheet');
  });

  it('dismisses through an accessible close button', () => {
    const frame = createMockFrame({ natoms: 2, types: [6, 8] });
    const onDismissCard = vi.fn();

    render(<AtomInfoHUD frame={frame} selectedAtoms={[1]} onDismissCard={onDismissCard} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss atom details' }));

    expect(onDismissCard).toHaveBeenCalledWith(1);
  });

  it('never shows a home directory from a knowledge node path, in the line or its tooltip', () => {
    const frame = createMockFrame({ natoms: 1, types: [6] });
    const nodeId = 'example-core://config//home/sam/.config/app/notes.md';
    useStore.getState().setKnowledgeLabels([
      { id: `node-${nodeId}`, kind: 'node', text: 'notes.md', nodeKind: 'config', nodeId, atomIndex: 0, position: [0, 0, 0] },
    ]);

    const { container } = render(<AtomInfoHUD frame={frame} selectedAtoms={[0]} />);

    const line = screen.getByText('~/.config/app/notes.md');
    expect(line.getAttribute('title')).toBe('example-core://config/~/.config/app/notes.md');
    expect(container.textContent).not.toMatch(/\/home\//);
    for (const node of container.querySelectorAll('[title]')) expect(node.getAttribute('title')).not.toMatch(/\/home\//);
    // The label itself keeps its id (pinning, search and MCP use it).
    expect(useStore.getState().knowledgeLabels[0].nodeId).toBe(nodeId);
  });
});
