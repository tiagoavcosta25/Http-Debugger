# Architecture

HTTP Debugger will start as a single Node.js process written in TypeScript.
It will run a reverse proxy, keep recent HTTP exchanges in memory and let developers inspect them from the terminal.

The main design constraint is that **a failed capture must never break a working request**.
If the pricing service returns a response and the debugger runs out of space to record it, the application should still receive every byte.

## Routing

The application points its HTTP client at the proxy.
The proxy matches each request to a configured service and forwards it to that service’s upstream URL.

For the first prototype, the application sends `POST /quote` to `http://127.0.0.1:9100`.
The proxy forwards it to `http://127.0.0.1:4102/quote`. The [product page example](../README.md#three-successful-calls-one-broken-page) extends this setup to three services.

| Service | Example request     | Test upstream           |
|---------|---------------------|-------------------------|
| Catalog | `GET /products/A17` | `http://127.0.0.1:4101` |
| Pricing | `POST /quote`       | `http://127.0.0.1:4102` |
| Stock   | `GET /stock/A17`    | `http://127.0.0.1:4103` |

These examples use local test services.
A developer should also be able to run the application and debugger locally while calling a [remote development service](open-decisions.md#3-remote-upstreams).

Only configured destinations are reachable through the proxy.
If pricing and shipping both expose `POST /quote`, the method and path alone won’t identify the intended service.
The [routing strategy](open-decisions.md#1-routing) and [service configuration](open-decisions.md#2-service-configuration) remain open.

## Forwarding and capture

The proxy streams requests and responses in chunks.
As each chunk passes through, the proxy can retain a copy for inspection.
The client can start receiving the response while the upstream is still sending it.

```mermaid
sequenceDiagram
    participant App as Application
    participant Proxy as Local proxy
    participant Service as Pricing service
    participant Store as In-memory store
    App->>Proxy: POST /quote
    Proxy->>Proxy: Assign exchange ID and start timer
    Proxy->>Service: Forward request
    Service-->>Proxy: 200 OK and headers
    Proxy-->>App: Forward status and headers
    loop Response body
        Service-->>Proxy: Send chunk
        Proxy-->>App: Forward chunk
        Proxy->>Proxy: Keep a copy if permitted and within budget
    end
    Proxy-->>App: Finish response
    alt Store accepts the record
        Proxy->>Store: Save exchange
    else No capacity for the record
        Proxy->>Proxy: Count dropped capture
    end
```

A slow client and a slow capture store require different responses.
If the client can’t keep up, the proxy pauses reads from the upstream until the client is ready.
If capture falls behind, the proxy limits what it records and keeps forwarding traffic.

| Situation                           | What the application receives   | What the debugger records                   |
|-------------------------------------|---------------------------------|---------------------------------------------|
| The service returns `500`           | The original status and body    | A completed HTTP exchange with status `500` |
| The service refuses the connection  | A `502` response from the proxy | A connection failure                        |
| The body exceeds the capture budget | The full upstream response      | An incomplete body with a reason            |
| The store cannot accept a record    | The full upstream response      | An increase in the dropped-capture count    |

## Exchanges and correlation

An exchange represents one request and its response or transport failure.
The proxy assigns a unique ID when the request arrives, so concurrent calls stay paired with the right responses even if they finish in reverse order.

Here’s an example of a pricing exchange with JSON inspection enabled.
The record is abbreviated and the field names are provisional.

```json
{
  "id": "exchange-002",
  "route": "pricing",
  "correlationId": "demo-1",
  "startedAt": "2026-01-15T10:00:00.002Z",
  "durationMs": 47,
  "request": {
    "method": "POST",
    "path": "/quote",
    "body": { "sku": "A17" }
  },
  "response": {
    "status": 200,
    "bodyState": "complete",
    "body": { "currency": "EUR", "amount": null }
  }
}
```

The catalog and stock calls can share the same `X-Correlation-ID` value, `demo-1`, while keeping their own exchange IDs. A timeline can group those calls and show where they overlap. The shared ID alone cannot establish which call triggered another. Requests without a correlation ID remain individually accessible.

## Storage and inspection

The prototype will keep recent exchanges in memory, with limits on both record count and total bytes.
Active captures share a memory budget. When the store fills up, it evicts the oldest completed exchanges first.

The inspector needs to distinguish an actual JSON `null` from a field that was filtered out or a body that could only be partially captured.
That distinction matters when the missing price is the very thing a developer is investigating.

A React dashboard will later fetch timeline summaries from a local API and load the details of an exchange when a developer opens it.
This keeps large payloads out of routine timeline updates.

The [capture policy](open-decisions.md#4-capture-policy) will determine what a developer can inspect, save or export.
Options for [persistent history and remote deployments](open-decisions.md#5-deployment-and-storage) remain open.
