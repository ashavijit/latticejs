# API Reference: `latticejs-events`

`latticejs-events` provides typed schema-validated domain events (`event()`), an in-process `EventBus` with dead-letter queues and exponential backoff retries, an atomic transactional `Outbox`, persistent worker queues (`JobQueue`), crash-resumable compensating workflows (`WorkflowEngine`), and AsyncAPI 3.0 generation.

```bash
npm install latticejs-core latticejs-data latticejs-events
```

---

## Domain Events & `EventBus`

### `event(name, shape, options?)`

Creates an `EventDefinition<S>` factory that validates payloads on construction and captures ambient `AsyncLocalStorage` correlation (`requestId`, `traceId`, `spanId`).

- `evtDef(payload): EventInstance` — Validates with `Dto.parse` and freezes `{ name, id, occurredAt, payload, correlation }`.
- `evtDef.from(payload, meta?)` — Reconstructs serialized events (e.g., from outbox rows or broker envelopes).
- `evtDef.is(instance)` — Type guard narrowing an `EventInstance`.
- `evtDef.contract` — Underlying `Dto<S>` exported to AsyncAPI components.

### `EventsModule.forRoot(options?)` & Handlers

- **`EventsModule.forRoot({ events, busOptions })`:** Registers `EVENT_BUS` globally, auto-subscribes handlers discovered on module providers, and contributes event nodes + AsyncAPI schemas into `ApplicationGraph`.
- **`@OnEvent(eventDef, { retry? })`** (decorator) / **`defineHandler({ event, retry?, handle })`** (functional).
- **`EventBus` methods:**
  - `emit(instance): Promise<void>` — Dispatches concurrently to subscribers with retry policies; failed deliveries move to dead letters without throwing back to caller.
  - `subscribe(eventDefOrName, handler, options?)`
  - `deadLetters(): readonly DeadLetter[]` / `replayDeadLetters()` / `clearDeadLetters()`
  - `stats(): EventBusStats` (`{ emitted, delivered, retried, deadLettered }`)

---

## Transactional `Outbox`

`new Outbox(repository, bus, options?)` guarantees atomic write-and-publish when paired with a `Transaction`:

- **Options (`OutboxOptions`):** `pollMs` (`250`, min `10`), `batch` (`50`), `maxAttempts` (`10`), `logger`.
- **`outbox.publish(instance, { transaction? }): Promise<void>`** — Inserts `OutboxRecord` inside the transaction.
- **`outbox.start()` / `outbox.stop()` / `outbox.relayOnce(): Promise<number>`** — Polls undelivered records and emits onto `EventBus`, marking rows `deliveredAt` afterwards (or recording `failedAt` / `lastError` past `maxAttempts`).
- **`publishAfterCommit(tx, outbox, instance)`** — Helper enrolling post-commit publish when appropriate.

```ts
import { event, Outbox, type OutboxRecord } from "latticejs-events"
import { MemoryDatabase, MemoryRepository, string, uuid } from "latticejs-data"

const UserSignedUp = event("UserSignedUp", { userId: uuid(), email: string() })

// Wire inside a database transaction:
await db.transaction(async (tx) => {
  await usersRepo.create({ id, email }, tx)
  await outbox.publish(UserSignedUp({ userId: id, email }), { transaction: tx })
})
```

---

## Persistent Queues (`QueuesModule`, `defineQueue`, `defineWorker`, `JobQueue`)

- **`defineQueue(name, shape)`:** Declares a typed queue definition (`QueueDefinition`).
- **`defineWorker({ queue, handle, concurrency?, retry? })`:** Declares a typed worker with inferred `JobContext<Payload>` (`jobId`, `queue`, `attempt`, `correlation`).
- **`QueuesModule.forRoot({ workers, repository?, pollMs?, leaseMs?, shutdownTimeoutMs?, retry? })`:** Registers `JOB_QUEUE` globally and emits `QueueNode` entries into `ApplicationGraph`.
- **`JobQueue` methods:**
  - `enqueue(queueDef, payload, { idempotencyKey?, delayMs?, correlation? }): Promise<JobRecord>`
  - `recoverStaleJobs({ force? }): Promise<number>`
  - `start()` / `stop()`

