# Algorithms and design decisions

The load-bearing algorithms in LatticeJS, with the reasoning that produced them and the
trade-offs each one accepts. Where a decision was made against a plausible alternative, the
alternative is named and rejected explicitly — a decision whose alternatives are unstated
is indistinguishable from an accident.

---

## 1. Routing: a prefix-compressed radix tree

### The structure

A naive router tests each registered route against the incoming path in turn, so cost grows
with the number of routes. LatticeJS builds a **radix tree**: a prefix tree whose chains of
single-child nodes are collapsed into one node holding the whole shared substring.

```text
/users            ─┬─ "/users"     → GET /users
                   ├─ "/:id"       → GET /users/:id
                   └─ "/catalog"   → GET /users/catalog
```

Matching walks the path once. Cost is proportional to the **length of the request path**,
not to the number of registered routes — a table with 20 routes and one with 2,000 resolve
in the same time for the same URL.

### Segment priority

At each node, candidates are tried in a fixed order:

1. **Static** — an exact literal match (`/users/catalog`)
2. **Parameter** — a named capture (`/users/:id`)
3. **Wildcard** — a catch-all (`/files/*path`)

This ordering is what makes `/users/catalog` reach its own handler rather than binding
`catalog` to `:id`. Priority is structural, so registration order cannot change the outcome
— a route table that behaves differently depending on the order files were imported is a
bug generator.

### Bounded backtracking

A parameter can match a segment that later fails deeper in the tree, so the matcher must be
able to retreat and try the next candidate. Unbounded backtracking is how routers acquire
pathological inputs; LatticeJS bounds the retry depth, so a hostile path cannot drive
exponential work.

### Why not a regular expression per route

Compiling one regex per route and testing in sequence is simpler to write and is what many
frameworks do. It is linear in route count, allocates a match array per attempt, and makes
priority depend on ordering. The tree costs more to build once at bootstrap and less on
every single request thereafter — the correct side of that trade for a long-running server.

---

## 2. Dependency injection: construction order and the two errors worth failing on

### Resolution

Providers are lowered into graph nodes carrying an explicit dependency list. Singletons are
constructed in dependency order at bootstrap, so by the time the first request arrives the
container is doing lookups, not construction.

Request-scoped providers are the exception: they cannot be pre-resolved, so the transport
resolves them **by graph id** against the request's scope. Resolving by id rather than by
token matters — it is what lets a per-tenant variant be selected without a second lookup
table.

### Cycle detection

Cycles are found with a depth-first walk over the dependency edges, coloring nodes
white/grey/black. Encountering a grey node means the walk has re-entered a node still on
the stack: a cycle. The error names the full path (`A → B → C → A`) rather than reporting
"circular dependency detected", because the useful information is *which* edge to break.

### Scope widening

A singleton that depends on a request-scoped provider captures the first request's instance
and serves it forever. This is a data-leak bug that only shows up under concurrency, so
LatticeJS refuses to boot: any edge from a longer-lived scope to a shorter-lived one is a
bootstrap error naming both providers and the fix.

The scope lattice, from longest-lived to shortest:

```text
singleton → module → tenant → request → transient
```

An edge may point right (a request-scoped service may depend on a singleton). An edge
pointing left is the error.

### Why bootstrap-time and not runtime

Both errors *could* be detected lazily at first resolution. They are detected at bootstrap
instead because a process that starts successfully and fails on request 40,000 is worse
than one that refuses to start — and because the graph makes whole-program analysis cheap,
so there is no reason to defer it.

---

## 3. Contracts: one declaration, five artifacts

`dto()` builds a schema object that can, from a single declaration, produce:

| Artifact | Method | Used by |
| --- | --- | --- |
| Runtime validation | `.parse()` / `.safeParse()` | Request pipeline |
| Static type | `Infer<typeof X>` | The compiler |
| JSON Schema 2020-12 | `.jsonSchema()` | Tooling, contract tests |
| OpenAPI 3.1 fragment | `.openapi()` | Generated API document |
| Wire form | `.serialize()` | Responses |

### Collect-all, not fail-fast

