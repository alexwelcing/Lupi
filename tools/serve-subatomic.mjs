/** Optional developer launcher. Lupi's normal dev/build never imports Rhizo. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const { values } = parseArgs({ options: {
  python: { type: 'string', default: 'python' },
  host: { type: 'string', default: '127.0.0.1' },
  port: { type: 'string', default: '3000' },
} });
const base = new URL('../apps/web/', import.meta.url);
const web = await createServer({
  root: fileURLToPath(base),
  server: { host: values.host, port: Number(values.port), strictPort: true },
});
const service = spawn(values.python, ['-m', 'lupine_distill.field_server', '--port', '7432'], {
  stdio: 'inherit',
});
let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  service.kill();
  await web.close();
}
service.on('error', error => { console.error(error.message); void stop(1); });
service.on('exit', code => void stop(code ?? 1));
process.once('SIGTERM', () => void stop(0));
process.once('SIGINT', () => void stop(0));
try {
  await web.listen();
  web.printUrls();
} catch (error) {
  console.error(error);
  await stop(1);
}
