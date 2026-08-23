# Phase 2 — Events, Cache, Database, OpenAPI, Testing, Observability, Health

> **Superseded for status.** This file was generated before implementation; the API it
> describes changed while being built (notably: no parameter decorators exist). For what is
> actually implemented and what is next, read [`STATUS.md`](STATUS.md). CANON still rules on
> decisions; treat the work packages here as historical planning input.

Work packages that take LatticeJS from "a DI + HTTP framework" to "a runtime you can run a production service on".

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## Scope

Phase 2 delivers `@latticejs/events`, the `database` and `cache` areas of `@latticejs/data`,
OpenAPI 3.1 generation in `@latticejs/http`, the testing kit (as subpath exports, not a seventh
package), and the observability + health subsystems in `@latticejs/devtools`.

Everything here obeys [CANON](../CANON.md) §2 (six packages), §3 (the graph is the IR) and §4
(dual authoring API). Nothing in phase 2 introduces a new npm package, a new CLI command, or a
new decorator strategy.

Entry condition: [Phase 1](./03-phase-1.md) exit checklist is green — the MVP program in CANON
§17 runs, and the decorator and decorator-free forms emit byte-identical `graph.json`.

```text
                     Application Graph (from phase 1)
                                  │
        ┌──────────────┬──────────┴──────────┬──────────────┐
        │              │                     │              │
   EventNode[]    RouteNode[] + DTOs    ProviderNode[]   ModuleNode[]
        │              │                     │              │
   ┌────▼────┐   ┌─────▼──────┐        ┌─────▼─────┐  ┌─────▼──────┐
   │ EventBus│   │  OpenAPI   │        │ Database  │  │  Health +  │
   │ handlers│   │  3.1 doc   │        │ Cache     │  │  OTel      │
   │ DLQ     │   │ Swagger UI │        │ UnitOfWork│  │  logging   │
   └─────────┘   └────────────┘        └───────────┘  └────────────┘
```

New numbers this phase must hit:

| Budget                                             | Target      |
| -------------------------------------------------- | ----------- |
| In-memory event publish → handler start (p99)       | < 1 ms      |
| `cache.getOrSet` overhead over raw adapter `get`    | < 40 µs     |
| OpenAPI generation for 200 routes                   | < 120 ms    |
| `createTestApp()` boot for the rest-api example     | < 40 ms     |
| Observability enabled → HTTP overhead increase      | < 4 %       |
| Coverage: `data` lines                              | ≥ 90 %      |
| Coverage: `events`, `devtools` lines                | ≥ 80 %      |

---

## Work packages

### P2-01 · Event contracts (`event()`) and the `EventNode`

**Goal** — An event is a named DTO. Declaring one puts an `EventNode` in the graph before any
bus exists, so `lattice graph` can show events on an app with no adapters installed.

**Files**

```text
packages/events/src/event/event.ts                 event(), EventDefinition
packages/events/src/event/event-envelope.ts        Envelope<T> wire shape
packages/events/src/event/event-node.ts            graph node builder
packages/events/src/event/idempotency-key.ts       default key derivation
packages/events/src/index.ts
```

**Public API**

```ts
import { event } from "@latticejs/events"
import { string, email, Infer } from "@latticejs/data/dto"

export const UserCreated = event("UserCreated", {
  userId: string().uuid(),
  email: email(),
})

export type UserCreatedPayload = Infer<typeof UserCreated.payload>

// calling the definition builds a validated, envelope-ready message
const message = UserCreated({ userId: user.id, email: user.email })
```

```ts
type EventDefinition<T> = {
  readonly name: string                       // "UserCreated" — stable, part of the contract
  readonly payload: Dto<T>
  (input: T): EventMessage<T>
  idempotencyKey(fn: (payload: T) => string): EventDefinition<T>
  version(n: number): EventDefinition<T>      // name on the wire becomes "UserCreated.v2"
}

type EventEnvelope<T> = {
  id: string           // "evt_01J..." ULID, generated at publish
  name: string
  version: number
  payload: T
  idempotencyKey: string
  publishedAt: string  // ISO-8601
  traceparent?: string // W3C trace context, set when observability is on
  tenantId?: string
  attempt: number
}
```

The graph node is `event:UserCreated`, carrying `{ id, name, version, schemaId, publishedBy[],
handledBy[] }`. `schemaId` points into `schemas.json`, which is what lets the devtools event
explorer (phase 4) render the payload shape without loading user code.

**Tests**

- `event()` output validates on construction; invalid payload throws `AppError` with code
  `EVENT_PAYLOAD_INVALID` and `details` from `safeParse`.
- Default idempotency key = SHA-256 of `name + canonical-JSON(payload)`, truncated to 32 chars;
  stable across key ordering and across Node versions.
- `.version(2)` changes the wire name but not the node id.
- Graph snapshot test: an app with 3 events and 0 handlers still lists 3 `EventNode`s.

**Depends on** — phase 1 DTO core, graph builder.

**Size** — 2 days · ~450 LOC.

- [ ] `event()` factory + `EventDefinition` type
- [ ] envelope construction and ULID id generation
- [ ] canonical-JSON idempotency key derivation
- [ ] `EventNode` emission into the graph
- [ ] versioning (`.version(n)`) and wire-name resolution

---

### P2-02 · EventBus and the in-memory adapter

**Goal** — `ctx.events.emit()` and `ctx.events.publish()` work with zero configuration, on a bus
that has the same semantics the Redis/Kafka adapters will have to honour.

**Files**

```text
packages/events/src/bus/event-bus.ts               EventBus interface + implementation
packages/events/src/bus/dispatcher.ts              handler selection + concurrency
packages/events/src/bus/adapter.ts                 EventTransport interface
packages/events/src/adapters/in-memory.ts          built-in transport
packages/events/src/bus/event-context.ts           ctx wiring for handlers
```

**Public API**

