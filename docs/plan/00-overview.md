# LatticeJS — Plan Overview

The front door of the LatticeJS plan: what we are building, why it is different, what it is not, and the order in which to read everything else.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 1. Positioning

> **LatticeJS — A modular TypeScript runtime for building scalable applications.**

We are not shipping "a better NestJS." NestJS is a class-and-decorator organiser bolted onto
Express or Fastify; its mental model stops at "modules contain providers." LatticeJS starts one
level lower: **the application is a graph, the graph is a first-class artifact, and every tool we
ship reads that same artifact.** Decorators, the functional `define*()` API, the CLI, OpenAPI
generation, devtools and build-time optimisation are all consumers of one intermediate
representation. That single decision is what makes the rest of the framework possible.

### Elevator pitch

You declare modules, providers, routes, contracts and events. At bootstrap LatticeJS builds a
frozen, JSON-serialisable **Application Graph** of the whole system and validates it *before* the
first request: circular dependencies, scope widening, unexported providers reached across module
boundaries, unused providers, routes with no contract. Then `lattice graph`, `lattice routes`,
`lattice doctor` and the OpenAPI document all fall out of that graph for free, and
`lattice build` writes it to `dist/graph.json` so production starts without rediscovering
anything. You get five DI scopes including Tenant, contracts that are simultaneously validators,
TypeScript types, OpenAPI schemas and serialisers, a transactional outbox that makes
"write row + publish event" actually atomic, and OpenTelemetry wired by default rather than by
tutorial.

```text
Source (decorators | define*() | plugins)
      ↓ metadata collection
Application Graph  ← the IR
      ↓ validation (cycles, visibility, unused, missing)
Optimized Runtime  (DI, HTTP, events, workflows)
      ↓
Consumers: CLI · devtools · OpenAPI · Mermaid · docs
```

---

## 2. The four identity pillars

The identity of LatticeJS is these four things, in this order. Events, workflows and
observability are built on top of them; they are not the pitch.

### Pillar 1 — The Application Graph

Every authoring style lowers to one IR:

```ts
type ApplicationGraph = {
  modules: ModuleNode[]
  providers: ProviderNode[]
  routes: RouteNode[]
  events: EventNode[]
  dependencies: DependencyEdge[]
}
```

Node ids are stable strings — `module:users`, `provider:users/UserService`,
`route:GET /users/:id`, `event:UserCreated` — so the graph diffs cleanly between commits and can
be committed, reviewed and asserted on in tests.

**Why it beats the status quo.** Nest has a `SerializedGraph` too, but it is a devtools
by-product: it is produced *after* the container is instantiated, it is not the thing the runtime
executes, and the paid Devtools SaaS is the only serious consumer. Fastify has no application
model at all beyond an encapsulation tree of plugins. In LatticeJS the graph is built *before*
anything is instantiated and is frozen before the first request, which means validation is a
build step rather than a production incident: a scope-widening bug fails `lattice doctor` in CI
instead of throwing on the request that first touches it. It also means the framework can prove
things about your app — "these 3 providers are never resolved", "UserModule exposes 5 internal
providers", "this route's response DTO is unreferenced by any handler" — because the answer is a
query over a data structure, not a runtime experiment. And because the graph carries no functions
and no class references, `lattice build` can serialise it and production can skip discovery
entirely. Rule of thumb we hold ourselves to: *any feature that cannot be represented in the graph
is not a framework feature yet.*

### Pillar 2 — Advanced DI

Five scopes — `Singleton`, `Module`, `Request`, `Tenant`, `Transient` — with conditional
providers, enforced module visibility and cycle detection at graph-build time.

```ts
const PaymentProvider = {
  provide: PAYMENT_PROVIDER,
  when: env("PAYMENT_PROVIDER"),
  cases: { stripe: StripePaymentProvider, razorpay: RazorpayPaymentProvider },
}
```

