import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { text } from 'node:stream/consumers';
import type { TestContext } from 'node:test';
import { createProxy } from '../src/proxy.ts';

async function listen(t: TestContext, server: http.Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  t.after(() => {
    server.close();
    server.closeAllConnections();
  });

  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  return new URL(`http://127.0.0.1:${address.port}`);
}

export async function startProxy(
  t: TestContext,
  options: { timeoutMs?: number } = {},
) {
  const server = http.createServer();
  const upstreamUrl = await listen(t, server);
  const proxy = await listen(t, createProxy(upstreamUrl, options));

  return { upstreamUrl, server, proxy };
}

export async function send(url: URL, options: http.RequestOptions & { body?: string } = {}) {
  const { body, ...requestOptions } = options;
  const request = http.request(url, requestOptions);
  const responseReady = once(request, 'response');

  request.end(body);
  const [response] = await responseReady as [http.IncomingMessage];

  return {
    status: response.statusCode,
    headers: response.headers,
    body: await text(response),
  };
}
