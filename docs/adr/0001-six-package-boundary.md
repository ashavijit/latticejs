# 0001. Six Package Boundary

Publish exactly six public packages plus a `latticejs` meta-package, and push every integration out to independently versioned adapters.

**Status:** Accepted · **Owner:** core team · **Last updated:** 2026-08-22

- **Status:** Accepted
- **Date:** 2026-08-22
- **Deciders:** core team
- **Affects:** [CANON §2](../CANON.md), [CANON §14](../CANON.md), [CANON §15](../CANON.md), every package

## Context

The original brainstorm ([`raw.md`](../../raw.md) §2) proposed fourteen packages up front —
`core`, `runtime`, `di`, `http`, `router`, `dto`, `config`, `events`, `workflow`, `database`,
`cache`, `observability`, `testing`, `cli` — with six more (`auth`, `graphql`, `websocket`, `queue`,
`scheduler`, `openapi`) queued behind them. That is the shape of a mature ecosystem, and we do not
have a framework yet.

The forces:

1. **Nothing is stable yet.** Every package boundary is a public API surface with its own semver
   contract. Fourteen boundaries means fourteen sets of exported types that must not churn, before
   we have written a single line of the container. Boundaries drawn before the code exists get
   drawn in the wrong place.
2. **Cross-package cycles are the real cost.** `di` needs `core`'s metadata; `core`'s `Application`
   needs `di`'s container; `router` needs `dto` for validation; `dto` needs `core`'s errors;
   `observability` needs to see all of them. In a 14-package split, at least four of those pairs
   are genuinely mutually recursive and get "solved" by a `types-only` package or by moving code
   into `core` anyway. Both outcomes are worse than not splitting.
3. **Install friction is a real adoption tax.** `pnpm add @latticejs/core @latticejs/di @latticejs/http @latticejs/router @latticejs/dto @latticejs/config`
   to serve one JSON endpoint is a bad first minute. NestJS gets this right with
   `@nestjs/common` + `@nestjs/core`; we should not regress on it.
4. **Versioning cost scales with package count.** CANON §15 fixes versioning in lockstep across the
   core packages. Lockstep across six is a single changeset and one release note; lockstep across
   fourteen means every patch to the router bumps `@latticejs/workflow` for no reason, and users
   learn to ignore our version numbers.
5. **But one package is also wrong.** `@latticejs/core` must have zero runtime dependencies
   (CANON §16). A monolith that contains the Kafka client, the Postgres driver and the OpenTelemetry
   SDK cannot have zero dependencies, cannot tree-shake for a Lambda cold-start budget of 100 ms
   (CANON §16), and cannot let an events bugfix ship without re-releasing the HTTP router.

We need the smallest number of boundaries that (a) keeps `core` dependency-free, (b) lets a
REST-only user install two packages, (c) keeps devtools able to analyse an app without loading its
transports, and (d) keeps every third-party integration out of the release train.

## Decision

Publish **six** public packages and one meta-package. Everything else is an adapter.

```text
@latticejs/core        Application, Module, DI container, lifecycle, context, graph, config, errors
@latticejs/http        Router, controllers, pipeline, guards, interceptors, adapters, OpenAPI
@latticejs/data        DTO/contracts, database abstraction, cache, config schema helpers
@latticejs/events      EventBus, handlers, outbox, retry, DLQ, scheduler, queue, adapters
@latticejs/devtools    Graph analysis, doctor rules, route/module explorer, health, OTel wiring
@latticejs/cli         `lattice` binary
latticejs              meta-package: re-exports the six, no code of its own
```

The mapping from the 14-package proposal:

| Old package | Now lives in | Rationale |
| --- | --- | --- |
| `core`, `runtime`, `di` | `@latticejs/core` | Mutually recursive; the container *is* the runtime |
| `config` | `@latticejs/data/config` | Config is a schema problem, and `defineConfig()` is a DTO in disguise |
| `http`, `router` | `@latticejs/http` | The router exists to produce `RouteNode`s for the pipeline |
| `dto`, `database`, `cache` | `@latticejs/data` (subpaths) | All three are "shapes and stores"; DTOs are used by the repository layer |
| `observability`, `health` | `@latticejs/devtools` | Both are graph consumers, not runtime primitives |
| `testing` | `@latticejs/core/testing` | Subpath; a test harness that cannot see internals is useless |
| `workflow` | `@latticejs/events` | Phase 3; a workflow is a durable event choreography |
| `cli` | `@latticejs/cli` | Unchanged |
| `auth`, `graphql`, `websocket`, `queue`, `scheduler`, `openapi` | not published at 1.0 | `openapi` folds into `http`, `queue`/`scheduler` into `events`, the rest are adapters or later phases |

