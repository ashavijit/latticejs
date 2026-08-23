# 0003. Application Graph as the Intermediate Representation

Build one serializable Application Graph at bootstrap and make the runtime, CLI, devtools, OpenAPI generator and docs all consume that single representation.

**Status:** Accepted · **Owner:** core team · **Last updated:** 2026-08-22

- **Status:** Accepted
- **Date:** 2026-08-22
- **Deciders:** core team
- **Affects:** [CANON §1](../CANON.md), [CANON §3](../CANON.md), [CANON §13](../CANON.md), `@latticejs/core`, `@latticejs/devtools`, `@latticejs/cli`

## Context

CANON §1 puts the Application Graph first in the framework's identity, ahead of DI, contracts and
tooling. This ADR is the decision that makes that claim structural rather than marketing.

Frameworks in this class accumulate metadata in per-subsystem stores. Nest keeps module metadata on
constructors via `reflect-metadata`, route metadata in a separate `PATH_METADATA` key, and builds a
`NestContainer` with `Module` instances whose relationships are only knowable by walking live
objects. The consequences show up everywhere:

- `@nestjs/swagger` re-derives route information from decorators independently of the router, so the
  two can disagree — a documented endpoint that does not exist, or a route missing from the spec.
- Devtools require an agent inside the running process, because there is no artifact to inspect.
- Circular dependency errors surface at instantiation time with a stack trace instead of a path.
- Nothing can be checked in CI without booting the app and its infrastructure.

The forces for LatticeJS specifically:

1. **We have two authoring styles** ([ADR 0004](0004-dual-authoring-api.md)) that must be provably
   equivalent. "Provably" requires a common artifact to compare. Without one, parity is a promise.
2. **`devtools` may not import `http`, `data` or `events`** ([ADR 0001](0001-six-package-boundary.md)).
   The only way it can analyse routes and event handlers is if those exist as data it can read.
3. **`lattice build` must emit `dist/graph.json`, `routes.json`, `providers.json`, `schemas.json`**
   (CANON §13) so production skips discovery. That is only possible if discovery has a serializable
   output.
4. **Cold start < 100 ms** (CANON §16). Every subsystem doing its own discovery pass over the same
   module tree is 3–4 traversals; one pass producing one structure is one.
5. **Errors must name the file, module and fix** (CANON §9). A graph with stable node ids and edges
   can print a path; a pile of live object references cannot.

## Decision

There is **exactly one** intermediate representation. Every authoring style lowers to it, every
consumer reads it, and nothing bypasses it.

```text
Source (decorators | define*() | plugins)
      ↓ metadata collection            (one pass, packages/core/src/graph/collect.ts)
Application Graph  ← the IR
      ↓ validation                     (cycles, visibility, scope widening, unused, missing)
Optimized Runtime  (DI, HTTP, events, workflows)
      ↓
Consumers: CLI · devtools · OpenAPI · Mermaid · docs
```

### Shape

```ts
type ApplicationGraph = {
  modules: ModuleNode[]
  providers: ProviderNode[]
  routes: RouteNode[]
  events: EventNode[]
  dependencies: DependencyEdge[]
}
```

### Four invariants

These are the whole decision. Everything else follows.

**1. JSON-serializable, always.** No functions, no class references, no symbols, no `Map`, no
`undefined`. Nodes reference each other by stable string id. `JSON.parse(JSON.stringify(graph))`
must deep-equal `graph`; asserted in `packages/core/test/graph-serializable.test.ts` for every
example app.

**2. Stable ids.** Ids are deterministic across runs, machines and orderings:

```text
module:users
provider:users/UserService
route:GET /users/:id
event:UserCreated
dto:CreateUserDTO
```

An id is derived from declared names and paths only — never from a counter, a memory address, a
timestamp, or file-system iteration order. Node arrays are sorted by id before freezing, so two runs
of the same app produce byte-identical `graph.json`. This is what makes the CANON §17 acceptance
criterion — decorator and decorator-free programs producing byte-identical graphs — checkable with
`assert.equal` on a string.

**3. Built once, frozen before the first request.** `Application.create()` collects, validates,
`Object.freeze()`s (deeply, in dev; shallow in production for cost) and hands the graph to the
runtime. There is no mutation API. Dynamic modules are resolved *during* collection, not after.
Anything that would need to change the graph at request time is not a framework feature.

**4. If it isn't in the graph, it isn't a feature.** New capabilities must define their node and
edge types first. A guard that cannot be represented as an edge from a `RouteNode` is a guard the
devtools cannot show, `lattice doctor` cannot check, and OpenAPI cannot document — so it is not
finished.

