/** Private compute lane. A request runs in a disposable process. The browser
 * can return its sealed state to any instance without a shared structure store.
 * No request, state, job output or native diagnostics enter application logs. */
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const MAX_BODY = 2_100_000;
const MAX_STATE = 1_505_540;
const MAX_REPLY = 4 + 65_536 + 2_720_000;
const TTL = 30 * 60_000;
const STATUS = { 2: 400, 3: 413, 4: 422, 5: 410 };
const TYPE = 'application/octet-stream';
const JSON_TYPE = 'application/json';

function frame(body) {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(body.length);
  return Buffer.concat([length, body]);
}

// Random 96-bit nonce, 128-bit authentication tag and a purpose-specific
// key. Bind the expiry and the current calculation ID as associated data.
function seal(key, id, state, now) {
  const nonce = randomBytes(12);
  const expires = Buffer.alloc(8);
  expires.writeDoubleLE(now + TTL);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.concat([expires, Buffer.from(id)]));
  const body = Buffer.concat([cipher.update(state), cipher.final()]);
  return Buffer.concat([nonce, expires, cipher.getAuthTag(), body]);
}

function open(key, id, text, now) {
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)
    || typeof text !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(text)) throw new Error();
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.length <= 36 || bytes.length > MAX_STATE + 36 || bytes.readDoubleLE(12) <= now) throw new Error();
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.concat([bytes.subarray(12, 20), Buffer.from(id)]));
  cipher.setAuthTag(bytes.subarray(20, 36));
  return Buffer.concat([cipher.update(bytes.subarray(36)), cipher.final()]);
}

function runPython(python, input, signal, timeout) {
  return new Promise((resolve, reject) => {
    const job = spawn(python, ['-B', '-m', 'field_job'], {
      cwd: new URL('../', import.meta.url), stdio: ['pipe', 'pipe', 'ignore'],
      env: { PATH: '/usr/bin:/bin', HOME: '/nonexistent', PYTHONNOUSERSITE: '1' },
    });
    let status = 0;
    const chunks = [];
    let size = 0;
    const stop = () => job.kill('SIGKILL');
    const timer = setTimeout(() => { status = 504; stop(); }, timeout);
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    job.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 4 + MAX_REPLY + MAX_STATE) {
        status = 503;
        stop();
      } else chunks.push(chunk);
    });
    // An invalid job may exit before it consumes all input.
    job.stdin.on('error', () => {});
    job.on('error', () => { status = 503; });
    job.once('close', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      if (code || code === null || status) reject(status || STATUS[code] || 503);
      else resolve(Buffer.concat(chunks));
    });
    job.stdin.end(input);
  });
}

function respond(res, status, data, type = JSON_TYPE) {
  if (res.destroyed) return;
  const body = data ?? Buffer.from('{"error":"Field job unavailable."}');
  res.writeHead(status, {
    'content-type': type, 'content-length': body.length,
    'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

export function fieldHandler(token, python, run = runPython, clock = Date.now) {
  const key = hkdfSync('sha256', token, '', 'lupi.rhizo.continuation.v1', 32);
  let busy = false;
  return async (req, res) => {
    if (req.headers['content-encoding']) return respond(res, 415);
    if (Number(req.headers['content-length']) > MAX_BODY) return respond(res, 413);
    if (busy) return respond(res, 429);
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    busy = true;
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) return respond(res, 413);
        chunks.push(chunk);
      }
      let data;
      try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return respond(res, 400); }
      const probe = data?.schema === 'lupine.probes.v1';
      if (!probe && data?.schema !== 'lupine.fields.v1') return respond(res, 400);
      let state = Buffer.alloc(0);
      if (probe) {
        try { state = open(key, data.calculationId, data.continuation, clock()); }
        catch { return respond(res, 410); }
        delete data.continuation;
      }
      const raw = Buffer.from(JSON.stringify(data));
      if (raw.length > 65_536) return respond(res, 413);
      const output = await run(python, Buffer.concat([frame(raw), state]), controller.signal, probe ? 30_000 : 80_000);
      const sizeA = output.readUInt32LE();
      if (sizeA > MAX_REPLY || sizeA + 4 > output.length) return respond(res, 503);
      if (probe) {
        if (sizeA > 16_384 || sizeA + 4 !== output.length) return respond(res, 503);
        return respond(res, 200, output.subarray(4));
      }
      const stateBytes = output.subarray(4 + sizeA);
      if (!stateBytes.length || stateBytes.length > MAX_STATE) return respond(res, 503);
      const headerSize = output.readUInt32LE(4);
      if (headerSize > 65_536 || 4 + headerSize >= sizeA) return respond(res, 503);
      const header = JSON.parse(output.subarray(8, 8 + headerSize));
      const calculationId = randomBytes(16).toString('hex');
      const continuation = seal(key, calculationId, stateBytes, clock());
      const info = Buffer.from(JSON.stringify({ ...header, calculationId, continuationBytes: continuation.length }));
      if (info.length > 65_536) return respond(res, 503);
      respond(res, 200, Buffer.concat([
        frame(info), output.subarray(8 + headerSize, 4 + sizeA), continuation,
      ]), TYPE);
    } catch (error) {
      respond(res, [400, 410, 413, 422, 504].includes(error) ? error : 503);
    } finally {
      busy = false;
    }
  };
}
