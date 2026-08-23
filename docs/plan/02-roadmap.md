# LatticeJS Roadmap

> **Superseded for status.** This file was generated before implementation; the API it
> describes changed while being built (notably: no parameter decorators exist). For what is
> actually implemented and what is next, read [`STATUS.md`](STATUS.md). CANON still rules on
> decisions; treat the work packages here as historical planning input.

The four phases of CANON §17 turned into a delivery plan: milestones, testable exit criteria, sequencing, and the release each phase ships as.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 0. How to read this

- Phases come from [`CANON.md` §17](../CANON.md) and are not re-decided here. This document adds
  milestones, ordering and acceptance tests.
- Every exit criterion is **testable**: it names a command, a test file, a number or an artifact.
  "Feels good" is not an exit criterion.
- Milestone ids are stable (`M1.3`, `M4.2`) and are used in issue titles, branch names and
  changeset descriptions.
- Dates assume one full-time maintainer plus intermittent contributors, starting **2026-09-01**.
  They are planning dates, not promises; the *ordering* is the commitment.
- Detail for each phase lives in its own document:
  [phase 1](03-phase-1-core.md) · [phase 2](04-phase-2-platform.md) ·
  [phase 3](05-phase-3-distributed.md) · [phase 4](06-phase-4-graph-tooling.md).

---

## 1. Timeline

```text
2026                                  2027                                        2028
 09   10   11   12 | 01   02   03   04   05   06   07   08   09   10   11   12 | 01   02   03
 ─────────────────────────────────────────────────────────────────────────────────────────────
[========= PHASE 1 =========]
 foundation · core/DI/HTTP/DTO/CLI
                            ▲ 0.1.0-alpha  (2026-12-15)

                  [============ PHASE 2 ============]
                   platform · events/data/OpenAPI/otel/testing
                                                    ▲ 0.5.0-beta  (2027-05-28)

                                                    [========== PHASE 3 ==========]
                                                     distributed · outbox/workflow/queues/tenant
                                                                              ▲ 0.9.0-rc.1 (2027-10-29)

                                                                              [===== PHASE 4 =====]
                                                                               graph tooling · AOT/devtools/IDE
                                                                                              ▲ 1.0.0 (2028-03-31)
 ─────────────────────────────────────────────────────────────────────────────────────────────
```

Phases overlap by design at exactly one seam: documentation and examples for phase *n* finish
while phase *n+1* implementation starts. No two phases implement in parallel — with this team
size, parallel phases produce two half-finished phases.

---

## 2. Release mapping

| Phase | Release | Date (target) | npm dist-tag | Public promise |
| --- | --- | --- | --- | --- |
| 1 — Foundation | `0.1.0-alpha` | 2026-12-15 | `alpha` | Runs the CANON §17 MVP. API breaks freely between patches. Do not use in production. |
| 2 — Platform | `0.5.0-beta` | 2027-05-28 | `beta` | Feature-complete for HTTP + events + data. Breaking changes allowed at minor versions only, each with a changeset and a migration note. |
| 3 — Distributed | `0.9.0-rc.1` | 2027-10-29 | `next` | API frozen except for defect fixes. Breaking changes require an ADR and a written justification in the release notes. |
| 4 — Graph tooling | `1.0.0` | 2028-03-31 | `latest` | Semver applies. See §8. |

All six packages release in lockstep on one version number (CANON §15). Adapters version
independently and declare `peerDependencies: { "@latticejs/core": "^<current>" }`.

Interim releases inside a phase are `0.<phase-major>.<n>` — e.g. `0.2.0`, `0.3.0` during phase 2 —
cut at each milestone completion so that early adopters can track progress without building from
source.

---

## 3. Milestone dependency graph

