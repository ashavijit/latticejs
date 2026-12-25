# Transactional Outbox and Saga Workflows

Never risk losing an event when a database commits or leaving partial distributed state when step 3 fails. `latticejs-events` provides guaranteed outbox delivery and compensating workflows.

**Package:** `latticejs-events` · **Exports:** `EventBus`, `Outbox`, `publishAfterCommit`, `defineWorkflow`, `WorkflowEngine`

---

## Transactional Outbox

Write domain mutations and `OutboxRecord` rows inside the exact same `Transaction`, then relay uncommitted records asynchronously with exponential retry and dead-letter handling:

- `InMemoryRepository` validates outbox state transitions in fast unit tests.
- External relays (`adapter-redis`, `adapter-nats`, `adapter-kafka`, `adapter-sqs`) fan events out across processes via `EventBus` without altering subscriber code.

---

## Compensating Workflows (Sagas)

Declare multi-step business flows with `defineWorkflow()`, pairing forward `run` handlers with reverse `compensate` handlers:

- Every step transition persists state to `WorkflowStore` (`InMemoryWorkflowStore` or DB repository).
- If any step fails, `WorkflowEngine` unwinds completed steps in exact reverse order through their `compensate` handlers.
- In-flight workflows interrupted by process restart resume cleanly from their last persisted checkpoint.