**Why it beats the status quo.** Three concrete gaps. First, **Tenant scope**: multi-tenant SaaS
is the default shape of the applications people build, and today every team hand-rolls a
tenant-aware factory over `AsyncLocalStorage`. We make it a scope with a resolver, so
`TenantDatabase` is cached per tenant and disposed with the tenant, not per request. Second,
**scope widening is an error, not a footgun**: in Nest, a Singleton that injects a Request-scoped
provider silently promotes the whole subtree to request scope and quietly destroys your
throughput. LatticeJS rejects it at validation, names both providers and the module boundary, and
tells you to inject the context instead. Third, **module visibility is enforced at runtime**, not
merely documented: a provider not listed in `exports` cannot be reached from another module, and
attempting it is a bootstrap error naming the file and the fix. That turns "architecture
guidelines in the README" into a compiler-grade constraint. `container.resolve(Token)` is the only
resolution verb; there is no `get()`.

### Pillar 3 — The contract system

A DTO is a contract, not a validation class:

```ts
const CreateUserDTO = dto({ name: string().min(2), email: email(), age: number().optional() })
type CreateUser = Infer<typeof CreateUserDTO>
```

One declaration yields `parse`, `safeParse`, `serialize`, `openapi()`, `jsonSchema()`, the static
type, and a node in the graph.

**Why it beats the status quo.** The Nest path is `class-validator` + `class-transformer` +
`@nestjs/swagger` + `@ApiProperty()` decorators — three metadata systems that disagree, plus a
duplicate declaration of every field for the docs. The Fastify path is JSON Schema, which is
excellent at validation and serialisation but gives you no TypeScript types without a codegen step
and no ergonomic composition. We ship one minimal schema core with **zero runtime dependency on
zod**, and a `fromStandardSchema()` bridge so a team already invested in zod, valibot or arktype
can pass their schemas anywhere a DTO is accepted. Interop over lock-in. Because every DTO
attached to a route lands in the graph, OpenAPI generation is not a plugin that re-scans your
code — it is a projection of data we already have, which is why it can never drift from what the
router actually validates.

### Pillar 4 — Runtime tooling

`lattice doctor`, `lattice graph`, `lattice routes`, `lattice modules` are product surface, not
afterthoughts.

```text
$ lattice doctor
✓ Configuration valid
✓ Dependency graph valid
✓ No circular dependencies
⚠ 3 providers are never used          → remove, or export them from users
⚠ UserModule exposes 5 internal providers → narrow `exports` to UserService
✓ Routes valid
✓ DTO schemas valid
```

**Why it beats the status quo.** Every framework has a CLI that scaffolds files. Almost none has a
CLI that *understands the application*. `lattice doctor` is held to a product bar: scannable,
ordered by severity, and **every warning must say what to do about it**. The same holds for
bootstrap errors — "Cannot resolve dependency" with a stack trace into framework internals is a
bug in our error message, not a user error; the required form names the file, the module, and the
fix. This is where a framework earns its reputation, and it is cheap for us precisely because
Pillar 1 already put the answers in a queryable structure.

---

## 3. Honest comparison

Scored as of 2026-08. "Target" marks a LatticeJS number we intend to hold in CI, not one we have
already shipped — see [Roadmap](02-roadmap.md) for when each becomes real.