`.parse()` reports **every** issue in the payload, not the first. A client fixing a form
should not have to submit five times to discover five problems. The cost is that validation
always walks the whole structure; for request bodies that is the right trade.

### Response validation is lenient by design

Request validation rejects. Response validation *strips* undeclared fields — and when the
value does not match the contract at all, it passes the value through unchanged rather than
erroring. A response contract exists to prevent accidental data exposure, and a
mismatch is a developer bug that should surface in tests, not a 500 for a user whose data
happens to be shaped unusually.

---

## 4. Retry and backoff

The default policy is **three attempts with exponential backoff**: 50ms, then 100ms,
capped at one second.

```ts
delayMs: (attempt) => Math.min(1_000, 50 * 2 ** (attempt - 1))
```

### Why the default has no jitter

Jitter is the correct production choice for a fleet hammering one dependency — without it,
retries synchronize into waves. The default here is deterministic anyway, because a
jittered default makes every test that exercises retry timing flaky. The documentation says
plainly: supply your own `delayMs` with jitter when fanning out to a shared dependency.
A deterministic default plus an explicit escape hatch beats a "smart" default nobody can
test against.

---

## 5. The transactional outbox

### The problem it solves

Writing to the database and publishing to a broker are two separate systems. Do them in
sequence and there is a window where one succeeded and the other did not — the dual-write
problem. No amount of try/catch closes it.

### The mechanism

The event is written as a row **inside the caller's transaction**:

```ts
await db.transaction(async (tx) => {
  const user = await users.create(input, tx)
  await outbox.publish(UserCreated({ userId: user.id }), { transaction: tx })
})
```

A rollback takes the event with it. A commit makes the event durable *before* anything is
delivered. A relay then polls undelivered rows, oldest first, and emits them.

```mermaid
flowchart LR
    A[Business write] --> B{Same transaction}
    B --> C[(Row)]
    B --> D[(Outbox row)]
    C --> E[commit]
    D --> E
    E --> F[Relay polls undelivered]
    F --> G[increment attempts]
    G --> H[emit to bus]
    H --> I[mark delivered]
```

### Attempts are incremented before emitting, not after

This ordering is deliberate and it is the difference between at-least-once and
at-most-once:

- **Increment then emit** — a crash mid-emit leaves `attempts` raised and `deliveredAt`
  null, so the row is retried. Possible duplicate delivery.
- **Emit then increment** — a crash mid-emit could leave the row looking untouched, or the
  increment could fail after a successful emit. Possible *lost* delivery.

Duplicates are recoverable by an idempotent handler; losses are not. The event's `id` is
the idempotency key.

---

## 6. Workflows: saga compensation with crash-safe resume

### The invariant

**Every state transition is persisted before it is acted on.** Step attempts, step results,
status changes — each is written to the store first. That single rule is what makes resume
correct rather than approximate.

### Forward execution

Steps run in order. Each result is persisted under the step's name and is visible to every
later step through `results`. A step that fails is retried per its own policy; the attempt
counter lives in the record, so a resumed run keeps its remaining budget instead of getting
a fresh one.

### Compensation

When a step fails past its retries, the run flips to `compensating` and the **completed
steps unwind in reverse**:

```mermaid
stateDiagram-v2
    [*] --> running
    running --> completed: every step succeeded
    running --> compensating: a step failed past its retries
    compensating --> compensated: all compensations succeeded
    compensating --> failed: a compensation itself threw
    completed --> [*]
    compensated --> [*]
    failed --> [*]
```


```text
step1 ✓ → step2 ✓ → step3 ✗
                    ↓
       compensate2 → compensate1 → status: compensated
```

`currentStep` is decremented after each successful compensation, so a crash mid-unwind
resumes with exactly the steps still owed — no compensation runs twice as a result of the
crash, and none is skipped.

> **Caution:** `failed` and `compensated` are not two words for the same thing. The first
> means a human is owed a look; the second means the system put itself back together.

### When compensation itself fails