```ts
interface EventBus {
  emit<T>(message: EventMessage<T>): Promise<void>                 // fire, await dispatch scheduled
  publish<T>(message: EventMessage<T>, opts?: PublishOptions): Promise<void>
  emitAndWait<T>(message: EventMessage<T>): Promise<HandlerResult[]> // testing / sagas
}

type PublishOptions = {
  transaction?: TransactionHandle   // phase 3 outbox path (CANON §10)
  delay?: Duration
  key?: string                      // partition key for ordered transports
}

interface EventTransport {
  readonly name: string
  publish(envelope: EventEnvelope<unknown>): Promise<void>
  subscribe(eventName: string, onMessage: (e: EventEnvelope<unknown>) => Promise<void>): Promise<Subscription>
  ack(envelope: EventEnvelope<unknown>): Promise<void>
  nack(envelope: EventEnvelope<unknown>, retryAfter: number): Promise<void>
  close(): Promise<void>
}
```

Semantics fixed here and binding on every adapter:

| Property            | Rule                                                                        |
| ------------------- | --------------------------------------------------------------------------- |
| Delivery            | At-least-once. Handlers must be idempotent; we give them the key.            |
| Ordering            | Per `key` only. No global ordering guarantee, ever.                          |
| Dispatch timing     | `emit()` resolves after the envelope is durably handed to the transport, not after handlers run. |
| In-memory durability| None. Process death loses queued messages — documented, not hidden.          |
| Concurrency         | Per-handler, default 8, configured on the handler.                           |
| Context             | Each delivery gets a fresh Request-scoped container child; `ctx.requestId` is the envelope id. |

The in-memory transport is a bounded async queue (default 10 000 envelopes) with per-handler
worker pools. On overflow it throws `EVENT_QUEUE_FULL` rather than growing unbounded.

**Tests**

- 10 000 emits across 5 handlers complete with no lost or duplicated deliveries.
- Backpressure: queue at capacity throws `EVENT_QUEUE_FULL`, does not deadlock.
- Handler receives a Request-scoped container; two concurrent deliveries get different instances.
- `emitAndWait` surfaces per-handler success/failure without failing the publisher.
- Transport conformance suite (`packages/events/test/conformance/transport.spec.ts`) that every
  adapter in `adapters/` must import and pass — 24 assertions.

**Depends on** — P2-01, phase 1 DI scopes and context.

**Size** — 4 days · ~1 100 LOC.

- [ ] `EventBus` implementation + `ctx.events` binding
- [ ] `EventTransport` interface and conformance suite
- [ ] in-memory transport with bounded queue and worker pools
- [ ] Request-scoped container per delivery
- [ ] `emitAndWait` for tests and synchronous sagas

---

### P2-03 · Handler registration — `@OnEvent` and `defineHandler`

**Goal** — Both authoring styles register handlers that produce identical graph nodes and
identical runtime behaviour, per CANON §4.

**Files**

```text
packages/events/src/handler/on-event.ts            @OnEvent decorator (TC39 method decorator)
packages/events/src/handler/define-handler.ts      defineHandler()
packages/events/src/handler/handler-registry.ts    registry + graph edges
packages/events/src/handler/handler-options.ts     shared option type
```

**Public API**

```ts
// Class-based
import { Injectable, Inject } from "@latticejs/core"
import { OnEvent } from "@latticejs/events"

@Injectable()
export class SendWelcomeEmail {
  constructor(@Inject(Mailer) private readonly mailer: Mailer) {}

  @OnEvent(UserCreated, { retry: { attempts: 5 }, concurrency: 4 })
  async handle(payload: UserCreatedPayload, ctx: Context): Promise<void> {
    await this.mailer.send(payload.email, "welcome")
  }
}

// Declarative
import { defineHandler } from "@latticejs/events"

export const SendWelcomeEmail = defineHandler({
  name: "SendWelcomeEmail",
  on: UserCreated,
  inject: [Mailer],
  retry: { attempts: 5, backoff: "exponential" },
  concurrency: 4,
  handle: (mailer) => async (payload, ctx) => {
    await mailer.send(payload.email, "welcome")
  },
})
```

```ts
type HandlerOptions = {
  retry?: { attempts: number; backoff?: "fixed" | "exponential"; baseMs?: number; maxMs?: number }
  concurrency?: number         // default 8
  timeout?: Duration           // default "30s"
  dlq?: boolean | { after: number }  // default true
  idempotent?: boolean         // default true — false disables dedupe store lookups
  filter?: (payload: unknown) => boolean
}
```

`@OnEvent` is a **standard TC39 method decorator**: it receives `(value, context)` and uses
`context.addInitializer` to push `{ eventName, methodName, options }` onto a registration list
attached to the class via a module-private `WeakMap`. No `reflect-metadata`, no parameter
metadata — the event definition is the token, passed explicitly.

Both forms create `event:UserCreated → provider:notifications/SendWelcomeEmail` edges of kind
`handles`. `lattice graph` renders them; `lattice doctor` rule `LTC023 orphan-event` reads them.

**Tests**

- Graph equivalence: the decorator and `defineHandler` examples above produce byte-identical
  `graph.json` (this is the phase-4 devtools contract, asserted from day one).
- A handler declared in a module that does not import the events module fails bootstrap with
  `LATTICE_HANDLER_MODULE_MISSING` naming the file and the fix.
- `filter` short-circuits before the handler's Request container is created.
- Multiple handlers per event, and one handler class with three `@OnEvent` methods.

**Depends on** — P2-01, P2-02.

**Size** — 3 days · ~750 LOC.

- [ ] `@OnEvent` standard decorator + initializer registration
- [ ] `defineHandler()` with curried `inject`
- [ ] handler registry, graph edges, duplicate detection
- [ ] graph-equivalence test harness for both forms
- [ ] bootstrap error messages naming file + module + fix

---

### P2-04 · Retry, backoff, dead-letter queue

**Goal** — Failure handling that is honest about at-least-once delivery: bounded retries,
jittered exponential backoff, a real DLQ with a replay path.

**Files**

```text
packages/events/src/reliability/retry-policy.ts
packages/events/src/reliability/backoff.ts
packages/events/src/reliability/dead-letter.ts
packages/events/src/reliability/dedupe-store.ts
```

**Public API**

```ts
interface DeadLetterStore {
  put(entry: DeadLetterEntry): Promise<void>
  list(filter?: { event?: string; since?: Date; limit?: number }): Promise<DeadLetterEntry[]>
  replay(ids: string[]): Promise<{ replayed: number; failed: number }>
  purge(ids: string[]): Promise<number>
}

type DeadLetterEntry = {
  id: string
  envelope: EventEnvelope<unknown>
  handler: string          // "provider:notifications/SendWelcomeEmail"
  attempts: number
  lastError: { code: string; message: string; stack?: string }
  firstFailedAt: string
  deadLetteredAt: string
}
```

