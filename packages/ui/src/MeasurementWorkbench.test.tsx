import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { parseXyzText, summarizeFrames } from '@atlas/parsers';
import { captureMeasurement } from './measurements';
import { installStreamingFrameCoordinator, requestStreamingFrame } from './streamingFrameCoordinator';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, cleanup } from '@testing-library/react';
import { ViewerPanelBody } from './ViewerPanelBody';
import { useStore } from './store';
import { playStore } from './play/playStore';
import { resetStore } from './test-utils';
import { createMockTrajectory } from '@atlas/core/test-utils';

function load(frames = 1) {
  const trajectory = createMockTrajectory(frames, 3);
  for (const f of trajectory.frames) {
    f.ids = new Int32Array([10, 20, 30]);
    f.types = new Int32Array([6, 7, 8]);
    f.identity = { kind: 'source-id', unique: true };
    f.typeSemantics = { kind: 'atomic-number', provenance: 'source-element-symbol' };
    f.distanceSemantics = { kind: 'angstrom', provenance: 'source-declared' };
    f.positions = new Float32Array([0, 0, 0, 3, 4, 0, 0, 0, 2]);
  }
  useStore.getState().setFile({ name: 'test.xyz', size: 0, thermo: null, trajectory });
  useStore.setState({ activePanel: 'telemetry', playing: true });
}
function DataPanel() {
  const activePanel = useStore(s => s.activePanel);
  return <ViewerPanelBody activePanel={activePanel} studioDeck={null} />;
}
async function renderDataPanel() {
  render(<DataPanel />);
  await act(() => vi.dynamicImportSettled());
}
function choose(letter: string, label: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: `Choose atom ${letter}` }));
  fireEvent.click(screen.getByRole('button', { name: label }));
}
beforeEach(() => { cleanup(); resetStore(); });
describe('Data measurement workspace', () => {
  it('downloads the verified public rows and drops the action on a private load', async () => {
    const sourceUrl = '/gallery/curated/popular/water.xyz';
    const { frames } = parseXyzText(readFileSync(resolve('../../apps/web/public' + sourceUrl), 'utf8'));
    vi.stubGlobal('crypto', webcrypto);
    try {
      useStore.getState().setFile({
        name: 'Water', sourceUrl, size: 0, thermo: null,
        trajectory: { frames, totalFrames: 1, ...summarizeFrames(frames) },
      });
      useStore.setState({
        activeCardId: 'water', activePanel: 'telemetry', playing: false,
        measurement: captureMeasurement(frames[0], 0, 'angle', [1, 0, 2]),
      });
      await renderDataPanel();
      const action = await screen.findByRole('link', { name: 'Download JSON' });
      expect(action.getAttribute('download')).toBe('lupi-water-measurement.json');
      const [mime, data] = action.getAttribute('href')!.split(',');
      expect(mime).toBe('data:application/json;charset=utf-8');
      expect(JSON.parse(decodeURIComponent(data))).toMatchObject({
        atoms: [{ row: 2 }, { row: 1 }, { row: 3 }],
        measurement: { displayValue: '103.98°', unit: 'degrees' },
      });
      act(() => load());
      expect(screen.queryByRole('link', { name: 'Download JSON' })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('preserves ordinary atom selection when leaving Data without measuring', async () => {
    load(); useStore.setState({ selectedAtoms: [1] }); await renderDataPanel();
    act(() => useStore.setState({ activePanel: null }));
    expect(useStore.getState().selectedAtoms).toEqual([1]);
  });
  it('has no measurement controls outside Data and disarms when Data closes or changes', async () => {
    load(); await renderDataPanel();
    expect(screen.queryByRole('button', { name: 'Measure', exact: true })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Distance A–B' }));
    choose('A', /C · ID 10/); choose('B', /N · ID 20/);
    fireEvent.click(screen.getByRole('button', { name: 'Choose atom A' }));
    const measurement = useStore.getState().measurement;
    act(() => useStore.setState({ activePanel: null }));
    expect(useStore.getState()).toMatchObject({ measurementTool: null, measurementTarget: null, measurement });
    expect(screen.queryByRole('region', { name: 'Measure atoms' })).toBeNull();
    act(() => useStore.setState({ activePanel: 'telemetry' }));
    expect(screen.getByText('5.000 Å')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose atom A' }));
    act(() => useStore.setState({ activePanel: 'equilibrium' }));
    expect(useStore.getState().measurementTool).toBeNull();
    expect(useStore.getState().measurement).toBe(measurement);
  });
  it('starts picking A with one visible action and keeps exact selection available', async () => {
    load(); await renderDataPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Distance A–B', exact: true }));
    expect(useStore.getState()).toMatchObject({ playing: false, measurementTool: 'distance', measurementTarget: 0, activePanel: 'telemetry' });
    expect((screen.getByRole('button', { name: 'Choose atom B' }) as HTMLButtonElement).disabled).toBe(true);
    choose('A', /C · ID 10/);
    choose('B', /N · ID 20/);
    expect(screen.getByText('5.000 Å')).toBeTruthy();
    expect(useStore.getState().measurementTool).toBeNull();
    choose('A', /O · ID 30/);
    expect(screen.getByText('5.385 Å')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear measurement' }));
    expect(useStore.getState().measurement).toBeNull();
    expect(screen.getByRole('button', { name: 'Distance A–B', exact: true })).toBeTruthy();
  });
  it('pauses at the middle source frame and preserves stable endpoints', async () => {
    load(5);
    useStore.getState().file!.trajectory.frames[2].positions[3] = 6;
    useStore.getState().file!.trajectory.frames[2].positions[4] = 8;
    await renderDataPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Distance A–B', exact: true }));
    choose('A', /C · ID 10/); choose('B', /N · ID 20/);
    fireEvent.click(screen.getByRole('button', { name: 'Middle frame' }));
    expect(useStore.getState()).toMatchObject({ frame: 2, playing: false });
    expect(screen.getByText('10.00 Å')).toBeTruthy();
    expect(screen.getByText(/Δ \+5.000 Å vs capture frame 1/)).toBeTruthy();
  });
  it('restores the comparison when a captured frame arrives behind the paused playhead', async () => {
    load(3);
    const { frames } = useStore.getState().file!.trajectory;
    const captured = frames[1]!;
    frames[1] = undefined;
    frames[2]!.positions.set([6, 8, 0], 3);
    useStore.setState({
      frame: 2, playing: false, measurement: captureMeasurement(captured, 1, 'distance', [0, 1]),
    });
    const stop = installStreamingFrameCoordinator(
      { fetchFrame: async () => captured },
      { label: 'measurement', initialLookahead: 0 },
    );
    try {
      await renderDataPanel();
      expect(screen.getByText('10.00 Å')).toBeTruthy();
      expect(screen.queryByText(/Δ/)).toBeNull();
      await act(async () => { requestStreamingFrame(1); });
      expect(screen.getByText(/Δ \+5.000 Å vs capture frame 2/)).toBeTruthy();
      expect(useStore.getState().frame).toBe(2);
    } finally {
      stop();
    }
  });

  it('does not pretend row-only references track a trajectory or unknown units are Å', async () => {
    load(3);
    for (const frame of useStore.getState().file!.trajectory.frames) {
      frame.identity = undefined;
      frame.distanceSemantics = undefined;
    }
    await renderDataPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Distance A–B', exact: true }));
    choose('A', /C · row 1/); choose('B', /N · row 2/);
    expect(screen.getByText('5.000 source units')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Middle frame' }));
    expect(screen.queryByText(/Δ/)).toBeNull();
    expect(screen.getByText(/cannot be matched honestly/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Capture frame' }));
    expect(screen.getByText('5.000 source units')).toBeTruthy();
  });

  it('finds oxygen without matching cobalt or the word row, and distinguishes source IDs from rows', async () => {
    load();
    const frame = useStore.getState().file!.trajectory.frames[0];
    frame.ids.set([20, 2, -5]);
    frame.typeSemantics = { kind: 'explicit-element-map', provenance: 'catalog-element-map', elementMap: { 6: 27, 7: 53, 8: 8 } };
    await renderDataPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Distance A–B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose atom A' }));
    const find = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Find atom' }), { target: { value } });
    find('o');
    expect(screen.getByText('O · ID -5 · row 3')).toBeTruthy();
    expect(screen.queryByText('Co · ID 20 · row 1')).toBeNull();
    find('I');
    expect(screen.getByText('I · ID 2 · row 2')).toBeTruthy();
    expect(screen.queryByText('O · ID -5 · row 3')).toBeNull();
    find('ID 2');
    expect(screen.queryByText('Co · ID 20 · row 1')).toBeNull();
    fireEvent.click(screen.getByText('I · ID 2 · row 2'));
    fireEvent.click(screen.getByRole('button', { name: 'Choose atom B' }));
    find('id -5');
    fireEvent.click(screen.getByText('O · ID -5 · row 3'));
    expect(useStore.getState().measurement?.atoms).toMatchObject([{ id: 2 }, { id: -5 }]);
  });

  it('finds a one-based row beyond the first 30 results without promoting synthetic IDs or raw types', async () => {
    const trajectory = createMockTrajectory(1, 120);
    const frame = trajectory.frames[0];
    frame.identity = { kind: 'synthetic-row', unique: true };
    frame.typeSemantics = { kind: 'opaque', provenance: 'legacy-unknown' };
    frame.types.fill(8);
    useStore.getState().setFile({ name: 'types', size: 0, thermo: null, trajectory });
    useStore.setState({ activePanel: 'telemetry' });
    await renderDataPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Distance A–B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose atom A' }));
    const field = screen.getByRole('textbox', { name: 'Find atom' });
    for (const query of ['O', 'ID 1', 'row 0', 'row 121']) {
      fireEvent.change(field, { target: { value: query } });
      expect(screen.getByText('No matching atoms.')).toBeTruthy();
    }
    fireEvent.change(field, { target: { value: 'Row 12' } });
    expect(screen.queryByText('Type 8 · row 120')).toBeNull();
    fireEvent.change(field, { target: { value: 'row 120' } });
    fireEvent.click(screen.getByText('Type 8 · row 120'));
    expect(useStore.getState().measurement?.atoms).toEqual([{ identity: 'frame-row', frame: 0, row: 119 }]);
  });

  it('reveals an explicitly chosen hidden atom and restores picking when rearming', async () => {
    load(); useStore.setState({ hiddenAtomTypes: new Set([7, 8]) });
    await renderDataPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Distance A–B', exact: true }));
    choose('A', /C · ID 10/);
    choose('B', /N · ID 20.*hidden: reveal/);
    expect([...useStore.getState().hiddenAtomTypes]).toEqual([8]);
    playStore.getState().setVerb('tug');
    playStore.getState().setTrayOpen(true);
    fireEvent.click(screen.getByRole('button', { name: 'Choose atom A' }));
    expect(playStore.getState()).toMatchObject({ verb: 'orbit', trayOpen: false });
    expect(screen.getByRole('textbox', { name: 'Find atom' })).toBeTruthy();
  });

});
