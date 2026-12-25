# @latticejs/events

Typed events with validated payloads, at-least-once delivery, retry, dead-lettering and a
transactional outbox.

**Status:** Implemented and tested · **Written from the code, 2026-08-23** · Depends on core + data

---

## Declaring events

```ts
export const UserCreated = event("UserCreated", {
  userId: uuid(),
  email: email(),
})

const instance = UserCreated({ userId, email })   // validates HERE — producer gets the 422-class error
```

The definition doubles as the typed constructor. Instances are frozen, serializable, and
carry `id`, `occurredAt`, and the emitting context's correlation ids — so a handler's log
lines join the request that caused them. `UserCreated.from(payload, meta)` re-validates on
replay; `UserCreated.is(instance)` narrows.

## Consuming — two styles, identical graph nodes

```ts
@Injectable({ deps: [Mailer] })
class WelcomeEmails {
  constructor(private readonly mailer: Mailer) {}

  @OnEvent(UserCreated, { retry: { attempts: 5 } })
  async send(event: EventInstance<Infer<typeof UserCreated.contract>>, ctx: Context) {
    await this.mailer.welcome(event.payload.email)
  }
}
```

```ts
export const AuditTrail = defineHandler({
  name: "AuditTrail",
  event: UserCreated,
  handle: (event, ctx) => ctx.logger.info("user created", { id: event.payload.userId }),
})
```

Handlers are ordinary providers, discovered from the Application Graph — `lattice graph`
shows every event with its consumers (`consumes` edges), and a handler in an unimported
module is correctly not wired. Each delivery runs in a fresh request scope inside
`runInContext`, so request-scoped dependencies work and `ctx` carries the producer's
correlation.

## The bus

```ts
@Module({ imports: [EventsModule.forRoot({ events: [UserCreated], retry: { attempts: 3 } })] })
class AppModule {}

const bus = await app.resolve(EVENT_BUS)
await bus.emit(UserCreated({ userId, email }))
```

- **At-least-once, isolated failure**: `emit()` resolves once every subscriber has handled
  or been dead-lettered. A failing handler is retried per its policy (default 3 attempts,
  50 ms doubling), then parked — it never fails the emitter or sibling handlers.
- `bus.deadLetters()` lists parked deliveries; `bus.replayDeadLetters()` re-delivers with a
  fresh budget. `bus.stats()` for metrics.
- Emissions before startup finishes are buffered and flushed when handlers are wired.
- Distributed brokers (Redis/Kafka/NATS) implement the same `Subscription` contract as
  adapters — out of this package, per CANON.

## Transactional outbox

```ts
const outbox = new Outbox(db.repository("outbox"), bus, { pollMs: 250 })

await db.transaction(async (tx) => {
  const user = await users.create(input, tx)
  await outbox.publish(UserCreated({ userId: user.id, email }), { transaction: tx })
})
// rollback → the event never existed; commit → durable before anything is delivered
outbox.start()   // polling relay: oldest-first, re-validated through registered definitions
```

The guarantee, stated honestly: **at-least-once**. `attempts` is incremented before
emitting, so a crash between emit and mark re-delivers — treat `event.id` as the
idempotency key. For fire-and-forget effects that must merely never happen on rollback,
`publishAfterCommit(tx, bus, instance)` is the lightweight sibling (lost on crash, safe on
rollback).

## Workflows — durable, compensating orchestration

```ts
const ProvisionTenant = defineWorkflow({
  name: "provision-tenant",
  trigger: TenantSignedUp,                       // starts a run per event, payload as input
  steps: [
    {
      name: "create-schema",
      run: ({ input, runId }) => schemas.create(input.tenantId, { idempotencyKey: runId }),
      compensate: ({ input }) => schemas.drop(input.tenantId),
    },
    {
      name: "send-welcome",
      retry: { attempts: 5 },
      run: ({ input, results }) => mailer.welcome(input.email),
    },
  ],
})

@Module({
  imports: [
    EventsModule.forRoot({ events: [TenantSignedUp] }),
    WorkflowsModule.forRoot({ workflows: [ProvisionTenant], store: db.repository("workflow_runs") }),
  ],
})
class AppModule {}
```

Steps run in order; each result is persisted under the step's name and visible to later
steps via `results`. When a step fails past its retries, completed steps' `compensate`
hooks run in reverse (the saga pattern), and the run ends `"compensated"` — or `"failed"`
when a compensation itself threw, which flags manual intervention. `WorkflowFailed`
carries the full post-mortem: failing step, cause, compensation errors.

**Every transition is persisted before the engine acts on it.** That is what makes
`engine.resume()` honest: after a crash, a run continues from its recorded step with its
recorded retry budget, and a run that died mid-unwind finishes compensating.
`WorkflowsModule` sweeps for interrupted runs at startup (`resumeOnStart: false` to opt
out). The store is the same `Repository` contract the outbox uses — the in-memory store
for tests, the Postgres adapter's repository for production.

Semantics per step: **at-least-once** — a crash after a step's work but before its result
persisted re-runs that step. Steps use `runId` as their idempotency key. Triggered runs
derive `runId` from the event id, so the bus's at-least-once redelivery cannot start a
second run.

In the graph: each workflow is a `workflow:<name>` node listing its steps, with a
`triggers` edge from its trigger event — `lattice graph` and `app.config.metadata.json`
show both.

## Queues — persistent background jobs

```ts
const SendEmail = defineQueue("send-email", { to: string(), subject: string() })

@Module({
  imports: [
    QueuesModule.forRoot({
      store: db.repository("jobs"),                 // in-memory by default
      workers: [
        defineWorker({
          queue: SendEmail,
          concurrency: 4,
          retry: { attempts: 5 },
          handle: ({ payload, jobId }) => mailer.send(payload, { idempotencyKey: jobId }),
        }),
      ],
    }),
  ],
})
class AppModule {}

const jobs = await app.resolve(JOB_QUEUE)
await jobs.enqueue(SendEmail, { to: "a@example.com", subject: "Welcome" }, {
  delayMs: 5_000,                                   // scheduled jobs
  idempotencyKey: `welcome:${userId}`,              // enqueue-twice is a no-op
})
```

Payloads validate against the queue's contract **at enqueue time** — a malformed job blames
its producer, not a worker at 3am. Failed jobs stay in the store as `status: "failed"` with
their last error (the dead-letter surface); `jobs.retryFailed()` re-arms them. At startup
the module returns crashed `active` jobs to `pending`; shutdown stops polling and waits for
in-flight handlers.

Semantics: **at-least-once**, `jobId` as the idempotency key. The claim is read-then-update
— correct for single-process deployments; multiple polling replicas against one store need
atomic claims (`FOR UPDATE SKIP LOCKED`) and are out of scope for the built-in engine.

In the graph: each queue is a `queue:<name>` node with its worker count.

## AsyncAPI 3.0

`EventsModule.forRoot()` and `QueuesModule.forRoot()` automatically assemble an AsyncAPI 3.0.0 specification from declared events, queues, and WebSocket endpoints (`HttpModule.forRoot({ sockets })`). Read it programmatically via `asyncApiDocument(app.graph)` or `buildAsyncApiDocument(graph)`, or emit it via `lattice asyncapi`.
