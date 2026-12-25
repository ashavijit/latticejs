# Persistent Job Queues

Background processing with delayed scheduling, idempotency keys, configurable concurrency, automatic retries with exponential backoff, dead-letter isolation, crash recovery, and first-class graph inspection.

**Package:** `latticejs-events` · **Exports:** `QueuesModule`, `JOB_QUEUE`, `defineQueue`, `JobQueue`, `InMemoryRepository`

---

## Registering queues & workers

Declare strongly typed job queues using `dto()` payload validation and attach worker handlers inside `QueuesModule.forRoot()`:

```ts
import { dto, string } from "latticejs-data"
import { defineQueue, QueuesModule } from "latticejs-events"

export const SendReceiptQueue = defineQueue(
  "send-receipt",
  dto({ orderId: string(), email: string() }, { name: "SendReceiptJob" }),
)

export const AppWorkers = QueuesModule.forRoot({
  pollMs: 15,
  workers: [
    {
      queue: SendReceiptQueue,
      concurrency: 4,
      handle: async ({ payload }) => {
        await mailer.send(payload.email, payload.orderId)
      },
    },
  ],
})
```

---

## Enqueuing, retries & idempotency

Inject `JOB_QUEUE` (`JobQueue`) into any service or HTTP handler to enqueue background jobs durably:

```ts
await jobQueue.enqueue(SendReceiptQueue, {
  orderId: "ord_123",
  email: "ada@example.com",
}, {
  idempotencyKey: "receipt:ord_123",
  delayMs: 500,
})
```

Key runtime guarantees:

- **Idempotency keys:** Re-enqueuing a job with the same `idempotencyKey` deduplicates duplicate triggers safely.
- **Retry & Dead-Letter Queue (DLQ):** Failed executions follow `resolveRetry` backoff policies (`DEFAULT_RETRY`) and move terminal failures to DLQ status with error diagnostics preserved.
- **Graph & Doctor integration:** Every queue registers a `QueueNode` in the `ApplicationGraph`. If a queue has no active worker attached anywhere in the module graph, `lattice doctor` flags `workerless-queue`.
- **Storage swappability:** Runs against `InMemoryRepository` in Vitest and backed repositories (`PostgresRepository`) in production without changing worker signatures.
