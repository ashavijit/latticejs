---
"@latticejs/core": minor
"@latticejs/events": minor
"@latticejs/http": minor
"@latticejs/cli": patch
---

Background job queues and WebSockets.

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