| Dimension | LatticeJS | NestJS | Fastify + plugins | Encore.ts |
| --- | --- | --- | --- | --- |
| **DI scopes** | 5: Singleton, Module, Request, Tenant, Transient; scope widening rejected at validation | 3: Default, Request, Transient; widening silently promotes the subtree | None; DI is a userland choice (awilix, tsyringe) or manual wiring | Minimal; services are singletons, no request/tenant scoping |
| **Module visibility** | Enforced — unexported providers are unreachable, bootstrap error names the boundary | Declared via `exports`, enforced at resolution, error quality is poor | Plugin encapsulation via `fastify-plugin`; opt-out is one flag away | Service boundaries enforced by the compiler, but coarse (service-level, not provider-level) |
| **Graph introspection** | Built pre-instantiation, frozen, JSON-serialisable, stable ids; CLI + build artifact | `SerializedGraph` produced post-instantiation; real value gated behind paid Devtools | None | Strong service/infra graph, tied to the Encore cloud model |
| **Contracts / OpenAPI** | One `dto()` → validation + type + OpenAPI + JSON Schema + serialisation; generated from graph | 3 libraries + `@ApiProperty()` duplication; drift is routine | JSON Schema: great validation and fast serialisation, no types without codegen | Types-first, OpenAPI generated by the Rust runtime; excellent, but only for Encore-shaped apps |
| **Decorator dependence** | Optional — TC39 standard decorators, `define*()` is co-equal, no `reflect-metadata` | Mandatory + `experimentalDecorators` + `emitDecoratorMetadata` + `reflect-metadata` | None | None |
| **Transactional outbox** | First-class: `events.publish(E, { transaction: tx })`, relay, DLQ (phase 3) | Not provided; userland (`@nestjs/cqrs` does not do outbox) | Not provided | Not provided as an outbox primitive |
| **Workflows / saga** | Built in (phase 3): retry, timeout, compensation, parallelism, idempotency, persistence; steps appear in graph and traces | Not provided; bring Temporal | Not provided | Not provided; use a queue or external orchestrator |
| **Observability defaults** | Opt-out: `app.enableObservability({ serviceName })` wires OTel for HTTP, DB, cache, events, workflow steps; `requestId`/`traceId`/`spanId` injected into every log line | Opt-in, assemble it yourself from OTel SDK + interceptors | Opt-in, `@fastify/otel` plus manual log correlation | Best-in-class out of the box — tracing, metrics and a local dev dashboard |
| **Cold start** | Target < 100 ms for the MVP example; `dist/graph.json` removes discovery in production | 300–800 ms typical for a mid-sized app; discovery every boot | 30–80 ms; nothing to discover | Very fast; the runtime is Rust, the JS surface is thin |
| **Ecosystem maturity** | Zero. New project, no users, no adapters in the wild | Enormous — the reason most teams pick it | Enormous and battle-tested at the HTTP layer | Small but coherent; vendor-shaped |
| **HTTP overhead vs bare adapter** | Target < 15%, asserted in CI benchmarks | ~25–40% over bare Fastify in typical configurations | 0% by definition — it is the baseline | Negative in some benchmarks (Rust request path) |
| **Runtime dependencies (core)** | Zero, non-negotiable | Several, plus a mandatory `reflect-metadata` polyfill | Small and well-audited | N/A — closed runtime |

**Where we honestly lose today.** Ecosystem maturity, against everyone. Raw cold start and raw
throughput, against bare Fastify — a framework that does more will always cost something, and our
answer is a hard 15% budget rather than a claim of zero cost. Turnkey cloud deployment and the
local dev dashboard, against Encore.ts, which has a Rust runtime and a company behind it. We do
not compete on those; see non-goals.

---

## 4. Non-goals

These are decided, not open. Re-opening one requires an ADR.

- **Not a full-stack framework.** No view layer, no templating, no bundler, no ORM of our own.
- **Not a microservice transport suite.** gRPC, AMQP, MQTT and friends are adapters, later, out
  of core.
- **Not a Nest compatibility layer.** We will never ship `@nestjs/*` shims. A migration *guide*
  exists ([Migrating from NestJS](../guides/migration-from-nestjs.md)); a compatibility package
  does not.
- **Not an ecosystem before it is a framework.** Exactly six public packages at 1.0. Everything
  else is an adapter versioned independently.
- **Not a cloud platform.** We emit `dist/graph.json` and a runtime; we do not provision
  infrastructure, own your deploy target, or run a SaaS as the price of the good tooling.
- **Not a GraphQL framework.** Possible adapter after 1.0, not a pillar.
- **Not zero-config magic.** Explicit `@Inject` tokens and explicit `exports` are deliberate
  costs paid for a fully static graph.

---

## 5. Who this is for

| Audience | What they get | Why they would switch |
| --- | --- | --- |
| Teams building multi-module TypeScript backends (10+ modules, several people) | Enforced module boundaries, cycle detection in CI, a graph they can review in a PR | Their Nest app has become a ball of mutually-importing modules and nobody can prove otherwise |
| Multi-tenant SaaS teams | Tenant scope as a real DI scope, tenant-aware DB/cache, tenant on `ctx` | They hand-rolled tenant plumbing and it leaks across requests |
| Event-driven backends | Transactional outbox, at-least-once with idempotency keys, retry/backoff, DLQ, events in the graph | "We publish after commit and sometimes we don't" is a real production bug they have |
| Platform / DX engineers | `lattice doctor` rules, `graph.json` as a CI artifact, custom rules over a stable IR | They want architecture rules that fail the build, not lint warnings people mute |
| Functional-TypeScript teams | `define*()` API with no decorators, no `experimentalDecorators`, working ESM and `isolatedModules` | They rejected Nest specifically because of `reflect-metadata` |