The failing compensation is recorded and the unwind continues; the run ends `failed` rather
than `compensated`. That distinction is the point: `compensated` means the system is back
to a consistent state, `failed` means a human is owed a look. Silently swallowing a failed
compensation would make the two indistinguishable.

### Triggered runs

A run started by an event derives its `runId` from the event's `id`, so the bus's
at-least-once redelivery cannot start a second run for the same event — the store's
uniqueness constraint absorbs it.

---

## 7. Job queues: claiming, recovery and honest scope

### The claim

A job is claimed by reading due rows and flipping each to `active` with its attempt
incremented. This is a read-then-update, **not** an atomic claim.

That is correct for the single-process deployments the built-in store targets, and it is
documented as such rather than papered over: running several polling replicas against one
store needs a driver with atomic claims (`SELECT … FOR UPDATE SKIP LOCKED`), which is out
of scope for the built-in engine.

Claiming a job you cannot execute is worse than not claiming it, so the claim happens
immediately before execution rather than in a separate batch pass.

### Due-time ordering

Delayed jobs and retry backoff share one mechanism: a `runAt` timestamp. A poll pass takes
pending rows whose `runAt` has passed, oldest first, up to the worker's remaining
concurrency. One timestamp column covers scheduling, backoff and immediate work.

### Recovery

A crash leaves jobs in `active` forever. At startup the module returns every `active` job
to `pending`, which is exactly why handlers must be idempotent against `jobId` — a job that
crashed after its side effect will run again.

---

## 8. Caching: stampede protection, staleness and tags

### Single-flight coalescing

When *n* concurrent callers miss the same key, a naive cache runs *n* loaders. The manager
keeps a map of in-flight promises keyed by cache key: the first caller starts the load,
every other caller awaits the same promise. One load, *n* satisfied callers — the cache
stampede that takes down a cold cache simply cannot form.

### Stale-while-revalidate

An entry carries both a freshness deadline and a hard expiry. Between them, the cached
value is returned **immediately** and a refresh is kicked off in the background. Latency
stays flat across the refresh, and one slow loader cannot become a wall of slow requests.

### Tag invalidation

Entries can be tagged; invalidating a tag drops every entry carrying it. In the Redis
adapter this is a **Lua script**, not a client-side loop, because the read of the tag's
member set and the deletion of those keys must not interleave with a concurrent write —
otherwise an entry written between the read and the delete survives an invalidation that
should have killed it.

### Tenant namespacing

Cache keys are namespaced by tenant automatically. Cross-tenant cache bleed is a data
breach, not a bug, so it is prevented structurally rather than by convention.

---

## 9. Distributed rate limiting

Two algorithms, both implemented as atomic Lua scripts:

| Algorithm | Behaviour | Use when |
| --- | --- | --- |
| **Fixed window** | Counter per window, resets on the boundary | Simple quotas; bursts at boundaries acceptable |
| **Token bucket** | Tokens refill continuously; a request takes one | Smooth limiting; short bursts allowed |

### Why Lua

Check-then-increment from the client is a race: two nodes read `9/10`, both increment, both
allow, the limit is exceeded. Redis executes a script atomically, so the check and the
increment cannot interleave.

### Scripts are cached by hash

Sending the whole script on every request wastes bandwidth. The client uses `EVALSHA` with
the script's hash and falls back to a full `EVAL` on `NOSCRIPT` — which happens after a
Redis restart flushes the script cache. Handling `NOSCRIPT` is not optional; without it the
limiter breaks permanently on the first restart.

> **Warning:** A rate limiter that fails closed converts a cache outage into a total
> outage. Choose the behaviour deliberately rather than inheriting a default.

### Fail-open

When Redis is unreachable the limiter **allows** the request by default. A rate limiter that
fails closed converts a cache outage into a total outage. Deployments that would rather
shed load can configure `onUnavailable` to deny.

---

## 10. Wire protocols: one buffer discipline, three protocols

The Redis (RESP2), NATS and WebSocket clients are all hand-rolled, and all share the same
incremental parsing discipline:

1. Append the incoming chunk to a buffer.
2. Try to parse one complete message from the front.
3. If the buffer is short, **return and wait** — never throw, never guess.
4. On success, slice the consumed bytes off the front and repeat.