Backoff: `delay = min(maxMs, baseMs * 2 ** (attempt - 1)) * jitter`, `jitter ∈ [0.5, 1.5)`,
`baseMs = 200`, `maxMs = 30_000` by default. Retries are **per handler**, never per event — a
handler that fails does not cause a successful sibling handler to re-run.

Dedupe: before invoking a handler with `idempotent: true`, the bus checks
`dedupe-store` for `(handlerId, idempotencyKey)`. Default store is in-memory with a 24 h TTL and
a 100 000-entry LRU cap; the Redis adapter supplies a shared one. **Documented caveat:** the
in-memory store gives per-process dedupe only, so it prevents retry-storm duplicates, not
multi-instance duplicates. That sentence ships in the guide, not just in a code comment.

DLQ entries are written after `retry.attempts` is exhausted, or immediately when the handler
throws an `AppError` with `retryable = false`.

**Tests**

- Deterministic backoff with a seeded jitter source: attempts land at 200/400/800/1600 ms ±50 %.
- Non-retryable `AppError` skips straight to DLQ with `attempts: 1`.
- Replay re-delivers only to the failed handler, and increments `attempt` on the envelope.
- Dedupe store prevents a second invocation for the same `(handler, key)` inside the TTL.
- Handler timeout aborts via `AbortSignal` on `ctx.signal` and counts as a retryable failure.

**Depends on** — P2-02, P2-03.

**Size** — 3 days · ~800 LOC.

- [ ] retry policy resolution (handler → module → app defaults)
- [ ] jittered exponential backoff with injectable clock and RNG
- [ ] dead-letter store interface + in-memory implementation
- [ ] dedupe store + `AbortSignal` timeouts
- [ ] `events.deadLetters.replay()` API and its guide section

---

### P2-05 · Cache manager and adapter interface

**Goal** — One `Cache` API in `@latticejs/data/cache` with a **stampede-safe `getOrSet`**, a
tiny adapter surface, and tags for group invalidation.

**Files**

```text
packages/data/src/cache/cache.ts                   Cache facade + CACHE token
packages/data/src/cache/cache-adapter.ts           adapter interface
packages/data/src/cache/memory-adapter.ts          built-in LRU adapter
packages/data/src/cache/single-flight.ts           in-process coalescing
packages/data/src/cache/key.ts                     namespacing + key builder
packages/data/src/cache/tags.ts                    tag index
```

**Public API**

```ts
import { Cache } from "@latticejs/data/cache"

interface Cache {
  get<T>(key: string): Promise<T | undefined>
  set<T>(key: string, value: T, opts?: SetOptions): Promise<void>
  delete(key: string | string[]): Promise<void>
  invalidateTag(tag: string): Promise<number>
  getOrSet<T>(key: string, loader: (signal: AbortSignal) => Promise<T>, opts?: GetOrSetOptions): Promise<T>
  wrap<A extends unknown[], R>(fn: (...a: A) => Promise<R>, opts: WrapOptions<A>): (...a: A) => Promise<R>
}

type GetOrSetOptions = {
  ttl?: Duration                 // default "5m"
  staleWhileRevalidate?: Duration // default "30s"
  lockTimeout?: Duration          // default "5s"
  tags?: string[]
  negativeTtl?: Duration          // cache `undefined` for this long; default "10s"
}
```

Stampede protection, exactly:

```text
getOrSet(key, loader)
  │
  ├─ hit, fresh                     → return value
  ├─ hit, stale within SWR window   → return stale, revalidate in background (once)
  └─ miss
       ├─ in-process single-flight: N concurrent callers in this process share one promise
       ├─ distributed lock: adapter.acquireLock(key, lockTimeout, token)
       │     ├─ acquired  → run loader, set, releaseLock
       │     └─ not acquired → poll every 25 ms (jittered) up to lockTimeout
       │            ├─ value appears → return it
       │            └─ timeout       → run loader anyway (availability over exclusivity)
       └─ loader throws → do not cache; propagate; release lock
```

That last branch is a deliberate decision: we prefer a duplicated load over a hung request, and
we record a `lattice.cache.stampede_fallback` counter so it is visible rather than silent.

```ts
interface CacheAdapter {
  readonly name: string
  get(key: string): Promise<CacheEntry | undefined>
  set(key: string, entry: CacheEntry, ttlMs: number): Promise<void>
  delete(keys: string[]): Promise<void>
  acquireLock(key: string, ttlMs: number, token: string): Promise<boolean>
  releaseLock(key: string, token: string): Promise<void>
  tagAdd(tag: string, key: string): Promise<void>
  tagMembers(tag: string): Promise<string[]>
  ping(): Promise<void>
  close(): Promise<void>
}

type CacheEntry = { value: unknown; storedAt: number; expiresAt: number; tags: string[] }
```

Built-in adapter: in-process LRU, default 50 MB / 100 000 entries, `approxSize()` used for
eviction. `@latticejs/adapter-redis` implements the same nine methods; lock release is a Lua
compare-and-delete on the token.

**Tests**

- 500 concurrent `getOrSet` on a cold key call the loader exactly once (in-process).
- Two processes on the shared adapter: loader runs once; the loser returns the winner's value.
- Lock timeout path runs the loader and increments `stampede_fallback`.
- SWR returns stale immediately and refreshes exactly once even under 100 concurrent reads.
- `invalidateTag("user:42")` deletes all keys registered under that tag and returns the count.
- Adapter conformance suite shared with `adapters/redis`.

**Depends on** — phase 1 config + DI.

**Size** — 4 days · ~1 000 LOC.

- [ ] `Cache` facade, `CACHE` token, `ctx.cache` binding
- [ ] `CacheAdapter` interface + conformance suite
- [ ] in-process LRU adapter with size-aware eviction
- [ ] single-flight + distributed lock + SWR
- [ ] tag index and `invalidateTag`
- [ ] `cache.wrap()` for memoising service methods

---

### P2-06 · Database abstraction — Repository, UnitOfWork, adapter interface

**Goal** — Transaction propagation, a repository contract, health and tracing hooks. **We are
not writing an ORM** (CANON §1 non-goals) and this document says so in the package README too.

**What we own vs what we don't**

