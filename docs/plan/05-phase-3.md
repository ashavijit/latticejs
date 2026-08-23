# Phase 3 — Workflows, Outbox, Queues, WebSockets, Transports, Tenant DI

> **Superseded for status.** This file was generated before implementation; the API it
> describes changed while being built (notably: no parameter decorators exist). For what is
> actually implemented and what is next, read [`STATUS.md`](STATUS.md). CANON still rules on
> decisions; treat the work packages here as historical planning input.

Work packages that make LatticeJS a runtime for long-running, multi-tenant, distributed work — not just request/response.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## Scope

Phase 3 delivers the workflow engine and its persistence, the transactional outbox, the queue
abstraction, WebSocket gateways, the first microservice transports, and Tenant-scoped DI.

The rule that governs the whole phase: **everything here is a graph citizen**. A workflow step,
a queue consumer, a WebSocket message handler and a tenant resolver all produce nodes and edges
in the Application Graph (CANON §3), or they are not framework features yet. If it cannot be
drawn by `lattice graph`, it does not ship.

Entry condition: [Phase 2](./04-phase-2.md) exit checklist is green — in particular the
`TransactionHandle.onCommit` hook (P2-06), the event transport conformance suite (P2-02) and OTel
context propagation across publish/handle (P2-10), all three of which phase 3 builds directly on.

```text
   HTTP / Queue / Schedule / Event
                │
        Tenant Resolution ──► Tenant Context ──► Tenant-scoped container
                │
          Workflow Engine
                │
   ┌────────────┼────────────┬──────────────┐
   │            │            │              │
 steps      compensation  persistence    traces
   │            │            │              │
   └──► outbox ─┴──► relay ──┴──► transport (redis | kafka | nats | sqs)
```

Budgets for this phase:

| Budget                                                       | Target        |
| ------------------------------------------------------------- | ------------- |
| Workflow step dispatch overhead (in-process, persisted)       | < 3 ms p99    |
| Outbox relay end-to-end latency (commit → published), idle    | < 50 ms p95   |
| Outbox relay throughput, single relay, postgres                | ≥ 2 000 msg/s |
| Crash resumption: pending workflows resumed after restart     | 100 %, < 10 s |
| Tenant container creation (cold)                              | < 2 ms        |
| WebSocket message → handler dispatch                          | < 1 ms p99    |
| Coverage: `events` (now incl. outbox/queue/workflow) lines    | ≥ 80 %        |

---

## Work packages

### P3-01 · Workflow definition API and step builder

**Goal** — Declare a durable workflow in both authoring styles, with retry, timeout,
compensation, parallelism and idempotency expressed on the step, not in the body.

**Files**

```text
packages/events/src/workflow/workflow.ts            workflow(), WorkflowDefinition
packages/events/src/workflow/step.ts                step() builder
packages/events/src/workflow/define-workflow.ts     declarative form
packages/events/src/workflow/workflow-node.ts       graph nodes + edges
packages/events/src/workflow/workflow-context.ts    ctx extensions for steps
```

**Public API**

```ts
import { workflow, step } from "@latticejs/events"
import { dto, string, number, Infer } from "@latticejs/data/dto"

const SignupInput = dto({ email: string().email(), plan: string() })

const createUser = step("createUser")
  .input(SignupInput)
  .output(dto({ userId: string().uuid() }))
  .inject([UserService])
  .idempotencyKey((input) => `user:${input.email}`)
  .retry({ attempts: 3, backoff: "exponential" })
  .timeout("10s")
  .run((users) => async (input, ctx) => ({ userId: (await users.create(input)).id }))
  .compensate((users) => async (output, ctx) => { await users.softDelete(output.userId) })

const chargeCard = step("chargeCard")
  .inject([PaymentGateway])
  .retry({ attempts: 5, backoff: "exponential", maxMs: 60_000 })
  .timeout("30s")
  .run((gateway) => async (input, ctx) => gateway.charge(input.userId, input.plan))
  .compensate((gateway) => async (charge, ctx) => { await gateway.refund(charge.chargeId) })

export const UserSignup = workflow("UserSignup", {
  input: SignupInput,
  steps: [
    createUser,
    step.parallel([sendWelcomeEmail, provisionWorkspace]),
    chargeCard,
    step.sleep("24h"),
    sendOnboardingNudge,
  ],
  onFailure: "compensate",          // "compensate" | "fail" | "retryWorkflow"
  retention: { completed: "30d", failed: "90d" },
})
```

Declarative equivalent — same nodes, same behaviour (CANON §4):

```ts
export const UserSignup = defineWorkflow({
  name: "UserSignup",
  input: SignupInput,
  steps: [
    { name: "createUser", inject: [UserService], retry: { attempts: 3 }, timeout: "10s",
      run: (users) => async (input, ctx) => ({ userId: (await users.create(input)).id }),
      compensate: (users) => async (out) => { await users.softDelete(out.userId) } },
    { parallel: ["sendWelcomeEmail", "provisionWorkspace"] },
    { name: "chargeCard", inject: [PaymentGateway], retry: { attempts: 5 }, timeout: "30s",
      run: (gw) => async (input) => gw.charge(input.userId, input.plan),
      compensate: (gw) => async (charge) => { await gw.refund(charge.chargeId) } },
    { sleep: "24h" },
    { name: "sendOnboardingNudge", inject: [Mailer], run: (m) => async (input) => m.nudge(input.email) },
  ],
  onFailure: "compensate",
})
```

Starting and observing a run:

```ts
const handle = await ctx.workflows.start(UserSignup, { email: "a@example.com", plan: "pro" }, {
  idempotencyKey: `signup:a@example.com`,
  tenantId: ctx.tenant?.id,
})

handle.runId          // "wfr_01J8ZK..."
await handle.result() // resolves when the run completes; rejects with WorkflowFailed
await ctx.workflows.signal(handle.runId, "cardUpdated", { last4: "4242" })
await ctx.workflows.cancel(handle.runId, "user requested")
```

