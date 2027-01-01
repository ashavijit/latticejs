# latticejs-cli

## 0.1.1

### Patch Changes

- Updated dependencies
  - latticejs-core@0.1.1
  - latticejs-devtools@0.1.1

## 0.3.0

### Minor Changes

- a5b173d: Phase 4 graph tooling, adapters, ORM recipes, and full reference examples:

  - `latticejs-devtools`: Full Mermaid/DOT graph rendering (`renderGraphMermaid`, `renderGraphDot`), self-contained HTML and live Devtools UI (`renderDevtoolsHtml`, `createDevtoolsHandler`), static TypeScript AST analyzer (`analyzeProject`, `reconcileGraphs`, `buildArtifacts`).
  - `latticejs-core`: AOT runtime manifest verification and bootstrap (`bootAot`, `verifyAotManifest`, `computeGraphChecksum`, `LATTICE_AOT_STALE_ARTIFACT`).
  - `latticejs-events` & `latticejs-http`: AsyncAPI 3.0.0 generation (`buildAsyncApiDocument`, `asyncApiDocument`) covering events, queues, and WebSocket endpoints.
  - `latticejs-cli`: `lattice asyncapi`, `lattice ui`, `lattice graph --format=html`, `lattice dev --ui`, and `lattice build --static` emitting `aot.manifest.json`.
  - Adapters: `latticejs-adapter-bun`, `latticejs-adapter-express`, `latticejs-adapter-kafka`, `latticejs-adapter-sqs`, and NATS JetStream (`JetStreamClient`, `JetStreamEventBridge`) in `latticejs-adapter-nats`.
  - Reference apps & ORM integrations under `examples/{rest-api,saas,event-driven,orm-integrations}`.

### Patch Changes

- Updated dependencies [a5b173d]
  - latticejs-core@0.3.0
  - latticejs-devtools@0.3.0

## 0.2.0

### Minor Changes

- b15f5b6: First alpha: Application Graph runtime with five-scope DI, module visibility and multi-tenancy;
  radix-tree HTTP with contracts and built-in middleware; DTO/cache/database layer; the `lattice`
  CLI with generated `app.config.metadata.json`.

### Patch Changes

- 66e14ac: Background job queues and WebSockets.

  `latticejs-events`: `defineQueue(name, shape?)` validates payloads at enqueue time;
  `JobQueue` persists jobs through the `Repository` contract with delayed jobs, per-worker
  concurrency, retry with backoff, a dead-letter surface (`retryFailed`), enqueue idempotency
  keys, and crash recovery. `QueuesModule.forRoot()` provides `JOB_QUEUE`, recovers and
  starts polling at startup, and stops gracefully. `InMemoryRepository<T>` is the shared
  default store.

  `latticejs-http`: zero-dependency RFC 6455 WebSockets — `defineSocket({ path, authorize,
onConnect, onMessage, onClose })` on `HttpModule.forRoot({ sockets })`, with rooms,
  hub broadcast via the `SOCKETS` token, protocol-correct close codes, fragmentation
  reassembly, and pre-drain shutdown. Custom adapters opt in via `HttpAdapter.onUpgrade`.

  The graph gains `QueueNode`s (`queue:<name>`, worker counts) via the `addQueues` plugin
  hook; socket endpoints appear as `WS <path>` route nodes. CLI metadata counts and lists
  queues.

- ef16148: Durable, compensating workflows. `defineWorkflow()` declares ordered steps with optional
  per-step retry and `compensate` hooks; `WorkflowEngine` persists every transition through
  the same `Repository` contract the outbox uses, unwinds completed steps in reverse on
  failure (saga), and `resume()` picks interrupted runs back up after a crash — including
  mid-compensation. `WorkflowsModule.forRoot()` provides the engine, subscribes event
  triggers (run ids derived from event ids, so redelivery cannot double-start), and sweeps
  for interrupted runs at startup.

  The Application Graph gains first-class `WorkflowNode`s (`workflow:<name>`, steps,
  trigger) and a `triggers` edge kind; plugins contribute them via the new `addWorkflows`
  setup hook. `lattice graph` metadata counts and lists workflows.

- Updated dependencies [accf415]
- Updated dependencies [b15f5b6]
- Updated dependencies [202a216]
- Updated dependencies [66e14ac]
- Updated dependencies [ef16148]
  - latticejs-devtools@0.2.0
  - latticejs-core@0.2.0