| We own                                        | We do not own                              |
| --------------------------------------------- | ------------------------------------------ |
| Transaction boundaries and propagation        | SQL generation                              |
| `ctx.transaction` and nested savepoints       | Query builders                              |
| Repository *contract* (an interface + token)  | Entity mapping, change tracking, migrations |
| Connection lifecycle, health check, tracing   | Schema DSL, relations, lazy loading         |
| The `DatabaseAdapter` seam                    | Your dialect                                |

**Files**

```text
packages/data/src/database/database.ts             Database facade + DATABASE token
packages/data/src/database/database-adapter.ts     adapter interface
packages/data/src/database/transaction.ts          TransactionHandle, savepoints
packages/data/src/database/unit-of-work.ts         uow.run(), ALS propagation
packages/data/src/database/repository.ts           Repository<T, ID>, defineRepository()
packages/data/src/database/transactional.ts        @Transactional() + pipeline stage
```

**Public API**

```ts
interface DatabaseAdapter<TClient = unknown> {
  readonly name: string                     // "postgres", "drizzle", "prisma"
  connect(): Promise<void>
  disconnect(): Promise<void>
  ping(): Promise<void>
  client(): TClient                         // the underlying Drizzle/Kysely/Prisma handle
  begin(opts: BeginOptions): Promise<TransactionHandle<TClient>>
}

interface TransactionHandle<TClient = unknown> {
  readonly id: string
  readonly client: TClient                  // scoped client — use this inside the tx
  commit(): Promise<void>
  rollback(): Promise<void>
  savepoint(name: string): Promise<Savepoint>
  onCommit(fn: () => Promise<void>): void   // used by the outbox relay in phase 3
  onRollback(fn: () => Promise<void>): void
}

type BeginOptions = {
  isolation?: "read committed" | "repeatable read" | "serializable"
  readOnly?: boolean
  timeout?: Duration
}
```

Unit of work:

```ts
const result = await uow.run(async (tx) => {
  const user = await users.create(data, tx)
  await ctx.events.publish(UserCreated({ userId: user.id, email: user.email }), { transaction: tx })
  return user
})
```

- `uow.run` sets `ctx.transaction` for the duration via `AsyncLocalStorage`, so a repository
  called three layers down joins the transaction without threading a parameter — but the explicit
  `tx` parameter shown above stays the documented default, per CANON §6.
- Nested `uow.run` inside an active transaction creates a **savepoint**, not a second connection.
  `propagation: "requires-new"` opts into a genuinely separate transaction.
- `@Transactional()` is a standard TC39 method decorator wrapping the method in `uow.run`; on the
  HTTP side it is the `transaction` stage of the pipeline (CANON §7) so route handlers get it
  declaratively.

Repository is a contract, not a base class:

```ts
interface Repository<T, ID = string> {
  findById(id: ID, tx?: TransactionHandle): Promise<T | undefined>
  findMany(filter: Partial<T>, tx?: TransactionHandle): Promise<T[]>
  insert(value: Omit<T, "id">, tx?: TransactionHandle): Promise<T>
  update(id: ID, patch: Partial<T>, tx?: TransactionHandle): Promise<T>
  delete(id: ID, tx?: TransactionHandle): Promise<void>
}

export const UserRepository = defineRepository<User, string>({
  name: "UserRepository",
  entity: "users",
})
```

`defineRepository()` produces a **token plus a graph node**, not an implementation. You bind an
implementation with an ordinary provider — that is the whole point:

```ts
export const UsersModule = defineModule({
  name: "users",
  providers: [
    { provide: UserRepository, useFactory: (db) => drizzleUserRepository(db.client()), inject: [DATABASE] },
  ],
  exports: [UserRepository],
})
```

**Interop with Drizzle / Prisma / Kysely** — the honest version:

| Library | Adapter package                | How `begin()` maps                                         | Caveat we document |
| ------- | ------------------------------ | ---------------------------------------------------------- | ------------------ |
| Drizzle | `@latticejs/adapter-drizzle`   | `db.transaction(cb)` bridged to a handle via a deferred promise | Rollback must go through `handle.rollback()`; throwing inside your own nested `db.transaction` bypasses our hooks |
| Kysely  | `@latticejs/adapter-kysely`    | `db.startTransaction().execute()` — native handle, cleanest fit | none material |
| Prisma  | `@latticejs/adapter-prisma`    | `$transaction(cb)` bridged the same way as Drizzle          | Prisma's interactive-transaction timeout (default 5 s) caps `BeginOptions.timeout`; we surface it as `DB_TRANSACTION_TIMEOUT` instead of a Prisma error |
| Raw `pg`| `@latticejs/adapter-postgres`  | `BEGIN` / `SAVEPOINT` directly                              | none |

The deferred-promise bridge (used for callback-scoped APIs) is one file,
`adapters/*/src/callback-transaction-bridge.ts`, shared in shape across adapters and covered by
the same conformance suite. Its known cost: the transaction callback stays open until we commit
or roll back, so a leaked handle holds a connection — the adapter enforces `BeginOptions.timeout`
with a watchdog that rolls back and emits `DB_TRANSACTION_ABANDONED`.

**Tests**

- Conformance suite (`packages/data/test/conformance/database.spec.ts`): 31 assertions on
  commit/rollback/savepoint/nesting/timeout, imported by every DB adapter.
- Nested `uow.run` produces `SAVEPOINT sp_1` / `RELEASE SAVEPOINT sp_1` against the pg adapter.
- `onCommit` hooks run after commit and their failure does not roll the transaction back (it is
  already committed) — it logs `DB_POST_COMMIT_HOOK_FAILED` and rethrows to the caller.
- `@Transactional()` on a controller method rolls back when the handler throws an `AppError`.
- Scope check: `DATABASE` is Singleton, `ctx.transaction` is Request — a Singleton depending on
  the transaction token fails graph validation (CANON §5 scope widening).

**Depends on** — phase 1 DI, context, errors.

**Size** — 5 days · ~1 300 LOC (framework side; adapters are separate packages).

- [ ] `DatabaseAdapter` + `TransactionHandle` interfaces and conformance suite
- [ ] `UnitOfWork` with ALS propagation and savepoint nesting
- [ ] `Repository` contract + `defineRepository()` graph node
- [ ] `@Transactional()` decorator and the HTTP pipeline transaction stage
- [ ] callback-transaction bridge + abandoned-transaction watchdog
- [ ] "We are not an ORM" section in `docs/packages/data.md` and the package README