Semantics fixed here:

| Concern            | Decision                                                                       |
| ------------------ | ------------------------------------------------------------------------------ |
| Step granularity   | Each step is a persistence checkpoint. Output is stored; a resumed run never re-runs a completed step. |
| Determinism        | We do **not** require deterministic replay (no event-sourced re-execution). We persist step outputs instead. Simpler mental model, larger storage. |
| Step input         | The workflow input plus a merged view of prior step outputs, typed by the step's `.input()` DTO if declared. |
| Idempotency        | `idempotencyKey` at run level dedupes starts; at step level it dedupes side effects across retries. |
| `step.sleep`       | A durable timer row, not `setTimeout`. Survives restarts; a 24 h sleep costs no process memory. |
| `step.parallel`    | Steps run concurrently, all must succeed; on failure the successful siblings are compensated. |
| Compensation order | Reverse order of completion, best-effort, each compensation retried per its own policy. |
| Max steps / run    | 512. Beyond that, `WORKFLOW_STEP_LIMIT` — a workflow is not a loop construct. |

Graph representation: `workflow:UserSignup` node, one `step:UserSignup/createUser` node per step,
edges `workflow → step` (kind `contains`, with `order`), `step → provider` (kind `uses`, from
`inject`), `step → step` (kind `compensates`). This is what phase 4's devtools workflow view and
the `LTC022 no-compensation` doctor rule read.

**Tests**

- `expectGraphsEqual` between the builder and `defineWorkflow` forms of `UserSignup`.
- A step whose `inject` names a Request-scoped provider fails graph validation (a workflow step
  outlives a request; this is scope widening, CANON §5).
- `step.parallel` with one failing branch compensates the succeeded branch exactly once.
- Type test: `run()`'s `input` parameter is inferred from `.input(Dto)` with no `any`.

**Depends on** — phase 2 events + DTO + DI.

**Size** — 5 days · ~1 300 LOC.

- [ ] `step()` builder with `.input/.output/.inject/.retry/.timeout/.compensate/.run`
- [ ] `workflow()` + `defineWorkflow()` producing identical nodes
- [ ] `step.parallel` and `step.sleep`
- [ ] graph nodes and edges for workflows and steps
- [ ] scope-widening validation for step dependencies

---

### P3-02 · Workflow persistence — the state machine tables

**Goal** — A concrete schema. Workflow state lives in the user's database, in tables we own and
migrate, so a run survives a crash, a deploy and a rolling restart.

**Files**

```text
packages/events/src/workflow/store/workflow-store.ts     interface
packages/events/src/workflow/store/sql-store.ts          SQL implementation over DatabaseAdapter
packages/events/src/workflow/store/memory-store.ts       tests + `lattice dev`
packages/events/src/workflow/store/migrations/0001-workflow.sql
```

**Schema** (PostgreSQL dialect shown; the adapter ships MySQL and SQLite variants of the same
five tables):

```sql
CREATE TABLE lattice_workflow_run (
  id               TEXT PRIMARY KEY,              -- "wfr_01J8ZK..."
  workflow_name    TEXT        NOT NULL,
  workflow_version INTEGER     NOT NULL DEFAULT 1,
  status           TEXT        NOT NULL,          -- pending|running|sleeping|waiting_signal|
                                                  -- compensating|completed|failed|cancelled
  input            JSONB       NOT NULL,
  output           JSONB,
  error            JSONB,
  idempotency_key  TEXT,
  tenant_id        TEXT,
  trace_id         TEXT,
  current_step     TEXT,
  attempt          INTEGER     NOT NULL DEFAULT 0,
  lease_owner      TEXT,                          -- worker id holding the run
  lease_expires_at TIMESTAMPTZ,
  run_after        TIMESTAMPTZ NOT NULL DEFAULT now(),  -- sleep / backoff wake time
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at     TIMESTAMPTZ,
  CONSTRAINT uq_workflow_idem UNIQUE (workflow_name, idempotency_key)
);

CREATE INDEX ix_run_claimable ON lattice_workflow_run (status, run_after)
  WHERE status IN ('pending','running','sleeping','compensating');
CREATE INDEX ix_run_lease ON lattice_workflow_run (lease_expires_at)
  WHERE lease_owner IS NOT NULL;
CREATE INDEX ix_run_tenant ON lattice_workflow_run (tenant_id, status);

CREATE TABLE lattice_workflow_step (
  id              BIGSERIAL PRIMARY KEY,
  run_id          TEXT        NOT NULL REFERENCES lattice_workflow_run(id) ON DELETE CASCADE,
  step_name       TEXT        NOT NULL,
  step_index      INTEGER     NOT NULL,
  status          TEXT        NOT NULL,   -- pending|running|succeeded|failed|compensated|skipped
  attempt         INTEGER     NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  input           JSONB,
  output          JSONB,
  error           JSONB,
  started_at      TIMESTAMPTZ,
  finished_at     TIMESTAMPTZ,
  span_id         TEXT,
  CONSTRAINT uq_step_attempt UNIQUE (run_id, step_name, attempt)
);

CREATE INDEX ix_step_run ON lattice_workflow_step (run_id, step_index);

CREATE TABLE lattice_workflow_timer (
  id          BIGSERIAL PRIMARY KEY,
  run_id      TEXT        NOT NULL REFERENCES lattice_workflow_run(id) ON DELETE CASCADE,
  step_name   TEXT        NOT NULL,
  fire_at     TIMESTAMPTZ NOT NULL,
  fired       BOOLEAN     NOT NULL DEFAULT false
);

CREATE INDEX ix_timer_due ON lattice_workflow_timer (fire_at) WHERE fired = false;

CREATE TABLE lattice_workflow_signal (
  id         BIGSERIAL PRIMARY KEY,
  run_id     TEXT        NOT NULL REFERENCES lattice_workflow_run(id) ON DELETE CASCADE,
  name       TEXT        NOT NULL,
  payload    JSONB       NOT NULL,
  consumed   BOOLEAN     NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE lattice_workflow_lock (
  name       TEXT PRIMARY KEY,          -- singleton coordination (relay, timer sweeper)
  owner      TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
```