```text
                          ┌──────────────────────────┐
                          │ M1.1 Graph kernel + DI   │  ← everything starts here
                          └────────────┬─────────────┘
                    ┌──────────────────┼──────────────────┐
                    ▼                  ▼                  ▼
          ┌──────────────────┐ ┌──────────────┐ ┌───────────────────┐
          │ M1.2 Modules +   │ │ M1.3 Contract│ │ M1.5 Config +     │
          │      lifecycle   │ │      core    │ │      errors       │
          └────────┬─────────┘ └──────┬───────┘ └─────────┬─────────┘
                   └────────┬─────────┘                   │
                            ▼                             │
                 ┌──────────────────────┐                 │
                 │ M1.4 Router + HTTP   │◄────────────────┘
                 │      pipeline        │
                 └──────────┬───────────┘
                            ▼
                 ┌──────────────────────┐      ┌──────────────────────┐
                 │ M1.6 CLI v1 + doctor │─────▶│ M1.7 MVP acceptance  │──▶ 0.1.0-alpha
                 └──────────────────────┘      │      + benchmarks    │
                                               └──────────┬───────────┘
                                                          │
        ┌───────────────────┬───────────────────┬─────────┴─────────┐
        ▼                   ▼                   ▼                   ▼
┌───────────────┐  ┌────────────────┐  ┌────────────────┐  ┌────────────────┐
│ M2.1 Events + │  │ M2.2 Database  │  │ M2.4 OpenAPI   │  │ M2.5 Testing   │
│  in-memory bus│  │  + transactions│  │  generator     │  │  kit           │
└───────┬───────┘  └───────┬────────┘  └────────────────┘  └────────────────┘
        │                  ├──────────────┐
        │                  ▼              ▼
        │          ┌──────────────┐ ┌────────────────────┐
        │          │ M2.3 Cache   │ │ M2.6 Observability │
        │          └──────────────┘ │      + health      │
        │                           └─────────┬──────────┘
        │                                     ▼
        │                           ┌────────────────────┐
        │                           │ M2.7 Docs site     │──▶ 0.5.0-beta
        │                           └─────────┬──────────┘
        └───────────────┬─────────────────────┘
                        ▼
              ┌────────────────────┐
              │ M3.1 Outbox + relay│
              └─────────┬──────────┘
                        ├──────────────────┬──────────────────┐
                        ▼                  ▼                  ▼
              ┌──────────────────┐ ┌───────────────┐ ┌──────────────────┐
              │ M3.2 Queues +    │ │ M3.4 Tenant   │ │ M3.5 WebSockets  │
              │  scheduler + DLQ │ │  scope        │ └──────────────────┘
              └────────┬─────────┘ └───────┬───────┘
                       ▼                   │
              ┌──────────────────┐         │
              │ M3.3 Workflows   │         │
              └────────┬─────────┘         │
                       ▼                   ▼
              ┌────────────────────────────────────┐
              │ M3.6 Transport adapters (kafka/…)  │──▶ 0.9.0-rc.1
              └──────────────────┬─────────────────┘
                                 ▼
                     ┌──────────────────────┐
                     │ M4.1 AOT build       │
                     └──────────┬───────────┘
                     ┌──────────┴───────────┐
                     ▼                      ▼
          ┌────────────────────┐  ┌────────────────────┐
          │ M4.2 Devtools UI   │  │ M4.3 Doctor rules  │
          └─────────┬──────────┘  │      pack v2       │
                    │             └─────────┬──────────┘
                    ▼                       ▼
          ┌────────────────────┐  ┌────────────────────┐
          │ M4.4 IDE extension │  │ M4.5 1.0 freeze    │──▶ 1.0.0
          └────────────────────┘  └────────────────────┘
```

Critical path: **M1.1 → M1.2 → M1.4 → M1.6 → M1.7 → M2.1 → M3.1 → M3.3 → M3.6 → M4.1 → M4.5.**
Anything not on that path can slip a milestone without slipping the release.

---

## 4. Phase 1 — Foundation (`0.1.0-alpha`)

### Goal

Ship a runtime where the Application Graph is real, DI is complete and correct, HTTP works on the
built-in Node adapter, contracts validate and type, and the CLI can boot, inspect and diagnose an
application. At the end of phase 1 someone can build a genuine REST API with LatticeJS and would
only choose not to because the ecosystem is empty — not because anything is missing.

### Scope

- `@latticejs/core`: `Application`, module registry, DI container with all five scopes,
  lifecycle hooks, `ctx` via `AsyncLocalStorage`, graph builder + validator, `defineConfig`,
  `AppError` / `LatticeError`.
- `@latticejs/data` (dto + config subpaths only): schema core, `Infer`, `parse`/`safeParse`/
  `serialize`/`jsonSchema`, `fromStandardSchema()`.
- `@latticejs/http`: radix router, pipeline, `@Controller`/`@Get`/… and the functional
  `router.get()` form, guards, interceptors, Node `http` adapter, error mapping.
- `@latticejs/devtools`: graph analysis library, doctor rule engine, first 12 rules.
- `@latticejs/cli`: `new`, `generate`, `dev`, `build`, `start`, `graph`, `routes`, `modules`,
  `doctor`.