**Who this is not for (yet).** Solo developers shipping a 4-route API — use Fastify. Teams that
need a mature ecosystem on day one — use NestJS. Teams that want their infrastructure provisioned
for them — use Encore.

---

## 6. Reading order and full index

Read top to bottom the first time. Everything below is a real file in this repository.

### Start here

1. [`docs/CANON.md`](../CANON.md) — the locked decisions. **Read first, always.** If any document
   below disagrees with it, CANON wins and the document is a bug.
2. This file — positioning, pillars, comparison, non-goals.
3. [`plan/01-architecture.md`](01-architecture.md) — the runtime architecture and the graph IR in
   detail.
4. [`plan/02-roadmap.md`](02-roadmap.md) — phases, milestones, exit criteria, releases.

### The plan (`docs/plan/`)

| File | Contents |
| --- | --- |
| [`00-overview.md`](00-overview.md) | Positioning, four pillars, comparison, non-goals, this index |
| [`01-architecture.md`](01-architecture.md) | Runtime architecture, Application Graph IR, lowering, bootstrap sequence |
| [`02-roadmap.md`](02-roadmap.md) | Four phases, milestones, dependency graph, release mapping, 1.0 promise |
| [`03-phase-1-core.md`](03-phase-1-core.md) | Core, DI, modules, lifecycle, HTTP, router, DTO, config, errors, CLI |
| [`04-phase-2-platform.md`](04-phase-2-platform.md) | Events, cache, database abstraction, OpenAPI, testing kit, observability, health |
| [`05-phase-3-distributed.md`](05-phase-3-distributed.md) | Workflows, outbox, queues, WebSockets, transports, tenant DI |
| [`06-phase-4-graph-tooling.md`](06-phase-4-graph-tooling.md) | Build-time optimisation, devtools UI, IDE plugin, doctor rule packs |
| [`07-engineering-practices.md`](07-engineering-practices.md) | Repo layout, CI gates, coverage, benchmarks, changesets, review rules |
| [`08-risks-open-questions.md`](08-risks-open-questions.md) | Risk register, open questions with recommendations, decisions we will not revisit |

### Package specs (`docs/packages/`)

| File | Package | Depends on |
| --- | --- | --- |
| [`core.md`](../packages/core.md) | `@latticejs/core` | nothing internal |
| [`http.md`](../packages/http.md) | `@latticejs/http` | core, data |
| [`data.md`](../packages/data.md) | `@latticejs/data` | core |
| [`events.md`](../packages/events.md) | `@latticejs/events` | core, data |
| [`devtools.md`](../packages/devtools.md) | `@latticejs/devtools` | core (graph only) |
| [`cli.md`](../packages/cli.md) | `@latticejs/cli` | core, devtools |
| [`adapters.md`](../packages/adapters.md) | `@latticejs/adapter-*` | the one package they adapt |

### Guides (`docs/guides/`)

| File | Answers |
| --- | --- |
| [`getting-started.md`](../guides/getting-started.md) | `lattice new`, first module, first route, `lattice dev` |
| [`modules-and-di.md`](../guides/modules-and-di.md) | Scopes, tokens, visibility, conditional providers, cycles |
| [`contracts.md`](../guides/contracts.md) | `dto()`, `Infer`, serialisation, `fromStandardSchema()`, OpenAPI |
| [`http-pipeline.md`](../guides/http-pipeline.md) | Pipeline stages, guards, interceptors, adapters, error mapping |
| [`events-and-outbox.md`](../guides/events-and-outbox.md) | Event contracts, handlers, outbox, idempotency, retries, DLQ |
| [`workflows.md`](../guides/workflows.md) | Steps, retry, timeout, compensation, persistence |
| [`observability.md`](../guides/observability.md) | OTel wiring, log correlation, health checks, metrics |
| [`testing.md`](../guides/testing.md) | Test module builder, overriding providers, graph-equivalence tests |
| [`configuration.md`](../guides/configuration.md) | `defineConfig`, env schemas, startup validation, secrets |
| [`deployment.md`](../guides/deployment.md) | `lattice build`, `dist/graph.json`, containers, health probes |
| [`migration-from-nestjs.md`](../guides/migration-from-nestjs.md) | Concept mapping, decorator differences, what has no equivalent |