State machine:

```text
                     start()
                        │
                        ▼
                    ┌────────┐  claim (lease)  ┌─────────┐
                    │pending │────────────────►│ running │
                    └────────┘                 └────┬────┘
                                    step.sleep      │      step fails, retries left
                                  ┌─────────────────┼─────────────────┐
                                  ▼                 │                 ▼
                            ┌──────────┐            │           ┌──────────┐
                            │ sleeping │            │           │ running  │ (attempt+1,
                            └────┬─────┘            │           └──────────┘  run_after=backoff)
                       timer fires│                 │
                                  └────────────────►│
                       awaitSignal │                │ all steps done
                                  ▼                 ▼
                          ┌───────────────┐   ┌───────────┐
                          │waiting_signal │   │ completed │
                          └───────┬───────┘   └───────────┘
                        signal    │
                                  ▼        retries exhausted, onFailure="compensate"
                            ┌──────────┐   ┌──────────────┐   ┌────────┐
                            │ running  │──►│ compensating │──►│ failed │
                            └──────────┘   └──────────────┘   └────────┘
                                                 cancel()  ──► cancelled
```

`WorkflowStore` interface — 11 methods, all of which the SQL and memory stores implement and the
conformance suite exercises:

```ts
interface WorkflowStore {
  createRun(run: NewRun): Promise<RunRecord>                  // upsert on idempotency_key
  claimRuns(workerId: string, limit: number, leaseMs: number): Promise<RunRecord[]>
  renewLease(runId: string, workerId: string, leaseMs: number): Promise<boolean>
  releaseLease(runId: string, workerId: string): Promise<void>
  recordStepStart(runId: string, step: StepStart): Promise<void>
  recordStepResult(runId: string, step: StepResult): Promise<void>
  transitionRun(runId: string, from: RunStatus[], to: RunStatus, patch?: RunPatch): Promise<boolean>
  scheduleTimer(runId: string, stepName: string, fireAt: Date): Promise<void>
  dueTimers(limit: number): Promise<TimerRecord[]>
  putSignal(runId: string, name: string, payload: unknown): Promise<void>
  reap(now: Date): Promise<{ expiredLeases: number; purged: number }>
}
```

`claimRuns` is a single statement — `SELECT ... FOR UPDATE SKIP LOCKED` on the claimable index,
then `UPDATE ... SET lease_owner, lease_expires_at` — so N workers scale without a coordinator.

**Tests**

- Store conformance suite: 38 assertions, run against memory, postgres and sqlite.
- 8 concurrent workers claiming from a 10 000-run backlog produce zero double-claims.
- `transitionRun` is a compare-and-set: a stale worker's transition returns `false` and is ignored.
- `uq_workflow_idem` makes a duplicate `start()` return the existing handle, not a second run.
- Retention `reap` deletes completed runs older than `retention.completed` in batches of 1 000.

**Depends on** — P3-01, P2-06 (DatabaseAdapter).

**Size** — 5 days · ~1 200 LOC + SQL.

- [ ] five-table schema with migrations for postgres, mysql, sqlite
- [ ] `WorkflowStore` interface + SQL store with `SKIP LOCKED` claiming
- [ ] memory store for `lattice dev` and tests
- [ ] compare-and-set transitions and lease renewal
- [ ] retention reaper
- [ ] 38-assertion conformance suite

---

### P3-03 · Workflow runtime — execution, retries, compensation, crash resumption

**Goal** — The worker loop that turns records into progress, and comes back correctly after a
process dies mid-step.

**Files**

```text
packages/events/src/workflow/runtime/worker.ts          claim → execute → checkpoint loop
packages/events/src/workflow/runtime/executor.ts        single step execution
packages/events/src/workflow/runtime/compensator.ts     reverse-order compensation
packages/events/src/workflow/runtime/timer-sweeper.ts   due timers → runnable
packages/events/src/workflow/runtime/recovery.ts        lease expiry + startup scan
```

The loop:

```text
every 200 ms (or on local wake signal):
  runs = store.claimRuns(workerId, batch=16, leaseMs=30_000)
  for each run, in its own async task:
     resolve WorkflowDefinition by (name, version)
     step = definition.steps[run.current_step_index]
     if step already succeeded in lattice_workflow_step → skip, advance
     recordStepStart(attempt)
     result = await withTimeout(step.run(input, ctx), step.timeout)
     recordStepResult(succeeded, output)   ← the checkpoint
     advance / sleep / wait / compensate / complete
  lease renewed every leaseMs/3 while the step runs
```

Crash resumption, precisely:

1. A worker dies. Its `lease_expires_at` passes.
2. Any worker's `recovery` pass (every 5 s) finds runs where
   `lease_expires_at < now() AND status IN ('running','compensating')` and resets
   `lease_owner = NULL, status = 'pending'`, incrementing `attempt`.
3. The run is re-claimed. Steps recorded `succeeded` are **not re-executed** — their stored
   `output` is loaded from `lattice_workflow_step`.
4. The step that was in flight when the process died is re-executed. **This is the honest part:**
   if it had already performed its side effect but not written its result row, that side effect
   happens twice unless the step declares an `idempotencyKey`. We say this in the guide, in the
   `step()` API docs, and `lattice doctor` rule `LTC018 missing-idempotency-key` flags steps that
   write and have no key.