- `examples/rest-api`, `benchmarks/http`, `benchmarks/bootstrap`.
- Both authoring styles for **every** capability in scope.

### Explicitly out of scope

Events and the event bus · database abstraction and repositories · cache · OpenAPI document
generation (`dto.openapi()` exists; the document generator does not) · OpenTelemetry ·
health endpoints · testing kit · WebSockets · workflows · outbox · Tenant *resolution* (the scope
exists in the container; nothing resolves a tenant yet) · Fastify/Express/Bun adapters ·
the docs site · devtools UI · hot module reload beyond process restart.

### Milestones

#### M1.1 — Graph kernel and DI container

Unblocks everything. Nothing else may start before its exit criteria pass.

Exit criteria:
- `packages/core/src/graph/` produces an `ApplicationGraph` with the five node/edge arrays from
  CANON §3, `JSON.stringify`-able, containing zero functions and zero class references —
  asserted by `graph-serialization.test.ts` walking every value.
- Node ids match CANON exactly: `module:users`, `provider:users/UserService`,
  `route:GET /users/:id`, `event:UserCreated`.
- `container.resolve(Token)` supports `useValue`, `useClass`, `useFactory` + `inject`,
  `useExisting`, and `when`/`cases`.
- All five scopes implemented with correct caching and disposal; `scopes.test.ts` covers the
  25-cell scope-dependency matrix.
- Scope widening produces `LATTICE_SCOPE_WIDENING` at validation time, before instantiation, with
  a message naming both providers and their modules.
- Cycle detection reports the **full path** and the two module boundaries crossed
  (`LATTICE_CIRCULAR_DEPENDENCY`).
- Async factories supported; init order is a topological sort, asserted by an ordering test.
- `@latticejs/core` has zero runtime dependencies (`pnpm why` gate in CI).

#### M1.2 — Modules, visibility and lifecycle

Depends on M1.1.

Exit criteria:
- `@Module` and `defineModule` produce identical `ModuleNode`s (graph-equivalence test).
- Reaching an unexported provider from another module throws `LATTICE_PROVIDER_NOT_EXPORTED` at
  bootstrap naming the file, the provider, the owning module and the fix.
- Lifecycle hooks fire in order and are observable in the graph:
  `onModuleInit → onModuleReady → onApplicationBootstrap → onApplicationReady`, and on shutdown
  `onApplicationShutdown → onModuleDestroy` in reverse topological order.
- `SIGTERM` drains in-flight requests then runs shutdown hooks; asserted by an integration test
  with a 5 s deadline.
- Dynamic modules (`UserModule.forRoot(options)`) produce a distinct, deterministic module id.

#### M1.3 — Contract core

Depends on M1.1. Parallel with M1.2.

Exit criteria:
- `dto()` with `string`, `number`, `boolean`, `date`, `uuid`, `email`, `object`, `array`, `union`,
  `literal`, `enum`, `record`, `optional`, `nullable`, `default`, `refine`.
- `Infer<typeof D>` produces the exact type; `expectTypeOf` assertions in `dto-types.test-d.ts`.
- `parse` throws an `AppError` with `code: "VALIDATION_FAILED"`, `status: 422` and a `details`
  array of `{ path, code, message }`; `safeParse` returns `{ ok: true, value } | { ok: false, error }`
  and never throws. No operation does both (CANON §18).
- `jsonSchema()` output validates against JSON Schema draft 2020-12 meta-schema.
- `fromStandardSchema()` accepts zod, valibot and arktype schemas; one integration test per
  library, all three as devDependencies only.
- Validation throughput: ≥ 1.0 M ops/s on the 5-field `CreateUserDTO` fixture, mitata, Node 24.

#### M1.4 — Router and HTTP pipeline

Depends on M1.2 and M1.3.

Exit criteria:
- Radix router owned by us; route metadata available to the graph **before** any adapter is bound
  (test: build the graph with no adapter installed and assert `routes.length`).
- Pipeline stages run in CANON §7 order with `onError` at every stage; `pipeline-order.test.ts`
  asserts the exact sequence via a recording interceptor.
- `@Controller`/`@Get`/`@Post`/`@Param`/`@Body`/`@Query` and `router.get(path, validate(...), handler(...))`
  produce byte-identical `RouteNode`s.
- Node `http` adapter is the default and requires no configuration.
- Every thrown `AppError` serialises to the CANON §9 wire format including `requestId`.
- Benchmark: HTTP overhead over the bare Node `http` baseline **< 15%** on
  `benchmarks/http/hello.ts`, autocannon, 30 s, 100 connections. Asserted in CI, fails the build.