Adapters live in `adapters/` and version independently with a peer range on core:

```text
@latticejs/adapter-fastify   @latticejs/adapter-express
@latticejs/adapter-postgres  @latticejs/adapter-mongodb
@latticejs/adapter-redis     @latticejs/adapter-kafka   @latticejs/adapter-nats
```

An adapter may depend on exactly one `@latticejs/*` package — the one it adapts — plus its own
third-party client.

### Enforced dependency rules

```text
core      → (nothing internal)
data      → core
http      → core, data
events    → core, data
devtools  → core                (reads graph only; must not import http/data/events)
cli       → core, devtools      (loads http/data/events dynamically if present)
adapters  → the one package they adapt
```

Drawn as a DAG:

```text
                    ┌──────┐
                    │ core │◀─────────────┐
                    └───┬──┘              │
                  ┌─────┴─────┐           │
                  ▼           ▼           │
              ┌──────┐   ┌──────────┐  ┌──────┐
              │ data │   │ devtools │◀─│ cli  │
              └──┬───┘   └──────────┘  └──────┘
           ┌─────┴─────┐
           ▼           ▼
       ┌──────┐   ┌────────┐
       │ http │   │ events │
       └──────┘   └────────┘

  adapters/*  ──▶  exactly one of the above
```

Two rules deserve emphasis because they are the ones people will try to break:

- **`devtools` may not import `http`, `data` or `events`.** It analyses `graph.json`. That is what
  makes `lattice graph` work against a `dist/graph.json` produced on another machine, in CI, with
  none of the app's transports installed. If a doctor rule needs to know something about routes, the
  information belongs in `RouteNode`, not in an import.
- **`cli` loads `http`/`data`/`events` dynamically.** `import()` inside a command, guarded by
  `createRequire` resolution, never a static `import`. Installing the CLI must not drag in a Kafka
  client.

### How CI checks it

Four independent gates, all in `pnpm lint` and all blocking:

1. **ESLint boundary rule.** `eslint.config.js` at the repo root configures
   `no-restricted-imports` per workspace from a single `tools/boundaries.json` manifest — the same
   file this ADR's table is generated from. A violating import fails with the rule name and the
   allowed set:

   ```text
   packages/devtools/src/rules/unused-routes.ts
     4:1  error  '@latticejs/http' is not importable from '@latticejs/devtools'.
                 Allowed: @latticejs/core. See docs/adr/0001-six-package-boundary.md
   ```

2. **`package.json` dependency audit.** `tools/check-deps.ts` (run by `pnpm lint`) reads every
   workspace `package.json` and asserts `dependencies` + `peerDependencies` against
   `boundaries.json`, and asserts `packages/core/package.json` has an empty `dependencies` object.
   It also fails on any `dependency` on a `workspace:*` package that is not in the allowed set —
   catching the case where an import is added via a re-export and slips the ESLint rule.

3. **Built-artifact check.** After `pnpm build`, `tools/check-bundle.ts` parses the emitted
   `dist/**/*.js` for `require()`/`import` specifiers and compares against the same manifest. This
   catches boundary violations introduced through `tsup` config, aliasing, or a bundled internal
   file.

4. **Public-surface snapshot.** Each package has `api/<name>.api.md` generated from
   `tsc --emitDeclarationOnly` output. A diff in that file without a matching changeset fails CI
   (CANON §16). This is how "we quietly added a seventh package's worth of API to `core`" gets
   caught.

Adding a seventh public package requires a new ADR superseding this one.

## Consequences

### Positive

- A REST API needs `pnpm add @latticejs/core @latticejs/http` and nothing else. Cold-start budget of
  100 ms (CANON §16) is achievable because the dependency closure of that pair is `core` (zero deps)
  plus `data` (zero runtime deps by [ADR 0006](0006-own-schema-core-with-standard-schema-bridge.md)).
- One release train, one version number, one changelog for the framework. Users can reason about
  "LatticeJS 1.4" as a thing.
- `devtools`' isolation from transports is what makes build-time graph tooling
  ([ADR 0003](0003-application-graph-as-ir.md)) possible at all — the analyser runs on JSON, so it
  runs in CI, in an editor extension, and on a graph exported from production.
- Integrations ship on their own clock. A Kafka client CVE is a patch to
  `@latticejs/adapter-kafka`, not a framework release.
- Fewer boundaries means fewer type-only shim packages, fewer `import type` cycles, and a build
  graph Turborepo can parallelise into three levels instead of seven.

### Negative

- **`@latticejs/data` is a grab bag.** DTOs, database abstraction, cache and config have little in
  common besides "not core, not transport". A user who only wants `dto()` installs the database
  abstraction's types too. Mitigated by subpath exports (`@latticejs/data/dto`) and by keeping
  `data`'s runtime dependency count at zero, but the naming will be questioned and the answer is
  "boundary count, not cohesion, was the binding constraint."