---

### P2-07 · OpenAPI 3.1 generation from the graph

**Goal** — The OpenAPI document is a **pure function of the graph**. No decorators dedicated to
documentation, no second source of truth.

**Files**

```text
packages/http/src/openapi/generate.ts              graph → OpenAPI 3.1 document
packages/http/src/openapi/schema-registry.ts       DTO → JSON Schema 2020-12, $ref dedupe
packages/http/src/openapi/operation.ts             RouteNode → OperationObject
packages/http/src/openapi/errors.ts                AppError codes → responses
packages/http/src/openapi/document-options.ts
```

**Public API**

```ts
import { generateOpenApi } from "@latticejs/http/openapi"

const doc = generateOpenApi(app.graph, {
  info: { title: "Users API", version: "1.4.0" },
  servers: [{ url: "https://api.example.com" }],
  security: [{ bearerAuth: [] }],
})
```

```ts
function generateOpenApi(graph: ApplicationGraph, opts: OpenApiOptions): OpenApiDocument
// pure, synchronous, no user code loaded — the same call works on a graph.json read from disk
```

Mapping rules:

| Graph fact                          | OpenAPI 3.1 output                                        |
| ----------------------------------- | ---------------------------------------------------------- |
| `RouteNode.method` + `path`         | path item + operation; `:id` → `{id}`                      |
| `RouteNode.operationId`             | `operationId`, defaulting to `ControllerName_methodName`   |
| `bodySchemaId`                      | `requestBody.content["application/json"].schema.$ref`      |
| `paramSchemaIds` / `querySchemaId`  | `parameters[]` with `in: path | query`                     |
| `responseSchemaIds[status]`         | `responses[status]`                                        |
| declared `throws: [UserNotFound]`   | `responses[404]` with the canonical error envelope schema  |
| `RouteNode.tags`, `summary`         | `tags`, `summary`, `description`                           |
| `RouteNode.deprecated`              | `deprecated: true`                                         |
| DTO `.describe()` / `.example()`    | `description`, `examples`                                  |

Every DTO becomes `components/schemas/<SchemaId>` exactly once; `SchemaId` is the DTO's stable
graph id, so regenerating the doc from an unchanged graph is byte-identical. The error envelope
from CANON §9 is emitted once as `components/schemas/ErrorResponse` and referenced by every
error response.

We target **3.1** specifically because it uses JSON Schema 2020-12 unmodified — `jsonSchema()`
output goes in with no lossy translation, including `nullable` as `type: [T, "null"]`.

**Tests**

- Golden-file test: `examples/rest-api` produces a byte-stable `openapi.json`; the file is
  committed and diffed in CI.
- The generated document validates against the OpenAPI 3.1 meta-schema.
- `generateOpenApi(JSON.parse(readFileSync("dist/graph.json")))` equals the in-process result.
- 200-route synthetic app generates in < 120 ms (asserted in `benchmarks/openapi.bench.ts`).
- A route with no body DTO on `POST` still generates, and `lattice doctor` flags it (`LTC010`).

**Depends on** — phase 1 routes + DTO, P2-01 for event schemas in the components section.

**Size** — 4 days · ~950 LOC.

- [ ] schema registry with `$ref` dedupe and stable ids
- [ ] operation generation incl. params, body, responses, security
- [ ] error-code → response mapping from `AppError` subclasses
- [ ] 3.1 meta-schema validation test + golden files
- [ ] `generateOpenApi` works from a `graph.json` file with no user code loaded

---

### P2-08 · Swagger UI plugin

**Goal** — `app.use(swaggerUi())` serves the spec and the UI, offline, with zero CDN calls.

**Files**

```text
adapters/swagger-ui/src/index.ts                   swaggerUi() plugin factory
adapters/swagger-ui/src/assets.ts                  vendored dist, base64-inlined at build
adapters/swagger-ui/src/routes.ts                  RouteNode contributions
```

Published as `@latticejs/plugin-swagger-ui`, versioned independently, living in `adapters/` per
CANON §2 ("everything else is an adapter or a plugin"). It is **not** in the six.

**Public API**

```ts
import { swaggerUi } from "@latticejs/plugin-swagger-ui"

app.use(
  swaggerUi({
    path: "/docs",              // UI
    specPath: "/openapi.json",  // document
    info: { title: "Users API", version: "1.4.0" },
    expose: process.env.NODE_ENV !== "production",
  }),
)
```

The plugin registers two `RouteNode`s through the core plugin API, which means they appear in
`lattice routes` and in the graph like any other route — including being counted by doctor rules.
Assets are vendored and inlined so there is no network dependency and no CSP exemption needed.

**Tests**

- `GET /docs` returns HTML referencing only same-origin assets (asserted by URL scan).
- `GET /openapi.json` matches `generateOpenApi(app.graph, ...)` exactly.
- `expose: false` registers no routes at all — the graph has zero doc routes, not hidden ones.
- Works on all four HTTP adapters (node, fastify, express, bun) via the shared adapter suite.

**Depends on** — P2-07, phase 1 plugin API.

**Size** — 1.5 days · ~300 LOC.

- [ ] plugin factory + route contribution
- [ ] vendored, inlined UI assets and a licence note
- [ ] `expose` gate and production default
- [ ] cross-adapter test matrix

---

### P2-09 · Testing kit (`createTestApp`, module overrides)

**Goal** — Fast, isolated, honest tests. The testing kit ships as **subpath exports of the
existing packages** — `@latticejs/core/testing`, `@latticejs/http/testing`,
`@latticejs/data/testing`, `@latticejs/events/testing`. No seventh package (CANON §2).

**Files**

```text
packages/core/src/testing/create-test-app.ts
packages/core/src/testing/override.ts
packages/core/src/testing/graph-assertions.ts
packages/http/src/testing/http-client.ts
packages/events/src/testing/event-recorder.ts
packages/data/src/testing/in-memory-repository.ts
packages/data/src/testing/fake-cache.ts
packages/data/src/testing/transaction-rollback.ts
```

**Public API**