#### M1.5 — Config and errors

Depends on M1.1. Parallel with M1.3.

Exit criteria:
- `defineConfig({ database: { url: env.string("DATABASE_URL"), poolSize: env.number("DB_POOL_SIZE").default(10) } })`
  validates the entire environment at startup and fails with every violation listed at once, not
  the first.
- Config is a provider resolvable by token and appears in the graph as a `ProviderNode`.
- `AppError` carries `code`, `status`, `message`, `details?`, `cause`; `LatticeError` codes are
  all prefixed `LATTICE_`.
- Error-code registry test: every `LATTICE_*` code emitted anywhere in the monorepo appears in
  `packages/core/src/errors/codes.ts` and in `docs/guides/` — enforced by
  `error-codes.test.ts` scanning source.

#### M1.6 — CLI v1 and doctor

Depends on M1.4 and M1.5.

Exit criteria:
- `lattice new my-api` scaffolds a project that runs `lattice dev` successfully with **zero**
  edits, on a clean machine with only Node 20.11+ and pnpm.
- `lattice generate <module|controller|service|dto> <name>` writes `kebab-case.ts` files, one
  primary export each, and wires the module.
- `lattice graph --format=mermaid` and `--format=json` both emit from `dist/graph.json` if present,
  otherwise from a fresh bootstrap.
- `lattice routes` and `lattice modules` render tables sorted deterministically.
- `lattice build` emits `dist/graph.json`, `routes.json`, `providers.json`, `schemas.json` and the
  compiled runtime; `lattice start` boots from them with **no discovery pass** (asserted by a
  counter in the graph builder that must read 0).
- `lattice doctor` ships ≥ 12 rules, output ordered by severity, and **every** warning includes a
  remediation clause — `doctor-messages.test.ts` fails any rule whose message lacks one.
- Exit codes: 0 clean, 1 warnings with `--strict`, 2 errors.

#### M1.7 — MVP acceptance and benchmarks

Depends on M1.6. Gate for `0.1.0-alpha`.

Exit criteria:
- The CANON §17 decorator program runs and prints the exact expected summary block; asserted by a
  snapshot test on stdout.
- The decorator-free equivalent produces a **byte-identical** `graph.json`
  (`graph-equivalence.test.ts`, `assert.equal` on the serialised strings).
- Cold start of `examples/rest-api` **< 100 ms** measured as process start → `listen` callback,
  median of 20 runs, Node 24, CI runner. Asserted in CI.
- Coverage: 90% lines on `core` and `data`, 80% on `http`, `devtools`, `cli`.
- Dependency-rule test passes: `core` imports nothing internal; `devtools` imports only `core`.
- `examples/rest-api` documented in [`guides/getting-started.md`](../guides/getting-started.md).

### Definition of done — phase 1

All of M1.1–M1.7 exit criteria green on `main`; `0.1.0-alpha` published to npm under the `alpha`
tag for all six packages plus `latticejs`; `docs/packages/{core,http,data,devtools,cli}.md` match
the shipped API; ADRs 0001–0007 in `Accepted`; benchmark numbers recorded in
`benchmarks/RESULTS.md` and enforced as CI thresholds; a public issue template and contribution
guide exist. Zero `any` in public type signatures (`api-surface.test-d.ts`).

---

## 5. Phase 2 — Platform (`0.5.0-beta`)

### Goal

Turn a working web framework into a platform: events, data access, cache, generated OpenAPI,
first-class testing, and observability that is on by default. At the end of phase 2 a team can run
a real production service on LatticeJS and instrument, test and document it without leaving the
framework.

### Scope

Event contracts and the in-memory bus · handler registration in both authoring styles ·
database abstraction (connection, repository, transaction manager) with a Postgres adapter ·
cache abstraction with in-memory and Redis adapters · OpenAPI 3.1 document generation from the
graph · `@latticejs/testing` surface (exposed from `core` — see open question OQ-3) ·
`app.enableObservability()` with OTel spans for HTTP, DB, cache and events · log correlation ·
health endpoints and `health.register()` · the Astro Starlight docs site · `examples/event-driven`.

### Explicitly out of scope

