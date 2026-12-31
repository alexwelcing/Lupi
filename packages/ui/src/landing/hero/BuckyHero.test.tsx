import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LandingIntentContext } from '../landingIntent';
import { openLocalMolecule } from '../MoleculeFinder';
import { BuckyHero } from './BuckyHero';

vi.mock('../MoleculeFinder', () => ({ openLocalMolecule: vi.fn(async () => {}) }));
vi.mock('../../relay/baton', () => ({ setBaton: vi.fn() }));

afterEach(() => { vi.useRealTimers(); });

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
