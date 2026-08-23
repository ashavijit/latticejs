# Risks and Open Questions

> **Superseded for status.** This file was generated before implementation; the API it
> describes changed while being built (notably: no parameter decorators exist). For what is
> actually implemented and what is next, read [`STATUS.md`](STATUS.md). CANON still rules on
> decisions; treat the work packages here as historical planning input.

The honest register: what can kill LatticeJS, what we have not decided yet, and what is closed for good.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 0. How this document is used

- The **risk register** (§1) is reviewed at every phase boundary defined in
  [the roadmap](02-roadmap.md). Each risk has a **trigger** — an observable condition that
  converts the risk from "watched" to "acted on this week". A risk without a trigger is a worry,
  not a risk.
- **Open questions** (§2) each carry a deadline phase. An open question past its deadline blocks
  the phase gate. `M4.5` cannot pass while any question remains open.
- **Closed decisions** (§3) are not debatable in a PR, an issue or a design review. They are
  reopened only by an ADR that supersedes the existing one, per
  [`docs/adr/README.md`](../adr/README.md).
- Owner-roles, not names, so the register survives contributor turnover:
  **RM** runtime maintainer · **DX** developer-experience maintainer · **REL** release manager ·
  **DOC** docs owner · **ADP** adapter owner.

---

## 1. Risk register

Likelihood and impact are scored **High / Medium / Low**. Impact is measured against reaching a
credible 1.0 with users, not against feeling good.

