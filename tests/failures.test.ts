import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { send, startProxy } from './helpers.ts';

for (const status of [400, 500]) {
  test(`passes through upstream ${status} without retrying`, async t => {
    let calls = 0;
    const { server, proxy } = await startProxy(t);

    server.on('request', (request, response) => {
      calls++;
      response.writeHead(status, { 'x-upstream': 'yes' });
      response.end('details');
    });

    const result = await send(proxy);

    assert.equal(calls, 1);
    assert.equal(result.status, status);
    assert.equal(result.body, 'details');
    assert.equal(result.headers['x-upstream'], 'yes');
  });
}

test('returns 502 when the upstream refuses the connection', async t => {
  const { server, proxy } = await startProxy(t);
  server.close();
  await once(server, 'close');

  const result = await send(proxy);

  assert.equal(result.status, 502);
  assert.equal(result.headers['content-type'], 'text/plain');
  assert.equal(result.body, 'Bad Gateway');
});

test('returns 504 when the upstream never responds', async t => {
  const { proxy } = await startProxy(t, { timeoutMs: 100 });

  const result = await send(proxy);

  assert.equal(result.status, 504);
  assert.equal(result.headers['content-type'], 'text/plain');
  assert.equal(result.body, 'Gateway Timeout');
});

test('closes a stalled response after headers have been sent', { timeout: 3000 }, async t => {
  const { server, proxy } = await startProxy(t, { timeoutMs: 100 });

  server.on('request', (request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.write('partial');
  });

  const [response] = await once(http.get(proxy), 'response');
  assert.equal(response.statusCode, 200);
  await assert.rejects(text(response), /aborted|reset/i);
});

test('cancels the upstream request when the client disconnects', { timeout: 3000 }, async t => {
  const { server, proxy } = await startProxy(t);
  const client = http.get(proxy);
  client.on('error', () => {});

  const [, upstreamResponse] = await once(server, 'request');
  const upstreamClosed = once(upstreamResponse, 'close');

  client.destroy();
  await upstreamClosed;
});
