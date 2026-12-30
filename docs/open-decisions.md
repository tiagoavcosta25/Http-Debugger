# Open design decisions

The first prototype needs to handle concurrent requests to a single local pricing service.
Things get more interesting when a backend talks to 30 services, a developer wants to inspect just three of them, and one runs in a remote development environment.

These are the five decisions still open. The examples below illustrate possible designs.

## 1. Routing

**How should the proxy tell two services apart if both expose `POST /quote`?**

Pricing and shipping might use exactly the same method and path.
The proxy needs one more piece of information to choose the right destination.

| Option           | Example for pricing             | Trade-off                                                                                         |
|------------------|---------------------------------|---------------------------------------------------------------------------------------------------|
| Port per service | `127.0.0.1:9102/quote`          | Keeps paths intact, but managing 30 ports gets tedious.                                           |
| Path prefix      | `127.0.0.1:9100/pricing/quote`  | One port and no DNS setup. The proxy has to strip the prefix before forwarding.                   |
| Hostname         | `pricing.debug.test:9100/quote` | Keeps the original path on a shared port. Each hostname needs to resolve to the proxy.            |
| Routing header   | `X-Debug-Route: pricing`        | A shared HTTP client could add the header centrally. The proxy would remove it before forwarding. |

One detail could rule out path prefixes for some applications.
If a client resolves `/quote` against a base URL ending in `/pricing/`, it may drop `/pricing/` before the request even reaches the proxy.

## 2. Service configuration

**How much setup should it take to debug three services out of 30?**

Suppose the application already reads `PRICING_SERVICE_URL` from its environment.
The debugger needs to keep the original destination while the application temporarily uses the proxy address.

- **Explicit route file.** Define the services in a file such as `debugger.yaml`. The mapping is easy to review, but it can drift from the application’s configuration.
- **Generated overrides.** Read selected service URLs and generate a separate `.env.debug`. Developers can inspect the changes before starting the application.
- **Process launcher.** A command such as `http-debugger run -- npm run dev` could apply overrides for one session. The debugger would also need to manage the child process.

Whichever option we choose, the other 27 services should keep working as usual. Ending the session should leave the original configuration intact.

## 3. Remote upstreams

**How should developers switch between a local service and a remote one?**

A developer might run the application and debugger locally, use a local pricing fixture, and send catalog and stock requests to staging.
Switching pricing to staging should leave the other routes alone.

Fixed upstream URLs make each destination easy to see.
Named environment profiles make it easier to switch a group of services together.
For a mixed setup, the inspector should show where each request actually went, especially before a replay.

## 4. Capture policy

**How can developers find an unexpected field without knowing its name in advance?**

In the [product page example](../README.md#three-successful-calls-one-broken-page), every service returns `200 OK`.
The useful clue is buried in the pricing response, where `amount` is `null`.
If the developer has to select that field before recording the request, they already need to know where the bug is.

| Option                | What it helps with                                       | Limitation                                                                 |
|-----------------------|----------------------------------------------------------|----------------------------------------------------------------------------|
| Metadata only         | Identifying slow calls and HTTP errors                   | A faulty payload can go unnoticed.                                         |
| Filtered payloads     | Inspecting everyday traffic with sensitive fields hidden | Filters can hide useful data or miss unfamiliar secrets.                   |
| Full local inspection | Exploring headers and bodies in a controlled session     | Captures can contain credentials or personal data and consume more memory. |

Visibility and retention are separate choices.
A developer might need the full response for five minutes while investigating a bug, yet only want a sanitized copy in local history.
The defaults for local and shared environments remain open.

## 5. Deployment and storage

**If the application runs in five replicas, how do we inspect all five from one dashboard?**

| Placement                          | Main consideration                                                                          |
|------------------------------------|---------------------------------------------------------------------------------------------|
| Separate process on the same VM    | The debugger can restart independently, but needs its own process management.               |
| Same container as the application  | Packaging is shared, so updating the debugger may require rebuilding the application image. |
| Sidecar in the same Kubernetes pod | Each replica gets a local proxy and its own stream of captures.                             |

A dashboard could query each running instance directly or read from a shared store.
The difference matters when a pod disappears midway through an investigation.

In-memory captures disappear with the process.
A local SQLite file can survive a restart if its storage survives too.
A shared store keeps previously delivered captures available across replicas, at the cost of managing access, retention and delivery failures.
