import http, { type IncomingHttpHeaders } from 'node:http';
import https from 'node:https';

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

export function createProxy(upstream: URL) {
  return http.createServer((clientRequest, clientResponse) => {
    const path = clientRequest.url;
    if (!path?.startsWith('/') && path !== '*') {
      clientRequest.resume();
      clientResponse.writeHead(400).end('Expected a local request path');
      return;
    }

    const upstreamRequest = openUpstreamRequest(upstream, clientRequest);

    let upstreamResponse: http.IncomingMessage | undefined;
    let finished = false;

    function cancelUpstream() {
      clientRequest.unpipe(upstreamRequest);
      clientRequest.resume();

      upstreamRequest.destroy();
      upstreamResponse?.destroy();
    }

    function finish(failed = false) {
      if (finished) return;

      finished = true;

      if (failed || !upstreamRequest.writableFinished) {
        cancelUpstream();
      }
    }

    function onUpstreamError() {
      if (finished) return;

      if (clientResponse.headersSent) {
        clientResponse.destroy();
      } else {
        clientResponse.writeHead(502, { 'content-type': 'text/plain' });
        clientResponse.end('Bad Gateway');
      }

      finish(true);
    }

    function onClientDisconnect() {
      finish(true);
    }

    function forwardResponse(reply: http.IncomingMessage) {
      upstreamResponse = reply;
      reply.on('error', onUpstreamError);

      const status = reply.statusCode!;
      clientResponse.writeHead(status, endToEndHeaders(reply.headers));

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
