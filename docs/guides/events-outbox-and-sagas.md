# Domain Events, Outbox & Sagas

Distributed backends fail in partial ways: a database transaction commits right before the message broker disconnects, or step 3 of a checkout flow fails after inventory was reserved and the card was charged. `latticejs-events` solves both problems natively with schema-validated domain events, retry + dead-letter queues, atomic transactional `Outbox`, and crash-resumable compensating workflows (`WorkflowEngine`).

## 1. Typed Domain Events (`event()`) & `EventBus`

Declare events using `dto()` schemas via `event(name, shape)`. Payloads are validated when constructed, meaning a producer bug fails loudly at emission rather than corrupting consumers three hops downstream. Active `AsyncLocalStorage` `correlation` (`requestId`, `traceId`, `spanId`) attaches automatically.

```ts
import { event } from "latticejs-events"
import { integer, string, uuid } from "latticejs-data"

export const OrderPlaced = event("OrderPlaced", {
  orderId: uuid(),
  customerEmail: string(),
  sku: string(),
  quantity: integer().min(1),
  amountCents: integer().min(1),
})

export const OrderCompensated = event("OrderCompensated", {
  orderId: uuid(),
  reason: string(),
})
```

### Subscribing via `@OnEvent` or `defineHandler`

Register classes or functional handlers and import `EventsModule.forRoot({ events: [...] })`:

```ts
import { Injectable } from "latticejs-core"
import { OnEvent } from "latticejs-events"
import { OrderPlaced } from "./contracts.js"

@Injectable({ deps: [AnalyticsClient] })
export class OrderMetricsSubscriber {
  constructor(private readonly analytics: AnalyticsClient) {}

  @OnEvent(OrderPlaced, {
    retry: { attempts: 3, delayMs: (attempt) => Math.min(2_000, 100 * 2 ** (attempt - 1)) },
  })
  async handlePlaced(evt: ReturnType<typeof OrderPlaced>): Promise<void> {
    await this.analytics.track("order_placed", {
      orderId: evt.payload.orderId,
      amountCents: evt.payload.amountCents,
      requestId: evt.correlation?.requestId,
    })
  }
}
```

### Delivery Semantics & Dead Letters

- **`EventBus.emit()` guarantee:** `emit()` waits until every subscriber finishes or exhausts its retry budget (`RetryOptions`: `{ attempts?, delayMs? }`, defaulting to 3 attempts with `Math.min(1_000, 50 * 2 ** (attempt - 1))`). Failing handlers isolate from sibling handlers and move to the bus dead-letter list (`bus.deadLetters()`, `bus.replayDeadLetters()`).
- **Bootstrap buffering:** Events emitted during module initialization before `EventBus.start()` buffer up to `maxBuffer` (`10,000` default) and flush automatically once subscribers bind.

## 2. Atomic Transactional `Outbox`

Never call `await db.create(...)` followed by a separate `await bus.emit(...)` — a process crash or network blip in between creates silent divergence. Instead, pass the active `Transaction` to `outbox.publish(evt, { transaction: tx })`:

```ts
import { Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from "latticejs-core"
import { DATABASE, type Database, MemoryDatabase, MemoryRepository, type Repository } from "latticejs-data"
import { EVENT_BUS, type EventBus, Outbox, type OutboxRecord } from "latticejs-events"
import { OrderPlaced } from "./contracts.js"

@Injectable({ deps: [DATABASE, EVENT_BUS] })
export class OrdersService implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #outbox: Outbox

  constructor(private readonly db: Database, bus: EventBus) {
    const outboxRepo = new MemoryRepository<OutboxRecord>(
      db instanceof MemoryDatabase ? db : new MemoryDatabase(),
      "lattice_outbox",
    )
    this.#outbox = new Outbox(outboxRepo, bus, { pollMs: 50, batch: 50, maxAttempts: 10 })
  }

  onApplicationBootstrap(): void {
    this.#outbox.start()
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#outbox.stop()
  }

  async placeOrder(input: { email: string; sku: string; qty: number; cents: number }) {
    return this.db.transaction(async (tx) => {
      const orderId = crypto.randomUUID()
      // 1. Write domain row
      await tx.execute({ text: "INSERT INTO orders VALUES ($1, $2)", params: [orderId, input.email] })
      // 2. Write outbox row inside the same transaction
      await this.#outbox.publish(
        OrderPlaced({
          orderId,
          customerEmail: input.email,
          sku: input.sku,
          quantity: input.qty,
          amountCents: input.cents,
        }),
        { transaction: tx },
      )
      return { orderId }
    })
  }
}
```

