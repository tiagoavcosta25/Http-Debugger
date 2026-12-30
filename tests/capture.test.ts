import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatExchange } from '../src/inspector.ts';
import { capturedText, receiveUpload, send, startProxy } from './helpers.ts';

test('records the quote, its timing and the unexpected null price', async t => {
  const { server, proxy, upstreamUrl, captures } = await startProxy(t);

  server.on('request', (request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end('{"currency":"EUR","amount":null}');
  });

  await send(proxy, {
    method: 'POST',
    path: '/quote',
    headers: { 'content-type': 'application/json' },
    body: '{"sku":"A17"}',
  });

  const [quote] = captures.recent;
  assert.equal(quote.method, 'POST');
  assert.equal(quote.path, '/quote');
  assert.equal(quote.correlationId, undefined);
  assert.ok(Number.isFinite(Date.parse(quote.startedAt)));
  assert.ok(quote.durationMs >= 0);

  const output = formatExchange(upstreamUrl.origin, quote);
  assert.match(output, /"sku": "A17"/);
  assert.match(output, /"amount": null/);
});

test('pairs overlapping quotes even when the second completes first', { timeout: 3000 }, async t => {
  const { server, proxy, captures } = await startProxy(t);
  const headers = { 'x-correlation-id': 'demo-1', 'content-type': 'application/json' };

  function quote(sku: string) {
    return send(proxy, { method: 'POST', path: '/quote', headers, body: JSON.stringify({ sku }) });
  }

  const first = quote('A17');
  const firstReply = await receiveUpload(server);

  const second = quote('B22');
  const secondReply = await receiveUpload(server);

  secondReply.end('{"amount":12.50}');
  await second;

  firstReply.end('{"amount":null}');
  await first;

  assert.equal(captures.recent.length, 2);
  const [b22, a17] = captures.recent;
  assert.notEqual(a17.id, b22.id);
  assert.equal(a17.correlationId, 'demo-1');
  assert.equal(b22.correlationId, 'demo-1');

  assert.ok(a17.response);
  assert.equal(capturedText(a17.request), '{"sku":"A17"}');
  assert.equal(capturedText(a17.response), '{"amount":null}');

  assert.ok(b22.response);
  assert.equal(capturedText(b22.request), '{"sku":"B22"}');
  assert.equal(capturedText(b22.response), '{"amount":12.50}');
});

test('masks credential headers in storage and terminal output', async t => {
  const { server, proxy, upstreamUrl, captures } = await startProxy(t);

  server.on('request', (request, response) => {
    response.setHeader('set-cookie', 'id=secret');
    response.end('ok');
  });

  const result = await send(proxy, {
    headers: {
      authorization: 'Bearer secret',
      'proxy-authorization': 'Basic secret',
      cookie: 'id=secret',
      'x-api-key': 'secret',
    },
  });

  const [exchange] = captures.recent;
  const output = formatExchange(upstreamUrl.origin, exchange);

  assert.deepEqual(result.headers['set-cookie'], ['id=secret']);
  assert.doesNotMatch(JSON.stringify(exchange), /secret/);
  assert.doesNotMatch(output, /secret/);
  assert.equal(output.match(/\[REDACTED\]/g)?.length, 5);
});

test('caps both captured bodies at 64 KiB and forwards every byte', async t => {
  const { server, proxy, upstreamUrl, captures } = await startProxy(t);

  server.on('request', (request, response) => {
    response.setHeader('content-type', 'text/plain');
    request.pipe(response);
  });
  const body = '€'.repeat(50_000);

  const result = await send(proxy, { method: 'POST', body });

  assert.equal(result.body, body);
  const [exchange] = captures.recent;
  assert.ok(exchange.response);

  for (const message of [exchange.request, exchange.response]) {
    assert.equal(Buffer.concat(message.chunks).length, 64 * 1024);
    assert.equal(message.incomplete, 'body size limit');
  }

  const output = formatExchange(upstreamUrl.origin, exchange);
  assert.match(output, /Incomplete: body size limit/);
});
