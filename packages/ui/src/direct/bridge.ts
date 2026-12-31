export function isAllowedMessageOrigin(origin: string): boolean {
  if (!origin || origin === window.location.origin) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

// A direct gallery visit can become a programmatic session at any point.
// The synchronous driver stays unavailable until the real viewer installs
// it. Reading a public viewer handle asks for that module, as does a request
// over the existing message protocol. No renderer or readiness is emulated.
let pending: MessageEvent[] = [];
function receive(event: MessageEvent) {
  if (!isAllowedMessageOrigin(event.origin) || event.data?.type !== 'lupi:mcp:execute') return;
  pending.push(event);
}

export function waitForBridge(activate: () => void) {
  const handles = ['__lupiViewerMcp', '__lupiViewerMcpReady', '__lupiViewerMcpVersion', '__lupiPlay', '__lupiRenderer'];
  const demand = () => { activate(); return undefined; };
  for (const handle of handles) {
    if (!(handle in window)) Object.defineProperty(window, handle, { configurable: true, get: demand });
  }
  function wake(event: MessageEvent) {
    receive(event);
    if (pending.length) activate();
  }
  window.addEventListener('message', wake);
  return (cancel = false) => {
    window.removeEventListener('message', wake);
    if (cancel) {
      window.removeEventListener('message', receive);
      pending = [];
    } else window.addEventListener('message', receive);
    for (const handle of handles) {
      if (Object.getOwnPropertyDescriptor(window, handle)?.get === demand) Reflect.deleteProperty(window, handle);
    }
  };
}

export function attachBridge(onMessage: (event: MessageEvent) => void) {
  window.removeEventListener('message', receive);
  window.addEventListener('message', onMessage);
  const queue = pending;
  pending = [];
  for (const event of queue) onMessage(event);
}
