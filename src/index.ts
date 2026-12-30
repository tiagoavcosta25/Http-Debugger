import { existsSync } from 'node:fs';
import { createProxy } from './proxy.ts';
import { formatExchange } from './inspector.ts';

if (existsSync('.env')) {
  process.loadEnvFile();
}

const port = Number(process.env.PORT ?? 9100);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

const upstream = new URL(process.env.UPSTREAM_URL ?? 'http://127.0.0.1:4102');
const isHttp = upstream.protocol === 'http:' || upstream.protocol === 'https:';
const isOriginOnly = upstream.href === upstream.origin + '/';

if (!isHttp || !isOriginOnly) {
  throw new Error('UPSTREAM_URL must be an HTTP or HTTPS origin, e.g. http://127.0.0.1:4102');
}

process.stdout.on('error', () => {
  // Keep serving requests if the terminal or output pipe closes.
});

const server = createProxy(upstream, {
  inspect(exchange) {
    if (!process.stdout.writable || process.stdout.writableNeedDrain) return;

    console.log(formatExchange(upstream.origin, exchange));
  },
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Listening at http://127.0.0.1:${port} → ${upstream.origin}`);
});
