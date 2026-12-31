import { describe, expect, it, vi } from 'vitest';
import type { LupiIntent, PointerKind } from '@atlas/scene';
import { attachGestureArbiter, createGestureMachine, type GestureSink } from './gestureArbiter';
import { GESTURE } from './gestureTokens';

function makeMachine({ moving = false }: { moving?: boolean } = {}) {
  const intents: LupiIntent[] = [];
  const calls: string[] = [];
  const state = { moving };
  const sink: GestureSink = {
    emit: (intent) => intents.push(intent),
    verb: () => 'orbit',
    canManipulate: () => true,
    isMoving: () => state.moving,
    isIdle: () => !state.moving,
    catchMotion: () => {
      calls.push('catch');
      state.moving = false;
    },
    beginGesture: () => calls.push('begin'),
    endGesture: () => calls.push('end'),
    startDrag: () => calls.push('drag'),
    orbitBy: () => calls.push('orbit'),
    panBy: () => calls.push('pan'),
    zoomBy: () => calls.push('zoom'),
    dollyBy: () => calls.push('dolly'),
    endDrag: () => calls.push('release'),
  };
  return { machine: createGestureMachine(GESTURE, sink), intents, calls };
}

/** Press, move `px` to the right in one step, lift. */
function press(machine: ReturnType<typeof makeMachine>['machine'], pointerType: PointerKind, px: number, t = 0) {
  const at = (x: number, dt: number) => ({ id: 1, pointerType, x, y: 100, t: t + dt, button: 0, shiftKey: false });
  machine.down(at(100, 0));
  machine.move(at(100 + px, 16));
  return machine.up(at(100 + px, 32));
}

const taps = (intents: LupiIntent[]) => intents.filter((i) => i.type === 'canvas.tap').length;

describe('gesture adapter', () => {
  function setup(hover?: boolean) {
    const element = document.createElement('div');
    const canvas = element.appendChild(document.createElement('canvas'));
    const { machine, intents, calls } = makeMachine();
    const onZoom = vi.fn();
    const arbiter = attachGestureArbiter({ element, canvas, machine, hover, onZoom });
    function mouse(type: string, clientX: number, buttons = 0) {
      canvas.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerId: 1, pointerType: 'mouse', clientX, clientY: 10, buttons,
      }));
    }
    return { arbiter, mouse, intents, calls, canvas, machine, onZoom };
  }

  it('suppresses duplicate Safari pinch zoom only while touch or pen contacts are active', () => {
    const { arbiter, canvas, machine, onZoom } = setup();
    function pointer(type: string, pointerId: number) {
      canvas.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerId, pointerType: pointerId === 1 ? 'pen' : 'touch',
      }));
    }
    function pinch(scale: number) {
      canvas.dispatchEvent(Object.assign(new Event('gesturechange', { bubbles: true }), {
        scale, clientX: 110, clientY: 120,
      }));
    }
    try {
      pointer('pointerdown', 1);
      pointer('pointerdown', 2);
      pointer('pointerup', 1);
      pinch(2);
      expect(onZoom).not.toHaveBeenCalled();
      pointer('pointercancel', 2);
      pointer('pointerdown', 3);
      pointer('lostpointercapture', 3);
      pointer('pointerdown', 4);
      window.dispatchEvent(new Event('blur'));
      // A later trackpad gesture should never visit historical touch IDs.
      const tracked = vi.spyOn(machine, 'isTracking');
      pinch(4);
      expect(tracked).not.toHaveBeenCalled();
      expect(onZoom).toHaveBeenCalledWith(0.5, 110, 120);
    } finally {
      arbiter.dispose();
    }
  });

  it('skips hover work on the direct surface while preserving drag and tap', () => {
    const { arbiter, mouse, intents, calls } = setup(false);
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    try {
      mouse('pointermove', 10);
      mouse('pointermove', 20);
      mouse('pointerleave', 30);
      expect(raf).not.toHaveBeenCalled();
      expect(intents).toEqual([]);
      mouse('pointerdown', 20, 1);
      mouse('pointermove', 40, 1);
      mouse('pointerup', 40);
      expect(calls).toEqual(['begin', 'drag', 'orbit', 'release', 'end']);
      mouse('pointerdown', 40, 1);
      mouse('pointerup', 40);
      expect(taps(intents)).toBe(1);
    } finally {
      arbiter.dispose();
      raf.mockRestore();
    }
  });

  it('coalesces hover by default and cancels pending hover on disposal', () => {
    vi.useFakeTimers();
    const { arbiter, mouse, intents } = setup();
    try {
      mouse('pointermove', 10);
      mouse('pointermove', 20);
      vi.advanceTimersToNextFrame();
      mouse('pointerleave', 30);
      mouse('pointermove', 40);
      arbiter.dispose();
      mouse('pointermove', 50);
      vi.advanceTimersToNextFrame();
      mouse('pointerdown', 50, 1);
      expect(intents).toEqual([
        { type: 'canvas.hover', clientX: 20, clientY: 10 },
        { type: 'canvas.hoverEnd' },
      ]);
    } finally {
      arbiter.dispose();
      vi.useRealTimers();
    }
  });
});

describe('gesture machine', () => {
  it('releases the two-finger drag when a third finger interrupts it', () => {
    const { machine, calls } = makeMachine();
    for (let id = 1; id <= 3; id++) {
      machine.down({ id, pointerType: 'touch', x: 100 * id, y: 200, t: id, button: 0, shiftKey: false });
    }
    expect(calls).toContain('release');
    machine.cancelAll();
    expect(calls.filter(c => c === 'release')).toHaveLength(calls.filter(c => c === 'drag').length);
  });

  it('tells taps from drags by the slop (touch 8 px, mouse 3 px)', () => {
    const cases: Array<[PointerKind, number, boolean]> = [
      ['touch', 7, true],
      ['touch', 9, false],
      ['mouse', 2, true],
      ['mouse', 4, false],
    ];
    for (const [kind, px, isTap] of cases) {
      const { machine, intents, calls } = makeMachine();
      const result = press(machine, kind, px);
      expect(taps(intents), `${kind} ${px}px`).toBe(isTap ? 1 : 0);
      expect(result).toBe(isTap ? 'tap' : 'swallow');
      expect(calls.includes('drag')).toBe(!isTap);
    }
  });

  it('catches motion on press and swallows that press’s tap', () => {
    const { machine, intents, calls } = makeMachine({ moving: true });
    const result = press(machine, 'touch', 0);
    expect(calls[0]).toBe('catch');
    expect(result).toBe('swallow');
    expect(taps(intents)).toBe(0);
    // The next press is an ordinary tap again.
    expect(press(machine, 'touch', 0, 1000)).toBe('tap');
    expect(taps(intents)).toBe(1);
  });
});
