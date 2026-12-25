# Transactional Outbox and Saga Workflows

Distributed systems frequently fail in the gap between committing a database transaction and publishing an event to a message broker — or mid-way through a multi-step checkout flow when step 3 throws after step 1 charged a card. `latticejs-events` solves both problems natively.

**Package:** `latticejs-events` · **Exports:** `EventsModule`, `EventBus`, `Outbox`, `publishAfterCommit`, `defineWorkflow`, `WorkflowsModule`, `WorkflowEngine`

---

## 1. Atomic Domain Writes + Transactional Outbox

Persist domain mutations and outbox event records inside the exact same `Transaction`, ensuring an event is emitted if and only if the database transaction commits cleanly:

```ts
import { dto, string, uuid } from "latticejs-data"
import { runTransaction } from "latticejs-data"
import { event, Outbox, publishAfterCommit } from "latticejs-events"

export const OrderPlaced = event(
  "order.placed",
  dto({ orderId: uuid(), email: string() }, { name: "OrderPlaced" }),
)

await runTransaction(db, async (tx) => {
  await ordersRepo.insert(order, { transaction: tx })
  await Outbox.record(tx, OrderPlaced.from({ orderId: order.id, email: order.email }))
})
```

Uncommitted crashes leave zero phantom events in Kafka/NATS/SQS. Once committed, relays poll uncommitted records with exponential retry backoff and dead-letter handling (`DEFAULT_RETRY`), while `publishAfterCommit()` triggers low-latency immediate dispatch right after SQL commit.

---

## 2. Compensating Workflows (Durable Sagas)

Model multi-step workflows declaratively via `defineWorkflow()` — pairing forward execution logic with compensating rollback steps:

```ts
import { defineWorkflow, WorkflowsModule } from "latticejs-events"

export const OrderFulfillmentWorkflow = defineWorkflow("order-fulfillment")
  .step("reserve-inventory", {
    run: async (ctx) => inventory.reserve(ctx.input.orderId),
    compensate: async (ctx) => inventory.release(ctx.input.orderId),
  })
  .step("charge-card", {
    run: async (ctx) => billing.charge(ctx.input.orderId),
    compensate: async (ctx) => billing.refund(ctx.input.orderId),
  })
```

- Every completed step persists checkpoints into `WorkflowStore` (`InMemoryWorkflowStore` in tests, `Repository` in production).
- If `charge-card` throws, `WorkflowEngine` automatically runs `reserve-inventory`'s `compensate()` handler in exact reverse order.
- Crashed worker processes resume in-flight workflow instances cleanly from persisted state without losing compensation ordering.