---

## Compensating Workflows (`WorkflowsModule`, `defineWorkflow`, `WorkflowEngine`)

- **`defineWorkflow({ name, trigger?, steps, retry? })`:**
  - Each step declares `{ name, retry?, run(args), compensate?(args) }`.
- **`WorkflowsModule.forRoot({ workflows, store?, engineOptions? })`:** Registers `WORKFLOW_ENGINE` globally and emits `WorkflowNode` (`trigger`, `steps`) into `ApplicationGraph`.
- **`WorkflowEngine` methods:**
  - `start(workflowDef, input, { runId?, correlation? }): Promise<WorkflowRunRecord>`
  - `resumeIncomplete(): Promise<readonly WorkflowRunRecord[]>` — Resumes interrupted forward runs and unfinished LIFO compensations from durable store.
  - Throws `WorkflowFailed` containing `runId`, `step`, `compensated`, and `compensationErrors` if forward execution fails past retries.

---

## AsyncAPI 3.0 & Retry Configuration

- **`asyncApiDocument(graph)` / `buildAsyncApiDocument(graph, info?)`:** Synthesizes AsyncAPI `3.0.0` documents across events, queues, and WebSocket definitions.
- **`RetryOptions`:** `{ attempts?: number; delayMs?: (attempt: number) => number }` (`DEFAULT_RETRY`: 3 attempts, `Math.min(1_000, 50 * 2 ** (attempt - 1))`; resolved via `resolveRetry(options, fallback)`).

---

## Durable Storage Adapters (`InMemoryRepository`, `InMemoryWorkflowStore`)

Both `Outbox` and `JobQueue` depend exclusively on Lattice's generic `Repository<OutboxRecord>` / `Repository<JobRecord>` contract, while `WorkflowEngine` persists step transitions cleanly through any store implementing `WorkflowRunRecord` persistence (`InMemoryWorkflowStore` in development/testing, or `PostgresRepository<WorkflowRunRecord>` in production).

### Custom Retry with Jitter Example

Since `DEFAULT_RETRY` is deliberately jitter-free for deterministic test timings, supply bounded exponential backoff with randomized jitter in production deployments to prevent synchronized thundering-herd retries against downstream webhooks or payment APIs:

```ts
import { type RetryOptions } from "latticejs-events"

export const jitteredRetry: RetryOptions = {
  attempts: 5,
  delayMs: (attempt) => {
    const base = Math.min(30_000, 100 * 2 ** (attempt - 1))
    return Math.round(base * (0.5 + Math.random() * 0.5))
  },
}
```

### Programmatic Outbox & Workflow Inspection

- `await outbox.relayOnce()` — Executes one deterministic synchronous poll batch (essential inside fast Vitest assertions instead of arbitrary `setTimeout` sleeps).
- `await workflowEngine.start(WorkflowDef, input, { runId })` — Supplies an explicit `runId` idempotency key so duplicate webhook triggers reuse the existing run record rather than duplicating side effects.
- `WorkflowRunRecord.status`: `"running" | "completed" | "compensating" | "compensated" | "failed"`.
- `WorkflowRunRecord.attemptStatus`: `"idle" | "running" | "failed"`, preserving partial step retry budgets across container crashes.

### Event Schema Evolution with `event.from()`

When replaying historical outbox rows or broker messages stored during older deployments, validate safely using `UserSignedUp.from(rawPayload, { id, occurredAt, correlation })`. Invalid historical frames throw `ValidationError` immediately before entering domain handlers.

## Related Reading

- [Domain Events, Outbox & Sagas](/docs/guides/events-outbox-and-sagas) — Full production reliability patterns.
- [Job Queues & WebSockets](/docs/guides/queues-and-websockets) — Lease recovery and worker tuning.
- [Messaging Bridges (NATS, Kafka, SQS, Redis)](/docs/adapters/messaging-adapters) — Scaling events beyond one process.
