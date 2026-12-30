# Requirements

A product page crashes even though every service returned `200 OK`.
A developer should be able to find the faulty response, inspect the captured data and see whether anything was filtered out or missing from the capture.

The prototype starts with one service and a terminal.
The inspection MVP extends that workflow to several services and a browser timeline.

## First prototype

**The proxy must preserve the behavior of the application, even when it cannot save a capture.**

An *exchange* is one HTTP request and its response or transport failure. A *capture* is the debugger’s record of that exchange.

| Capability  | Expected behavior                                                                                                                                    |
|-------------|------------------------------------------------------------------------------------------------------------------------------------------------------|
| Routing     | Forward each request once to the configured test service. Reject unknown destinations before contacting an upstream.                                 |
| Forwarding  | Preserve the method, path, query, body and relevant headers. Stream both bodies as they arrive. Preserve the upstream status, including HTTP errors. |
| Inspection  | Show the service, request, response, start time and duration in the terminal. Give each exchange a unique ID.                                        |
| Concurrency | Keep each request paired with its own response, even when calls share a correlation ID and finish out of order.                                      |
| Failures    | Distinguish an error returned by a service from a connection failure or timeout at the proxy.                                                        |

### How to verify forwarding

Enable JSON inspection for the test service.
Send `POST /quote` with `{"sku":"A17"}` to a local pricing service, first directly and then through the proxy.
Compare what the service received and what the client got back.
With the same test data, both calls should return `200 OK` and the same body.

```json
{
  "currency": "EUR",
  "amount": null
}
```

The terminal should show the captured request and the unexpected `null`.
Repeat the call with the capture store unavailable.
The client should still receive the complete response, and the dropped-capture count should increase.

With capture available again, send two overlapping `POST /quote` requests with the same correlation ID.
Send `A17` first, but have the service return a numeric price for `B22` before returning `null` for `A17`.
The terminal should show two distinct exchange IDs, each with the correct request and response.

## Inspection MVP

The dashboard should help a developer narrow a page failure down to one service call.
A local application may call both local and [remote development services](open-decisions.md#3-remote-upstreams).
The fixtures below run locally so the same checks can run offline.

- **Timeline.** Show calls in start-time order, including their duration, overlap, service name and outcome.
- **Correlation.** Filter calls by `X-Correlation-ID`. Keep calls without an ID individually accessible.
- **Details.** Load captured headers and bodies when a developer opens an exchange. Distinguish a JSON `null` returned by the service from filtered fields and incomplete captures.
- **Session controls.** Show dropped captures and let developers clear completed exchanges while new traffic continues to flow.

### How to verify the timeline

Use the three services from the [product page example](../README.md#three-successful-calls-one-broken-page) with synthetic data and JSON inspection enabled.

1. Start a fresh session. Send the catalog, pricing and stock requests for `A17` with `X-Correlation-ID: demo-1`.
2. While the first quote is in flight, request a price for `B22` with `X-Correlation-ID: demo-2`. Have the service return a numeric price for this item.
3. Once all four calls finish, filter by `demo-1`. Exactly three exchanges should appear. Opening the pricing call should reveal `"amount": null` for `A17`.
4. Clear the filter. All four exchanges should appear. Open the `B22` exchange and verify its numeric price.

## Constraints for both stages

**Memory.** Limit the total bytes used by active captures.
When the store reaches its record or byte limit, evict the oldest completed exchanges first.
If a body exceeds the budget, mark its capture as incomplete and continue forwarding the full response.

**Data handling.** Keep session-only data out of diagnostic logs, persistent history and exports.
The [capture policy](open-decisions.md#4-capture-policy) remains open.

**Performance.** Compare direct calls, forwarding alone and forwarding with capture enabled under the same workload.
Measure latency, throughput and peak memory before setting performance targets.