```ts
import { createTestApp, override } from "@latticejs/core/testing"
import { httpTestClient } from "@latticejs/http/testing"
import { eventRecorder } from "@latticejs/events/testing"

const app = await createTestApp(AppModule, {
  overrides: [
    override(Mailer).useValue({ send: vi.fn() }),
    override(UserRepository).useClass(InMemoryUserRepository),
    override(CLOCK).useValue(fixedClock("2026-08-22T00:00:00Z")),
  ],
  config: { DATABASE_URL: "postgres://localhost/test" },
  listen: false,          // default — no port bound
})

const client = httpTestClient(app)
const res = await client.post("/users").json({ name: "Avijit", email: "a@example.com" })
expect(res.status).toBe(201)

const events = eventRecorder(app)
await events.drain()                       // wait for in-flight handlers
expect(events.published(UserCreated)).toHaveLength(1)
expect(events.published(UserCreated)[0].payload.email).toBe("a@example.com")

await app.close()
```

```ts
function createTestApp(root: ModuleRef, opts?: TestAppOptions): Promise<TestApplication>

type TestApplication = Application & {
  readonly graph: ApplicationGraph
  resolve<T>(token: Token<T>): Promise<T>
  withRequestContext<T>(fn: (ctx: Context) => Promise<T>, seed?: Partial<Context>): Promise<T>
  close(): Promise<void>
}
```

Rules that make this a kit rather than a helper:

- Overrides are applied **to the graph before validation**, so an override that widens a scope
  fails the test the same way it would fail production.
- `listen: false` is the default: no socket, requests go through the router directly via
  `httpTestClient`, which is why boot is < 40 ms.
- `override()` on a token that no provider supplies is an error, not a no-op — typo'd overrides
  are the classic silent test bug.
- `withRequestContext` builds a real Request-scoped container so Request-scoped providers are
  exercised, not stubbed.

`@latticejs/data/testing` supplies:

| Utility                      | What it does                                                              |
| ---------------------------- | ------------------------------------------------------------------------- |
| `inMemoryRepository<T>()`    | Full `Repository<T>` over a `Map`, honouring `tx` isolation and rollback   |
| `fakeCache()`                | `Cache` with a controllable clock, `hits`/`misses` counters, forced stampede |
| `rollbackTransaction(db)`    | Wraps each test in a transaction that always rolls back — real DB, no cleanup |
| `expectSchema(dto).toAccept()` / `.toReject()` | DTO assertion helpers with readable diffs                |

`@latticejs/core/testing` also exports `expectGraph(app).toMatchSnapshot()` and
`expectGraphsEqual(a, b)` — the second is what enforces CANON §4's dual-API equivalence across
every feature, and every phase-2 package must add cases to it.

**Tests**

- `createTestApp` boots the rest-api example in < 40 ms (asserted, not aspirational).
- Overriding an unknown token throws `LATTICE_OVERRIDE_UNKNOWN_TOKEN` naming near-miss tokens.
- `rollbackTransaction` leaves zero rows after a suite of 50 inserting tests against real pg.
- `events.drain()` resolves only after retries and DLQ writes have settled.
- Two `createTestApp` calls in the same process share no singleton state.

**Depends on** — P2-02, P2-05, P2-06; phase 1 application lifecycle.

**Size** — 4 days · ~1 000 LOC.

- [ ] `createTestApp` + `TestApplication` with pre-validation overrides
- [ ] `httpTestClient` (no socket) across all HTTP adapters
- [ ] `eventRecorder` with `drain()`
- [ ] in-memory repository, fake cache, rollback wrapper
- [ ] `expectGraphsEqual` and its adoption in every phase-2 package's tests
- [ ] `docs/guides/testing.md`

---

### P2-10 · OpenTelemetry auto-instrumentation

**Goal** — `app.enableObservability({ serviceName })` and everything is traced: HTTP, DB, cache,
events. Opt-out, not opt-in (CANON §12).

**Files**

```text
packages/devtools/src/otel/enable-observability.ts
packages/devtools/src/otel/tracer.ts
packages/devtools/src/otel/metrics.ts
packages/devtools/src/otel/semantic-conventions.ts
packages/devtools/src/otel/hooks.ts                 the seam other packages publish into
```

`@latticejs/devtools` may only import `@latticejs/core` (CANON §2 dependency rules). So the
instrumentation seam is a **core-level hook registry**: `core` exposes
`instrumentation.on("db.query" | "cache.get" | "event.publish" | "http.request", handler)`, the
`http`/`data`/`events` packages emit into it with plain objects, and devtools subscribes. No
package-boundary violation, and an app without devtools pays one no-op function call per hook.

**Public API**

```ts
await app.enableObservability({
  serviceName: "payments",
  exporter: "otlp",                    // "otlp" | "console" | "none"
  endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
  sampler: { type: "parentbased_traceidratio", ratio: 0.1 },
  metrics: true,
  captureRequestBodies: false,         // default false; PII
})
```

Spans emitted, with attribute names fixed here:

| Span name                       | Kind     | Key attributes                                                |
| ------------------------------- | -------- | -------------------------------------------------------------- |
| `HTTP GET /users/:id`           | server   | `http.request.method`, `http.route`, `http.response.status_code`, `lattice.module` |
| `db.query postgres`             | client   | `db.system`, `db.operation.name`, `lattice.transaction.id`      |
| `db.transaction`                | internal | `lattice.transaction.isolation`, `lattice.transaction.savepoints` |
| `cache.getOrSet users:42`       | client   | `lattice.cache.result` = hit/miss/stale/fallback, `lattice.cache.adapter` |
| `event.publish UserCreated`     | producer | `messaging.operation`, `lattice.event.id`, `lattice.event.idempotency_key` |
| `event.handle SendWelcomeEmail` | consumer | `lattice.event.attempt`, `lattice.handler`                      |

Metrics (all prefixed `lattice.`): `http.server.duration`, `http.server.active_requests`,
`db.transaction.duration`, `cache.operations` (with `result` label), `events.published`,
`events.handled`, `events.dlq`, `di.resolve.duration` (Transient scope only).

Context propagation: `traceparent` is read from inbound HTTP headers, written onto the event
envelope at publish, and restored at handle — so an HTTP request that publishes an event that
triggers a handler that writes to the DB is **one trace**. That end-to-end case is a test, not a
claim.

**Tests**

- In-memory span exporter: one HTTP request → 1 server span + 1 db span + 1 cache span, correctly
  parented.