5. On startup, a worker also runs one full recovery pass before serving, so a single-instance
   deployment resumes immediately rather than after the first sweep.

Retry vs. attempt: a **step** attempt is retried per the step's policy with the phase-2 jittered
backoff (P2-04, shared code — one backoff implementation in the repo). When step attempts are
exhausted, `onFailure` decides: `compensate` walks completed steps in reverse calling their
`compensate` handlers; `fail` marks the run failed immediately; `retryWorkflow` restarts from
step 0 with a fresh attempt counter, capped at 3.

Compensation is best-effort and itself retried (default 5 attempts, exponential to 5 min). A
compensation that permanently fails leaves the run `failed` with
`error.compensationFailures: [{ step, error }]` and emits the built-in event
`WorkflowCompensationFailed` — which is exactly the thing you page on.

Tracing (P2-10 contract): each run is a trace rooted at `workflow.run UserSignup`; each step
attempt is a child span `workflow.step createUser` with attributes `lattice.workflow.run_id`,
`lattice.workflow.step`, `lattice.workflow.attempt`. The run's `trace_id` is persisted, so a
resumption after a crash **links** to the original trace via a span link rather than orphaning it.

**Tests**

- Kill-and-restart test: a 5-step workflow, process killed via `SIGKILL` after step 3's
  checkpoint, restarts and completes without re-running steps 1–3.
- Kill mid-step (before checkpoint) re-runs that step once; with an `idempotencyKey` the side
  effect happens once.
- Lease expiry: a hung step (never returns) is recovered by another worker after the lease TTL.
- Compensation order is reverse-of-completion, verified by an ordered side-effect log.
- 1 000-run soak across 4 workers: zero lost runs, zero double completions, p99 step dispatch
  < 3 ms.
- Trace assertion: run + 5 step spans, correct parenting, span link after forced recovery.

**Depends on** — P3-01, P3-02, P2-04 (backoff), P2-10 (tracing).

**Size** — 6 days · ~1 500 LOC.

- [ ] worker claim/execute/checkpoint loop with lease renewal
- [ ] step timeout via `AbortSignal` and retry with shared backoff
- [ ] compensator with reverse-order, retried compensations
- [ ] timer sweeper and signal delivery
- [ ] recovery pass (startup + periodic) and `SIGKILL` resumption tests
- [ ] workflow/step spans and cross-recovery span links

---

### P3-04 · Transactional outbox

**Goal** — CANON §10's headline: `events.publish(E, { transaction: tx })` writes to an outbox row
inside the caller's transaction, and a relay publishes it afterwards.

**Files**

```text
packages/events/src/outbox/outbox-store.ts
packages/events/src/outbox/sql-outbox.ts
packages/events/src/outbox/relay.ts
packages/events/src/outbox/inbox.ts                  consumer-side dedupe
packages/events/src/outbox/migrations/0002-outbox.sql
```

**Schema**

```sql
CREATE TABLE lattice_outbox (
  id              BIGSERIAL PRIMARY KEY,
  event_id        TEXT        NOT NULL UNIQUE,    -- envelope id, "evt_01J8ZK..."
  event_name      TEXT        NOT NULL,
  event_version   INTEGER     NOT NULL DEFAULT 1,
  payload         JSONB       NOT NULL,
  headers         JSONB       NOT NULL DEFAULT '{}'::jsonb,  -- traceparent, tenantId, key
  idempotency_key TEXT        NOT NULL,
  partition_key   TEXT,
  status          TEXT        NOT NULL DEFAULT 'pending',    -- pending|publishing|published|failed
  attempts        INTEGER     NOT NULL DEFAULT 0,
  last_error      TEXT,
  available_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at    TIMESTAMPTZ
);

CREATE INDEX ix_outbox_claim ON lattice_outbox (status, available_at, id)
  WHERE status IN ('pending','failed');
CREATE INDEX ix_outbox_purge ON lattice_outbox (published_at) WHERE status = 'published';

CREATE TABLE lattice_inbox (
  consumer        TEXT        NOT NULL,   -- "provider:notifications/SendWelcomeEmail"
  idempotency_key TEXT        NOT NULL,
  processed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, idempotency_key)
);
```

**Publish path**

```ts
await uow.run(async (tx) => {
  const user = await users.insert(data, tx)
  await ctx.events.publish(UserCreated({ userId: user.id, email: user.email }), { transaction: tx })
})
```

`publish` with a `transaction` does exactly one thing: `INSERT INTO lattice_outbox` using
`tx.client`. It never touches the transport. If the transaction rolls back, the row is gone and
no event was ever emitted — that is the entire guarantee. `publish` **without** a transaction goes
straight to the transport, and `lattice doctor` rule `LTC019` flags a publish inside a
`uow.run` block that omits the transaction.

**Relay loop**

```text
┌─────────────────────────────────────────────────────────────────┐
│ every 100 ms (and immediately on tx.onCommit local wake signal) │
│                                                                 │
│  BEGIN                                                          │
│  SELECT * FROM lattice_outbox                                   │
│    WHERE status IN ('pending','failed') AND available_at <= now │
│    ORDER BY id                                                  │
│    LIMIT 200                                                    │
│    FOR UPDATE SKIP LOCKED                                       │
│  UPDATE ... SET status='publishing'                             │
│  COMMIT                                                         │
│                                                                 │
│  transport.publish(batch)      ← may throw / partially succeed  │
│                                                                 │
│  UPDATE ... SET status='published', published_at=now  (success) │
│  UPDATE ... SET status='failed', attempts=attempts+1,           │
│                 available_at=now+backoff, last_error=...  (fail)│
│                                                                 │
│  after attempts > 12 → dead-letter (P2-04 store), status='failed'│
└─────────────────────────────────────────────────────────────────┘
```

