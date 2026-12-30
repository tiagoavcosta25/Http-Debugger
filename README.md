# HTTP Debugger

An HTTP debugger for internal services and webhooks, starting with local development.
The goal is to help developers find the service call that broke a page and reproduce the failure without changing application code.

> **Working prototype.** The local reverse proxy captures traffic for one service in memory and displays each exchange in the terminal.
> The inspection MVP will add a browser timeline across services. Replay, response mocking and webhook inspection are planned for later.

## Motivation

I kept running into the same problem when debugging web applications. A single page load could trigger several service calls, and I had to trace them one by one to find the response that broke the page.

I built two tools to make that easier, first with Spring AOP in Java and later with a GraphQL extension in Node.js. Both gave me the same useful view of a request, but each was tied to a specific framework.

I started HTTP Debugger because I wanted to take that workflow from one project to the next without rebuilding it every time.

## Try the pricing demo

Use Node.js 22.18 or newer, npm and curl. From the project root, install the development dependencies and start the mock pricing service.

```sh
npm ci
npm run demo
```

In a second terminal, start the proxy in watch mode.

```sh
npm run dev
```

In a third terminal, request a quote through the proxy.

```sh
curl -i http://127.0.0.1:9100/quote \
  -H 'Content-Type: application/json' \
  -H 'X-Correlation-ID: demo-1' \
  -d '{"sku":"A17"}'
```

Expect `200 OK` and `{"currency":"EUR","amount":null}`. Look in the proxy terminal for `POST /quote` and correlation ID `demo-1`. The request shows SKU `A17` and the response shows the missing price. Each block also includes a unique exchange ID, upstream, start time, duration and headers.

Change the port in the curl command to `4102` to compare the direct response. Stop each server with Ctrl+C.

To try a connection failure, stop only the pricing service and repeat the same request through port `9100`. Expect `502 Bad Gateway` and a proxy failure in the terminal. Restart `npm run demo` to restore the normal response.

## Debug your own service

Set environment variables or copy [`.env.example`](.env.example) to `.env` and edit the values. Both proxy commands read the file at startup. Existing environment variables take precedence.

| Variable       | Default                 | Meaning                                                             |
|----------------|-------------------------|---------------------------------------------------------------------|
| `PORT`         | `9100`                  | Proxy port on `127.0.0.1`                                           |
| `UPSTREAM_URL` | `http://127.0.0.1:4102` | HTTP or HTTPS origin without a path, query, credentials or fragment |

For example, run `UPSTREAM_URL=http://127.0.0.1:8080 npm run dev` and point your application's service URL at `http://127.0.0.1:9100`.
The proxy forwards the original path and query to port 8080.

The proxy streams both bodies and never retries a request.
Upstream HTTP errors pass through. Before response headers are sent, connection failures produce `502` and a connection or inactivity timeout of 30 seconds produces `504`. After headers are sent, the proxy closes interrupted responses and marks the capture incomplete.

## Test and build

After `npm ci`, run `npm test` from the project root.
The integration tests start their own local servers on temporary ports.
The demo can stay stopped.

To run a smaller set, choose a file in [tests](tests) or filter by part of a test name.

```sh
node --test tests/capture.test.ts
node --test --test-name-pattern="returns 502" tests/failures.test.ts
```

To type-check, build and run the compiled tests, use the following commands.

```sh
npm run typecheck
npm run build
node --test dist/tests/*.test.js
```

`npm start` runs the compiled JavaScript. Stop the watch process first if both use the same port.

## Current limitations

- **Use synthetic data.** The inspector masks `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie` and `X-API-Key`. URLs, bodies and other headers may contain secrets. The proxy removes `Proxy-Authorization` before forwarding to the origin.
- **Single upstream.** The listener accepts HTTP/1.1 on loopback. HTTP/2, WebSockets and CONNECT tunnels are unsupported.
- **Terminal inspection.** The inspector displays uncompressed UTF-8 JSON and plain text. Other payloads still pass through. Output is best-effort if the terminal falls behind.
- **Session-only capture.** Up to 100 completed exchanges are retained. Active and completed captures share an 8 MiB budget for body bytes and estimated metadata. The oldest completed records are evicted first. Each body is capped at 64 KiB for inspection. Truncated captures are labeled, and a failed capture leaves forwarding intact.

## Three successful calls, one broken page

Imagine a product page that crashes while formatting a price.
All three services returned `200 OK`.
In the planned dashboard, you could filter the timeline by correlation ID `demo-1` and open each call to compare the responses.

| Start | Request             | Status | Duration | Response                            |
|------:|---------------------|-------:|---------:|-------------------------------------|
| +0 ms | `GET /products/A17` |    200 |    19 ms | `{"sku":"A17","name":"Travel mug"}` |
| +2 ms | `POST /quote`       |    200 |    47 ms | `{"currency":"EUR","amount":null}`  |
| +4 ms | `GET /stock/A17`    |    200 |    11 ms | `{"available":true}`                |

The pricing service returned `null` **where the frontend expected a number**.

Once response mocking is available, you could return `12.50` instead of `null` the next time the application requests a quote for `A17`. Reloading the page would let you check whether the missing price caused the crash.

## How it works

Route the service calls you want to inspect through a local reverse proxy.
It forwards each request to a configured destination and returns the response to the application.
A separate capture path supplies the terminal inspector. The diagram shows the planned expansion to multiple services and a timeline.

```mermaid
flowchart LR
    App["Application"] <--> Proxy["Local reverse proxy"]
    Proxy <--> Catalog["Catalog"]
    Proxy <--> Pricing["Pricing"]
    Proxy <--> Stock["Stock"]
    Proxy -.->|"Capture policy"| Store[("Local captures")]
    Store --> UI["Inspection timeline"]
```

- Only calls routed through the proxy are visible.
- A shared correlation ID lets you group related calls, even when they overlap.
- The prototype uses synthetic payloads.

## Planned features

- **Inspection**: Compare payloads, headers, status codes, and timings across services.
- **Request replay**: Edit a captured request, send it again and compare both responses.
- **Response mocking**: Return a controlled response to the application on the next matching call.
- **Webhooks**: Receive test events locally and replay them against a handler after a code change.

## Tech stack

The proxy uses **Node.js and TypeScript** with no runtime dependencies.
**React** and **SQLite** are proposed for the dashboard and optional local history.

## Documentation

[Architecture](docs/architecture.md) · [Requirements](docs/requirements.md) · [Roadmap](docs/roadmap.md) · [Open decisions](docs/open-decisions.md)

