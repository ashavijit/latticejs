# @latticejs/http

## 0.2.0

### Minor Changes

- b15f5b6: First alpha: Application Graph runtime with five-scope DI, module visibility and multi-tenancy;
  radix-tree HTTP with contracts and built-in middleware; DTO/cache/database layer; the `lattice`
  CLI with generated `app.config.metadata.json`.
- 66e14ac: Background job queues and WebSockets.

  `@latticejs/events`: `defineQueue(name, shape?)` validates payloads at enqueue time;
  `JobQueue` persists jobs through the `Repository` contract with delayed jobs, per-worker
  concurrency, retry with backoff, a dead-letter surface (`retryFailed`), enqueue idempotency
  keys, and crash recovery. `QueuesModule.forRoot()` provides `JOB_QUEUE`, recovers and
  starts polling at startup, and stops gracefully. `InMemoryRepository<T>` is the shared
  default store.

  `@latticejs/http`: zero-dependency RFC 6455 WebSockets — `defineSocket({ path, authorize,
onConnect, onMessage, onClose })` on `HttpModule.forRoot({ sockets })`, with rooms,
  hub broadcast via the `SOCKETS` token, protocol-correct close codes, fragmentation
  reassembly, and pre-drain shutdown. Custom adapters opt in via `HttpAdapter.onUpgrade`.

  The graph gains `QueueNode`s (`queue:<name>`, worker counts) via the `addQueues` plugin
  hook; socket endpoints appear as `WS <path>` route nodes. CLI metadata counts and lists
  queues.

### Patch Changes

- 202a216: Close the A5 HTTP overhead budget: payload overhead is now ~14% over raw `node:http`
  (budget 15%; 61.6% at first measurement), with absolute throughput up 18%.

  `@latticejs/core` adds `Context.hasState` — whether the lazy `state` map has been touched —
  and lets `CreateContextOptions.signal` be a thunk built on first read; trace/span ids are
  now minted lazily too.

  `@latticejs/http` batches response headers into a single `writeHead`, passes string bodies
  through to `end(string)` for a merged header+body write, defers the per-request
  `AbortController`, client-disconnect link, and query/ip/protocol parsing until first read,
  skips ETag/compression policy lookups when no stage touched `ctx.state`, and drops the
  dispatch chain's extra async frames and final flush wait.

- Updated dependencies [b15f5b6]
- Updated dependencies [202a216]
- Updated dependencies [66e14ac]
- Updated dependencies [ef16148]
  - @latticejs/core@0.2.0
  - @latticejs/data@0.2.0