`tx.onCommit` (from P2-06) fires a local, in-process wake so the common case does not wait for the
100 ms tick — that is how we hit < 50 ms p95 while still being correct if the process dies before
the wake fires. Ordering is per `partition_key` only: the relay publishes a batch in `id` order
but does not serialise across partitions.

**The exactly-once story, told honestly**

| Claim                                         | True? | Why |
| --------------------------------------------- | ----- | --- |
| The event is published iff the transaction committed | Yes | Same transaction, same database. |
| The event is published at least once          | Yes   | The relay retries until success or DLQ. |
| The event is published at most once           | **No** | A relay can publish and then die before marking the row `published`; the next relay republishes. |
| A handler's *effect* happens at most once     | Yes, **if** the handler is idempotent | This is what the inbox table is for. |

So: **exactly-once delivery is not offered. Exactly-once effect is achievable**, by the consumer
recording `(consumer, idempotency_key)` in `lattice_inbox` **inside the same transaction as its
own writes**. The framework does this automatically for handlers that use `ctx.transaction`:

```ts
export const ProvisionWorkspace = defineHandler({
  name: "ProvisionWorkspace",
  on: UserCreated,
  inject: [UnitOfWork, WorkspaceRepository],
  transactional: true,          // ← inbox insert joins this transaction
  handle: (uow, workspaces) => async (payload, ctx) => {
    await workspaces.insert({ ownerId: payload.userId }, ctx.transaction)
  },
})
```

The insert into `lattice_inbox` uses `ON CONFLICT DO NOTHING`; zero rows affected means "already
processed", the handler body is skipped and the message is acked. Remaining caveats, stated in the
guide rather than buried:

- A handler whose side effect is **not** in the same database (sending an email, calling Stripe)
  cannot be made exactly-once by the inbox. Use the provider's own idempotency key — we pass
  `ctx.idempotencyKey` for exactly this.
- The relay publishing to a transport that itself deduplicates (Kafka with an idempotent producer,
  SQS FIFO with a dedupe id) narrows but does not close the window.
- Two relays running is safe (`SKIP LOCKED`) but doubles the republication window after a crash.
  A single relay per database is the default; leadership is held via `lattice_workflow_lock`.

**Tests**

- Rolled-back transaction publishes nothing, and leaves no outbox row.
- Relay killed between `transport.publish` and the `published` update republishes exactly once,
  and the inbox suppresses the duplicate effect.
- Consumer with `transactional: true` processing the same envelope twice writes one row.
- 2 000 msg/s sustained for 60 s against postgres with p95 commit→publish < 50 ms.
- `SKIP LOCKED` with 4 relays: no message published by two relays in the same batch.
- Purge job removes `published` rows older than 7 days without blocking the claim index.

**Depends on** — P2-02, P2-04, P2-06.

**Size** — 5 days · ~1 200 LOC + SQL.

- [ ] outbox + inbox schema and migrations (postgres, mysql, sqlite)
- [ ] `publish({ transaction })` insert path and the no-transaction fast path
- [ ] relay with `SKIP LOCKED` batching, backoff, DLQ hand-off, leader lock
- [ ] `tx.onCommit` local wake
- [ ] automatic inbox dedupe for `transactional: true` handlers
- [ ] `docs/guides/outbox.md` including the four-row honesty table above

---

### P3-05 · Queue abstraction

**Goal** — Background jobs that are not events: work with a name, arguments, a schedule and a
concurrency budget. Same DI, same context, same graph.

**Files**

```text
packages/events/src/queue/queue.ts                  Queue facade + QUEUE token
packages/events/src/queue/define-job.ts             defineJob() + @Job decorator
packages/events/src/queue/queue-adapter.ts          adapter interface
packages/events/src/queue/memory-queue.ts           built-in
packages/events/src/queue/scheduler.ts              cron / interval producers
```

**Public API**

```ts
import { defineJob } from "@latticejs/events"

export const ResizeAvatar = defineJob({
  name: "ResizeAvatar",
  input: dto({ userId: string().uuid(), url: string().url() }),
  queue: "media",
  concurrency: 4,
  retry: { attempts: 5, backoff: "exponential" },
  timeout: "2m",
  inject: [ImageService],
  run: (images) => async (input, ctx) => { await images.resize(input.url) },
})

await ctx.queue.enqueue(ResizeAvatar, { userId, url }, { delay: "30s", priority: 5, key: userId })

export const NightlyReconcile = defineJob({
  name: "NightlyReconcile",
  schedule: { cron: "0 3 * * *", timezone: "Asia/Kolkata", overlap: "skip" },
  inject: [BillingService],
  run: (billing) => async () => { await billing.reconcile() },
})
```

```ts
interface QueueAdapter {
  readonly name: string
  enqueue(job: JobEnvelope, opts: EnqueueOptions): Promise<string>
  reserve(queue: string, count: number, leaseMs: number): Promise<JobEnvelope[]>
  complete(jobId: string): Promise<void>
  fail(jobId: string, retryAfterMs: number | null, error: SerialisedError): Promise<void>
  extend(jobId: string, leaseMs: number): Promise<boolean>
  stats(queue: string): Promise<{ waiting: number; active: number; delayed: number; dead: number }>
  close(): Promise<void>
}
```

Decisions: jobs are **not** events (no fan-out — exactly one consumer), priorities are integers
0–9 with 0 highest, `key` gives per-key serialisation on adapters that support it (Redis streams,
SQS FIFO) and is advisory elsewhere. Scheduled jobs use `overlap: "skip" | "queue" | "allow"` and
hold a leader lock so a 3-replica deployment fires a cron once, not three times. `JobNode`s land
in the graph; `lattice routes` gains no output, but `lattice graph` shows jobs alongside events.

