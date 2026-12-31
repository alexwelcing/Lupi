import { afterEach, expect, it, vi } from 'vitest';
import { fitSphere } from '../camera/fitSphere';
import { inkTileFor, loadInkModel } from '../landing/inkTiles';
import { setComfort } from '../motion/comfortState';
import { SETTINGS_STORAGE_KEY } from '../settingsStorage';
import { beginRelay, isRelayActive, peekBaton, takeBaton } from './baton';
import { markFirstFrame } from './firstFrame';
import { setRelayFovReader } from './stage';

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  takeBaton();
  setRelayFovReader();
  localStorage.removeItem(SETTINGS_STORAGE_KEY);
  setComfort('standard');
  vi.unstubAllGlobals();
});

it('frames a gallery drawing with saved settings before hydration and follows live changes without losing its pose', async () => {
  setComfort('still');
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ persist: true, delta: { fov: 35 } }));
  const model = {
    p: [0, -.293, 0, .757, .293, 0, -.757, .293, 0], k: [0, 1, 1], b: [0, 1, 0, 2],
    kinds: [{ s: 'O', c: '#ff0d0d', r: .3 }, { s: 'H', c: '#ffffff', r: .2 }],
    radius: 1.012, detents: [], opening: { azimuth: 0, elevation: 0 },
  };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => model })));
  await loadInkModel('water');
  const tile = inkTileFor('water')!;
  beginRelay({
    baton: { galleryId: 'water', source: 'tile', ink: true, viewDir: [.6, 0, .8], bodyOmegaY: 0, t: 0 },
    fromRect: null,
  });
  const stage = document.querySelector<HTMLElement>('.lupi-relay__stage')!;
  function checkView(fov: number) {
    const { distance, verticalHalfFovRadians } = fitSphere(tile.fit, fov, window.innerWidth / window.innerHeight);
    const scale = window.innerHeight / (2 * distance * Math.tan(verticalHalfFovRadians));
    expect(parseFloat(stage.style.width)).toBeCloseTo(2 * scale * tile.inkRadius / .88);
    expect(peekBaton()?.viewDir?.[0]).toBeCloseTo(.6);
    expect(peekBaton()?.viewDir?.[2]).toBeCloseTo(.8);
  }
  checkView(35);
  setRelayFovReader(() => 70);
  vi.stubGlobal('innerWidth', 390);
  window.dispatchEvent(new Event('resize'));
  checkView(70);
  markFirstFrame({});
  expect(isRelayActive()).toBe(false);
});