Outbox (phase 3 — the in-memory bus deliberately does *not* pretend to be durable) · queues,
scheduler, DLQ · workflows · WebSockets · Kafka/NATS/RabbitMQ adapters · tenant resolution ·
migrations tooling (`lattice migrate` is phase 3) · devtools UI · any ORM-like query builder;
`Database` exposes connections, transactions and typed raw queries, nothing more (see
[risk R4](08-risks-open-questions.md)).

### Milestones

#### M2.1 — Events and in-memory bus

Depends on M1.7.

Exit criteria:
- `event("UserCreated", { userId: string(), email: string() })` produces an `EventNode` and
  validates payloads on publish, not only on handle.
- `@On(UserCreated)` classes and `defineEventHandler({ event, handle })` produce identical graph
  nodes.
- Handlers run in a Request-equivalent scope with a fresh `ctx` carrying `requestId` and the
  inbound `traceId`.
- Handler failure is isolated: one throwing handler does not prevent siblings from running;
  failures surface as `LATTICE_EVENT_HANDLER_FAILED` with the event id.
- `lattice graph` renders event edges; `lattice doctor` reports events with zero handlers.

#### M2.2 — Database abstraction and transactions

Depends on M1.7. Parallel with M2.1.

Exit criteria:
- `Database` token resolves an adapter-backed connection; `@latticejs/data` has no driver
  dependency (`pg` is a peer of `@latticejs/adapter-postgres` only).
- `transaction.run(async (tx) => { ... })` with nested-call savepoint semantics and a documented
  isolation-level option.
- `ctx.transaction` is populated inside the transaction stage of the HTTP pipeline and is
  `undefined`-typed outside it.
- Integration suite runs against real Postgres 16 in CI via testcontainers; 20 cases covering
  commit, rollback, nesting, timeout and connection-pool exhaustion.

#### M2.3 — Cache

Depends on M2.2 (shares the adapter and health-check shape).

Exit criteria:
- `Cache` supports `get`, `set` with TTL, `delete`, `wrap(key, ttl, fn)` and namespace prefixes.
- In-memory adapter is default; Redis adapter passes the identical conformance suite
  (`adapter-conformance/cache.ts`, run by both).
- Cache operations emit OTel spans once M2.6 lands; until then, spans are stubbed behind the same
  interface.

#### M2.4 — OpenAPI generation

Depends on M1.7.

Exit criteria:
- `lattice openapi` and `app.openapi()` emit an OpenAPI **3.1** document derived solely from
  `graph.json` — the generator must not import `@latticejs/http` internals.
- Output validates against the OpenAPI 3.1 schema and passes `@redocly/cli lint` with zero errors.
- Every route with a body/query/param DTO gets the correct schema, and every `AppError` subclass
  declared on a route appears as a documented response.
- Round-trip test: generate the document for `examples/rest-api`, feed it to a client generator,
  and assert the generated client's request types match `Infer<typeof DTO>`.

#### M2.5 — Testing kit

Depends on M1.7.

Exit criteria:
- `createTestApplication({ modules, overrides })` builds a real graph with provider overrides
  applied before validation, so overrides are visible to `doctor` rules.
- `app.inject({ method, url, body })` performs an in-process request with no socket.
- Graph-equivalence assertion helper `expectGraphEquivalent(a, b)` is public API — every
  contributor writes dual-authoring tests with it.
- Test bootstrap of the `examples/rest-api` module tree completes in < 50 ms.

#### M2.6 — Observability and health

Depends on M2.1, M2.2, M2.3.

Exit criteria:
- `app.enableObservability({ serviceName })` produces spans for HTTP requests, DB queries, cache
  operations and event publish/handle, with correct parent-child nesting — asserted with an
  in-memory span exporter.
- `requestId`, `traceId` and `spanId` appear in every log line without the user passing them;
  `logger.info("x")` inside a handler is asserted to carry all three.
- W3C `traceparent` is propagated inbound and outbound.
- `GET /health`, `/health/live`, `/health/ready` exist by default; `health.register("postgres", checker)`
  contributes to `/health/ready` only, and a failing check yields 503 with the CANON error shape.
- Observability overhead measured and documented: **< 8%** additional HTTP overhead when enabled.

#### M2.7 — Docs site

Depends on M2.6. Gate for `0.5.0-beta`.