### The runtime is a projection, not a peer

The DI container, the router's radix tree, and the event dispatch table are **derived structures**
built from the graph, not parallel sources of truth:

```text
                        ApplicationGraph (frozen)
                                 │
       ┌────────────────┬────────┴───────┬────────────────┐
       ▼                ▼                ▼                ▼
  Container        Radix tree      Event table     dist/*.json
  (providers +     (routes)        (events +       (build output)
   dependencies)                    handlers)
```

A route exists because there is a `RouteNode`. The radix tree is a lookup index over `routes`, built
in `packages/http/src/router/build.ts` from graph data alone. This is the property that lets route
metadata be complete *before* the HTTP adapter is bound (CANON §7).

### Consumers

| Consumer | Reads | Produces |
| --- | --- | --- |
| Runtime (`core`) | all | container, lifecycle order (topological sort of `dependencies`) |
| Router (`http`) | `routes`, `dependencies` | radix tree, pipeline per route |
| OpenAPI (`http`) | `routes` + referenced `dto:*` nodes | `openapi.json` |
| `lattice graph` | `modules`, `dependencies` | ASCII tree, Mermaid, JSON |
| `lattice routes` | `routes` | table sorted by path |
| `lattice doctor` | all | ordered findings with fixes |
| devtools UI | `dist/graph.json` | explorer, no running process needed |
| Docs generator | `modules`, `routes`, `events` | architecture pages |

`lattice doctor` running against a checked-in `dist/graph.json` in CI — no database, no Kafka, no
port binding — is the concrete payoff:

```text
$ lattice doctor --graph dist/graph.json
✓ 12 modules, 87 providers, 42 routes, 18 events
✓ No circular dependencies
✓ No scope widening
⚠ 3 providers are never resolved     → remove, or export from their module
⚠ UserModule exports 5 providers that no module imports
❌ route:GET /orders/:id references dto:OrderDTO which is not registered
```

### Build-time graph

`lattice build` runs collection and validation ahead of time and writes:

```text
dist/
├── graph.json       the full IR
├── routes.json      projection: routes only
├── providers.json   projection: providers + edges
├── schemas.json     projection: DTO nodes
└── runtime.js       compiled entry
```

At startup with `LATTICE_GRAPH=dist/graph.json`, the runtime skips collection and validation
entirely and goes straight to building the container. The graph is verified against a content hash
of the source manifest; a mismatch is a hard error, not a silent fallback, so a stale graph can
never be served.

## Consequences

### Positive

- **Parity between authoring styles is testable**, not aspirational. `expect(decoratorGraph).toEqual(defineGraph)`
  is the whole test ([ADR 0004](0004-dual-authoring-api.md)).
- **Devtools need no agent.** Ship `dist/graph.json` to a browser, a CI job or an editor extension
  and the full analysis works. This is what upholds the `devtools → core` boundary from
  [ADR 0001](0001-six-package-boundary.md).
- **OpenAPI cannot drift from the router**, because both project from the same `routes` array. The
  `@nestjs/swagger` class of "documented route does not exist" bug is structurally impossible.
- **Bootstrap errors are good.** A cycle is a path through node ids, so the message names each hop
  and the module boundaries it crosses (CANON §5, §9), instead of a `Nest can't resolve dependencies`
  stack trace.
- **One traversal instead of four**, and production startup skips traversal entirely — the main lever
  for the < 100 ms cold-start budget.
- **The graph is a diffable artifact.** Checking `dist/graph.json` into a PR makes architectural
  change visible in review: a new cross-module edge is a red line in the diff.
- **New features get a design constraint for free.** "What node does this add?" is a better first
  design question than "what decorator does this need?"

### Negative

- **Dynamic-at-runtime patterns are excluded, by design.** No registering a provider on first
  request, no adding a route from a request handler, no hot-swapping an implementation in place. Some
  legitimate plugin patterns (a feature-flag service that appears mid-run) must be expressed as a
  conditional provider resolved at bootstrap instead. Users will hit this wall and some will
  dislike it.
- **Serializability constrains node design permanently.** A `ProviderNode` cannot hold the factory
  function, so it holds a reference into a side table that the runtime — and only the runtime —
  owns. Every subsystem pays that indirection.
- **Id stability is a compatibility surface.** Once `route:GET /users/:id` is a documented id used by
  devtools and by users' own tooling, changing the format is breaking. Id-scheme changes need their
  own ADR.
