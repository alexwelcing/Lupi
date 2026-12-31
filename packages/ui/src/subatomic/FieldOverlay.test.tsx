import { cleanup, render } from '@testing-library/react';
import ReactThreeTestRenderer from '@react-three/test-renderer/webgpu';
import { setRenderOverride, useStore, useThree } from '@react-three/fiber/webgpu';
import { afterEach, expect, it, vi } from 'vitest';
import { createNeutralGrid, particleTotals } from '@atlas/core/subatomic';
import { beginCaptureRender, driveLupiFrameDemand, lupiFrameStats, stopLupiFrameDemand } from '@atlas/scene';
import { parseXyzText } from '@atlas/parsers';
import { FieldControls } from './FieldControls';
import { FieldOverlay, type FieldOverlayStatus } from './FieldOverlay';
import type { VolumeRequest } from './volume';

const water = parseXyzText('3\nWater\nO 0 0 0\nH 0 .96 0\nH .93 -.24 0').frames[0];
afterEach(() => {
  cleanup();
  stopLupiFrameDemand();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('annotates the property, model, resolution, plane and omissions', () => {
  const status: FieldOverlayStatus = {
    nucleus: { symbol: 'O', protons: 8, neutrons: 8, massNumber: 16, isotopeSource: 'abundant' },
    kind: 'grid', site: 'O 1', count: 3, step: 1.2, sigma: 1.1, charged: true, periodic: true,
  };
  const change = vi.fn(), close = vi.fn();
  const view = render(<FieldControls change={change} close={close} layer="density" status={status} />);
  expect(view.container.textContent).toContain('O-16 example · 8 protons · 8 neutrons');
  const text = () => view.container.textContent;
  for (const part of ['Electron density', 'e/Å³', 'O 1', 'Neutral free atoms', '1.2 Å', '1.1 Å', 'net charge', 'No periodic copies']) {
    expect(text()).toContain(part);
  }
  const button = view.getByRole('button', { name: 'Potential' });
  const notes = view.container.querySelector('details')!;
  notes.open = false;
  button.focus();
  button.click();
  expect(change).toHaveBeenCalledExactlyOnceWith('potential');
  const dismiss = vi.fn();
  view.rerender(<FieldControls change={change} close={dismiss} layer="potential" status={{ ...status, kind: 'direct', step: .06 }} />);
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(view.container.querySelector('details')).toBe(notes);
  expect(notes.open).toBe(false);
  view.getByRole('button', { name: 'Close fields' }).click();
  expect(dismiss).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  for (const part of ['Electrostatic potential', 'V', '240+', 'Direct samples', '0.06 Å']) expect(text()).toContain(part);
  expect(text()).not.toContain('σ');
});

it('uses one worker across layer and selection changes, suspends on displacement and draws on CPU navigation', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const terminate = vi.fn(), build = vi.fn();
  let reply!: () => void;
  vi.stubGlobal('Worker', class {
    terminate = terminate;
    onmessage!: (reply: MessageEvent) => void;
    postMessage(message: VolumeRequest) {
      if (message.kind === 'section') {
        const { id, plane } = message;
        reply = () => {
          const size = plane.width * plane.height;
          const section = { ...plane, density: new Float32Array(size), potential: new Float32Array(size) };
          this.onmessage(new MessageEvent('message', { data: { kind: 'section', id, section } }));
        };
      }
      if (message.kind !== 'build') return;
      build();
      const grid = createNeutralGrid(message.frame.positions, Uint8Array.from(message.frame.types));
      const info = { grid, middle: 0, totals: particleTotals(water) };
      this.onmessage(new MessageEvent('message', { data: { kind: 'volume', info } }));
    }
  });
  let canvas!: HTMLCanvasElement;
  let store!: ReturnType<typeof useStore>;
  function Probe() {
    store = useStore();
    canvas = useThree(s => s.renderer.domElement) as HTMLCanvasElement;
    return null;
  }
  const onStatus = vi.fn();
  let paused = false;
  const view = (selected?: number) => <>
    <Probe />
    <FieldOverlay frame={water} layer={selected ? 'potential' : 'density'} selected={selected}
      onStatus={onStatus} suspended={() => paused} />
  </>;
  const root = await ReactThreeTestRenderer.create(view(), { width: 600, height: 400 });
  const tick = async () => {
    await ReactThreeTestRenderer.act(async () => { await root.advanceFrames(1, 1/60); });
    driveLupiFrameDemand();
  };
  try {
    await tick();
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'grid', site: 'O 1' }));
    const mesh = root.scene.instance.getObjectByName('lupi-field-overlay')!;
    expect(mesh.visible).toBe(true);
    const restore = beginCaptureRender();
    expect(mesh.visible).toBe(false);
    restore();
    expect(mesh.visible).toBe(true);
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.resetTransform = vi.fn();
    const draw = vi.spyOn(ctx, 'drawImage');
    const navigate = () => canvas.dispatchEvent(new CustomEvent('lupi:motion-overlay', { detail: { ctx } }));
    navigate();
    expect(draw).toHaveBeenCalledOnce();
    // Let the initial grid settle before completing the deferred section.
    vi.advanceTimersByTime(160);
    await tick();
    expect(lupiFrameStats().awake).toBe(false);
    const firstReply = reply;
    firstReply();
    await vi.advanceTimersByTimeAsync(0);
    expect(lupiFrameStats().awake).toBe(true);
    // The reply landed before the navigation preview was released.
    setRenderOverride(store, Object.assign(() => {}, { lupiNavigation: true }));
    await tick();
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'grid', site: 'O 1' }));
    expect(lupiFrameStats().awake).toBe(false);
    // The regular TSL pipeline is itself a render override.
    setRenderOverride(store, () => {});
    await tick();
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'direct', site: 'O 1' }));
    expect(lupiFrameStats().awake).toBe(false);
    setRenderOverride(store, null);
    await root.update(view(2));
    await tick();
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ site: 'H 3' }));
    expect(build).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(160);
    expect(reply).not.toBe(firstReply);
    paused = true;
    await tick();
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'paused' });
    // A reply to the now-suspended request must not wake the scene.
    reply();
    await vi.advanceTimersByTimeAsync(0);
    expect(lupiFrameStats().awake).toBe(false);
    expect(mesh.visible).toBe(false);
    navigate();
    expect(draw).toHaveBeenCalledOnce();
    paused = false;
    await tick();
    expect(mesh.visible).toBe(true);
    await root.update(<FieldOverlay frame={{ ...water, distanceSemantics: undefined }} layer="density" onStatus={onStatus} />);
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'error' }));
    expect(build).toHaveBeenCalledOnce();
  } finally {
    await root.unmount();
  }
  expect(terminate).toHaveBeenCalledOnce();
});
