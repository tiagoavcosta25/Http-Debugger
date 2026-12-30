# Roadmap

HTTP Debugger has a working local proxy prototype.
The first two milestones take the project from inspecting a single HTTP exchange in a terminal to diagnosing a page failure across several services.

## 1. Working proxy

Start with one local pricing service.
The goal is to prove that developers can inspect an exchange without changing what the application receives.

- [x] Set up a Node.js and TypeScript proxy with a local `POST /quote` test service.
- [x] Stream requests and responses, keep recent captures in memory and display them in the terminal.
- [x] Test overlapping calls, upstream errors and capture failures.
- [x] Add verified setup and run instructions to the README.

**Done when** the [forwarding checks](requirements.md#how-to-verify-forwarding) pass, including overlapping calls with the same correlation ID and a failed capture write.

## 2. Inspection MVP

Make it possible to spot a faulty response among several calls that all returned `200 OK`.

- [ ] Choose how to [route requests](open-decisions.md#1-routing) and [configure services](open-decisions.md#2-service-configuration) for an application with many dependencies.
- [ ] Connect the catalog, pricing and stock services to the proxy.
- [ ] Build a local inspection API and a React timeline with correlation filtering and exchange details.
- [ ] Show the dropped-capture count and let developers clear completed exchanges while traffic continues.
- [ ] Measure the overhead of forwarding and capture under the same workload.

**Done when** a developer can use the dashboard to identify the missing price in the [timeline check](requirements.md#how-to-verify-the-timeline), even when two pricing requests overlap.

The check uses local fixtures. How a local proxy connects to [remote services](open-decisions.md#3-remote-upstreams) and where the [proxy itself runs](open-decisions.md#5-deployment-and-storage) are separate design decisions.

## After the MVP

The next three milestones are candidates. Their order will depend on what developers need most after trying the inspection workflow.

### 3. Local history

Let developers reopen a debugging session after a restart.
Explore SQLite for local storage, decide which fields can be saved and set limits on disk usage and retention.

**Done when** a developer can reopen and delete a saved session, and a failed disk write leaves application traffic unaffected.

### 4. Request replay and response mocking

Replay sends an edited request to a configured test service and keeps the original response for comparison.
Mocking changes what the application receives on its next matching call.

**Done when** a developer can replay a pricing request, then try a one-use mock that replaces `null` with a number.
The next page reload should use the mock, and the following reload should reach the pricing service again.

### 5. Webhook inspection

Receive an event from a local test producer, inspect the delivery and send it again to a test handler.
Keep the outcome of each attempt.

**Done when** a developer can reproduce a handler failure, fix the code and verify the fix with the saved event, without asking the producer to send it again.