TCP gives no message boundaries: one `data` event may carry half a message, three messages,
or two and a half. Any parser that assumes chunk boundaries are message boundaries works
perfectly in tests and corrupts data under load.

### Where hand-rolling is right, and where it is not

| Protocol | Decision | Reason |
| --- | --- | --- |
| RESP2 (Redis) | Hand-rolled | Five type markers; the whole protocol fits in a file |
| Core NATS | Hand-rolled | Text protocol, a dozen verbs |
| WebSocket (RFC 6455) | Hand-rolled | Framing plus a SHA-1 handshake |
| **PostgreSQL** | **Uses `pg`** | Extended query protocol, SCRAM-SHA-256, the OID type system, COPY, plus a decade of edge cases around PgBouncer, RDS and TLS |

The same reasoning produces opposite answers because the protocols are different sizes. A
hand-rolled Postgres driver would be a permanent liability pretending to be a feature; the
zero-dependency rule applies to `@latticejs/core`, and adapters exist precisely so that
justified dependencies live at the edge.

### WebSocket specifics

- **Masking is enforced.** An unmasked client frame closes the connection with 1002, as the
  RFC requires — accepting them enables cache-poisoning attacks through proxies.
- **Fragments reassemble; control frames interleave.** A ping may arrive in the middle of a
  fragmented message and must be answered without disturbing reassembly.
- **Size ceilings are checked before allocation**, so a declared 4 GiB payload is rejected
  rather than attempted.

---

## 11. HTTP performance: what the profiler actually found

Overhead against raw `node:http` went from **61.6% → ~14%** across two profiler-led passes.
Every change below came from a CPU profile, not from intuition — several "obvious"
optimizations measured as noise and were dropped.

| Change | Why it mattered |
| --- | --- |
| Stopped calling `controller.abort()` on successful completion | Constructing a `DOMException` and dispatching an event per request cost **~8% of the entire budget** |
| String bodies passed to `end(string)` | Node emits headers and body in one write with encoding at the socket; the intermediate `Buffer` was pure allocation |
| Headers batched into a single `writeHead` | Per-`setHeader` storage and validation measured ~3× the batched cost |
| Lazy `AbortController` + disconnect listener | Most handlers never read `ctx.signal` |
| Lazy trace/span ids, query, client address, protocol | Most requests never read them |
| `Context.hasState` peek before ETag/compression lookups | Skips forcing the lazy `state` map into existence |
| Class-based context with fixed field order | Keeps every instance on one V8 hidden class |
| Pooled entropy | One `getRandomValues` call funds ~130 request ids instead of three syscalls per request |
| De-asynced dispatch, sync router fast path preserved | Each avoided async frame is microtask hops the baseline never pays |

### The remaining gap, stated honestly

On the multi-core reference machine the budget is met. On CI's 2-vCPU runner the same code
measures ~27%, because there `autocannon` competes with the server for cores and per-request
CPU converts 1:1 into lost throughput. That gap is tracked as open work rather than
explained away, and the benchmark prints the budget on every run — including the runs that
miss it.

---

## 12. Graph diffing

Two graphs are compared by **stable node id** across every collection. For each id: present
only in the new graph → added; only in the old → removed; in both with different serialized
content → changed.

The comparison is `JSON.stringify` on the node, which is sound because the graph is
guaranteed to contain no functions, no class references and no undefined-valued keys — the
same property that makes it serializable makes it diffable.

This answers the question a file diff cannot: a refactor that "just moves code" shows up as
zero graph changes, while a one-line edit that widens a module's exports or drops a route
shows up loudly.

---

## 13. Doctor: advisory rules, not gates

Doctor rules are **advisory**. The distinction from validation is deliberate:

- **Validation** (core) — the application is wrong and will misbehave. Fails the bootstrap.
- **Doctor** (devtools) — the application works but is drifting. Reports and moves on.

A god module is not incorrect; it is a smell with a threshold that reasonable teams
disagree about, which is exactly why it is configurable and non-blocking. Conflating the
two categories is how linters become things people disable.
