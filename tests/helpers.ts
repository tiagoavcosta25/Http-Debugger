import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { text } from 'node:stream/consumers';
import type { TestContext } from 'node:test';
import { CaptureStore, type CapturedMessage } from '../src/capture.ts';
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
  options: { captures?: CaptureStore; timeoutMs?: number } = {},
) {
  const { captures = new CaptureStore(), timeoutMs } = options;
  const server = http.createServer();
  const upstreamUrl = await listen(t, server);
  const proxy = await listen(t, createProxy(upstreamUrl, { captures, timeoutMs }));

  return { upstreamUrl, server, proxy, captures };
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

export function capturedText(message: CapturedMessage) {
  return Buffer.concat(message.chunks).toString('utf8');
}

// Let the test choose when to respond after the entire upload has arrived.
export async function receiveUpload(server: http.Server) {
  const [request, response] = await once(server, 'request');
  await text(request);
  return response as http.ServerResponse;
}