If `tx` rolls back, the outbox row vanishes cleanly. Once committed, `Outbox` delivers **at-least-once**; write idempotent handlers keyed on `event.id`.

## 3. Compensating Saga Workflows (`defineWorkflow` + `WorkflowEngine`)

Multi-step business flows persist every state transition (`running`, `completed`, `compensating`, `compensated`, `failed`) before advancing. When any forward step exhausts `retry`, `WorkflowEngine` automatically runs `compensate()` callbacks in **strict reverse step order**:

```ts
import { defineWorkflow } from "latticejs-events"
import { OrderPlaced } from "./contracts.js"

export const OrderFulfillmentWorkflow = defineWorkflow<{
  orderId: string
  sku: string
  quantity: number
  cardToken: string
}>({
  name: "order-fulfillment",
  trigger: OrderPlaced,
  steps: [
    {
      name: "reserve-inventory",
      run: async ({ input }) => reserveStock(input.sku, input.quantity),
      compensate: async ({ input }) => releaseStock(input.sku, input.quantity),
    },
    {
      name: "charge-payment",
      retry: { attempts: 2, delayMs: () => 25 },
      run: async ({ input }) => chargeCard(input.cardToken, input.orderId),
      compensate: async ({ result }) => refundCharge((result as { chargeId: string }).chargeId),
    },
    {
      name: "create-shipment",
      run: async ({ input }) => dispatchCarrier(input.orderId),
    },
  ],
})
```

Wire workflows once in your root module via `WorkflowsModule.forRoot({ workflows: [OrderFulfillmentWorkflow] })`. If the process restarts mid-run or mid-compensation, `workflowEngine.resumeIncomplete()` picks up cleanly from the persisted `currentStep` and retry budget.

## Writing Idempotent Consumers & Compensations

Because `Outbox`, `EventBus`, and `WorkflowEngine` all enforce **at-least-once** delivery (a pod dying immediately after charging a card or sending a webhook before checkpointing re-runs the step once restarted), make handlers and `compensate()` functions safely repeatable:

1. **Deduplicate event handlers on `event.id`:** Record processed `event.id` keys inside a Postgres unique constraint or Redis `SETNX` gate before applying side effects.
2. **Pass `runId` / `event.id` as idempotency keys to external APIs:** Forward `` `pay_\${input.orderId}` `` directly to Stripe or Adyen inside `run()` so retried step executions never double-charge customers.
3. **Inspect dead letters and compensate failures programmatically:**
   - Call `bus.deadLetters()` (`maxDeadLetters: 1_000` default) to surface failed event metadata (`event`, `handler`, `attempts`, `error`, `failedAt`) onto admin dashboards, and retry with `await bus.replayDeadLetters()`.
   - Handle `WorkflowFailed` exceptions (`error.runId`, `error.step`, `error.compensated`, `error.compensationErrors`) whenever manual workflows throw after partial unwind failures.

### Verifying Outbox Rollback & Compensation in Vitest

Inside integration suites, drive `await outbox.relayOnce()` manually or wait via `vi.waitFor()` after posting triggering HTTP requests:

```ts
import { WorkflowFailed } from "latticejs-events"

try {
  await workflowEngine.start(OrderFulfillmentWorkflow, {
    orderId: "ord_123",
    sku: "sku-pro",
    quantity: 1,
    cardToken: "decline",
  })
} catch (error) {
  if (error instanceof WorkflowFailed) {
    console.log({
      runId: error.runId,
      failedStep: error.step,          // "charge-payment"
      compensated: error.compensated,  // true ("reserve-inventory" unwound)
      compensationErrors: error.compensationErrors,
    })
  }
}
```

## Related Reading

- [Messaging Bridges (Redis, NATS, Kafka, SQS)](/docs/adapters/messaging-adapters) — Distribute `EventBus` emissions across pods transparently.
- [Job Queues & WebSockets](/docs/guides/queues-and-websockets) — Background queue workers and real-time socket broadcasts.
- [Reference Example: `examples/event-driven`](/docs/getting-started/examples) — Inspect the working end-to-end Orders/Billing/Notifications pipeline.
