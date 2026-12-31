import { act, render, fireEvent, screen, cleanup, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StudioControlDeck } from './StudioControlDeck';
import { useStore } from './store';
import { resetStore } from './test-utils';
import { createMockTrajectory } from '@atlas/core/test-utils';
import { snapshotRemix } from './sceneRemix';
import { remixStore } from './remix/remixStore';
import { setComfort } from './motion/comfort';
import { frameFromAtoms, sodiumHexaaqua } from './bonds/bondFixtures.test-utils';
describe('focused style controls', () => {
  beforeEach(() => {
    resetStore();
    const trajectory = createMockTrajectory(1, 24);
    trajectory.frames[0].typeSemantics = { kind: 'atomic-number', provenance: 'source-element-symbol' };
    trajectory.frames[0].distanceSemantics = { kind: 'angstrom', provenance: 'format-convention' };
    useStore.getState().setFile({ name: 'test.xyz', size: 100, trajectory, thermo: null });
    // Remix keeps atom colours by default (CPK); Still lands each look at
    // once instead of morphing, so the assertions read the landed look.
    remixStore.getState().setKeepColors(true);
    setComfort('still');
  });
  afterEach(cleanup);

  function openUniform() {
    render(<StudioControlDeck mode="molecule" />);
    fireEvent.click(screen.getByRole('button', { name: 'All visual mods' }));
    expect(screen.queryByRole('textbox', { name: 'Atom color hex' })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Color by' }), { target: { value: 'uniform' } });
    return screen.getByRole('textbox', { name: 'Atom color hex' }) as HTMLInputElement;
  }

  it('offers named colors only in Uniform mode and changes only the display color', () => {
    useStore.getState().setElementColorOverride(6, '#885588');
    useStore.getState().setColorProperty('energy');
    const hex = openUniform();
    const before = useStore.getState();
    const swatches = screen.getByRole('group', { name: 'Uniform atom colors' });
    const buttons = within(swatches).getAllByRole('button');
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    for (const button of buttons) {
      fireEvent.click(button);
      const { uniformAtomColor, ...after } = useStore.getState();
      expect(uniformAtomColor).toMatch(/^#[0-9a-f]{6}$/);
      expect(hex.value.toLowerCase()).toBe(uniformAtomColor);
      expect(screen.getByLabelText('Atom color')).toHaveProperty('value', uniformAtomColor);
      expect(button.getAttribute('aria-pressed')).toBe('true');
      expect(buttons.filter(b => b.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
      expect({ ...after, uniformAtomColor: before.uniformAtomColor }).toEqual(before);
    }
    fireEvent.click(screen.getByRole('button', { name: /Ivory/ }));
    expect(useStore.getState().uniformAtomColor).toBe('#e1d7be');
    fireEvent.change(screen.getByRole('combobox', { name: 'Color by' }), { target: { value: 'element' } });
    expect(screen.queryByRole('group', { name: 'Uniform atom colors' })).toBeNull();
    expect(useStore.getState().elementColorOverrides).toEqual({ 6: '#885588' });
  });

  it('shows the active coloring when the data panel changes the mode independently', () => {
    const frame = useStore.getState().file!.trajectory.frames[0];
    frame.properties.set('energy', new Float32Array(frame.natoms));
    openUniform();
    fireEvent.click(screen.getByRole('button', { name: 'Ivory' }));
    const mode = screen.getByRole('combobox', { name: 'Color by' });
    act(() => {
      useStore.getState().setColorMode('property');
      useStore.getState().setColorProperty('energy');
    });
    expect(mode).toHaveProperty('value', 'property');
    expect(screen.getByRole('combobox', { name: 'Loaded property' })).toHaveProperty('value', 'energy');
    expect(screen.queryByRole('group', { name: 'Uniform atom colors' })).toBeNull();
    act(() => useStore.getState().setColorMode('type'));
    expect(mode).toHaveProperty('value', 'colorway');
    act(() => useStore.getState().setAtomColorSource('element'));
    expect(mode).toHaveProperty('value', 'element');
    fireEvent.change(mode, { target: { value: 'uniform' } });
    expect(screen.getByRole('button', { name: 'Ivory' }).getAttribute('aria-pressed')).toBe('true');
    expect(useStore.getState().colorMode).toBe('uniform');
  });

  it('retains drafts across updates to the same trajectory and discards them on a new structure or restored color', () => {
    const hex = openUniform();
    const original = useStore.getState().file!;
    fireEvent.change(hex, { target: { value: '#2C7' } });
    act(() => useStore.getState().attachFileSidecars({ thermo: null }));
    expect(useStore.getState().file).not.toBe(original);
    expect(hex.value).toBe('#2C7');
    fireEvent.change(hex, { target: { value: '#2C7154' } });
    act(() => useStore.setState({ file: { ...useStore.getState().file! } }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply color' }));
    expect(useStore.getState().uniformAtomColor).toBe('#2c7154');
    fireEvent.change(hex, { target: { value: '#765' } });
    act(() => useStore.setState({ file: { ...original, trajectory: createMockTrajectory(1, 24) } }));
    expect(hex.value).toBe('#2C7154');
    fireEvent.change(hex, { target: { value: '#123' } });
    act(() => useStore.getState().setUniformAtomColor('#A8B0D4'));
    expect(hex.value).toBe('#A8B0D4');
  });

  it('keeps unfinished, invalid and alpha values out of the viewer while accepting exact six-digit colors', () => {
    useStore.getState().setUniformAtomColor('#13574b');
    const hex = openUniform();
    const apply = screen.getByRole('button', { name: 'Apply color' });
    for (const value of ['', '#af', '0102zg', '#12345678', '##123456', '#112233 rest']) {
      fireEvent.change(hex, { target: { value } });
      fireEvent.keyDown(hex, { key: 'Enter' });
      expect(hex.getAttribute('aria-invalid')).toBe('true');
      expect(apply).toHaveProperty('disabled', true);
      expect(useStore.getState().uniformAtomColor).toBe('#13574b');
    }
    fireEvent.change(hex, { target: { value: '  23aB7C ' } });
    expect(useStore.getState().uniformAtomColor).toBe('#13574b');
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(useStore.getState().uniformAtomColor).toBe('#23ab7c');
    fireEvent.change(hex, { target: { value: '#7F6DA7' } });
    fireEvent.click(apply);
    expect(useStore.getState().uniformAtomColor).toBe('#7f6da7');
    fireEvent.change(hex, { target: { value: '7' } });
    fireEvent.keyDown(hex, { key: 'Escape' });
    expect(hex.value.toLowerCase()).toBe('#7f6da7');
    fireEvent.change(hex, { target: { value: 'bad' } });
    fireEvent.change(screen.getByLabelText('Atom color'), { target: { value: '#b56723' } });
    expect(hex.value.toLowerCase()).toBe('#b56723');
    expect(hex.getAttribute('aria-invalid')).not.toBe('true');
  });

  it('changes only the requested viewer setting', () => {
    render(<StudioControlDeck mode="molecule" />);
    const previous = useStore.getState().showBonds;
    fireEvent.click(screen.getByRole('button', { name: 'Paper look' }));
    expect(useStore.getState().backgroundPreset).toBe('white');
    fireEvent.click(screen.getByRole('button', { name: 'All visual mods' }));
    fireEvent.click(screen.getByText('Structure guides'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bond guides' }));
    expect(useStore.getState().showBonds).toBe(!previous);
    fireEvent.change(screen.getByRole('slider', { name: 'Atom size' }), {
      target: { value: '1.5' },
    });
    expect(useStore.getState().atomScale).toBe(1.5);
    fireEvent.click(screen.getByRole('button', { name: 'Light', exact: true }));
    fireEvent.change(screen.getByRole('slider', { name: 'Light direction' }), { target: { value: '-45' } });
    expect(useStore.getState().keyLightAzimuth).toBe(-45);
    fireEvent.click(screen.getByRole('button', { name: 'Back to looks' }));
    expect(screen.getByText(/Custom look/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Paper look' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText(/Equilibrium|New run|Research/)).toBeNull();
  });
  it('offers the bond rule and the contacts toggle for a molecule that declares chemistry', () => {
    const frame = frameFromAtoms(sodiumHexaaqua(), 'charge=1 multiplicity=1');
    const trajectory = createMockTrajectory(1, frame.natoms);
    trajectory.frames[0] = frame;
    useStore.getState().setFile({ name: 'salt.xyz', size: 100, trajectory, thermo: null });
    useStore.setState({ showBonds: true });
    render(<StudioControlDeck mode="molecule" />);
    fireEvent.click(screen.getByRole('button', { name: 'All visual mods' }));
    fireEvent.click(screen.getByText('Structure guides'));
    expect(screen.getByRole('checkbox', { name: 'Bond guides' })).toBeTruthy();
    expect(screen.getByText(/inferred from geometry by Lupi/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ionic contacts' }));
    expect(useStore.getState().showBondContacts).toBe(false);
    fireEvent.change(screen.getByRole('combobox', { name: 'Bond rule' }), { target: { value: 'distance' } });
    expect(useStore.getState().bondProfile).toBe('distance');
    expect(screen.queryByRole('checkbox', { name: 'Ionic contacts' })).toBeNull();
  });
  it('starts with nine real look choices and keeps fine controls secondary', () => {
    render(<StudioControlDeck mode="scene" />);
    expect(screen.getAllByRole('button', { name: / look$/ })).toHaveLength(9);
    expect(screen.queryByRole('slider')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Studio look' }));
    expect(screen.getByRole('button', { name: 'Studio look' }).getAttribute('aria-pressed')).toBe('true');
  });
  it('remixes and undoes a custom scene even after closing the panel', () => {
    const view = render(<StudioControlDeck mode="scene" />);
    const before = snapshotRemix(useStore.getState());
    expect(screen.getByRole('checkbox', { name: 'Keep atom colors' })).toHaveProperty('checked', true);
    expect(screen.getByRole('button', { name: 'Undo remix' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Keep atom colors' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remix scene' }));
    expect(snapshotRemix(useStore.getState())).not.toEqual(before);
    expect(useStore.getState().colorScheme).toBe('colorway');
    expect(useStore.getState().colormap).not.toBe(before.colormap);
    view.unmount();
    render(<StudioControlDeck mode="scene" />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo remix' }));
    expect(snapshotRemix(useStore.getState())).toEqual(before);
  });
  it('can keep an existing data color encoding while remixing the scene', () => {
    useStore.setState({ colorScheme: 'property', colorMode: 'property', colorProperty: 'energy', colormap: 'inferno' });
    render(<StudioControlDeck mode="scene" />);
    expect(screen.getByRole('checkbox', { name: 'Keep atom colors' })).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('button', { name: 'Remix scene' }));
    expect(useStore.getState()).toMatchObject({ colorScheme: 'property', colorMode: 'property', colorProperty: 'energy', colormap: 'inferno' });
  });
  it('exposes the complete background/material catalogs and live effects', () => {
    render(<StudioControlDeck mode="scene" />);
    fireEvent.click(screen.getByRole('button', { name: 'All visual mods' }));
    expect(screen.getByRole('combobox', { name: 'Material recipe' }).querySelectorAll('option:not([disabled])')).toHaveLength(10);
    fireEvent.change(screen.getByRole('combobox', { name: 'Atom finish' }), { target: { value: 'metallic' } });
    expect(useStore.getState().materialPreset).toBe('metallic');
    fireEvent.click(screen.getByRole('button', { name: 'Backdrop', exact: true }));
    expect(screen.getByRole('combobox', { name: 'Background library' }).querySelectorAll('option').length).toBeGreaterThan(30);
    fireEvent.click(screen.getByRole('button', { name: 'Sphere', exact: true }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Atmosphere shape' }), { target: { value: 'sphere' } });
    fireEvent.change(screen.getByRole('slider', { name: 'Atmosphere visibility' }), { target: { value: '.4' } });
    expect(useStore.getState().filterShellOpacity).toBe(.4);
    fireEvent.click(screen.getByRole('button', { name: 'Effects', exact: true }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Glow', exact: true }));
    expect(useStore.getState().effectOverrides).toMatchObject({ preset: 'paper', glow: true });
  });
  it('does not offer inferred bonds or properties for unidentified data', () => {
    useStore.getState().setFile({ name: 'opaque.dump', size: 100, trajectory: createMockTrajectory(1, 24), thermo: null });
    render(<StudioControlDeck mode="molecule" />);
    fireEvent.click(screen.getByRole('button', { name: 'All visual mods' }));
    fireEvent.click(screen.getByText('Structure guides'));
    expect(screen.getByRole('checkbox', { name: 'Bond guides' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('option', { name: 'Property', exact: true })).toHaveProperty('disabled', true);
  });
});
