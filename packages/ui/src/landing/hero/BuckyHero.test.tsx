import { act, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { LandingIntentContext } from '../landingIntent';
import { openLocalMolecule } from '../MoleculeFinder';
import { setBaton } from '../../relay/baton';
import { setComfort } from '../../motion/comfort';
import { BuckyHero } from './BuckyHero';
import { preview } from './preview';

vi.mock('../MoleculeFinder', () => ({ openLocalMolecule: vi.fn(async () => {}) }));
vi.mock('../../relay/baton', () => ({ setBaton: vi.fn() }));

afterEach(() => {
  setComfort('standard');
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function staticHero() {
  const container = document.body.appendChild(document.createElement('div'));
  container.innerHTML = renderToString(<BuckyHero />);
  const figure = container.querySelector('figure')!;
  const request = vi.fn<Parameters<typeof preview>[1]>();
  const dispose = preview(figure, request);
  const host = figure.querySelector<HTMLElement>('.bucky-hero__stage')!;
  const drawing = host.querySelector('svg')!;
  function hydrate() {
    const errors = vi.spyOn(console, 'error');
    const onRecoverableError = vi.fn();
    const mounted = render(<BuckyHero />, { container, hydrate: true, onRecoverableError });
    dispose(); // The preview no longer owns the drawing.
    expect(errors).not.toHaveBeenCalled();
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector('.bucky-stage')).toBe(drawing);
    return mounted;
  }
  return { figure, host, request, dispose, hydrate };
}

it('releases a preview that never hydrates and allows a fresh activation', () => {
  const { figure, host, request, dispose } = staticHero();
  const open = figure.querySelector<HTMLButtonElement>('.bucky-hero__open')!;
  open.click();
  dispose();
  expect(host.childElementCount).toBe(0);
  const next = vi.fn();
  const release = preview(figure, next);
  dispose();
  open.click();
  expect(request).toHaveBeenCalledTimes(1);
  expect(next).toHaveBeenCalledTimes(1);
  release();
  figure.parentElement!.remove();
});

it('adopts a spinning preview and transfers the live pose and velocity once on replay', async () => {
  vi.useFakeTimers();
  const { figure, host, request, hydrate } = staticHero();
  const toss = figure.querySelector<HTMLButtonElement>('.bucky-hero__toss')!;
  const open = figure.querySelector<HTMLButtonElement>('.bucky-hero__open')!;
  toss.click();
  fireEvent.keyDown(host, { key: 'Enter' });
  expect(request).toHaveBeenCalledTimes(1);
  const [stage] = request.mock.calls[0];
  const bodyOmegaY = stage.getBodyOmegaY();
  expect(bodyOmegaY).not.toBe(0);
  const viewDir = stage.viewDir();
  const mounted = hydrate();
  await act(async () => { open.click(); });
  expect(setBaton).toHaveBeenCalledWith(expect.objectContaining({ bodyOmegaY, viewDir }));
  expect(openLocalMolecule).toHaveBeenCalledTimes(1);
  mounted.unmount();
  open.click();
  fireEvent.keyDown(host, { key: 'Enter' });
  expect(request).toHaveBeenCalledTimes(1);
  expect(openLocalMolecule).toHaveBeenCalledTimes(1);
});

it('keeps the active face, live announcement and expiry through hydration', () => {
  vi.useFakeTimers();
  setComfort('still');
  const { figure, host, request, hydrate } = staticHero();
  fireEvent.keyDown(host, { key: 'ArrowRight' });
  const face = host.dataset.face;
  expect(face).toMatch(/Pentagon|Hexagon/);
  expect(request).not.toHaveBeenCalled();
  host.click();
  expect(request).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2000);
  hydrate();
  expect(figure.querySelector('[role=status]')?.textContent).toContain(face);
  expect(host.dataset.face).toBe(face);
  vi.advanceTimersByTime(1600);
  expect(host.dataset.face).toBeUndefined();
});

it('keeps a drag in progress and ignores its follow-up pointer click', () => {
  const { host, request, hydrate } = staticHero();
  fireEvent.pointerDown(host, { pointerId: 2, pointerType: 'touch', clientX: 50 });
  fireEvent.pointerMove(host, { pointerId: 2, pointerType: 'touch', clientX: 140 });
  hydrate();
  expect(host.dataset.buckyState).toBe('drag');
  fireEvent.pointerUp(host, { pointerId: 2, pointerType: 'touch', clientX: 140 });
  fireEvent.click(host, { detail: 1 });
  expect(host.dataset.buckyState).not.toBe('drag');
  expect(request).not.toHaveBeenCalled();
  expect(openLocalMolecule).not.toHaveBeenCalled();
});

it('keeps hovering and turning in ink until the visitor opens the molecule', async () => {
  vi.useFakeTimers();
  const prefetchViewer = vi.fn();
  render(<LandingIntentContext.Provider value={{ prefetchViewer }}><BuckyHero /></LandingIntentContext.Provider>);
  const hero = screen.getByRole('button', { name: /Buckyball, C60/ });
  fireEvent.pointerOver(hero, { pointerType: 'mouse' });
  act(() => { vi.advanceTimersByTime(500); });
  fireEvent.pointerDown(hero, { pointerId: 1, pointerType: 'touch', clientX: 70 });
  fireEvent.pointerMove(hero, { pointerId: 1, pointerType: 'touch', clientX: 170 });
  expect(hero.dataset.buckyState).toBe('drag');
  fireEvent.pointerUp(hero, { pointerId: 1, pointerType: 'touch', clientX: 170 });
  expect(prefetchViewer).not.toHaveBeenCalled();
  expect(openLocalMolecule).not.toHaveBeenCalled();

  await act(async () => { fireEvent.keyDown(hero, { key: 'Enter' }); });
  expect(prefetchViewer).toHaveBeenCalledTimes(1);
  expect(openLocalMolecule).toHaveBeenCalledWith('c60_buckyball', expect.objectContaining({ source: 'hero' }));
});
