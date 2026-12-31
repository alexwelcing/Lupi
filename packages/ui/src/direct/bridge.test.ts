import { expect, it, vi } from 'vitest';
import { attachBridge, waitForBridge } from './bridge';

it('requests the real bridge once without claiming readiness or replacing an existing handle', () => {
  const original = { backend: 'custom' };
  Object.defineProperty(window, '__lupiRenderer', { value: original, configurable: true });
  const activate = vi.fn(() => stop());
  const stop = waitForBridge(activate);
  expect(window.__lupiRenderer).toBe(original);
  expect(activate).not.toHaveBeenCalled();
  expect(window.__lupiViewerMcp?.ready).toBeUndefined();
  expect(window.__lupiViewerMcpReady).toBeUndefined();
  expect(activate).toHaveBeenCalledTimes(1);
  expect('__lupiViewerMcp' in window).toBe(false);
  Reflect.deleteProperty(window, '__lupiRenderer');
  const onMessage = vi.fn();
  attachBridge(onMessage);
  window.removeEventListener('message', onMessage);
});

it('delivers allowed requests made during the download exactly once and in order', () => {
  const activate = vi.fn(() => stop());
  const stop = waitForBridge(activate);
  const send = (id: number, origin = location.origin) => window.dispatchEvent(new MessageEvent('message', {
    origin, data: { type: 'lupi:mcp:execute', requestId: String(id) },
  }));
  send(0, 'https://unrelated.example');
  expect(activate).not.toHaveBeenCalled();
  send(1);
  send(2);
  send(3, 'https://unrelated.example');
  expect(activate).toHaveBeenCalledTimes(1);
  const received: string[] = [];
  const onMessage = (event: MessageEvent) => received.push(event.data.requestId);
  attachBridge(onMessage);
  attachBridge(onMessage);
  send(4);
  window.removeEventListener('message', onMessage);
  expect(received).toEqual(['1', '2', '4']);
});
