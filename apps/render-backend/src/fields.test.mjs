import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { fieldHandler } from './fields.mjs';
import { createRenderHttpServer, stopRenderServer } from './server.mjs';

const input = { schema: 'lupine.fields.v1', numbers: [1,1], positions: [[0,0,0],[.74,0,0]], charge: 0, multiplicity: 1 };
const token = 'ephemeral-test';
function packet(bytes) {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(bytes.length);
  return Buffer.concat([length, bytes]);
}
async function invoke(handler, body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.headers = {};
  const res = new EventEmitter();
  res.writeHead = status => { res.status = status; };
  res.end = value => { res.payload = value; };
  await handler(req, res);
  return res;
}
function probeFor(reply) {
  const { calculationId, continuationBytes } = JSON.parse(reply.subarray(4,4+reply.readUInt32LE()));
  const continuation = reply.subarray(-continuationBytes).toString('base64url');
  return { schema: 'lupine.probes.v1', calculationId, probes: [[.37,0,0]], continuation };
}

test('sealed continuation is portable across instances, scoped to one solve and short-lived', async () => {
  let calls = 0, now = Date.now();
  const state = Buffer.from('private state for one molecule');
  const run = async (_, data) => {
    calls++;
    const end = 4 + data.readUInt32LE();
    if (JSON.parse(data.subarray(4,end)).schema === input.schema) {
      const envelope = Buffer.concat([packet(Buffer.from('{}')), Buffer.alloc(4)]);
      return Buffer.concat([packet(envelope), state]);
    }
    assert.deepEqual(data.subarray(end), state);
    return packet(Buffer.from('{}'));
  };
  const a = fieldHandler(token, 'mock', run, () => now);
  const b = fieldHandler(token, 'mock', run, () => now);
  const solved = await invoke(a, input);
  assert.equal(solved.status, 200);
  assert.equal(solved.payload.includes(state), false);
  const probe = probeFor(solved.payload);
  assert.equal((await invoke(b, probe)).status, 200);
  assert.equal((await invoke(b, { ...probe, calculationId: '0'.repeat(32) })).status, 410);
  assert.equal((await invoke(b, { ...probe, continuation: probe.continuation.slice(3) })).status, 410);
  now += 30 * 60_000;
  assert.equal((await invoke(b, probe)).status, 410);
  assert.equal(calls, 2);
});

test('hosted HTTP requires the backend credential, solves and reuses H₂', { skip: !process.env.RHIZO_PYTHON }, async () => {
  const server = createRenderHttpServer({ token, fieldPython: process.env.RHIZO_PYTHON });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/v1/subatomic';
    const post = (body, bearer = token) => fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bearer },
      body: JSON.stringify(body),
    });
    assert.equal((await post(input, 'bad')).status, 401);
    const solved = await post(input);
    assert.equal(solved.status, 200);
    assert.match(solved.headers.get('cache-control'), /no-store/);
    const probe = probeFor(Buffer.from(await solved.arrayBuffer()));
    const result = await post(probe);
    assert.equal(result.status, 200);
    const profile = await result.json();
    assert.equal(profile.calculationId, probe.calculationId);
    assert(!('continuation' in profile));
    assert(Math.abs(profile.deformation[0] - .29424866) < 1e-6);
    assert(Math.abs(profile.potential[0] - 24.361) < .001);
  } finally { await stopRenderServer(server); }
});
