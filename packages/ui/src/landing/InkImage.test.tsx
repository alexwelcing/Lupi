import { Activity } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InkImage } from './InkImage';
import { inkModelFor } from './inkTiles';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shares drawings until the last visible tile leaves, and never caches broken bond indices', async () => {
  const model = {
    p: [0, 0, 0, .96, 0, 0, -.24, .93, 0], k: [0, 1, 1], b: [0, 1, 0, 2],
    kinds: [{ s: 'O', c: '#ff0d0d', r: .3 }, { s: 'H', c: '#ffffff', r: .2 }],
    radius: 1.2, detents: [], opening: { azimuth: 0, elevation: 0 },
  };
  const fetch = vi.fn(async (path: string) => ({
    ok: true, json: async () => path.includes('water-') ? model : { ...model, b: [0, 3] },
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