- **`http` depends on `data`.** Route validation needs DTOs, so a user who wants raw HTTP with no
  contracts still pulls `data` in. We accept this: routes without contracts are not the product.
- **Big packages hide internal rot.** Nothing structural stops `core` from growing a de facto HTTP
  layer under `src/internal/`. Only review discipline and the API snapshot catch it.
- **Splitting later is a breaking change.** If `@latticejs/data/database` turns out to deserve its
  own package, extracting it at 2.0 costs users an install and an import rewrite. We are betting
  that is cheaper than fourteen boundaries we are wrong about today.
- Four CI gates for boundaries is real maintenance. `boundaries.json` must stay the single source or
  the gates disagree with each other.

### Neutral

- `latticejs` (the meta-package) has no source of its own — only an `index.ts` of re-exports and a
  `package.json` with six `workspace:*` dependencies. It is convenience, not architecture, and is
  explicitly not the recommended install for production apps.
- Subpath exports (`@latticejs/data/dto`) exist for tree-shaking and readability, not to signal a
  future split. Root imports remain fully supported (CANON §2).
- The number six is not sacred; the *ceiling* is. Merging two of the six later is allowed by the
  same ADR process that would be needed to add a seventh.

## Alternatives considered

### A. The original thirteen/fourteen-package split

Ship `core`, `runtime`, `di`, `http`, `router`, `dto`, `config`, `events`, `workflow`, `database`,
`cache`, `observability`, `testing`, `cli` as separate npm packages, matching the internal directory
structure in [`raw.md`](../../raw.md) §28.

**Why rejected:** three concrete failures. (1) `core`/`runtime`/`di` are mutually recursive —
`Application` constructs the `Container`, the `Container` resolves `Module` metadata, and `Module`
metadata is a `core` type; splitting them requires a fourth `@latticejs/types` package that exists
only to break the cycle, which is a boundary that documents a mistake. (2) Lockstep versioning
across fourteen packages means a router patch publishes fourteen versions, and users stop reading
release notes. (3) The minimum viable install goes from two packages to six, and every one of those
six is a semver contract we would have to honour before the API has been used by anyone.

### B. One monolithic `latticejs` package

Ship everything — runtime, HTTP, DTOs, events, devtools, CLI — as a single package with subpath
exports, the way `astro` or `next` do.

**Why rejected:** it breaks CANON §16's zero-runtime-dependency rule for the DI core, because the
one package would have to declare optional dependencies for every transport it can adapt. It also
breaks the devtools isolation property: a monolith cannot promise that `lattice doctor` runs without
loading transport code, because there is no boundary to enforce it against. And it forces the CLI —
a devDependency — into the production dependency tree, adding ~2 MB and a `commander`-class argument
parser to every deployed container. Subpath-only separation is not enforceable at install time,
which is where it matters.

### C. Two packages: `@latticejs/core` and `@latticejs/all`

Keep a tiny dependency-free core and put literally everything else in one companion package.

**Why rejected:** it is alternative B with an extra step. `@latticejs/all` inherits every problem of
the monolith (transport dependencies, no devtools isolation, CLI in production) while adding the
confusion of two packages whose split communicates nothing about the architecture.

### D. Six packages, but adapters inside them

Keep the six but ship `@latticejs/http` with Fastify and Express adapters bundled, and
`@latticejs/events` with Redis and Kafka adapters bundled, as `optionalDependencies`.

**Why rejected:** `optionalDependencies` install by default; users would download the Kafka client to
serve HTTP. Marking them `peerDependencies` instead pushes a wall of "unmet peer dependency"
warnings onto every install. More importantly it couples adapter releases to the framework release
train — a Fastify 6 major would force a LatticeJS minor, which is exactly the coupling the
independent-versioning rule in CANON §15 exists to prevent. See
[ADR 0007](0007-http-adapter-abstraction.md) for why the default adapter (Node `http`) is
nonetheless in-package: it has no dependency to bundle.

## References

- [CANON §2 — Package boundary](../CANON.md)
- [CANON §14 — Repository layout](../CANON.md)
- [CANON §15 — Toolchain and versioning](../CANON.md)
- [CANON §16 — Quality bars](../CANON.md)
- [raw.md §2, §28, §34 — the original 14-package split and the six-package correction](../../raw.md)
- [Architecture](../plan/01-architecture.md)
- [Core package spec](../packages/core.md)
- [ADR 0003 — Application Graph as IR](0003-application-graph-as-ir.md)
- [ADR 0007 — HTTP adapter abstraction](0007-http-adapter-abstraction.md)
