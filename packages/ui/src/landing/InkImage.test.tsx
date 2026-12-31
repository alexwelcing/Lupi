import { Activity } from 'react';
import { renderToString } from 'react-dom/server';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InkImage } from './InkImage';
import { attachInkImages } from './inkImages';
import { inkModelFor, loadInkModel } from './inkTiles';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const model = {
  p: [0, 0, 0, .96, 0, 0, -.24, .93, 0], k: [0, 1, 1], b: [0, 1, 0, 2],
  kinds: [{ s: 'O', c: '#ff0d0d', r: .3 }, { s: 'H', c: '#ffffff', r: .2 }],
  radius: 1.2, detents: [], opening: { azimuth: 0, elevation: 0 },
};

function mockDrawings() {
  const fetch = vi.fn(async (path: string) => ({
    ok: true, json: async () => path.includes('caffeine-') ? { ...model, b: [0, 3] } : model,
  }));
  const create = vi.fn(() => 'blob:water');
  const revoke = vi.fn();
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create;
    static revokeObjectURL = revoke;
  });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private enter: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.enter([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    unobserve() {}
  });
  return { fetch, create, revoke };
}

it('shares drawings until the last visible tile leaves, and never caches broken bond indices', async () => {
  const { fetch, create, revoke } = mockDrawings();
  const tiles = (hidden: boolean, second: boolean) => (
    <Activity mode={hidden ? 'hidden' : 'visible'}>
      <InkImage id="water" size={180} />
      {second && <InkImage id="water" size={48} />}
    </Activity>
  );
  const { container, rerender } = render(tiles(false, true));
  await waitFor(() => expect(container.querySelectorAll('img[src="blob:water"]')).toHaveLength(2));
  expect(create).toHaveBeenCalledTimes(1);
  rerender(tiles(false, false));
  expect(revoke).not.toHaveBeenCalled();
  rerender(tiles(true, false));
  expect(revoke).toHaveBeenCalledWith('blob:water');
  expect(container.querySelector('img')!.hasAttribute('src')).toBe(false);
  rerender(tiles(false, false));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  expect(fetch).toHaveBeenCalledTimes(1);

  rerender(<InkImage id="caffeine" size={48} />);
  await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe('/og/m/caffeine-ink.svg'));
  expect(inkModelFor('caffeine')).toBeNull();
});

it('adopts the static image and shares its model with the relay without reloading', async () => {
  const { fetch, create, revoke } = mockDrawings();
  const tile = <InkImage id="ethanol" size={48} />;
  const root = document.body.appendChild(document.createElement('div'));
  root.innerHTML = renderToString(tile);
  const image = root.querySelector('img')!;
  expect(image.hasAttribute('src')).toBe(false);
  const detach = attachInkImages(root);
  expect(await loadInkModel('ethanol')).toBe(model);
  await waitFor(() => expect(image.getAttribute('src')).toBe('blob:water'));
  const error = vi.spyOn(console, 'error');
  const { unmount } = render(tile, { container: root, hydrate: true });
  detach();
  detach();
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
  expect(root.querySelector('img')).toBe(image);
  expect(image.getAttribute('src')).toBe('blob:water');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledTimes(1);
  expect(revoke).not.toHaveBeenCalled();
  unmount();
  expect(revoke).toHaveBeenCalledTimes(1);
});

it('ignores late model completion after static tiles leave the page', async () => {
  const { fetch, create } = mockDrawings();
  const root = document.createElement('div');
  root.innerHTML = renderToString(<InkImage id="glucose" size={48} eager />);
  const detach = attachInkImages(root);
  expect(fetch).toHaveBeenCalledTimes(1);
  detach();
  await loadInkModel('glucose');
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(root.querySelector('img')!.hasAttribute('src')).toBe(false);
  expect(create).not.toHaveBeenCalled();
});

it('uses native lazy SVGs without an observer, including through hydration', () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const tile = <InkImage id="aspirin" size={48} />;
  const root = document.body.appendChild(document.createElement('div'));
  root.innerHTML = renderToString(tile);
  const detach = attachInkImages(root);
  const image = root.querySelector('img')!;
  expect(image.getAttribute('loading')).toBe('lazy');
  expect(image.getAttribute('src')).toBe('/og/m/aspirin-ink.svg');
  render(tile, { container: root, hydrate: true });
  detach();
  expect(image.getAttribute('src')).toBe('/og/m/aspirin-ink.svg');
  expect(fetch).not.toHaveBeenCalled();
});
