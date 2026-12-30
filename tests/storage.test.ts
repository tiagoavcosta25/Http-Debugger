import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CaptureStore } from '../src/capture.ts';
import { receiveUpload, send, startProxy } from './helpers.ts';

for (const [limit, settings] of [
  ['record count', { exchanges: 2 }],
  ['byte budget', { totalBytes: 8192 }],
] as const) {
  test(`evicts the oldest exchange when the ${limit} is exceeded`, async t => {
    const captures = new CaptureStore(settings);
    const body = 'x'.repeat(3000);
    const { server, proxy } = await startProxy(t, { captures });

    server.on('request', (request, response) => response.end(body));

    await send(proxy, { path: '/first' });
    await send(proxy, { path: '/second' });
    await send(proxy, { path: '/last' });

    const remaining = captures.recent.map(exchange => exchange.path);
    assert.deepEqual(remaining, ['/second', '/last']);
  });
}

test('active captures share one budget without limiting traffic', { timeout: 3000 }, async t => {
  const captures = new CaptureStore({ totalBytes: 8192 });
  const { server, proxy } = await startProxy(t, { captures });
  const body = 'a'.repeat(6000);

  const pending = send(proxy, { method: 'POST', path: '/pending', body });
  const pendingReply = await receiveUpload(server);

  const concurrent = send(proxy);
  const concurrentReply = await receiveUpload(server);
  concurrentReply.end(body);

  const result = await concurrent;
  assert.equal(result.body, body);
  assert.equal(captures.recent[0].response?.incomplete, 'shared memory limit');

  pendingReply.end(body);
  const original = await pending;
  assert.equal(original.body, body);
  assert.equal(captures.recent[0].path, '/pending');
});

test('releases the budget after a failed capture write', async t => {
  const captures = new CaptureStore({ totalBytes: 8192 });
  const body = 'x'.repeat(6000);
  const { server, proxy } = await startProxy(t, { captures });

  server.on('request', (request, response) => response.end(body));

  t.mock.method(captures, 'save', () => {
    throw new Error('unavailable');
  }, { times: 1 });

  const first = await send(proxy);
  assert.equal(first.body, body);
  assert.equal(captures.dropped, 1);
  assert.equal(captures.recent.length, 0);

  const second = await send(proxy);
  assert.equal(second.body, body);
  assert.equal(captures.recent[0].response?.size, body.length);
});

test('forwards the full request when even the metadata exceeds the budget', async t => {
  const captures = new CaptureStore({ totalBytes: 1 });
  const { server, proxy } = await startProxy(t, { captures });

  server.on('request', (request, response) => request.pipe(response));

  const result = await send(proxy, { method: 'POST', body: 'full body' });

  assert.equal(result.body, 'full body');
  assert.equal(captures.dropped, 1);
  assert.equal(captures.recent.length, 0);
});
