/** Exercise both checkouts on the same gallery files. No running service needed. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  python: { type: 'string', default: 'python' },
  rhizo: { type: 'string', default: '../lupine-rhizo' },
} });
const root = fileURLToPath(new URL('..', import.meta.url));
const rhizo = resolve(root, values.rhizo);
const env = {
  ...process.env, LUPI_ROOT: root, OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1',
  MKL_NUM_THREADS: '1', PYTHONPATH: resolve(rhizo, 'python'),
};

function run(cmd, args, cwd = root) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// A missing scientific dependency must fail this check, even if an
// individual test normally skips on viewer-only developer machines.
const python = spawnSync(values.python, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' });
if (python.error) throw python.error;
if (python.status !== 0 || !python.stdout.trim()) throw new Error('Could not locate Python');
env.RHIZO_PYTHON = python.stdout.trim();
run(env.RHIZO_PYTHON, ['-c', 'import pyscf, pytest, lupine_distill.fields']);
run(process.execPath, ['--import', 'tsx', 'tools/public-fields.mts', '--check']);
const vitest = resolve(root, 'node_modules/vitest/vitest.mjs');
for (const pkg of ['packages/core', 'packages/ui', 'apps/mcp-worker']) {
  run(process.execPath, [vitest, 'run', 'subatomic'], resolve(root, pkg));
}
run(values.python, ['-m', 'pytest', '-q', '-s', ...['fields', 'field_server', 'field_basis']
  .map(name => resolve(rhizo, 'python/tests/test_' + name + '.py'))]);
// The production child starts with a clean environment. Install the same
// Rhizo checkout in this interpreter as described in docs/subatomic.md.
const backend = resolve(root, 'apps/render-backend');
run(env.RHIZO_PYTHON, ['-B', '-m', 'unittest', 'test_field_job'], backend);
run(process.execPath, ['--test', 'src/fields.test.mjs'], backend);
