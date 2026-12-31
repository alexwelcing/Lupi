import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockFrame } from '@atlas/core/test-utils';
import { useStore } from '../store';
import { resetStore } from '../test-utils';
import { FigureExportPanel } from './FigureExportPanel';

function loadFrame(chemical: boolean) {
  const frame = createMockFrame({ natoms: 2, types: [6, 1] });
  frame.typeSemantics = chemical
    ? { kind: 'atomic-number', provenance: 'source-element-symbol' }
    : { kind: 'opaque', provenance: 'legacy-unknown' };
  frame.distanceSemantics = chemical
    ? { kind: 'angstrom', provenance: 'format-convention' }
    : { kind: 'unknown', provenance: 'legacy-unknown' };
  useStore.getState().setFile({
    name: chemical ? 'chemical.xyz' : 'opaque.dump',
    size: 32,
    trajectory: {
      frames: [frame],
      totalFrames: 1,
      atomTypes: [1, 6],
      globalBounds: { min: [0, 0, 0], max: [1, 1, 1] },
    },
    thermo: null,
  });
}

describe('FigureExportPanel', () => {
  beforeEach(() => {
    resetStore();
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: false,
      media: '',
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(['partial', 'unavailable', 'retrying', 'updating'] as const)('blocks unlabeled %s downloads until the user hides links', (status) => {
    loadFrame(true);
    useStore.setState({ showBonds: true });
    useStore.getState().reportBondsUpdate('cpu', 336, {
      recipe: 'lupi-bonds.distance.v1', tolerance: 0.45,
      coverage: { status, reason: 'cpu-limit', limit: 336 },
      kinds: { covalent: 336, coordination: 0, ionicContact: 0 },
      evidence: { long: 0, removed: 0, nearMiss: 0, clashes: 0 },
    });
    const panel = render(<FigureExportPanel />);
    const warning = panel.getByRole('alert');
    if (status === 'partial') expect(warning.textContent).toContain('336 pairs');
    for (const id of ['png', 'jpg', 'transparent-png', 'glb', 'usdz']) {
      const button = panel.getByTestId('export-' + id) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
    }
    expect(useStore.getState().exportRequest.type).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Hide links to export' }));
    expect(useStore.getState().showBonds).toBe(false);
    expect(panel.queryByRole('alert')).toBeNull();
    expect((panel.getByTestId('export-glb') as HTMLButtonElement).disabled).toBe(false);
  });

  it('identifies the USDZ limitation before download, including for assistive technology', () => {
    loadFrame(true);
    const panel = render(<FigureExportPanel />);
    fireEvent.click(panel.getByText('3D models and video'));
    const action = panel.getByTestId('export-usdz');
    const note = panel.getByText(/USDZ omits the metadata/);
    expect(action.getAttribute('aria-describedby')).toBe(note.id);
    expect(note.id).not.toBe('');
    expect(note.textContent).toContain('GLB');
    expect(note.textContent).toContain('inferred');
  });

  it('tracks both video presets with WebCodecs alone and ignores cancelled callbacks', () => {
    vi.stubGlobal('MediaRecorder', undefined);
    vi.stubGlobal('VideoEncoder', { isConfigSupported: vi.fn() });
    vi.stubGlobal('VideoFrame', class {});
    loadFrame(true);
    const panel = render(<FigureExportPanel />);
    fireEvent.click(panel.getByText('3D models and video'));
    fireEvent.click(panel.getByTestId('export-mp4-rotate'));
    const rotate = useStore.getState().exportRequest;
    expect(rotate).toMatchObject({
      type: 'video', frameAccurate: true, orbit: true, durationSeconds: 5,
      resolution: { width: 1920, height: 1080 },
    });
    act(() => rotate.onRecordProgress?.(0.5));
    const progress = () => panel.getByRole('progressbar', { name: 'Video export progress' }) as HTMLProgressElement;
    expect(progress().value).toBe(0.5);
    fireEvent.click(panel.getByRole('button', { name: 'Cancel' }));
    expect(rotate.signal?.aborted).toBe(true);
    expect(panel.getByRole('status').textContent).toBe('Ready');
    expect(panel.queryByRole('progressbar')).toBeNull();
    const fly = panel.getByTestId('export-mp4-auto-flythrough') as HTMLButtonElement;
    expect(fly.disabled).toBe(true);
    act(() => useStore.getState().clearExportRequest());
    fireEvent.click(fly);
    const next = useStore.getState().exportRequest;
    expect(next).toMatchObject({ type: 'video', frameAccurate: true, orbit: false, durationSeconds: 5 });
    expect(next.flythrough?.keyframes.length).toBeGreaterThan(1);
    act(() => {
      next.onRecordProgress?.(0.25);
      rotate.onRecordProgress?.(1);
      rotate.onComplete?.(true, new Blob(['late']), 'stale.mp4');
    });
    expect(progress().value).toBe(0.25);
    act(() => next.onComplete?.(false, undefined, undefined, { code: 'aborted', message: 'Cancelled' }));
    expect(panel.getByRole('status').textContent).toBe('Ready');
    expect(panel.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('reports the container delivered by the browser recorder', () => {
    vi.stubGlobal('MediaRecorder', class {});
    loadFrame(true);
    const panel = render(<FigureExportPanel />);
    fireEvent.click(panel.getByText('3D models and video'));
    fireEvent.click(panel.getByTestId('export-mp4-rotate'));
    const request = useStore.getState().exportRequest;
    vi.useFakeTimers();
    try {
      act(() => {
        request.onComplete?.(true, new Blob(['video'], { type: 'video/webm' }), 'rotation.webm');
        useStore.getState().clearExportRequest();
      });
      expect(panel.getByRole('status').textContent).toContain('Downloading WebM');
      expect(panel.queryByRole('progressbar')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('provides exact custom pixel sizes and rejects invalid dimensions', () => {
    loadFrame(true);
    const panel = render(<FigureExportPanel />);
    fireEvent.click(panel.getByText('Transparent PNG · custom size'));
    const w = panel.getByLabelText('Transparent PNG width');
    const h = panel.getByLabelText('Transparent PNG height');
    const button = panel.getByTestId('export-transparent-png') as HTMLButtonElement;
    fireEvent.change(w, { target: { value: '2800' } });
    fireEvent.change(h, { target: { value: '1116' } });
    expect(button.disabled).toBe(false);
    expect(button.textContent).toContain('2800 × 1116');
    fireEvent.change(w, { target: { value: '4097' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(w, { target: { value: '2800.5' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(w, { target: { value: '2800' } });
    expect(button.disabled).toBe(false);
  });

  it('shows a formula only for completely mapped element types', () => {
    loadFrame(true);
    const { container } = render(<FigureExportPanel showCloseButton={false} />);
    expect(container.textContent).toContain('CH / 2 atoms / frame 1');
  });

  it('uses the file label instead of inventing a formula for opaque types', () => {
    loadFrame(false);
    const { container } = render(<FigureExportPanel showCloseButton={false} />);
    expect(container.textContent).toContain('opaque.dump / 2 atoms / frame 1');
    expect(container.textContent).not.toContain('CH / 2 atoms');
  });
});
