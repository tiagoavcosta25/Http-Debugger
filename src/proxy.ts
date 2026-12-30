import http, { type IncomingHttpHeaders } from 'node:http';
import https from 'node:https';
import { CaptureStore, type Exchange, type Outcome } from './capture.ts';

type Options = {
  timeoutMs?: number;
  captures?: CaptureStore;
  inspect?: (exchange: Exchange) => void;
};

const hopByHopHeaders = [
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];

function endToEndHeaders(headers: IncomingHttpHeaders) {
  const forwarded = { ...headers };

  for (const name of hopByHopHeaders) {
    delete forwarded[name];
  }

  const connectionHeaders = headers.connection?.split(',') ?? [];
  for (const name of connectionHeaders) {
    delete forwarded[name.trim().toLowerCase()];
  }

  return forwarded;
}

function openUpstreamRequest(upstream: URL, request: http.IncomingMessage) {
  const transport = upstream.protocol === 'https:' ? https : http;
  const headers = endToEndHeaders(request.headers);

  headers.host = upstream.host;

  // Node does not automatically frame streamed GET or DELETE bodies.
  if (request.headers['transfer-encoding']) {
    headers['transfer-encoding'] = 'chunked';
  }

  return transport.request(upstream, {
    method: request.method,
    path: request.url,
    headers,
  });
}

function watchConnection(request: http.ClientRequest, timeoutMs: number, onTimeout: () => void) {
  // The socket inactivity timeout only starts after the connection is established.
  const connectTimer = setTimeout(onTimeout, timeoutMs);
  const clearConnectTimer = () => clearTimeout(connectTimer);

  request.once('socket', socket => {
    if (socket.connecting) {
      socket.once('connect', clearConnectTimer);
    } else {
      clearConnectTimer();
    }
  });

  request.setTimeout(timeoutMs, onTimeout);
  return clearConnectTimer;
}

function inspectSafely(exchange: Exchange, inspect: (exchange: Exchange) => void) {
  try {
    inspect(exchange);
  } catch {
    // A broken terminal must not interrupt forwarding.
  }
}

export function createProxy(upstream: URL, options: Options = {}) {
  const { timeoutMs = 30_000, captures = new CaptureStore(), inspect } = options;

  return http.createServer((clientRequest, clientResponse) => {
    const path = clientRequest.url;
    if (!path?.startsWith('/') && path !== '*') {
      clientRequest.resume();
      clientResponse.writeHead(400).end('Expected a local request path');
      return;
    }

    const capture = captures.start(clientRequest);
    const upstreamRequest = openUpstreamRequest(upstream, clientRequest);
    const clearConnectTimer = watchConnection(upstreamRequest, timeoutMs, onTimeout);

    let upstreamResponse: http.IncomingMessage | undefined;
    let finished = false;

    function cancelUpstream() {
      clientRequest.unpipe(upstreamRequest);
      clientRequest.resume();

      upstreamRequest.destroy();
      upstreamResponse?.destroy();
    }

    function finish(outcome: Outcome = {}) {
      if (finished) return;

      finished = true;
      clearConnectTimer();

      if (outcome.failure || !upstreamRequest.writableFinished) {
        cancelUpstream();
      }

      const exchange = capture.finish(outcome);
      if (exchange && inspect) inspectSafely(exchange, inspect);
    }

    function sendGatewayError(status: number, message: string) {
      const headers = { 'content-type': 'text/plain' };

      clientResponse.writeHead(status, headers);
      clientResponse.end(message);

      capture.recordResponse(status, headers);
      capture.recordResponseChunk(Buffer.from(message));
    }

    function onUpstreamFailure(status: number, message: string) {
      if (finished) return;

      if (clientResponse.headersSent) {
        finish({ failure: message, responseInterrupted: true });
        clientResponse.destroy();
        return;
      }

      sendGatewayError(status, message);
      finish({ failure: message });
    }

    function onTimeout() {
      onUpstreamFailure(504, 'Gateway Timeout');
    }

    function onUpstreamError() {
      onUpstreamFailure(502, 'Bad Gateway');
    }

    function onClientDisconnect() {
      finish({ failure: 'Client disconnected', responseInterrupted: true });
    }

    function forwardResponse(reply: http.IncomingMessage) {
      upstreamResponse = reply;
      reply.on('timeout', onTimeout);
      reply.on('error', onUpstreamError);

      const status = reply.statusCode!;
      clientResponse.writeHead(status, endToEndHeaders(reply.headers));

      capture.recordResponse(status, reply.headers);
      reply.on('data', capture.recordResponseChunk);
      reply.pipe(clientResponse);
    }

    clientRequest.on('error', onClientDisconnect);
    clientResponse.on('error', onClientDisconnect);
    clientResponse.on('close', onClientDisconnect);
    clientResponse.on('finish', () => finish());

    upstreamRequest.on('error', onUpstreamError);
    upstreamRequest.on('response', forwardResponse);

    clientRequest.pipe(upstreamRequest);
  });
}
