import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';

const credentialHeaders = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
];

const defaultLimits = {
  exchanges: 100,
  bodyBytes: 64 * 1024,
  totalBytes: 8 * 1024 * 1024,
};

export type CapturedMessage = {
  headers: IncomingHttpHeaders;
  chunks: Buffer[];
  size: number;
  incomplete?: string;
};

export type Exchange = {
  id: string;
  correlationId?: string;
  startedAt: string;
  durationMs: number;
  method: string;
  path: string;
  request: CapturedMessage;
  response?: CapturedMessage & { status: number };
  failure?: string;
  bytes: number;
};

export type Outcome = {
  failure?: string;
  responseInterrupted?: boolean;
};

function createMessage(headers: IncomingHttpHeaders): CapturedMessage {
  const masked = { ...headers };

  for (const name of credentialHeaders) {
    if (name in masked) masked[name] = '[REDACTED]';
  }

  return { headers: masked, chunks: [], size: 0 };
}

function createExchange(request: IncomingMessage): Exchange {
  return {
    id: randomUUID(),
    correlationId: request.headers['x-correlation-id']?.toString(),
    startedAt: new Date().toISOString(),
    durationMs: 0,
    method: request.method!,
    path: request.url!,
    request: createMessage(request.headers),
    bytes: 0,
  };
}

function completeExchange(exchange: Exchange, outcome: Outcome, requestEnded: boolean) {
  exchange.failure = outcome.failure;

  if (!requestEnded) {
    exchange.request.incomplete ??= 'request interrupted';
  }

  if (outcome.responseInterrupted && exchange.response) {
    exchange.response.incomplete ??= 'response interrupted';
  }
}

export class CaptureStore {
  readonly recent: Exchange[] = [];
  dropped = 0;

  private usedBytes = 0;
  private readonly limits: typeof defaultLimits;

  constructor(limits: Partial<typeof defaultLimits> = {}) {
    this.limits = { ...defaultLimits, ...limits };
  }

  start(request: IncomingMessage) {
    const startTime = performance.now();
    let exchange: Exchange | undefined;

    // A failed capture releases its budget and ignores all subsequent chunks.
    const attempt = (action: () => void) => {
      try {
        action();
      } catch {
        this.usedBytes -= exchange?.bytes ?? 0;
        exchange = undefined;
        this.dropped++;
      }
    };

    attempt(() => {
      exchange = createExchange(request);
      this.reserveMetadata(exchange, exchange);
    });

    const recordResponse = (status: number, headers: IncomingHttpHeaders) => {
      const current = exchange;
      if (!current) return;

      attempt(() => {
        current.response = { status, ...createMessage(headers) };
        this.reserveMetadata(current, current.response);
      });
    };

    const recordChunk = (message: CapturedMessage | undefined, chunk: Buffer) => {
      const current = exchange;
      if (!current || !message || message.incomplete) return;

      attempt(() => this.appendChunk(current, message, chunk));
    };

    const finish = (outcome: Outcome) => {
      const current = exchange;
      if (!current) return;

      attempt(() => {
        current.durationMs = performance.now() - startTime;
        completeExchange(current, outcome, request.readableEnded);
        this.save(current);
      });

      const saved = exchange;
      exchange = undefined;
      return saved;
    };

    request.on('data', chunk => recordChunk(exchange?.request, chunk));

    return {
      recordResponse,
      recordResponseChunk: (chunk: Buffer) => recordChunk(exchange?.response, chunk),
      finish,
    };
  }

  save(exchange: Exchange) {
    this.recent.push(exchange);

    if (this.recent.length > this.limits.exchanges) {
      this.evictOldest();
    }
  }

  private appendChunk(exchange: Exchange, message: CapturedMessage, chunk: Buffer) {
    const remaining = this.limits.bodyBytes - message.size;
    const requested = Math.min(chunk.length, remaining);
    const granted = this.reserveBytes(exchange, requested);

    if (granted > 0) {
      message.chunks.push(Buffer.from(chunk.subarray(0, granted)));
      message.size += granted;
    }

    if (granted < requested) {
      message.incomplete = 'shared memory limit';
    } else if (granted < chunk.length) {
      message.incomplete = 'body size limit';
    }
  }

  private reserveMetadata(exchange: Exchange, metadata: unknown) {
    const bytes = Buffer.byteLength(JSON.stringify(metadata));

    if (this.reserveBytes(exchange, bytes) < bytes) {
      throw new Error('Capture budget exhausted');
    }
  }

  private reserveBytes(exchange: Exchange, requested: number) {
    while (this.recent.length && this.usedBytes + requested > this.limits.totalBytes) {
      this.evictOldest();
    }

    const remaining = this.limits.totalBytes - this.usedBytes;
    const granted = Math.min(requested, remaining);

    this.usedBytes += granted;
    exchange.bytes += granted;
    return granted;
  }

  private evictOldest() {
    const oldest = this.recent.shift()!;
    this.usedBytes -= oldest.bytes;
  }
}