**Tests**

- Adapter conformance suite (shared shape with the event transport suite): 22 assertions.
- `overlap: "skip"` with 3 replicas fires exactly once per cron tick over a 20-tick window.
- Lease extension keeps a 5-minute job alive under a 30 s lease.
- `stats()` numbers match a known enqueue/complete/fail sequence.
- DST transition on `Asia/Kolkata`-style and `America/New_York` timezones fires once, not twice.

**Depends on** — P2-02, P2-04.

**Size** — 4 days · ~1 000 LOC.

- [ ] `defineJob` / `@Job` with graph nodes
- [ ] `QueueAdapter` interface + in-memory implementation + conformance suite
- [ ] priorities, delays, per-key serialisation
- [ ] cron scheduler with timezone handling and leader lock
- [ ] queue stats surfaced to health and metrics

---

### P3-06 · WebSocket gateways

**Goal** — Real-time handlers that use the **same DI, the same pipeline stages and the same
context** as HTTP — not a parallel universe.

**Files**

```text
packages/http/src/ws/gateway.ts                     @Gateway / defineGateway
packages/http/src/ws/on-message.ts                  @OnMessage / message routing
packages/http/src/ws/connection.ts                  Connection, rooms, backpressure
packages/http/src/ws/ws-adapter.ts                  adapter seam (ws, uWebSockets, Bun)
packages/http/src/ws/pipeline.ts                    reuse of the HTTP pipeline stages
```

**Public API**

```ts
import { Gateway, OnMessage, Connection } from "@latticejs/http"

@Gateway("/ws/chat")
export class ChatGateway {
  constructor(@Inject(ChatService) private readonly chat: ChatService) {}

  @OnMessage("chat.send", { body: SendMessageDTO, rateLimit: { perSecond: 20 } })
  async send(payload: SendMessage, ctx: Context, conn: Connection): Promise<MessageAck> {
    const msg = await this.chat.post(ctx.user!.id, payload)
    conn.room(`room:${payload.roomId}`).broadcast("chat.message", msg)
    return { id: msg.id }
  }

  @OnConnect()
  async onConnect(ctx: Context, conn: Connection): Promise<void> {
    await conn.join(`user:${ctx.user!.id}`)
  }
}
```

```ts
export const ChatGateway = defineGateway({
  name: "ChatGateway",
  path: "/ws/chat",
  inject: [ChatService],
  messages: {
    "chat.send": { body: SendMessageDTO, handle: (chat) => async (payload, ctx, conn) => { /* … */ } },
  },
})
```

How it shares the model:

| Aspect        | Behaviour                                                                        |
| ------------- | -------------------------------------------------------------------------------- |
| Pipeline      | `context → auth → authz → validation → rate limit → handler → serialization` — the transaction stage is off by default for messages (opt in per message). |
| Auth          | Runs once at upgrade **and** re-evaluated per message for authz, because tokens expire mid-connection. |
| DI scope      | The connection owns a long-lived container child; each **message** gets a Request-scoped child of it. A Request-scoped provider therefore does not leak across messages. |
| Context       | Same `ctx`. `ctx.request` is the upgrade request; `ctx.response` is absent (typed absent, per CANON §6). |
| Graph         | `gateway:ChatGateway` node + `message:chat.send` nodes with their DTO schema ids — so OpenAPI's sibling, an AsyncAPI 3.0 document, is generated from the same data in phase 4. |
| Backpressure  | Per-connection outbound buffer, default 1 MB; over budget the connection is closed with code 1013 and a `ws.backpressure_drop` metric. |
| Rooms         | In-process by default; `@latticejs/adapter-redis` provides cross-node broadcast via pub/sub. |

**Tests**

- 5 000 concurrent connections, 20 msg/s each, dispatch p99 < 1 ms.
- A Request-scoped provider resolved in two messages on one connection yields two instances.
- Expired token → the next message is rejected with the standard error envelope, connection stays
  open unless `closeOnAuthFailure` is set.
- Cross-node broadcast delivers to a client connected to a different replica.
- Backpressure: a slow consumer is closed with 1013 rather than growing the process heap.

**Depends on** — phase 1 pipeline + DI, P2-10.

**Size** — 5 days · ~1 300 LOC.

- [ ] `@Gateway`/`@OnMessage` + `defineGateway` with identical graph nodes
- [ ] upgrade handling and per-message pipeline reuse
- [ ] connection/message container scoping
- [ ] rooms, broadcast, and the redis cross-node adapter seam
- [ ] backpressure limits and metrics

---

### P3-07 · Microservice transports

**Goal** — The same controllers and handlers, reachable over a non-HTTP transport. CANON §1 says
we are not a transport suite — so core ships the **seam and two reference adapters**, nothing more.

**Files**

```text
packages/core/src/transport/transport.ts            Transport interface (core-level seam)
packages/core/src/transport/message-node.ts         graph nodes
packages/http/src/transport/http-transport.ts       the default, already implicit
adapters/nats/src/index.ts                          request/reply + queue groups
adapters/kafka/src/index.ts                         consumer groups, no reply
```

**Public API**

```ts
import { MessagePattern } from "@latticejs/core"

@Injectable()
export class BillingRpc {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

  @MessagePattern("billing.charge", { body: ChargeDTO, response: ChargeResultDTO })
  async charge(payload: Charge, ctx: Context): Promise<ChargeResult> {
    return this.billing.charge(payload)
  }
}

// caller side
const result = await ctx.rpc.send(BillingContract.charge, { userId, amount: 4200 }, { timeout: "5s" })
```

