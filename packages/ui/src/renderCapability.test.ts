import { describe, it, expect, afterEach, vi } from 'vitest';
import { detectRenderCapability, fallbackCopyFor } from './renderCapability';

/**
 * Capability detection guards the cold-mobile blank-screen path. These tests
 * pin the two outcomes that matter: a device that CAN make a WebGL2 context
 * (or exposes WebGPU) is renderable, and one that CANNOT falls back with
 * capability-accurate copy.
 */

const realGetContext = HTMLCanvasElement.prototype.getContext;

function stubGetContext(impl: (id: string) => unknown) {
  // jsdom returns null for webgl by default; override per-test.
  HTMLCanvasElement.prototype.getContext = vi.fn(impl as any) as any;
}

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
  vi.restoreAllMocks();
});

describe('detectRenderCapability', () => {
  it('checks WebGL2 with a one-pixel buffer and releases it immediately', () => {
    const loseContext = vi.fn();
    const fakeGl = {
      getExtension: () => ({ loseContext }),
    };
    stubGetContext(function (this: HTMLCanvasElement, id) {
      expect([this.width, this.height]).toEqual([1, 1]);
      return id === 'webgl2' ? fakeGl : null;
    });

    const cap = detectRenderCapability();
    expect(cap.canRender).toBe(true);
    expect(cap.canRenderWebGL).toBe(true);
    expect(cap.reason).toBe('none');
    expect(loseContext).toHaveBeenCalledOnce();
  });

  it('does not count WebGL1 alone: the WebGPURenderer fallback needs WebGL2', () => {
    const fakeGl = { getExtension: () => null };
    stubGetContext((id) => (id === 'webgl' ? fakeGl : null));

    const cap = detectRenderCapability();
    expect(cap.canRenderWebGL).toBe(false);
    expect(cap.canRender).toBe(false);
  });

  it('blocks rendering with reason "no-webgl" when no GL context can be made', () => {
    stubGetContext(() => null);

    const cap = detectRenderCapability();
    expect(cap.canRender).toBe(false);
    expect(cap.reason).toBe('no-webgl');
  });

  it('treats a getContext throw as non-renderable (locked-down browsers)', () => {
    stubGetContext(() => {
      throw new Error('blocked');
    });

    const cap = detectRenderCapability();
    expect(cap.canRenderWebGL).toBe(false);
  });
});

describe('fallbackCopyFor', () => {
  it('always returns a title and body and a recovery action', () => {
    const copy = fallbackCopyFor({
      canRender: false,
      canRenderWebGL: false,
      hasWebGPU: false,
      reason: 'no-webgl',
      browser: 'other',
    });
    expect(copy.title.length).toBeGreaterThan(0);
    expect(copy.body.length).toBeGreaterThan(0);
    expect(copy.actionHref).toBeTruthy();
  });

  it('tailors the hint for iOS Safari', () => {
    const copy = fallbackCopyFor({
      canRender: false,
      canRenderWebGL: false,
      hasWebGPU: false,
      reason: 'no-webgl',
      browser: 'ios-safari',
    });
    expect(copy.body.toLowerCase()).toContain('ios');
  });

  it('tailors the hint for Android Firefox', () => {
    const copy = fallbackCopyFor({
      canRender: false,
      canRenderWebGL: false,
      hasWebGPU: false,
      reason: 'no-webgl',
      browser: 'android-firefox',
    });
    expect(copy.body.toLowerCase()).toContain('firefox');
  });
});
