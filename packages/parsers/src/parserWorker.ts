/**
 * Keep this entry point independent of the format decoders. Start the
 * worker script in parallel with the parser module on real import intent.
 * Nothing is read or parsed until the format router sends a message.
 */
let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;

function create() {
  return new Worker(new URL('./workers/parse.worker.ts', import.meta.url), { type: 'module' });
}

function expire() {
  clearTimeout(idle);
  worker?.terminate();
  worker = undefined;
  idle = undefined;
}

export function prepareParserWorker() {
  if (worker || typeof Worker === 'undefined') return;
  try {
    worker = create();
    worker.onerror = expire;
    // File picker cancellation and sidecar-only imports need no worker.
    idle = setTimeout(expire, 30_000);
  } catch {
    // The actual parse will surface creation errors through its promise.
  }
}

export function parserWorker() {
  clearTimeout(idle);
  idle = undefined;
  worker ??= create();
  if (worker.onerror === expire) worker.onerror = null;
  return worker;
}

export function discardParserWorker(failed: Worker) {
  if (worker === failed) expire();
}