Rules: transports carry the same envelope as events (P2-01) plus a `replyTo` and `correlationId`;
`traceparent` propagates; timeouts are mandatory on `send` (default 5 s, no infinite waits);
`ctx.rpc.send` returns a typed result or throws an `AppError` whose `code` came from the remote —
the remote's `status` maps to a transport-independent code, and framework failures use
`LATTICE_RPC_TIMEOUT` / `LATTICE_RPC_UNAVAILABLE`. Every `@MessagePattern` produces a
`message:billing.charge` node so `lattice graph` shows cross-service edges when two services'
graphs are merged (a phase-4 devtools feature).

**Tests**

- NATS request/reply round trip with timeout, retry and queue-group load balancing.
- Kafka consumer-group handler with manual commit after handler success only.
- An error thrown in the remote handler arrives as the same `AppError` code on the caller.
- Trace continuity across a service boundary (caller span → remote server span).
- Transport conformance suite reuses the event transport suite where semantics overlap.

**Depends on** — P2-01, P2-02, P2-10.

**Size** — 4 days · ~900 LOC (framework) + adapters.

- [ ] core `Transport` seam and `@MessagePattern` / `defineMessageHandler`
- [ ] typed `ctx.rpc.send` with mandatory timeouts
- [ ] error-code round-tripping across the wire
- [ ] NATS and Kafka reference adapters passing the conformance suite

---

### P3-08 · Tenant resolution and tenant context

**Goal** — Turn an inbound request, message or job into a resolved tenant, on the context, before
any handler runs.

**Files**

```text
packages/core/src/tenant/tenant.ts                  Tenant type + TENANT token
packages/core/src/tenant/resolver.ts                TenantResolver interface
packages/core/src/tenant/resolvers/                 header, subdomain, jwt-claim, path
packages/core/src/tenant/tenant-context.ts          ALS propagation
```

**Public API**

```ts
import { defineTenantResolver } from "@latticejs/core"

export const TenantResolver = defineTenantResolver({
  name: "TenantResolver",
  inject: [TenantDirectory, Cache],
  strategy: "subdomain",          // "header" | "subdomain" | "path" | "jwt" | "custom"
  resolve: (directory, cache) => async (ctx) => {
    const slug = ctx.request!.hostname.split(".")[0]
    return cache.getOrSet(`tenant:${slug}`, () => directory.bySlug(slug), { ttl: "5m" })
  },
  onMissing: "reject",            // "reject" (404 TENANT_NOT_FOUND) | "default" | "allow-anonymous"
})
```

```ts
type Tenant = {
  id: string
  slug: string
  status: "active" | "suspended" | "provisioning"
  region?: string
  config: Readonly<Record<string, unknown>>   // per-tenant overrides
}
```

Resolution runs in the pipeline's `context` stage, before auth, because authz frequently needs the
tenant. For events, jobs and workflow steps the tenant comes from the envelope's `tenantId` — set
automatically at publish from `ctx.tenant`, which is how a tenant survives an async hop. A
suspended tenant is rejected with `TENANT_SUSPENDED` (403) at the same stage, so no handler ever
sees one.

**Tests**

- All four built-in strategies resolve correctly, including a subdomain with a hyphen and a
  path strategy on a mounted base path.
- `tenantId` propagates HTTP → publish → handler → workflow step with no manual threading.
- `onMissing: "reject"` returns the canonical error envelope with `TENANT_NOT_FOUND`.
- Resolver failure is a 503, not a 500, and is retried by the caller-facing error mapping.

**Depends on** — phase 1 pipeline + context, P2-05 (cache).

**Size** — 3 days · ~700 LOC.

- [ ] `Tenant`, `TENANT` token, `defineTenantResolver`
- [ ] four built-in strategies + custom
- [ ] tenant propagation onto event/job/workflow envelopes
- [ ] `onMissing` and suspended-tenant handling

---

### P3-09 · Tenant-scoped DI container

**Goal** — Make `Scope.Tenant` (CANON §5) real: one instance per resolved tenant, cached, evicted,
and safe under thousands of tenants.

**Files**

```text
packages/core/src/di/tenant-container.ts
packages/core/src/di/tenant-cache.ts                LRU + TTL + idle eviction
packages/core/src/di/disposal.ts                    Symbol.asyncDispose integration
```

**Public API**

```ts
@Injectable({ scope: Scope.Tenant })
export class TenantDatabase {
  constructor(@Inject(TENANT) private readonly tenant: Tenant, @Inject(Config) private readonly config: Config) {}
  async [Symbol.asyncDispose](): Promise<void> { await this.pool.end() }
}

export const TenantDatabase = defineService({
  name: "TenantDatabase",
  scope: Scope.Tenant,
  inject: [TENANT, Config],
  factory: (tenant, config) => createPool(config.shardUrlFor(tenant.region)),
})
```

Container hierarchy:

```text
Application container (Singleton)
        │
        ├── Module containers (Scope.Module)
        │
        └── Tenant containers (Scope.Tenant)  ← keyed by tenant.id, cached
                    │
                    └── Request containers (Scope.Request)  ← per request/message/delivery
                                │
                                └── Transient (never cached)
```

Cache and eviction policy — the part that decides whether this feature is safe:

| Knob                      | Default   | Behaviour                                                          |
| ------------------------- | --------- | ------------------------------------------------------------------ |
| `maxTenants`              | 500       | LRU by last access. Evicting disposes the container.                |
| `idleTtl`                 | `30m`     | A tenant untouched for this long is evicted on the sweep (every 60 s). |
| `disposeTimeout`          | `10s`     | `Symbol.asyncDispose` per provider, in reverse creation order; a timeout logs `TENANT_DISPOSE_TIMEOUT` and abandons. |
| In-flight protection      | always    | A container with active requests is never evicted; eviction is deferred until the refcount hits zero. |
| `warm`                    | `[]`      | Tenant ids created at boot (for known-hot tenants).                |
| Creation concurrency      | 1 per id  | Concurrent first requests for a tenant share one creation promise — the same single-flight logic as `cache.getOrSet` (P2-05), reused, not reimplemented. |

