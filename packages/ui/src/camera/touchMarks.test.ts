import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTouchMarks } from './touchMarks';

function setup(still = false) {
  const host = document.createElement('div');
  const rect = vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 300, 400));
  const marks = createTouchMarks(host, { still: () => still });
  const positions = () => Array.from(host.querySelectorAll('circle'),
    ring => [Number(ring.getAttribute('cx')), Number(ring.getAttribute('cy'))]);
  return { host, rect, marks, positions };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('uses one layout read for both fingers and paints only their latest positions', () => {
  const { marks, rect, positions } = setup();
  marks.down(1, 10, 20);
  marks.down(2, 110, 120);
  rect.mockClear();
  marks.move(1, 21, 32);
  marks.move(2, 140, 160);
  marks.move(1, 35, 45);
  expect(rect).not.toHaveBeenCalled();
  expect(positions()).toEqual([[0, 0], [100, 100]]);
  vi.advanceTimersToNextFrame();
  expect(rect).toHaveBeenCalledTimes(1);
  expect(positions()).toEqual([[25, 25], [130, 140]]);
  expect(vi.getTimerCount()).toBe(0);
  marks.dispose();
});

it('fades at the pending position on release and keeps the other finger live', () => {
  const { marks, positions, host } = setup();
  marks.down(1, 10, 20);
  marks.down(2, 110, 120);
  marks.move(1, 20, 40);
  marks.move(2, 120, 130);
  marks.up(1);
  expect(positions()[0]).toEqual([10, 20]);
  expect(host.querySelector('circle')!.style.opacity).toBe('0');
  marks.move(2, 150, 180);
  vi.advanceTimersToNextFrame();
  expect(positions()).toEqual([[10, 20], [140, 160]]);
  vi.runAllTimers();
  expect(positions()).toEqual([[140, 160]]);
  marks.dispose();
});

it('cancels pending paints on clear and disposal, including in Still mode', () => {
  const { marks, positions, rect, host } = setup(true);
  marks.down(1, 10, 20);
  marks.move(1, 20, 40);
  marks.clear();
  expect(vi.getTimerCount()).toBe(0);
  expect(positions()).toEqual([]);
  marks.down(1, 10, 20);
  marks.move(1, 20, 40);
  marks.up(1);
  expect(positions()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  marks.down(2, 15, 20);
  marks.move(2, 30, 40);
  rect.mockClear();
  marks.dispose();
  vi.runAllTimers();
  expect(rect).not.toHaveBeenCalled();
  expect(host.querySelector('svg')).toBeNull();
});