- **Collection must handle every authoring style before validation runs**, which makes
  `packages/core/src/graph/collect.ts` a hot spot: every new authoring feature touches it. It needs
  the strictest review and the highest coverage in the repo.
- **The build-time graph adds a staleness failure mode.** Source hash verification catches it, but
  "graph out of date, run `lattice build`" is a new error users can hit.
- **Two representations of the same thing exist at runtime** (graph + derived container/tree). They
  are built once from one source, so they cannot diverge — but a contributor can still be confused
  about which to read, and reviewers must enforce "read the graph, never the tree" in analysis code.

### Neutral

- Graph size is modest: a 200-module application produces roughly 1.5–3 MB of JSON, of which the DTO
  schemas are the bulk. Fine to write at build time, fine to hold in memory, too big to log.
- The graph is an implementation detail *of node contents* but a public contract *of node ids and
  top-level shape*. That split needs stating in [the graph spec](../packages/graph.md).
- Phase 1 ships a minimal graph (modules, providers, routes, edges). Events land in phase 2,
  workflow steps in phase 3, and the devtools UI in phase 4 (CANON §17). The IR exists from day one;
  the tooling on top of it arrives later.

## Alternatives considered

### A. Per-subsystem metadata (the NestJS model)

Each subsystem keeps its own metadata: DI metadata on constructors, route metadata in a router
registry, event metadata in the event module. Tooling queries whichever store it needs.

**Why rejected:** it makes the two properties we care most about unreachable. (1) Graph equivalence
between authoring styles cannot be asserted, because there is no single artifact to compare — parity
would be tested per subsystem, ad hoc, and would rot. (2) `devtools` could not analyse an app
without importing `http`, `data` and `events`, breaking the dependency rule in
[ADR 0001](0001-six-package-boundary.md) and making build-time analysis impossible. It also
reproduces the swagger/router drift bug by construction, and it costs one full module traversal per
subsystem at startup against a 100 ms budget.

### B. Runtime reflection only — no persisted representation

Keep the object graph live: `Application` holds `Module` instances, which hold provider instances,
and tooling walks those objects with reflection when asked.

**Why rejected:** live objects are not serializable, so `lattice build`'s `dist/graph.json`
(CANON §13) is impossible, and every devtools scenario requires an agent inside the running process
with access to the same memory. It also forces analysis to run *after* instantiation, which is too
late for the errors that matter: CANON §5 requires scope widening and visibility violations to be
bootstrap errors detected at graph validation, before any provider is constructed. A design where
you must construct a Singleton to discover it illegally depends on a Request-scoped provider has
already failed.

### C. Compiler-only — derive everything statically with a TypeScript program

Analyse the source with the TypeScript compiler API at build time, emit the graph, and have the
runtime consume only the emitted artifact. No runtime collection at all.

**Why rejected:** it cannot see values that only exist at runtime, and our provider model depends on
them. Conditional providers (`when: env("PAYMENT_PROVIDER")`, CANON §5) resolve from the
environment. Dynamic modules (`DatabaseModule.forRoot(config)`) compute their provider list from
arguments. A plugin registered through `app.use(postgres())` contributes providers from a function
call. A static analyser would have to either partially evaluate arbitrary TypeScript — unsound — or
refuse those features. It also makes `tsc` a hard runtime prerequisite, which conflicts with the
esbuild/tsup toolchain in CANON §15 and with running under Bun or Deno. We keep the compiler as an
*optimisation* (`lattice build` pre-computes what it safely can) rather than the mechanism.

### D. Graph as an optional side-artifact

Build the runtime the direct way, and additionally emit a graph for tooling when asked.

**Why rejected:** a representation that nothing depends on is a representation that goes stale. The
side-artifact would drift from the runtime within two releases, and the drift would surface as
devtools showing routes that do not serve — the exact failure mode we are trying to design out. If
the graph is not on the critical path it is documentation, not an IR.

## References

- [CANON §1 — What LatticeJS is](../CANON.md)
- [CANON §3 — The Application Graph is the IR](../CANON.md)
- [CANON §13 — CLI surface](../CANON.md)
- [raw.md §29, §30 — the killer feature and build-time/runtime hybrid](../../raw.md)
- [Architecture](../plan/01-architecture.md)
- [Graph spec](../packages/graph.md)
- [Devtools spec](../packages/devtools.md)
- [ADR 0001 — Six package boundary](0001-six-package-boundary.md)
- [ADR 0004 — Dual authoring API](0004-dual-authoring-api.md)
- [ADR 0005 — DI scopes and resolution](0005-di-scopes-and-resolution.md)
