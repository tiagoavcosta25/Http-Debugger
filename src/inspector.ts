import type { CapturedMessage, Exchange } from './capture.ts';

function formatBody(message: CapturedMessage) {
  const { headers, chunks, incomplete } = message;
  const contentType = headers['content-type']?.split(';')[0].trim().toLowerCase();
  const encoding = headers['content-encoding'];

  const isEncoded = encoding && encoding !== 'identity';
  const isJson = contentType === 'application/json' || contentType?.endsWith('+json');
  const isPlainText = contentType === 'text/plain';

  if (isEncoded || (!isJson && !isPlainText)) {
    return '  [Encoded or unsupported body omitted]';
  }

  const text = Buffer.concat(chunks).toString('utf8');
  if (isPlainText || incomplete) {
    return '\n' + indent(text);
  }

  try {
    const formatted = JSON.stringify(JSON.parse(text), null, 2);
    return '\n' + indent(formatted);
  } catch {
    return '  [Invalid JSON, showing raw text]\n\n' + indent(text);
  }
}

function indent(text: string) {
  return text.replace(/^/gm, '  ');
}

function formatMessage(message: CapturedMessage) {
  const { headers, size, incomplete } = message;
  const lines = Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`);

  if (incomplete) {
    lines.push(`  [Incomplete: ${incomplete}, captured ${size} bytes]`);
  }

  if (size > 0) {
    lines.push(formatBody(message));
  }

  return lines.join('\n');
}

function escapeTerminalControls(text: string) {
  const controlCharacters = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

  return text.replace(controlCharacters, character => {
    const hex = character.charCodeAt(0).toString(16).padStart(2, '0');
    return '\\x' + hex;
  });
}

export function formatExchange(upstream: string, exchange: Exchange) {
  const { method, path, response, correlationId, failure } = exchange;
  const status = response?.status ?? 'No response';
  const duration = exchange.durationMs.toFixed(1);

  const lines = [
    '─'.repeat(60),
    `${method} ${path}    ${status}    ${duration} ms`,
    `Upstream     ${upstream}`,
    `Exchange ID  ${exchange.id}`,
    `Started      ${exchange.startedAt}`,
  ];

  if (correlationId) lines.push(`Correlation  ${correlationId}`);
  if (failure) lines.push(`Proxy failure: ${failure}`);

  lines.push('', '→ Request', formatMessage(exchange.request));

  if (response) {
    lines.push('', '← Response', formatMessage(response));
  }

  return escapeTerminalControls(lines.join('\n'));
}