- Trace continuity across publish → handle, including after a retry (new span, same trace).
- `exporter: "none"` adds < 1 % overhead (benchmark gate).
- Observability enabled adds < 4 % HTTP overhead (benchmark gate, CANON §16 adjacent).
- No `@opentelemetry/*` import is reachable from `@latticejs/core` — enforced by the dependency
  lint rule.

**Depends on** — P2-02, P2-05, P2-06; phase 1 context.

**Size** — 5 days · ~1 200 LOC.

- [ ] core instrumentation hook registry (zero-cost when unsubscribed)
- [ ] tracer setup, sampler config, OTLP + console exporters
- [ ] span emission for http, db, cache, events with fixed attribute names
- [ ] metric instruments
- [ ] `traceparent` propagation onto and off of event envelopes
- [ ] overhead benchmarks wired into CI

---

### P2-11 · Structured logging with automatic correlation

**Goal** — `ctx.logger.info("Payment created")` produces a JSON line carrying `requestId`,
`traceId`, `spanId`, `service`, `module` — with the user passing none of them (CANON §12).

**Files**

```text
packages/core/src/logging/logger.ts                Logger interface + root logger
packages/core/src/logging/json-formatter.ts
packages/core/src/logging/pretty-formatter.ts      dev only
packages/core/src/logging/redaction.ts
packages/core/src/logging/correlation.ts           ALS bridge
```

Logging lives in `core` because `ctx.logger` is a core concern and core has zero runtime
dependencies (CANON §16) — so we write the formatter ourselves rather than depending on pino.
Devtools adds the trace fields by subscribing to the same hook registry as P2-10; without
devtools you still get `requestId`, you just don't get `traceId`.

**Public API**

```ts
interface Logger {
  trace(msg: string, fields?: Fields): void
  debug(msg: string, fields?: Fields): void
  info(msg: string, fields?: Fields): void
  warn(msg: string, fields?: Fields): void
  error(msg: string, fields?: Fields & { err?: unknown }): void
  child(fields: Fields): Logger
}
```

Output shape, fixed:

```json
{
  "level": "info",
  "time": "2026-08-22T09:14:02.481Z",
  "msg": "Payment created",
  "service": "payments",
  "module": "billing",
  "requestId": "req_01J8ZK3Q",
  "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
  "spanId": "00f067aa0ba902b7",
  "tenantId": "acme",
  "amount": 4200
}
```

- Redaction: keys matching `/password|secret|token|authorization|api[-_]?key|cookie/i` are
  replaced with `"[redacted]"` at format time, plus any path listed in
  `logging.redact: ["user.ssn"]`. Redaction is on by default; turning it off is explicit.
- `error` serialises `err` to `{ code, message, stack, cause }`, walking `cause` up to depth 5.
- Dev (`lattice dev`) uses the pretty formatter; every other environment uses JSON. There is no
  "pretty in production" option.
- Sampling: `logging.sample: { debug: 0.05 }` drops debug lines by ratio, keyed on `traceId` so a
  sampled trace keeps all of its lines.

**Tests**

- A handler three call-frames deep logs with the correct `requestId` with no explicit threading.
- Concurrent requests never leak correlation fields between each other (1 000-request fuzz).
- Redaction covers nested objects and arrays; a redacted key is never present in the output bytes.
- Log line serialisation < 3 µs at p99 for a 10-field object.
- With devtools absent, lines contain `requestId` and no `traceId` key at all (not `null`).

**Depends on** — phase 1 context/ALS; P2-10 for trace fields.

**Size** — 3 days · ~700 LOC.

- [ ] `Logger` interface, level filtering, child loggers
- [ ] zero-dependency JSON formatter + dev pretty formatter
- [ ] ALS correlation bridge and trace-field enrichment hook
- [ ] redaction (defaults + configured paths)
- [ ] trace-keyed sampling and the throughput benchmark

---

### P2-12 · Health subsystem and its three endpoints

**Goal** — `/health`, `/health/live`, `/health/ready` built in, with semantics that Kubernetes
and a human on-call both understand (CANON §12).

**Files**

```text
packages/devtools/src/health/health-registry.ts
packages/devtools/src/health/checks.ts
packages/devtools/src/health/routes.ts             RouteNode contributions
packages/devtools/src/health/aggregate.ts
```

**Public API**

```ts
import { Health } from "@latticejs/devtools"

health.register("postgres", {
  type: "readiness",
  timeout: "2s",
  critical: true,
  check: async () => { await db.ping(); return { status: "healthy" } },
})

health.register("kafka-lag", {
  type: "readiness",
  critical: false,
  check: async () => {
    const lag = await consumer.lag()
    return lag > 10_000
      ? { status: "degraded", detail: { lag } }
      : { status: "healthy", detail: { lag } }
  },
})
```

```ts
type CheckResult = { status: "healthy" | "degraded" | "unhealthy"; detail?: Record<string, unknown> }
type CheckSpec = {
  type: "liveness" | "readiness" | "startup"
  check: (signal: AbortSignal) => Promise<CheckResult>
  timeout?: Duration      // default "2s"
  critical?: boolean      // default true — non-critical degraded never fails readiness
  interval?: Duration     // if set, run in background and serve the cached result
}
```

The three endpoints, and what each actually means:

| Endpoint         | Runs                                   | 200 when                            | 503 when                              | Notes |
| ---------------- | -------------------------------------- | ----------------------------------- | ------------------------------------- | ----- |
| `/health/live`   | liveness checks only (usually none)    | the process is up and the event loop responded within 1 s | a liveness check fails | Must never touch the DB. A dead dependency is not a reason to kill the pod. |
| `/health/ready`  | readiness + startup checks             | all critical checks healthy         | any critical check unhealthy, or startup not complete | This is the one the load balancer uses. Flips to 503 during graceful shutdown, before the server stops accepting. |
| `/health`        | everything, with detail                | overall status ≠ unhealthy          | any critical check unhealthy          | Human/dashboard endpoint. Detail is suppressed unless `expose: "detailed"` or the caller is on the allowlist. |

Response body:

```json
{
  "status": "degraded",
  "uptimeMs": 918233,
  "version": "1.4.0",
  "checks": {
    "postgres": { "status": "healthy", "durationMs": 3 },
    "redis":    { "status": "healthy", "durationMs": 1 },
    "kafka-lag":{ "status": "degraded", "durationMs": 12, "detail": { "lag": 18432 } }
  }
}
```