Hard rules, enforced at graph validation:

- A **Singleton may not depend on a Tenant-scoped provider** — this is scope widening and it fails
  the build, with a message naming both providers and the file of the offending one (CANON §5).
- A Tenant-scoped provider **may** depend on Singletons and on `TENANT`.
- A Tenant-scoped provider may not depend on Request-scoped providers.
- Resolving a Tenant-scoped provider with no tenant on the context throws
  `LATTICE_NO_TENANT_CONTEXT`, naming the provider and suggesting either a tenant resolver or a
  scope change. It never silently falls back to a "default" tenant.

Metrics: `lattice.tenant.containers.active`, `.created`, `.evicted`, `.dispose_failures`, plus a
`lattice.tenant.container.create.duration` histogram. Devtools (phase 4) charts these because an
unbounded tenant-container count is the classic multi-tenant memory leak.

**Tests**

- 10 000 tenants hitting a `maxTenants: 500` container: memory stays flat, eviction disposes pools.
- Eviction never disposes a container with an in-flight request (100-way concurrency fuzz).
- Concurrent cold requests for one tenant create exactly one container.
- Scope-widening violation fails `Application.create` with a message naming both providers.
- Cold tenant container creation < 2 ms for a 12-provider tenant scope.
- `Symbol.asyncDispose` errors are logged and do not prevent the remaining disposals.

**Depends on** — P3-08, phase 1 DI container.

**Size** — 4 days · ~900 LOC.

- [ ] tenant container creation, keying and hierarchy wiring
- [ ] LRU + idle TTL + refcount-aware eviction sweep
- [ ] `Symbol.asyncDispose` ordering and timeout
- [ ] single-flight creation shared with the cache implementation
- [ ] scope-widening validation and `LATTICE_NO_TENANT_CONTEXT`
- [ ] tenant metrics + `docs/guides/multi-tenancy.md`

---

## Dependency order

```text
P3-01 workflow API ─► P3-02 persistence ─► P3-03 runtime
                                 │
P2-06 database ──────────────────┼─► P3-04 outbox ─► P3-05 queues
                                 │
P3-08 tenant resolution ─► P3-09 tenant DI
                                 │
P3-06 websockets  (independent, needs phase 1 pipeline only)
P3-07 transports  (needs P2-02)
```

Critical path: **P3-01 → P3-02 → P3-03** (16 days). Outbox (P3-04) starts as soon as P3-02's store
patterns land. Total phase 3 estimate: **~41 person-days**, ~5 calendar weeks with three people.

---

## Phase 3 exit checklist

- [ ] `workflow()`/`step()` and `defineWorkflow()` produce byte-identical graph output
      (`expectGraphsEqual`), including parallel and sleep steps.
- [ ] The five workflow tables ship with migrations for postgres, mysql and sqlite, and the
      38-assertion `WorkflowStore` conformance suite passes on all three.
- [ ] A `SIGKILL` mid-run resumes without re-executing checkpointed steps, and the mid-step
      re-execution caveat is documented in `docs/guides/workflows.md` next to `idempotencyKey`.
- [ ] Compensation runs in reverse order of completion, is itself retried, and a permanent
      compensation failure emits `WorkflowCompensationFailed`.
- [ ] Workflow runs and steps appear in `lattice graph` and as spans in a single trace, with a
      span link across a recovery boundary.
- [ ] `events.publish(E, { transaction: tx })` writes only to `lattice_outbox`; a rolled-back
      transaction publishes nothing.
- [ ] Relay sustains 2 000 msg/s on postgres with p95 commit→publish < 50 ms, survives being
      killed mid-publish, and hands off to the DLQ after 12 attempts.
- [ ] `docs/guides/outbox.md` contains the exactly-once table verbatim, including the "at most
      once: **No**" row. No marketing copy claims exactly-once delivery anywhere in the repo.
- [ ] `transactional: true` handlers dedupe via `lattice_inbox` in the same transaction as their
      writes, verified by a duplicate-delivery test.
- [ ] Queue abstraction ships with the in-memory adapter, the 22-assertion conformance suite, and
      a cron scheduler that fires once across 3 replicas.
- [ ] WebSocket gateways reuse the HTTP pipeline stages and the DI hierarchy; 5 000-connection
      soak passes with p99 dispatch < 1 ms and backpressure closes rather than leaks.
- [ ] `@MessagePattern` handlers work over NATS and Kafka adapters with trace continuity and
      round-tripped `AppError` codes.
- [ ] Tenant resolution runs before auth, propagates through events, jobs and workflow steps, and
      rejects suspended tenants at the pipeline edge.
- [ ] Tenant-scoped containers are LRU + idle-TTL evicted with refcount protection; the
      10 000-tenant memory test is flat and disposal is verified.
- [ ] Scope widening into Tenant scope fails `Application.create` with a message naming both
      providers and the file.
- [ ] Coverage: `events` ≥ 80 %, `core` ≥ 90 % lines (CANON §16), all new public API has
      Changesets and a doc update in the same PR.
- [ ] Cold start for the rest-api example is still < 100 ms with workflows and the outbox relay
      registered but idle.

---

**Related:** [CANON](../CANON.md) · [Phase 2](./04-phase-2.md) · [Phase 4](./06-phase-4.md) ·
[Core spec](../packages/core.md) · [Events spec](../packages/events.md) ·
[Data spec](../packages/data.md) · [HTTP spec](../packages/http.md) ·
[Workflows guide](../guides/workflows.md) · [Outbox guide](../guides/outbox.md) ·
[Multi-tenancy guide](../guides/multi-tenancy.md) · [ADR index](../adr/README.md)
