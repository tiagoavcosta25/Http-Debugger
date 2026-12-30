# HTTP Debugger

An HTTP debugger for internal services and webhooks, starting with local development. Inspect related requests and responses on one timeline, replay a call with different inputs, or mock a response to test a fix.

> **Design stage.** The first prototype will be a local reverse proxy with in-memory capture.

## Motivation

I kept running into the same problem when debugging web applications. A single page load could trigger several service calls, and I had to trace them one by one to find the response that broke the page.

I built two tools to make that easier, first with Spring AOP in Java and later with a GraphQL extension in Node.js. Both gave me the same useful view of a request, but each was tied to a specific framework.

I started HTTP Debugger because I wanted to take that workflow from one project to the next without rebuilding it every time.

## Three successful calls, one broken page

Imagine a product page that crashes while formatting a price.
All three services returned `200 OK`.
Here’s what you’d see on the timeline for correlation ID `demo-1` with JSON capture enabled.

| Start | Request             | Status | Duration | Response                            |
|------:|---------------------|-------:|---------:|-------------------------------------|
| +0 ms | `GET /products/A17` |    200 |    19 ms | `{"sku":"A17","name":"Travel mug"}` |
| +2 ms | `POST /quote`       |    200 |    47 ms | `{"currency":"EUR","amount":null}`  |
| +4 ms | `GET /stock/A17`    |    200 |    11 ms | `{"available":true}`                |

The pricing service returned `null` **where the frontend expected a number**.

To check whether that caused the crash, you could mock the next `POST /quote` response with `"amount": 12.50` and reload the page without touching the application code.

## How it works

Route the service calls you want to inspect through a local reverse proxy.
It forwards each request to a configured destination and returns the response to the application.
A separate capture path supplies the inspection timeline.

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

The proposed stack is **Node.js and TypeScript** for the proxy, **React** for the dashboard and **SQLite** for optional local history.

## Documentation

- [Requirements](docs/requirements.md) — Expected behavior and verification scenarios.
- [Architecture](docs/architecture.md) — Request forwarding, capture lifecycle, and storage.
- [Open design decisions](docs/open-decisions.md) — Technical trade-offs and unresolved questions.
- [Roadmap](docs/roadmap.md) — Development milestones and acceptance criteria.