Aggregation: `unhealthy` if any `critical` check is unhealthy; otherwise `degraded` if any check
is degraded or a non-critical check is unhealthy; otherwise `healthy`. Checks run in parallel with
`Promise.allSettled`; a timeout counts as `unhealthy` with `detail: { reason: "timeout" }`.
`interval`-based checks are polled in the background so `/health/ready` stays O(1) under load.

Adapters register their own checks: installing `@latticejs/adapter-postgres` registers
`postgres` automatically. `lattice doctor` rule `LTC013 missing-health-check` fires when an
adapter is present with no check registered.

**Tests**

- `/health/live` returns 200 while postgres is down (this is the point).
- `/health/ready` returns 503 within 2 s of the DB going away, and recovers within one interval.
- Graceful shutdown: readiness flips to 503 at least `drainDelay` (default 5 s) before the HTTP
  server stops accepting connections.
- A check that throws is reported unhealthy with its `AppError.code`, and does not crash the app.
- Detail suppression: default `/health` in production returns statuses without `detail`.

**Depends on** — phase 1 route contributions, P2-06 (db ping), P2-05 (cache ping).

**Size** — 3 days · ~700 LOC.

- [ ] `HealthRegistry` + `CheckSpec` with timeouts and criticality
- [ ] parallel execution, background interval checks, aggregation rules
- [ ] three route contributions with correct status-code semantics
- [ ] graceful-shutdown readiness flip with `drainDelay`
- [ ] auto-registration from adapters + `LTC013` groundwork

---

### P2-13 · Docs site (Astro Starlight) and phase-2 guides

**Goal** — CANON §15 puts the docs site in phase 2. It ships with real content, not a skeleton.

**Files**

```text
docs/site/                                          Astro Starlight project
docs/guides/events.md
docs/guides/caching.md
docs/guides/database.md
docs/guides/testing.md
docs/guides/observability.md
docs/packages/events.md
docs/packages/data.md
```

Every guide carries a runnable example that is **extracted from `examples/` at build time**, so a
broken sample fails CI. Mermaid diagrams render on the site; the `docs/plan/` files stay ASCII
(CANON §19).

**Tests**

- `pnpm docs:check` extracts every fenced `ts` block tagged `runnable` and type-checks it against
  the built packages. Zero errors required.
- Every relative link in `docs/` resolves (link checker in CI).

**Depends on** — P2-01 … P2-12.

**Size** — 3 days.

- [ ] Starlight scaffold, nav, versioned sidebar
- [ ] five phase-2 guides with extracted, type-checked samples
- [ ] `events` and `data` package specs
- [ ] link checker + sample type-check in CI

---

## Dependency order

```text
P2-01 event contracts
   └─> P2-02 bus + in-memory transport
          ├─> P2-03 handler registration ──> P2-04 retry / DLQ
          └─> P2-10 otel (event spans)

P2-05 cache ──┐
P2-06 database┼─> P2-10 otel ──> P2-11 logging ──> P2-12 health
              └─> P2-09 testing kit

P2-07 openapi ──> P2-08 swagger ui

P2-13 docs last, gated on everything above
```

Critical path: **P2-01 → P2-02 → P2-03 → P2-04** (12 days). P2-05/P2-06 run in parallel on a
second track; P2-07/P2-08 on a third. Total phase 2 estimate: **~44 person-days**, ~5 calendar
weeks with three people.

---

## Phase 2 exit checklist

- [ ] `@latticejs/events` published with in-memory transport; the transport conformance suite has
      24 passing assertions and is imported by at least one external adapter (`adapter-redis`).
- [ ] `@OnEvent` and `defineHandler` produce byte-identical `graph.json` for the same app —
      asserted by `expectGraphsEqual` in CI.
- [ ] Retry, jittered backoff, DLQ and replay are implemented, and `docs/guides/events.md` states
      the at-least-once and in-memory-dedupe caveats in plain language.
- [ ] `cache.getOrSet` passes the 500-concurrent-caller single-flight test and the two-process
      distributed-lock test; the stampede fallback is counted, not silent.
- [ ] `Database`, `TransactionHandle`, `UnitOfWork` and `Repository` ship; the DB conformance
      suite (31 assertions) passes for `adapter-postgres` and `adapter-drizzle`.
- [ ] `docs/packages/data.md` contains the "we are not writing an ORM" section with the interop
      table for Drizzle, Prisma, Kysely and raw `pg`.
- [ ] `generateOpenApi(graph)` produces a document that validates against the OpenAPI 3.1
      meta-schema, is byte-stable across runs, and works from `dist/graph.json` alone.
- [ ] `@latticejs/plugin-swagger-ui` serves `/docs` offline on all four HTTP adapters.
- [ ] `createTestApp()` boots the rest-api example in < 40 ms with `listen: false`; overrides are
      applied before graph validation; unknown-token overrides throw.
- [ ] `app.enableObservability()` yields one continuous trace across HTTP → publish → handle → DB,
      and costs < 4 % HTTP overhead in `benchmarks/`.
- [ ] Every log line in a request carries `requestId`, `traceId`, `spanId` with no user threading;
      redaction defaults are on.
- [ ] `/health`, `/health/live`, `/health/ready` behave per the table above, including the
      graceful-shutdown readiness flip.
- [ ] Coverage: `data` ≥ 90 % lines, `events` ≥ 80 %, `devtools` ≥ 80 % (CANON §16).
- [ ] Cold start for the rest-api example still < 100 ms with events, cache, DB and health enabled.
- [ ] `@latticejs/devtools` still imports nothing but `@latticejs/core` — dependency lint green.
- [ ] Docs site live, five guides published, all samples type-check, all relative links resolve.
- [ ] Changesets present for every public API addition (CANON §16).

---

**Related:** [CANON](../CANON.md) · [Phase 1](./03-phase-1.md) · [Phase 3](./05-phase-3.md) ·
[Phase 4](./06-phase-4.md) · [Core spec](../packages/core.md) ·
[Data spec](../packages/data.md) · [Events spec](../packages/events.md) ·
[HTTP spec](../packages/http.md) · [Devtools spec](../packages/devtools.md) ·
[Testing guide](../guides/testing.md) · [ADR index](../adr/README.md)