| # | Risk | Likelihood | Impact | Mitigation | Owner | Trigger to act |
| --- | --- | --- | --- | --- | --- | --- |
| **R1** | **Standard-decorator ergonomics.** Without `emitDecoratorMetadata`, every constructor injection needs `@Inject(Token)` or `static deps`. Newcomers coming from Nest read this as boilerplate and bounce in the first 5 minutes. | High | High | Make the explicit token the *shortest* path we can: `token<T>("name")` helper, `static deps = [...]` as a one-liner alternative, `lattice generate` always emits the wiring so nobody hand-types it, and a `doctor` rule that detects a class with constructor params but no `deps`/`@Inject` and prints the exact line to add. Lead the getting-started guide with the `define*()` form, where injection is a plain array and there is no ceremony at all. Put a 4-line "why" box next to the first `@Inject` in the docs and link [ADR-0006](../adr/0006-explicit-injection-tokens.md). | DX | Two or more independent pieces of user feedback (issue, review, survey) name injection boilerplate as the reason for not adopting → run a 5-person ergonomics study in the same week and, if it confirms, ship the `static deps` codemod and re-order the docs. |
| **R2** | **Scope creep into an ecosystem.** The temptation to ship GraphQL, gRPC, auth, an admin UI and a plugin marketplace before core is solid. This is the failure mode raw.md explicitly warned about: building an ecosystem before a framework. | High | High | Six public packages is a hard cap ([ADR-0002](../adr/0002-six-public-packages.md)); adding a seventh requires an ADR. Everything else is an adapter, versioned independently, in `adapters/`. Each phase document carries an explicit **out-of-scope** list, and PRs that implement out-of-scope work are closed with a link to it, not merged "since it's small". The non-goals in [00-overview §4](00-overview.md#4-non-goals) are quoted in the contributing guide. | RM | Any PR proposes a seventh public package, or two consecutive milestones slip while an out-of-scope feature is in flight → freeze feature work, cut the current milestone, and re-scope in writing before resuming. |
| **R3** | **Performance overhead vs bare Fastify.** Five DI scopes, a pipeline, contract validation, `AsyncLocalStorage` and OTel all cost. If LatticeJS lands 40% slower than Fastify, the "runtime" framing is undermined and benchmarks become the top HN comment. | Medium | High | Budget is fixed and CI-enforced: **< 15%** HTTP overhead over the bare adapter, **< 100 ms** cold start for the MVP example, **< 8%** additional overhead with observability enabled. `benchmarks/` runs on every PR against a pinned runner class, with results in `benchmarks/RESULTS.md`. Design choices that protect the budget: graph frozen before first request, DI resolution paths pre-linearised (M4.1), Singleton resolution is an array lookup not a map walk, `AsyncLocalStorage` entered once per request, contract validation compiled per-DTO rather than interpreted per-field, serialisation driven by the DTO shape. We publish our own numbers *including* the cases where we lose. | RM | Any PR pushes overhead above 12% (the amber line) → that PR does not merge until it is back under, or the maintainer files a written trade-off note. Above 15% on `main` at any time → treat as a release blocker. |
| **R4** | **Database abstraction leakiness.** A `Database`/`Repository` abstraction that tries to be portable across Postgres, MongoDB and MySQL ends up either a bad ORM or a leaky wrapper that nobody uses, and it drags driver semantics into `@latticejs/data`. | Medium | High | Keep the abstraction deliberately thin: connection acquisition, transaction/savepoint management, typed raw queries, health checks, and OTel spans. **No query builder, no entity mapper, no migrations DSL for user tables** (see the phase 2 out-of-scope list). Anything richer is an adapter's job or the user's ORM of choice — Drizzle, Kysely and Prisma must all work *inside* a LatticeJS transaction, and there is an integration test for each. `@latticejs/data` carries zero driver dependencies. The one thing we do own is the DDL for framework-owned tables (`lattice_outbox`, workflow state), which is versioned public API from M3.1. | RM | A proposal appears to add `find`/`where`/`orderBy` style APIs to `Database`, or an adapter needs a special case in `@latticejs/data` to work → reject and move the capability into the adapter; if two adapters need the same special case, write an ADR before generalising. |
| **R5** | **Outbox correctness.** The transactional outbox is a headline feature and also the easiest thing in the framework to get subtly, silently wrong: duplicate delivery, lost events on relay crash, ordering assumptions users make that we never promised, unbounded table growth. A correctness bug here costs credibility we cannot buy back. | Medium | Critical | Treat M3.1 as the highest-risk milestone in the project ([roadmap §6](02-roadmap.md#m31--outbox-and-relay)). Concretely: `SELECT … FOR UPDATE SKIP LOCKED` claiming so N relays are safe; a crash-consistency suite that kills the relay at 6 injected points and asserts at-least-once delivery with no committed-row-without-event divergence; a 4-relay/10 000-event concurrency test; idempotency keys on every message with a conformance-tested dedupe store; documented guarantees stated as **at-least-once, no global ordering** in a table, with the anti-guarantees written just as prominently; `lattice.outbox.lag_seconds` as a metric plus a `doctor` rule; a retention/vacuum job with a documented default. Nightly, not per-PR, runs of the chaos suite. External review of the design before implementation starts. | RM | Any reported duplicate-or-lost-event bug in `0.9.x` → stop feature work on events, reproduce as a test, and hold the release until the crash-consistency suite covers the new case. Outbox lag exceeds 60 s in any example workload → performance work before new adapters. |
| **R6** | **Maintaining two authoring APIs.** Decorators and `define*()` must both exist for *every* capability and produce identical graph nodes. That is roughly 1.6× the API surface, 2× the docs samples, and a permanent risk of drift where one style quietly lags. | High | Medium | Structural, not disciplinary: decorators are implemented as **thin wrappers over `define*()`** — the decorator's only job is to call the factory ([ADR-0004](../adr/0004-dual-authoring-api.md)). There is exactly one code path building graph nodes, so drift is a compile error rather than a review miss. `expectGraphEquivalent(a, b)` ships as public API in M2.5 and every capability PR must include a dual-authoring test; the PR template has a checkbox and CI fails if a new `define*` export has no equivalence test. Docs samples show both forms for the first occurrence of a concept and then pick one per guide. | RM | An equivalence test is skipped or deleted to unblock a merge → revert the skip; a capability ships in one style only → it does not ship, the milestone slips instead. |
| **R7** | **Docs debt.** Docs written now against an API that does not exist yet will drift the moment code lands. A framework whose selling point is developer experience cannot ship stale docs. | High | High | Two mechanical defences. First, CANON §16: a public API change requires a changeset **and** a doc update in the same PR — enforced by a CI check that fails when `packages/*/src/**` public exports change without a matching `docs/**` change. Second, M2.7: every code sample on the docs site is extracted and type-checked in CI, so a sample that no longer compiles fails the build. Beyond that, the docs tree has a fixed shape (indexed in [00-overview §6](00-overview.md#6-reading-order-and-full-index)) so missing files are visible, and each file carries a `Last updated` line that a staleness report flags at 90 days. | DOC | The staleness report shows more than 5 files past 90 days, or a released version ships with a failing docs-sample check waived → docs-only sprint before the next milestone starts. |
| **R8** | **Single-maintainer bus factor.** One person holds the architecture, the release keys, the npm org and the context. Illness, a job change or burnout stops the project dead. | High | Critical | Written-down architecture is the first mitigation and is why this docs tree exists before the code. Beyond that: ADRs capture *why*, not just what, so a successor can reason; the `.claude/skills/` set encodes the house rules so generated contributions stay canonical; releases are fully automated through Changesets so cutting one requires no tribal knowledge; npm publish rights and the GitHub org get a second owner before `0.5.0-beta`; every milestone lands with tests that assert the invariant, so a stranger can refactor safely. Scope discipline (R2) is also a burnout mitigation — the plan is sized for one full-time maintainer, deliberately. | REL | No commits for 30 consecutive days, or a second owner is still absent at the `0.5.0-beta` gate → the release does not ship until org ownership is shared and a documented handover exists. |
| **R9** | **npm namespace and naming.** `@latticejs/*` may be taken or contested; "Lattice" is a common word with existing software products (and an unrelated HR company) which hurts search and could attract a trademark complaint. | Medium | Medium | Verify and reserve the org and all seven package names (`@latticejs/{core,http,data,events,devtools,cli}` plus `latticejs`) **before** any public mention — this is a phase 1, week 1 task, not a launch-day discovery. Reserve the GitHub org and the domain in the same pass. Run a trademark search for the software class. Keep the fallback shortlist written down and pick it early if needed: a rename after `0.1.0-alpha` costs a week; after `0.5.0-beta` it costs the community. The framework name never appears in error codes (`LATTICE_` prefix is a separate, cheaper rename) or in the wire format. | REL | Any name is unavailable, or a trademark search returns a live mark in the software class → choose from the fallback shortlist within 5 working days; do not proceed to a public repo under a contested name. |
| **R10** | **Adoption without a killer demo.** A technically excellent framework with no compelling 3-minute story gets zero users. "Better DI" is not a story; "your circular dependency fails CI instead of production" might be. | High | High | The launch artifact is a demo, not a README. Build it in phase 2 and rehearse it: a real multi-module app where (a) `lattice graph --format=mermaid` renders architecture that would otherwise live in a stale Confluence page, (b) introducing a cycle or a scope-widening bug fails `lattice doctor` in CI with a message that names the fix, (c) `lattice build` cuts cold start visibly, and (d) the outbox demo kills the process mid-transaction and the event still arrives exactly where it should. Each is a 40-second clip. Ship `examples/` that are real applications, not toys. Publish honest benchmarks including losses (R3). Write the NestJS migration guide early — the audience is people already frustrated with something. | DX | `0.5.0-beta` reaches 30 days old with fewer than 100 weekly downloads and no external issue filed → stop feature work for two weeks and build the demo and the launch post before phase 3 starts. |
| **R11** | **Decorator/TypeScript churn.** TC39 decorators are stage 3 but decorator metadata and parameter decorators have moved before. A TypeScript or spec change could invalidate our decorator layer. | Low | Medium | The graph is built by `define*()`; decorators are a wrapper (R6). If the decorator layer had to be rewritten or temporarily dropped, the framework still works end to end — that is the structural insurance. We do not use `reflect-metadata`, `emitDecoratorMetadata` or `experimentalDecorators`, so we have no dependency on the legacy proposal either. TypeScript minimum is pinned at 5.6 and bumped deliberately, with the decorator tests run against the two newest TS minors in CI. | RM | A TS release changes standard-decorator semantics in a way that breaks our tests → pin, document the working range, and evaluate within one milestone; never ship a workaround that reintroduces runtime metadata. |
| **R12** | **Graph completeness.** Dynamic modules, conditional providers and plugin-registered nodes all threaten the "serializable, stable ids, built once, frozen" invariant. If the graph becomes partially dynamic, every downstream tool becomes unreliable. | Medium | High | The rule from CANON §3 is enforced as a test, not a principle: a feature that cannot be represented in the graph is not a framework feature. Dynamic module ids are derived deterministically from name plus a stable hash of resolved options (see OQ-9). Conditional providers resolve their `when` at graph build, and the graph records both the chosen case and the alternatives so `doctor` can reason about all environments. Plugins register nodes during the build phase only; the graph is frozen with `Object.freeze` before `listen()` and a mutation attempt throws `LATTICE_GRAPH_FROZEN`. | RM | Any proposal requires mutating the graph after bootstrap → reject; if the use case is real, design a second, explicitly-versioned runtime-observations channel rather than weakening the IR. |
| **R13** | **Adapter conformance burden.** Every adapter we bless (Fastify, Postgres, Redis, Kafka, NATS, RabbitMQ, Mongo) is a maintenance stream with its own broker semantics and its own CI infrastructure. Seven adapters can consume more time than the framework. | Medium | Medium | Adapters are conformance-suite-driven: we own `adapter-conformance/{http,cache,events,database}.ts` and adapters must pass it to carry the `@latticejs/` name. That makes community ownership viable — a contributor with a passing suite can own an adapter. We ship first-party only what the examples need (Fastify, Postgres, Redis, Kafka); Mongo, NATS, RabbitMQ and SQS are community-owned with a documented ownership file. Adapters version independently so a lagging adapter never blocks a core release. | ADP | A first-party adapter has been failing conformance for two weeks with no owner → mark it community-owned or archive it; do not carry silent breakage into a release. |
| **R14** | **Security surface of framework-owned persistence.** The outbox and workflow state store user payloads in tables we define. Injection, unbounded growth, PII retention and multi-tenant leakage are all our problem once we own the schema. | Low | High | Payloads are parameter-bound, never interpolated. Payload columns are typed `jsonb` with a documented size limit and a rejection error rather than silent truncation. A retention policy with a default and a documented override ships with M3.1. Tenant id is a first-class column so tenant filtering is not an application concern. A security review of outbox, workflow persistence and adapter surfaces is an explicit M4.5 exit criterion. | RM | Any report of cross-tenant visibility in framework-owned tables → treat as a security incident: private fix, coordinated disclosure, patch release across the lockstep set. |

### Watch list (not yet risks)

- **Bun/Deno divergence.** They are adapter targets, not first-class runtimes. Becomes a risk only
  if a user-facing feature needs runtime-specific behaviour in `core`.
- **Coverage bars as theatre.** 90% lines on `core` can be met with shallow tests. The real gate is
  the invariant suites (graph equivalence, scope matrix, crash consistency); if coverage ever rises
  while those stagnate, the bar is being gamed.
- **AI-generated contributions.** The `.claude/skills/` set makes canonical contributions easy,
  which also makes high-volume low-context PRs easy. Revisit the review policy at `0.5.0-beta`.

---

## 2. Open questions

Each question states the options, the trade-offs, a recommendation, and the phase by which it must
be closed. Closing a question means either implementing the recommendation or writing an ADR.

### OQ-1 — What is the *documented default* way to declare constructor injection?

Both `@Inject(Token)` and `static deps = [...]` are permitted by CANON §4. Docs and
`lattice generate` must pick one, or newcomers see three ways to do the same thing.

| Option | Trade-off |
| --- | --- |
| `@Inject(Token)` on each parameter | Familiar to Nest users, co-located with the parameter, survives reordering; but it is per-parameter noise and requires the decorator layer to be present |
| `static deps = [A, B]` | One line per class, works with zero decorators, trivially readable in the graph; but it is positional — reordering constructor params without reordering `deps` is a silent bug |
| Only the `define*()` `inject:` array | Zero ambiguity; but forces functional style on teams that want classes |

**Recommendation:** document `@Inject(Token)` as the default for class-based code (positional
coupling is a real footgun and the decorator form is self-checking), keep `static deps` as the
documented decorator-free class escape hatch, and have `lattice generate` emit `@Inject`. Add a
`doctor` rule `LD004` that flags a `static deps` array whose length differs from the constructor
arity. **Must be answered by: phase 1 (M1.6, since generators bake it in).**

### OQ-2 — How thin is `Database`, exactly?

Directly tied to [R4](#1-risk-register).

| Option | Trade-off |
| --- | --- |
| Connection + transaction + typed raw query only | Impossible to leak, trivial to adapt, works with any ORM; but users must bring a query tool and some will read this as "no data story" |
| Add a minimal repository (`findById`, `insert`, `update`, `delete`) | Nice in demos and generators; but the moment someone needs a join we either grow a query builder or admit the repository is a toy |
| Full query builder | Competitive with Kysely/Drizzle; but it is a second product, and it will lose to them |

**Recommendation:** option 1, and say so loudly in the docs with worked examples of Drizzle,
Kysely and Prisma running inside `transaction.run()`. The differentiator is that *transactions,
tracing and the outbox* work with your ORM, not that we wrote another one. **Must be answered by:
phase 2 (M2.2).**

### OQ-3 — Where does the testing kit live?

CANON §2 caps us at six public packages, so a `@latticejs/testing` package is not on the table
without an ADR.

| Option | Trade-off |
| --- | --- |
| `@latticejs/core/testing` subpath | Discoverable, no new package, matches the `@latticejs/data/dto` precedent; but it puts test-only code in the zero-dependency package (tree-shaken in production, still shipped in the tarball) |
| `@latticejs/devtools/testing` subpath | `devtools` is already a dev-time dependency, so the weight lands in the right place; but `devtools` may only import `core` and read the graph — an in-process `app.inject()` helper needs `http`, which would break the dependency rules |
| A seventh package | Cleanest layering; but violates ADR-0002 |

**Recommendation:** `@latticejs/core/testing` for everything graph- and container-level
(`createTestApplication`, provider overrides, `expectGraphEquivalent`), and
`@latticejs/http/testing` for `app.inject()`. This keeps the dependency rules intact and puts each
helper in the package that owns the surface it tests. **Must be answered by: phase 2 (M2.5).**

### OQ-4 — Where do workflows live?

CANON §11 specifies workflows for phase 3 but CANON §2 does not assign them to a package.

| Option | Trade-off |
| --- | --- |
| `@latticejs/events/workflow` | Workflows are built on queues, retries, DLQ and persistence that `events` already owns; zero new packages; but it makes `events` the largest package by far |
| `@latticejs/core` | Workflow steps are graph nodes and lifecycle-adjacent; but it would give `core` a persistence story and a scheduler, and `core` must keep zero runtime dependencies and stay small |
| A seventh package | Honest layering; violates ADR-0002 |

**Recommendation:** `@latticejs/events/workflow` as a subpath export. Workflows are durable
orchestration over the same retry/idempotency/persistence machinery; splitting them would duplicate
it. Document the package as "asynchronous execution" rather than "events" so the scope reads
coherently. **Must be answered by: phase 3 (M3.3), designed during phase 2.**

### OQ-5 — Name and namespace confirmation.

Directly tied to [R9](#1-risk-register).

| Option | Trade-off |
| --- | --- |
| Keep `LatticeJS` / `@latticejs/*` | Matches every document in this repo, the CLI binary `lattice`, and the graph metaphor; but "Lattice" is crowded and may be contested |
| Keep the product name, change the scope (e.g. `@lattice-js/*`) | Cheap; but a hyphenated scope reads like a squatter's fallback |
| Full rename | Clean slate; costs every doc, the binary name, and any early mindshare |

**Recommendation:** confirm availability of the npm org, the GitHub org and the domain in phase 1
week 1 and commit. If any is unavailable, rename **before** the first public commit — the cost
curve is brutal after that. Keep the CLI binary `lattice` if at all possible; it is the name users
type a hundred times a day. **Must be answered by: phase 1 (week 1, before the repo is public).**

### OQ-6 — Which example is the launch demo?

| Option | Trade-off |
| --- | --- |
| `examples/rest-api` | Ready at `0.1.0-alpha`, easiest to follow; but it demonstrates nothing NestJS cannot do |
| `examples/saas` (multi-tenant) | Shows Tenant scope, module boundaries and the graph on a realistic app; but it needs phase 3 |
| `examples/event-driven` (outbox) | The strongest single "we solve a bug you actually have" story; available at phase 3 |

**Recommendation:** lead with `examples/event-driven` — the crash-mid-transaction-and-the-event-
still-arrives demo is the most visceral proof of value — and use `examples/saas` as the
architecture-at-scale story with `lattice graph` and `lattice doctor`. Ship `rest-api` as the
tutorial, never as the pitch. Prepare the demo during phase 2 against `0.5.0-beta` so it is
rehearsed before the `0.9.0-rc.1` publicity window. **Must be answered by: phase 2.**

### OQ-7 — When does the Fastify adapter ship?

| Option | Trade-off |
| --- | --- |
| Phase 1 | Proves the adapter abstraction is real rather than aspirational, and gives benchmark credibility against the framework we are most compared to; but it costs M1.4 time on the critical path |
| Phase 2 | Keeps phase 1 focused; risks discovering an abstraction flaw after the HTTP API is public |
| Phase 3 | Too late — a design flaw found here is very expensive |

**Recommendation:** phase 2, but write the *second adapter* (a deliberately minimal Express
adapter, ~200 lines) during M1.4 purely as an abstraction test and keep it unpublished. Two
implementations is what proves an abstraction; publishing it is a separate decision. **Must be
answered by: phase 1 (M1.4 design).**

### OQ-8 — Tenant cache eviction defaults.

| Option | Trade-off |
| --- | --- |
| Unbounded cache | Simplest, correct for small tenant counts; unbounded memory for 100 000-tenant apps |
| LRU with a fixed default ceiling (e.g. 1 000) | Predictable memory; a cold tenant pays reconstruction cost, and eviction must run disposal hooks correctly |
| TTL-based idle eviction | Matches usage patterns; timers plus disposal is more machinery and more edge cases |

**Recommendation:** LRU with a default ceiling of 1 000 tenants and a documented
`tenants: { max, onEvict }` option, disposal hooks guaranteed to run on eviction, and a metric
`lattice.tenant.cache.evictions`. Add a `doctor` warning when observed tenant count approaches the
ceiling. **Must be answered by: phase 3 (M3.4).**

### OQ-9 — How are dynamic-module ids made stable?

Stable ids are the foundation of graph diffing ([R12](#1-risk-register)) and of the M4.2 diff view.

| Option | Trade-off |
| --- | --- |
| `module:users#<index>` by registration order | Trivial; but any reordering of imports changes every downstream id, destroying diffs |
| `module:users#<hash of resolved options>` | Stable under reordering and meaningful; but options containing secrets or timestamps produce unstable or leaky ids |
| Require an explicit `name` on every dynamic module instance | Perfectly stable and readable; adds a required field users will forget |

**Recommendation:** hash the *declared* options after passing them through a documented
normaliser that drops functions and any key marked `secret: true`, and allow an explicit `name`
override that always wins. Error `LATTICE_UNSTABLE_MODULE_ID` if two instances hash identically
with different behaviour. **Must be answered by: phase 1 (M1.2) — retrofitting id stability is
a breaking change.**

### OQ-10 — Does workflow state share the outbox persistence adapter?

| Option | Trade-off |
| --- | --- |
| One persistence adapter interface for both | One integration for adapter authors, one migration set, consistent transactional story; but the access patterns differ (append-mostly queue vs read-modify-write state machine) and a shared interface will bulge |
| Separate interfaces, shared connection | Each interface stays honest; two things for adapter authors to implement |

**Recommendation:** separate interfaces (`OutboxStore`, `WorkflowStore`) that both receive the
same `Database` connection and participate in the same transactions, with one shared conformance
suite harness. Adapter authors can implement one without the other, which matters for community
adapters. **Must be answered by: phase 3 (M3.1, before the outbox schema becomes public API).**

### OQ-11 — License.

| Option | Trade-off |
| --- | --- |
| MIT | Maximum adoption, what the JS ecosystem expects, zero friction in enterprise review; no patent grant, no defence against a rebrand-and-host |
| Apache-2.0 | Explicit patent grant and attribution requirements, preferred by some enterprises; slightly heavier, and unusual for a JS framework |
| BSL / source-available | Protects a future commercial devtools product; would contradict the non-goal of a hosted devtools SaaS and would suppress adoption at exactly the moment we need it |

**Recommendation:** MIT. Adoption is the binding constraint ([R10](#1-risk-register)), the
devtools UI is explicitly local-only and not a commercial product, and MIT is what a team
evaluating a new framework expects to see without asking legal. **Must be answered by: phase 1
(before the repo is public).**

### OQ-12 — Do community adapters live in this monorepo?

| Option | Trade-off |
| --- | --- |
| In-repo under `adapters/` | Conformance runs in our CI, versions coordinate easily, quality is visible; but every adapter becomes our review load and our on-call ([R13](#1-risk-register)) |
| Separate repos under the org | Clear ownership, independent release cadence; conformance drift is harder to catch and discovery is worse |
| Community adapters entirely external, with a registry page | Zero load; no quality signal at all |

**Recommendation:** first-party adapters (Fastify, Postgres, Redis, Kafka) in-repo; community
adapters in separate org repos generated from an `adapter-template` that includes the conformance
suite as a CI job, plus a badge and a listing page in the docs. An adapter may use the
`@latticejs/` scope only while its conformance job is green on the current minor. **Must be
answered by: phase 3 (M3.6).**

---

## 3. Decisions we will NOT revisit

These are settled. Bringing them up in a PR review is out of order; the only path to change is a
new ADR that supersedes the existing one ([`docs/adr/README.md`](../adr/README.md)).

| Decision | Why it is closed | ADR |
| --- | --- | --- |
| TC39 standard decorators; no `reflect-metadata`, no `emitDecoratorMetadata`, no `experimentalDecorators` | The cost is explicit `@Inject` tokens; the payoff is a fully static graph, working ESM, correct `isolatedModules` behaviour and immunity to decorator churn. Reversing it would make the graph partially dynamic and undo Pillar 1. | [ADR-0001](../adr/0001-standard-decorators.md) |
| Exactly six public packages plus the `latticejs` meta-package | The single most likely failure mode is building an ecosystem before a framework. The cap is the mechanism that prevents it. | [ADR-0002](../adr/0002-six-public-packages.md) |
| The Application Graph is the one intermediate representation; built once, frozen before the first request, JSON-serialisable, stable ids | Everything downstream — CLI, devtools, OpenAPI, AOT build, doctor — is a consumer of this. A second representation would fork the framework. | [ADR-0003](../adr/0003-graph-as-ir.md) |
| Dual authoring API, neither style second-class, decorators implemented as wrappers over `define*()` | Both audiences are real, and the wrapper structure means the cost is bounded and drift is a compile error. Dropping either style would lose an audience for no structural saving. | [ADR-0004](../adr/0004-dual-authoring-api.md) |
| Our own minimal schema core, with `fromStandardSchema()` for zod/valibot/arktype | Zero runtime dependencies in the contract path, and OpenAPI/JSON Schema/serialisation from one declaration — while remaining interoperable. Interop over lock-in, without taking a dependency. | [ADR-0005](../adr/0005-own-schema-core.md) |
| Explicit injection tokens (`@Inject` / `static deps` / `inject:`) instead of type reflection | A direct consequence of ADR-0001 and the precondition for a static graph. OQ-1 decides which form the docs lead with — not whether reflection returns. | [ADR-0006](../adr/0006-explicit-injection-tokens.md) |
| Node `http` is the built-in default adapter; Fastify, Express and Bun are adapters, and users never import adapter types | Keeps `core`+`http` dependency-free out of the box and keeps the adapter abstraction honest from day one. | [ADR-0007](../adr/0007-node-http-default-adapter.md) |
| The outbox lives in `@latticejs/events`, storage via adapters | It is inseparable from event publishing semantics; splitting it would fragment the guarantee. | [ADR-0008](../adr/0008-outbox-in-events.md) |
| The six core packages release in lockstep on one version; adapters version independently | Removes the entire class of "which core does this package need" support questions during the 0.x period. | [ADR-0009](../adr/0009-lockstep-versioning.md) |
| No NestJS compatibility layer, ever | `@nestjs/*` shims would force us to adopt `reflect-metadata` semantics and would define LatticeJS as a derivative rather than a framework. A migration guide is the supported path. | [ADR-0010](../adr/0010-no-nest-compat-layer.md) |
| The five DI scopes, and scope widening as a validation error | Fixed in CANON §5. Widening-as-silent-promotion is the specific Nest behaviour we exist to fix. | [`CANON.md` §5](../CANON.md) |
| Zero runtime dependencies in `@latticejs/core`; `< 15%` HTTP overhead; `< 100 ms` MVP cold start | Quality bars in CANON §16. These are contract, not aspiration, and they are CI-enforced. | [`CANON.md` §16](../CANON.md) |
| Non-goals: no view layer, no ORM, no bundler, no transport suite, no cloud platform | CANON §1 and [00-overview §4](00-overview.md#4-non-goals). Each one is a whole product we would lose at. | [`CANON.md` §1](../CANON.md) |

---

Related: [Overview](00-overview.md) · [Roadmap](02-roadmap.md) ·
[Engineering practices](07-engineering-practices.md) · [ADR index](../adr/README.md)
