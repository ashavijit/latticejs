# Persistent Job Queues

Reliable background execution featuring delayed jobs, idempotency keys, configurable per-worker concurrency, automatic retries with exponential backoff, dead-letter isolation, crash recovery, and native `QueueNode` inspection in the Application Graph.

**Package:** `latticejs-events` · **Exports:** `QueuesModule`, `JOB_QUEUE`, `defineQueue`, `JobQueue`, `InMemoryRepository`, `resolveRetry`

---

## 1. Defining Queues and Registering Workers

Declare strongly typed queues backed by `dto()` runtime payload validation and register concurrent worker processors through `QueuesModule.forRoot()`:

```ts
import { dto, string } from "latticejs-data"
import { defineQueue, QueuesModule } from "latticejs-events"

export const SendReceiptQueue = defineQueue(
  "send-receipt",
  dto({ orderId: string(), email: string() }, { name: "SendReceiptJob" }),
)

export const AppWorkersModule = QueuesModule.forRoot({
  pollMs: 15,
  workers: [
    {
      queue: SendReceiptQueue,
      concurrency: 4,
      handle: async ({ payload, job }) => {
        await mailer.sendOrderReceipt(payload.email, payload.orderId, job.attempt)
      },
    },
  ],
})
```

---

## 2. Enqueuing with Delays, Retries, and Idempotency Keys

Inject the `JOB_QUEUE` token into any controller, event handler, or application service to schedule asynchronous background jobs safely:

```ts
import { Inject } from "latticejs-core"
import { JOB_QUEUE, type JobQueue } from "latticejs-events"

export class OrderBillingService {
  static deps = [JOB_QUEUE]
  constructor(private readonly queue: JobQueue) {}

  async scheduleReceipt(orderId: string, email: string) {
    await this.queue.enqueue(
      SendReceiptQueue,
      { orderId, email },
      {
        idempotencyKey: `receipt:${orderId}`,
        delayMs: 250,
      },
    )
  }
}
```

---

## 3. Reliability & Tooling Guarantees

- **Idempotency protection:** Re-enqueuing a job sharing an active `idempotencyKey` prevents duplicate side effects cleanly.
- **Retry & Dead-Letter Queue (DLQ):** Transient exceptions retry according to `RetryOptions` (`resolveRetry`, `DEFAULT_RETRY`); exhausted attempts move deterministically to dead-letter status with full error diagnostics.
- **Graph & Doctor integration:** Every queue registers a `QueueNode` in the `ApplicationGraph`. If any declared queue lacks a registered worker in the application module tree, `lattice doctor` alerts with `workerless-queue`.
- **Zero-change test parity:** Vitest suites execute against `InMemoryRepository`, while production shares your persistent database `Repository` contract without changing handler signatures.
