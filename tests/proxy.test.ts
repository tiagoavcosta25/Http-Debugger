import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { send, startProxy } from './helpers.ts';

test('preserves the method, encoded path, repeated query parameters and body', async t => {
  const { server, proxy } = await startProxy(t);

  server.on('request', async (request, response) => {
    const body = await text(request);
    response.end(JSON.stringify({ method: request.method, path: request.url, body }));
  });

  const original = {
    method: 'PATCH',
    path: '/a%2Fb/../quote?sku=A17&sku=B22&note=a+b%20c',
    body: '{"price": null}',
  };

  const result = await send(proxy, original);

  assert.deepEqual(JSON.parse(result.body), original);
});

test('sets Host to the upstream and strips proxy credentials and connection headers', async t => {
  const { server, proxy, upstreamUrl } = await startProxy(t);

  server.on('request', (request, response) => {
    response.end(JSON.stringify(request.headers));
  });

  const result = await send(proxy, {
    headers: {
      host: 'different.example',
      authorization: 'Bearer test',
      'proxy-authorization': 'Basic private',
      connection: 'keep-alive, X-Local',
      'x-local': 'remove me',
    },
  });

  const forwarded = JSON.parse(result.body);
  assert.equal(forwarded.host, upstreamUrl.host);
  assert.equal(forwarded.authorization, 'Bearer test');
  assert.equal(forwarded['proxy-authorization'], undefined);
  assert.equal(forwarded['x-local'], undefined);
});

test('returns the upstream status and both cookies but drops connection-only headers', async t => {
  const { server, proxy } = await startProxy(t);

  server.on('request', (request, response) => {
    response.writeHead(201, {
      'set-cookie': ['a=1', 'b=2'],
      connection: 'X-Private',
      'x-private': 'remove me',
    });
    response.end();
  });

  const result = await send(proxy);

  assert.equal(result.status, 201);
  assert.deepEqual(result.headers['set-cookie'], ['a=1', 'b=2']);
  assert.equal(result.headers['x-private'], undefined);
});

test('rejects absolute request targets without contacting the upstream', async t => {
  let calls = 0;
  const { server, proxy } = await startProxy(t);

  server.on('request', (request, response) => {
    calls++;
    response.end();
  });

  const result = await send(proxy, { path: 'http://example.test/quote' });

  assert.equal(result.status, 400);
  assert.equal(calls, 0);
});

test('streams the first response chunk before the upload finishes', { timeout: 3000 }, async t => {
  const { server, proxy } = await startProxy(t);

  server.on('request', (request, response) => request.pipe(response));
  const upload = http.request(proxy, { method: 'POST' });

  upload.write('first');
  const [response] = await once(upload, 'response');
  const [firstChunk] = await once(response, 'data');
  assert.equal(firstChunk.toString(), 'first');

  upload.end('last');
  assert.equal(await text(response), 'last');
});