Exit criteria:
- Astro Starlight site builds from `docs/`, deploys on merge to `main`, and every guide listed in
  [`00-overview.md`](00-overview.md#guides-docsguides) exists and is non-empty.
- Every code sample in the site is extracted and type-checked in CI (`docs-samples.test.ts`);
  a sample that does not compile fails the build.
- Search works offline; no external CDN dependency at runtime.

### Definition of done — phase 2

M2.1–M2.7 green; `0.5.0-beta` published; the four `examples/` from CANON §14 all build and run
except `saas` (phase 3, needs tenant scope) and the workflow parts of `event-driven`; OpenAPI
document for `examples/rest-api` committed as a golden file; coverage bars held; HTTP overhead
still < 15% **with** events, data and observability compiled in; migration guide from NestJS
published.

---

## 6. Phase 3 — Distributed (`0.9.0-rc.1`)

### Goal

Make the hard distributed-systems primitives boring: exactly the pieces teams normally get wrong —
publishing events atomically with their database writes, retrying safely, orchestrating multi-step
operations with compensation, and isolating tenants.

### Scope

Transactional outbox and relay · queues, scheduler, retry/backoff, dead-letter queue ·
workflow engine with retry, timeout, compensation, parallelism, idempotency and persistence ·
Tenant scope resolution end to end · WebSockets · Kafka, NATS, Redis Streams and RabbitMQ
adapters · `lattice migrate` for framework-owned tables (outbox, workflow state) ·
`examples/saas`, `examples/microservice`.

### Explicitly out of scope

A workflow UI (that is phase 4 devtools) · cron-as-a-service or distributed leader election beyond
a single advisory lock · gRPC · GraphQL · a message-broker of our own · cross-workflow querying
DSL · SQS adapter (community-owned; we ship the adapter conformance suite instead).

### Milestones

#### M3.1 — Outbox and relay

Depends on M2.1 and M2.2. **Highest-risk milestone in the project** — see
[risk R5](08-risks-open-questions.md).

Exit criteria:
- `events.publish(UserCreated(user), { transaction: tx })` writes to `lattice_outbox` inside the
  caller's transaction; publishing outside a transaction when the event is declared
  `durable: true` is `LATTICE_OUTBOX_NO_TRANSACTION`.
- Relay claims rows with `SELECT … FOR UPDATE SKIP LOCKED`, publishes, marks delivered, and is
  safe to run in N replicas — asserted by a 4-relay concurrency test with 10 000 events and zero
  duplicates *at the claim level*.
- Crash-consistency suite: kill the relay process at 6 injected points (after claim, after broker
  ack, before mark, etc.); every event is delivered at least once and the DB never diverges from
  the broker in the "committed row without event" direction.
- Idempotency key on every message; the in-memory and Redis dedupe stores both pass the
  conformance suite.
- Outbox lag is a metric (`lattice.outbox.lag_seconds`) and a `doctor` rule.
- `lattice migrate` creates `lattice_outbox` with documented DDL; the table shape is public API
  from this point.

#### M3.2 — Queues, scheduler, retry, DLQ

Depends on M3.1.

Exit criteria:
- Retry policy: fixed, exponential and exponential-with-jitter, `maxAttempts`, `maxDelay`, all
  declarable per handler and visible in the graph.
- After `maxAttempts`, the message lands in the DLQ with the original payload, all attempt
  timestamps and the final error; `lattice dlq list|replay` operate on it.
- Scheduler supports cron and interval jobs; a single job does not double-fire across 3 replicas
  (advisory-lock test).
- Poison-message test: a handler that always throws must not block its queue.

#### M3.3 — Workflow engine

Depends on M3.2.

Exit criteria:
- `workflow("UserSignup", { steps: [createUser, createSubscription, sendWelcomeEmail] })` and
  `step("payment").retry(3).timeout("10s").compensate(refundPayment)` behave as specified in
  CANON §11.
- Steps appear as graph nodes and as OTel spans nested under the workflow span.
- Compensation runs in reverse order on failure; a compensation that itself fails is recorded and
  surfaces as `LATTICE_COMPENSATION_FAILED` without losing the original error.
- Determinism/resume test: kill the process mid-workflow at each step boundary; on restart the
  workflow resumes without re-executing completed steps (idempotency keys per step).
- Parallel step groups execute concurrently and join correctly, including partial failure.
- Workflow state persistence adapter interface with Postgres implementation; conformance suite.

#### M3.4 — Tenant scope

Depends on M3.1 (shares context propagation work). Parallel with M3.3.

Exit criteria:
- `resolveTenant` hook runs in the pipeline before authorization; the resolved tenant lands on
  `ctx.tenant` and keys the Tenant scope cache.
- A Tenant-scoped provider is instantiated once per tenant and disposed on tenant eviction (LRU
  with configurable ceiling); leak test with 10 000 tenants stays within a fixed memory bound.
- Cross-tenant leakage test: 500 interleaved concurrent requests across 50 tenants, asserting no
  provider instance is ever observed by the wrong tenant.
- Events and workflows carry the tenant through, so a handler resolves the correct tenant-scoped
  providers.

#### M3.5 — WebSockets

Depends on M2.6. Parallel with M3.3.

Exit criteria:
- Gateways in both authoring styles produce `RouteNode`s with `protocol: "ws"` and show up in
  `lattice routes`.
- Messages validate against DTOs; the same pipeline stages apply (auth, authz, validation).
- Backpressure and per-connection rate limiting are configurable and tested at 5 000 concurrent
  connections.

#### M3.6 — Transport adapters

Depends on M3.2 and M3.3. Gate for `0.9.0-rc.1`.

Exit criteria:
- Kafka, NATS, Redis Streams and RabbitMQ adapters each pass the shared
  `adapter-conformance/events.ts` suite (ordering guarantees where claimed, at-least-once
  delivery, DLQ routing, idempotency).
- Each adapter documents its guarantees in a table in `docs/packages/adapters.md`, including what
  it does **not** guarantee.
- `examples/microservice` runs two services communicating over Kafka with the outbox enabled.

### Definition of done — phase 3

M3.1–M3.6 green; `0.9.0-rc.1` published under `next`; the public API is frozen — from here a
breaking change requires an ADR; all four CANON §14 examples build, run and are documented;
crash-consistency and cross-tenant suites run nightly, not just per-PR; every adapter has a
published conformance report.

---

## 7. Phase 4 — Graph tooling (`1.0.0`)

### Goal

Cash in Pillar 1. The graph has been the IR since phase 1; phase 4 builds the tooling that makes
it visible and makes production faster, then freezes the API and ships 1.0.

### Scope

Build-time (AOT) graph optimisation and a discovery-free production runtime · devtools UI ·
doctor rule pack v2 including custom user rules · IDE extension · API freeze and the 1.0 audit.

### Explicitly out of scope

A plugin marketplace or registry · a hosted devtools SaaS (the UI is local and offline; see
[non-goals](00-overview.md#4-non-goals)) · telemetry back to us of any kind · a visual application
builder · language-server-based type inference beyond what `tsc` gives us.

### Milestones

#### M4.1 — AOT build and optimised runtime

Depends on M3.6.

Exit criteria:
- `lattice build --optimize` emits a runtime that reads `dist/graph.json` and performs **zero**
  metadata discovery, zero decorator evaluation for registration purposes, and zero glob scanning
  at boot.
- Cold start of `examples/saas` (a deliberately large app: 20 modules, 120 providers, 80 routes)
  is **< 250 ms** optimised, and at least **2.5×** faster than the same app unoptimised.
- Resolution paths for Singleton providers are pre-linearised; micro-benchmark shows ≥ 30%
  reduction in first-request latency.
- The optimised and unoptimised runtimes produce identical responses across the full example test
  suites (differential test).

#### M4.2 — Devtools UI

Depends on M4.1.

Exit criteria:
- `lattice dev --devtools` serves a local UI on `127.0.0.1` showing modules, providers, routes,
  events, workflows and the dependency graph, sourced entirely from `graph.json` plus a live
  event stream.
- Works fully offline; no external network requests (CSP-enforced, asserted in a test).
- Graph rendering stays interactive at 500 nodes / 2 000 edges.
- Diff view: compare the current graph against a committed `graph.json` and highlight added,
  removed and changed nodes. This is the feature that makes graphs reviewable in PRs.

#### M4.3 — Doctor rule pack v2

Depends on M4.1. Parallel with M4.2.

Exit criteria:
- ≥ 30 rules total, each with an id (`LD001`…), a severity, a remediation clause and a docs page.
- Custom rules: `defineDoctorRule({ id, severity, check(graph) })` is public API with a working
  example in `examples/saas`.
- `lattice doctor --format=sarif` output loads in GitHub code scanning.
- Rule performance: full run over the 500-node fixture in < 500 ms.

#### M4.4 — IDE extension

Depends on M4.2.

Exit criteria:
- VS Code extension: jump from a provider to its module, from a route to its handler, and from a
  DTO to every route that uses it; inline warnings from `doctor`.
- Extension reads `dist/graph.json` and degrades gracefully when it is absent or stale (staleness
  banner, no wrong answers).
- Published to the marketplace with a documented minimum LatticeJS version.

#### M4.5 — 1.0 freeze and audit

Depends on M4.3. Gate for `1.0.0`.

Exit criteria:
- Public API surface snapshot (`api-extractor` report) reviewed line by line; every exported
  symbol is documented or removed.
- Zero `any` in public signatures; zero `@internal` symbols in the `exports` map.
- Every error code documented; the code registry is declared frozen.
- Security review of the outbox, workflow persistence and adapter surfaces; dependency audit clean.
- All ADRs `Accepted` or `Superseded`; `08-risks-open-questions.md` has no open question past its
  deadline phase.
- Two external teams have run a real workload on `0.9.x` and their findings are triaged and closed
  or explicitly deferred with an issue link.

### Definition of done — phase 4

M4.1–M4.5 green; `1.0.0` published under `latest`; docs site versioned with a `1.0` branch;
benchmark thresholds tightened to the shipped numbers; the stability promise in §8 published on
the site's front page.

---

## 8. What 1.0 means

`1.0.0` is a stability promise, not a maturity boast. Concretely:

1. **Semver, strictly.** No breaking change to any exported symbol, decorator, `define*()` option,
   CLI flag, error code, wire format or `graph.json` node shape without a major version.
2. **Error codes are permanent.** Once shipped, a code's string never changes and never changes
   meaning (CANON §18). New failure modes get new codes.
3. **`graph.json` is versioned public API.** It carries `graphVersion`; readers may rely on it.
   Additive node fields are minor; removing or retyping a field is major.
4. **The wire error format is frozen**: `{ "error": { "code", "message", "requestId" } }`, with
   `details` optional and additive.
5. **Framework-owned database schemas** (`lattice_outbox`, workflow state) change only via a
   published, reversible migration shipped in the same release.
6. **Node support policy:** we support every Node LTS in Maintenance or later, minimum 20.11.
   Dropping a Node major is a major version.
7. **Both authoring APIs are permanent.** Neither decorators nor `define*()` will be deprecated
   in the 1.x line. Graph equivalence between them is a tested invariant, not an aspiration.
8. **Deprecation policy:** a symbol must be marked `@deprecated` with a documented replacement in
   at least one minor release before removal in the next major. Minimum 6 months.
9. **Performance is part of the contract:** HTTP overhead < 15% over the bare adapter and cold
   start < 100 ms for the MVP example remain CI-enforced. Regressing them is treated as a defect,
   not a trade-off.
10. **What 1.0 does *not* promise:** a large ecosystem, adapters for every broker, or that we have
    found every bug. It promises that when we do fix them, your code keeps compiling.

Adapters are exempt from lockstep versioning but not from semver; each declares a peer range on
core and follows the same deprecation policy.

---

## 9. Tracking

- [ ] Phase 1 — Foundation → `0.1.0-alpha`
  - [ ] M1.1 Graph kernel and DI container
  - [ ] M1.2 Modules, visibility and lifecycle
  - [ ] M1.3 Contract core
  - [ ] M1.4 Router and HTTP pipeline
  - [ ] M1.5 Config and errors
  - [ ] M1.6 CLI v1 and doctor
  - [ ] M1.7 MVP acceptance and benchmarks
- [ ] Phase 2 — Platform → `0.5.0-beta`
  - [ ] M2.1 Events and in-memory bus
  - [ ] M2.2 Database abstraction and transactions
  - [ ] M2.3 Cache
  - [ ] M2.4 OpenAPI generation
  - [ ] M2.5 Testing kit
  - [ ] M2.6 Observability and health
  - [ ] M2.7 Docs site
- [ ] Phase 3 — Distributed → `0.9.0-rc.1`
  - [ ] M3.1 Outbox and relay
  - [ ] M3.2 Queues, scheduler, retry, DLQ
  - [ ] M3.3 Workflow engine
  - [ ] M3.4 Tenant scope
  - [ ] M3.5 WebSockets
  - [ ] M3.6 Transport adapters
- [ ] Phase 4 — Graph tooling → `1.0.0`
  - [ ] M4.1 AOT build and optimised runtime
  - [ ] M4.2 Devtools UI
  - [ ] M4.3 Doctor rule pack v2
  - [ ] M4.4 IDE extension
  - [ ] M4.5 1.0 freeze and audit

Related: [Overview](00-overview.md) · [Architecture](01-architecture.md) ·
[Engineering practices](07-engineering-practices.md) ·
[Risks and open questions](08-risks-open-questions.md)