### Architecture decision records (`docs/adr/`)

| ADR | Decision |
| --- | --- |
| [0001](../adr/0001-six-package-boundary.md) | Six public packages plus the `latticejs` meta-package; adapters outside |
| [0002](../adr/0002-standard-decorators-no-reflect-metadata.md) | TC39 standard decorators; no `reflect-metadata`, no parameter decorators |
| [0003](../adr/0003-application-graph-as-ir.md) | One serializable graph as the IR every surface consumes |
| [0004](../adr/0004-dual-authoring-api.md) | Decorators and `defineX()` are equal citizens |
| [0005](../adr/0005-di-scopes-and-resolution.md) | Five scopes, `resolve()`, bootstrap-time scope/visibility errors |
| [0006](../adr/0006-own-schema-core-with-standard-schema-bridge.md) | Own schema core with a Standard Schema bridge |
| [0007](../adr/0007-http-adapter-abstraction.md) | Own the router, abstract the server, Node http default |

### Authoring skills (`.claude/skills/`)

Skills encode the rules in this tree so that generated code and docs cannot drift from CANON.

| Skill | Use when |
| --- | --- |
`lattice-add-provider` · `lattice-add-module` · `lattice-add-route` · `lattice-add-dto` ·
`lattice-graph-debug` · `lattice-new-package` · `lattice-write-adr` · `lattice-test-suite` ·
`lattice-release` · `lattice-plan-progress`
| [`lattice-package-scaffold/SKILL.md`](../../.claude/skills/lattice-package-scaffold/SKILL.md) | Creating a new package or adapter with the correct build, exports and deps |
| [`lattice-graph-invariants/SKILL.md`](../../.claude/skills/lattice-graph-invariants/SKILL.md) | Adding a graph node type, edge type or validation rule |
| [`lattice-adr-author/SKILL.md`](../../.claude/skills/lattice-adr-author/SKILL.md) | Writing or superseding an ADR |
| [`lattice-docs-writer/SKILL.md`](../../.claude/skills/lattice-docs-writer/SKILL.md) | Writing a guide or package spec in house style |
| [`lattice-release/SKILL.md`](../../.claude/skills/lattice-release/SKILL.md) | Cutting a release: changesets, lockstep versions, changelog |

### Suggested paths through the tree

```text
New contributor       CANON → 00-overview → 01-architecture → 07-engineering-practices → packages/core
Implementing phase 1  CANON → 02-roadmap → 03-phase-1-core → packages/{core,http,data,cli}
Evaluating LatticeJS  00-overview (§1–§5) → guides/getting-started → guides/modules-and-di
Reviewing a design    CANON → the relevant ADR → 08-risks-open-questions
```

---

## 7. What "done" looks like for phase 1

The MVP acceptance program from [`CANON.md` §17](../CANON.md) must run, and the decorator-free
equivalent must produce a **byte-identical `graph.json`**:

```ts
export const UserService = defineService({
  name: "UserService",
  factory: () => ({ findAll: () => [{ id: 1, name: "Avijit" }] }),
})

export const UserController = defineController({
  path: "/users",
  inject: [UserService],
  routes: (users) => [{ method: "GET", path: "/", handler: () => users.findAll() }],
})

export const UserModule = defineModule({
  name: "users",
  controllers: [UserController],
  providers: [UserService],
})

export const AppModule = defineModule({ name: "app", imports: [UserModule] })

const app = await Application.create(AppModule)
await app.listen(3000)
```

```text
LatticeJS
✓ Application initialized
✓ 2 modules   ✓ 1 provider   ✓ 1 controller   ✓ 1 route
HTTP server running on http://localhost:3000
```

Graph equivalence between the two authoring styles is the single test that proves the whole
architecture holds. It is written first, in phase 1, milestone 1. See
[Roadmap](02-roadmap.md#phase-1--foundation-01-alpha).
