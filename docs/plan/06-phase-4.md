# Phase 4 — Application Graph Tooling, AOT Runtime, Devtools, IDE, Marketplace

> **Superseded for status.** This file was generated before implementation; the API it
> describes changed while being built (notably: no parameter decorators exist). For what is
> actually implemented and what is next, read [`STATUS.md`](STATUS.md). CANON still rules on
> decisions; treat the work packages here as historical planning input.

Work packages that turn the graph from an internal IR into the product: build-time analysis, an optimized runtime, the full doctor catalogue, a devtools UI, generated architecture docs, an editor extension and a plugin registry.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## Scope

The graph has existed since phase 1 — it is the IR (CANON §3). Phase 4 is about **everything that
consumes it**. No new runtime concepts are introduced here; if a phase-4 tool needs information
the graph does not carry, the fix is to add a node or edge field in the owning package, not to
make the tool read user source at runtime.

```text
              src/**  +  lattice.config.ts
                        │
                 ┌──────▼───────┐
                 │  lattice build │  static analysis (ts-morph) + boot-once verification
                 └──────┬───────┘
                        │
   ┌──────────┬─────────┴────────┬──────────────┬─────────────┐
   │          │                  │              │             │
graph.json routes.json    providers.json   schemas.json   runtime.js
   │          │                  │              │             │
   └──────────┴────────┬─────────┴──────────────┘             │
                       │                                      │
        ┌──────────┬───┴────┬──────────┬──────────┐    Optimized runtime
        │          │        │          │          │    (no discovery,
     doctor    devtools  mermaid    openapi   vscode      no scanning)
                  UI      /docs     /asyncapi   ext
```

Entry condition: phases [2](./04-phase-2.md) and [3](./05-phase-3.md) exit checklists green. Every
node kind that phase 4 renders — module, provider, route, event, handler, workflow, step, job,
gateway, message, tenant resolver — already exists by then.

Budgets:

| Budget                                                        | Target       |
| -------------------------------------------------------------- | ------------ |
| `lattice build` on a 200-route / 400-provider app               | < 8 s        |
| `lattice doctor` on the same app (from `dist/`, no boot)        | < 400 ms     |
| Cold start, AOT runtime vs. phase-1 discovery runtime           | ≥ 40 % faster |
| Cold start, AOT runtime, rest-api example                       | < 45 ms      |
| `graph.json` size for the 400-provider app                      | < 2 MB       |
| Devtools UI first paint from `graph.json`                       | < 500 ms     |
| Doctor false-positive rate on the four `examples/` apps          | 0            |

---

## Work packages

### P4-01 · Build-time static analysis

**Goal** — Produce the graph without running the application's side effects, so `lattice build`
and `lattice doctor` work in CI with no database, no Redis and no secrets.

**Files**

```text
packages/devtools/src/analysis/analyzer.ts           entry point
packages/devtools/src/analysis/ts-program.ts         ts-morph program + incremental cache
packages/devtools/src/analysis/collect-modules.ts
packages/devtools/src/analysis/collect-providers.ts
packages/devtools/src/analysis/collect-routes.ts
packages/devtools/src/analysis/collect-events.ts     events, handlers, workflows, jobs, gateways
packages/devtools/src/analysis/source-locations.ts   file:line:col for every node
packages/devtools/src/analysis/reconcile.ts          static vs. runtime graph diff
```

Two passes, and both are required:

1. **Static pass** — a `ts-morph` program over `tsconfig.json` finds `@Module`/`defineModule`,
   `@Injectable`/`defineService`, `@Controller`/`defineController`, `@OnEvent`/`defineHandler`,
   `workflow()`, `defineJob()`, `@Gateway`, `@Inject(...)` arguments and `static deps`. Because
   CANON §4 forbids implicit type-based injection, **every dependency edge is a literal in the
   source** — that is the property that makes fully static analysis possible at all, and it is why
   the no-`reflect-metadata` decision pays for itself here.
2. **Verification pass** — the app is imported once in a sandboxed child process with
   `LATTICE_ANALYSIS=1`, which makes `Application.create()` build and freeze the graph and exit
   before any listener binds, any pool connects or any lifecycle hook past `onModuleInit` runs.
   `reconcile.ts` diffs static against runtime.

The diff is the interesting part: a node present at runtime but absent statically means something
was registered dynamically (a plugin, a loop, a conditional provider). Those are recorded with
`"origin": "runtime"` and **excluded from AOT specialisation** but included in the graph. A node
present statically but absent at runtime is a warning (`LTC009` family). Silence is not an option
in either direction.

**Public API**

```ts
import { analyze } from "@latticejs/devtools"

const result = await analyze({
  tsconfig: "./tsconfig.json",
  entry: "./src/main.ts",
  mode: "static+verify",           // "static" | "static+verify"
  cacheDir: ".lattice/cache",
})

result.graph          // ApplicationGraph
result.diagnostics    // Diagnostic[] — feeds doctor
result.sourceMap      // nodeId -> { file, line, column }
```

**Tests**

- Analysing `examples/rest-api` statically yields a graph identical to the runtime graph
  (`expectGraphsEqual`), minus `origin: "runtime"` nodes.
- Analysis of an app whose config requires `DATABASE_URL` succeeds with the env unset.
- Incremental: touching one file re-analyses in < 800 ms on the 400-provider fixture.
- A dynamically registered provider appears with `origin: "runtime"` and is not AOT-specialised.
- Every node carries a resolvable `file:line:column`.

**Depends on** — phases 1–3 node kinds.

**Size** — 6 days · ~1 600 LOC.

- [ ] ts-morph program + incremental cache keyed on content hash
- [ ] collectors for all node kinds incl. workflows, jobs, gateways
- [ ] sandboxed verification boot with `LATTICE_ANALYSIS=1`
- [ ] static/runtime reconciliation and `origin` tagging
- [ ] source locations for every node and edge

---

### P4-02 · `lattice build` output contracts

**Goal** — Four JSON files with **versioned, published schemas**. Devtools, the VS Code extension,
CI checks and third-party tools code against these, so they are a public contract governed by
CANON §16 (a change needs a Changeset and a doc update).

**Files**

```text
packages/devtools/src/emit/emit-graph.ts
packages/devtools/src/emit/emit-routes.ts
packages/devtools/src/emit/emit-providers.ts
packages/devtools/src/emit/emit-schemas.ts
packages/devtools/src/emit/schema/graph.schema.json
packages/devtools/src/emit/schema/routes.schema.json
packages/devtools/src/emit/schema/providers.schema.json
packages/devtools/src/emit/schema/schemas.schema.json
```

All four share an envelope:

```json
{
  "latticeVersion": "1.0.0",
  "schemaVersion": 1,
  "generatedAt": "2026-08-22T09:14:02.481Z",
  "app": { "name": "users-api", "version": "1.4.0" },
  "checksum": "sha256:9f2c…"
}
```

`checksum` is computed over the canonicalised payload with `generatedAt` excluded, so two builds of
identical source produce identical checksums — that is what makes `lattice build` reproducible and
what the CI graph-diff check compares.

**`dist/graph.json`** (JSON Schema 2020-12, abridged to the load-bearing parts):

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://latticejs.dev/schema/graph/1",
  "type": "object",
  "required": ["latticeVersion", "schemaVersion", "modules", "providers", "routes", "events", "dependencies"],
  "properties": {
    "modules": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id", "name", "imports", "providers", "exports"],
        "properties": {
          "id":         { "type": "string", "pattern": "^module:[a-z0-9-]+$" },
          "name":       { "type": "string" },
          "imports":    { "type": "array", "items": { "type": "string" } },
          "providers":  { "type": "array", "items": { "type": "string" } },
          "controllers":{ "type": "array", "items": { "type": "string" } },
          "exports":    { "type": "array", "items": { "type": "string" } },
          "global":     { "type": "boolean", "default": false },
          "source":     { "$ref": "#/$defs/source" },
          "origin":     { "enum": ["static", "runtime", "plugin"] }
        }
      }
    },
    "providers": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id", "token", "module", "scope", "kind"],
        "properties": {
          "id":        { "type": "string", "pattern": "^provider:[a-z0-9-]+/[A-Za-z0-9_]+$" },
          "token":     { "type": "string" },
          "tokenKind": { "enum": ["class", "symbol", "string"] },
          "module":    { "type": "string" },
          "scope":     { "enum": ["singleton", "module", "request", "tenant", "transient"] },
          "kind":      { "enum": ["class", "value", "factory", "existing", "conditional"] },
          "inject":    { "type": "array", "items": { "type": "string" } },
          "exported":  { "type": "boolean" },
          "cases":     { "type": "object", "additionalProperties": { "type": "string" } },
          "source":    { "$ref": "#/$defs/source" }
        }
      }
    },
    "routes": { "type": "array", "items": { "$ref": "routes.schema.json#/$defs/route" } },
    "events": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id", "name", "version", "schemaId"],
        "properties": {
          "id":          { "type": "string", "pattern": "^event:[A-Za-z0-9_.]+$" },
          "name":        { "type": "string" },
          "version":     { "type": "integer", "minimum": 1 },
          "schemaId":    { "type": "string" },
          "publishedBy": { "type": "array", "items": { "type": "string" } },
          "handledBy":   { "type": "array", "items": { "type": "string" } }
        }
      }
    },
    "workflows": { "type": "array", "items": { "$ref": "#/$defs/workflow" } },
    "jobs":      { "type": "array", "items": { "$ref": "#/$defs/job" } },
    "gateways":  { "type": "array", "items": { "$ref": "#/$defs/gateway" } },
    "dependencies": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["from", "to", "kind"],
        "properties": {
          "from":     { "type": "string" },
          "to":       { "type": "string" },
          "kind":     { "enum": ["injects", "imports", "exports", "handles", "publishes",
                                 "routes-to", "contains", "compensates", "uses"] },
          "optional": { "type": "boolean", "default": false },
          "order":    { "type": "integer" }
        }
      }
    }
  },
  "$defs": {
    "source": {
      "type": "object",
      "required": ["file", "line"],
      "properties": {
        "file":   { "type": "string", "description": "repo-relative POSIX path" },
        "line":   { "type": "integer", "minimum": 1 },
        "column": { "type": "integer", "minimum": 1 }
      }
    }
  }
}
```

**`dist/routes.json`** — flat, sorted by `method` then `path`, so a diff is readable:

```json
{
  "routes": [
    {
      "id": "route:GET /users/:id",
      "method": "GET",
      "path": "/users/:id",
      "controller": "provider:users/UserController",
      "handler": "findOne",
      "module": "module:users",
      "operationId": "UserController_findOne",
      "params":   { "id": "schema:UserIdParam" },
      "query":    "schema:ListQuery",
      "body":     null,
      "responses": { "200": "schema:UserDTO", "404": "schema:ErrorResponse" },
      "throws": ["USER_NOT_FOUND"],
      "guards": ["provider:auth/JwtGuard"],
      "interceptors": ["provider:core/CacheInterceptor"],
      "middleware": ["rate-limit"],
      "tags": ["users"],
      "summary": "Fetch a user by id",
      "deprecated": false,
      "transactional": false,
      "source": { "file": "src/users/user.controller.ts", "line": 24, "column": 3 }
    }
  ]
}
```

**`dist/providers.json`** — the resolution plan, not just a list. It carries the topologically
sorted instantiation order and, per provider, the resolved dependency ids and scope. This is what
the AOT runtime loads instead of re-deriving.

```json
{
  "order": ["provider:config/Config", "provider:db/Database", "provider:users/UserRepository",
            "provider:users/UserService", "provider:users/UserController"],
  "providers": {
    "provider:users/UserService": {
      "scope": "singleton",
      "kind": "class",
      "module": "module:users",
      "inject": ["provider:users/UserRepository"],
      "exported": true,
      "lazy": false,
      "asyncFactory": false
    }
  },
  "cycles": [],
  "unused": ["provider:legacy/LegacyMailer"]
}
```

**`dist/schemas.json`** — every DTO as JSON Schema 2020-12, keyed by stable schema id, plus a
`usedBy` index so devtools can answer "what breaks if I change this field?".

```json
{
  "schemas": {
    "schema:CreateUserDTO": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "type": "object",
      "required": ["name", "email"],
      "properties": {
        "name":  { "type": "string", "minLength": 2 },
        "email": { "type": "string", "format": "email" },
        "age":   { "type": ["integer", "null"] }
      },
      "additionalProperties": false
    }
  },
  "usedBy": {
    "schema:CreateUserDTO": ["route:POST /users", "event:UserCreated"]
  }
}
```

**Tests**

- All four emitted files validate against their published JSON Schemas in CI.
- Two builds of the same commit produce identical `checksum` values (reproducibility gate).
- `schemaVersion` bump requires a Changeset — enforced by a CI script, not by convention.
- `generateOpenApi(readGraph("dist/graph.json"))` (P2-07) equals the in-process document.
- Every `id` referenced in `dependencies` exists as a node (referential integrity test).

**Depends on** — P4-01.

**Size** — 4 days · ~1 000 LOC + schemas.

- [ ] four emitters with the shared, checksummed envelope
- [ ] published JSON Schemas under `packages/devtools/src/emit/schema/`
- [ ] canonical serialisation (sorted keys, sorted arrays) for reproducibility
- [ ] referential-integrity and schema-validation CI checks
- [ ] `schemaVersion` change-control script

---

### P4-03 · Ahead-of-time optimized runtime

**Goal** — In production, start from `dist/` and skip discovery entirely. CANON §13: "production
skips discovery and starts fast."

**Files**

```text
packages/core/src/runtime/aot-loader.ts             boots from providers.json + graph.json
packages/core/src/runtime/factory-codegen.ts        emits resolution closures
packages/devtools/src/emit/emit-runtime.ts          writes dist/runtime.js
packages/core/src/runtime/mode.ts                   discovery | aot selection
```

What the AOT runtime **removes**:

| Removed at runtime                                  | Replaced by                                        |
| ---------------------------------------------------- | -------------------------------------------------- |
| Directory/module scanning and dynamic `import()` walk | An explicit import list in `runtime.js`            |
| Decorator initializer execution to collect metadata   | Pre-collected node data in `graph.json`            |
| Topological sort of the provider DAG                  | The precomputed `order` array in `providers.json`  |
| Cycle detection, visibility checks, scope validation  | Done at build; runtime asserts the checksum only   |
| Token→provider map construction                       | A frozen, integer-indexed lookup table             |
| Per-resolve dependency array construction             | Generated closures: `() => new UserService(r[7])`  |
| Route metadata assembly and radix-tree construction   | A serialised radix tree rehydrated in one pass     |
| DTO compilation to validators                         | Validators compiled from `schemas.json` on first use, or eagerly with `--eager-validators` |

What it explicitly **does not** remove: nothing about DI semantics. Scopes, conditional providers,
async factories and lifecycle hooks behave identically. AOT is a different loader, not a different
container — one `container.resolve()` implementation, two ways of populating it.

```ts
// dist/runtime.js (generated, abridged)
import { bootAot } from "@latticejs/core/runtime"
import { UserService } from "./src/users/user-service.js"
import { UserController } from "./src/users/user-controller.js"

export default bootAot({
  checksum: "sha256:9f2c…",
  plan: PROVIDERS_JSON,
  factories: {
    "provider:users/UserService":    (r) => new UserService(r["provider:users/UserRepository"]),
    "provider:users/UserController": (r) => new UserController(r["provider:users/UserService"]),
  },
})
```

Safety rails:

- On boot, the AOT loader verifies `graph.json.checksum` against the checksum recorded in
  `runtime.js`. Mismatch → `LATTICE_AOT_STALE_ARTIFACT`, naming both checksums and telling the
  user to re-run `lattice build`. It does **not** silently fall back to discovery.
- Providers marked `origin: "runtime"` are resolved by the normal dynamic path; the AOT plan
  contains a hole for them. Mixed apps work.
- `lattice start` uses AOT when `dist/runtime.js` exists, discovery otherwise. `lattice dev`
  always uses discovery so HMR stays simple. Both modes run the same conformance suite.

**Tests**

- Same app, both modes: identical `graph.json`, identical HTTP responses across the full example
  test suite (parameterised on mode).
- Cold start ≥ 40 % faster in AOT on the 400-provider fixture; asserted in `benchmarks/boot.bench.ts`.
- Stale artifact detection fires when a source file changes without a rebuild.
- Conditional providers (`when`/`cases`) resolve per environment in AOT.
- Async factory ordering matches the discovery mode exactly.

**Depends on** — P4-01, P4-02.

**Size** — 6 days · ~1 400 LOC.

- [ ] `bootAot` loader with checksum verification
- [ ] factory closure codegen and frozen lookup tables
- [ ] serialised radix tree rehydration
- [ ] runtime-origin provider fallback path
- [ ] mode-parameterised test suite and boot benchmarks

---

### P4-04 · `lattice doctor` engine and output

**Goal** — Make doctor a product surface (CANON §13): scannable, severity-ordered, and every
finding says what to do.

**Files**

```text
packages/devtools/src/doctor/engine.ts
packages/devtools/src/doctor/rule.ts                Rule interface
packages/devtools/src/doctor/rules/*.ts             one file per rule, kebab-case
packages/devtools/src/doctor/report.ts              text + json + sarif renderers
packages/devtools/src/doctor/config.ts              per-rule severity overrides
```

**Rule interface**

```ts
type Severity = "error" | "warning" | "info"

interface Rule {
  readonly id: string             // "LTC001"
  readonly name: string           // "circular-dependency"
  readonly severity: Severity     // default; overridable in lattice.config.ts
  readonly docs: string           // "https://latticejs.dev/doctor/LTC001"
  check(graph: ApplicationGraph, ctx: RuleContext): Finding[]
}

type Finding = {
  ruleId: string
  severity: Severity
  message: string                 // what is wrong, with names
  fix: string                     // what to do — imperative, one sentence
  nodes: string[]                 // node ids involved
  source?: { file: string; line: number; column?: number }
}
```

Rules are pure functions of the graph plus an optional `RuleContext` (config, environment,
thresholds). No rule may perform I/O other than the connectivity probes in the `connectivity`
group, which are skipped with `--offline` and in CI by default.

Configuration in `lattice.config.ts`:

```ts
export default defineConfig({
  doctor: {
    rules: {
      "LTC011": "error",         // undocumented routes are an error in this repo
      "LTC028": "off",
      "LTC007": { severity: "warning", ignore: ["provider:legacy/*"] },
    },
    thresholds: { moduleProviderLimit: 25, exportRatio: 0.4, fanoutLimit: 5 },
    failOn: "error",             // exit code 1 threshold; "warning" in strict CI
  },
})
```

**Output**

```text
$ lattice doctor

LatticeJS doctor · users-api@1.4.0 · 412 providers · 218 routes · 31 events

✓ Configuration valid
✓ Dependency graph valid
✓ DTO schemas valid
✓ 218 routes resolvable

❌ LTC002 scope-widening                                    src/billing/billing-service.ts:14
   BillingService (singleton) injects RequestContext (request).
   Fix: change BillingService to Scope.Request, or inject Context explicitly in the method.

❌ LTC010 unvalidated-body                                  src/users/user-controller.ts:41
   POST /users/:id/avatar accepts a body with no DTO.
   Fix: add @Body(UploadAvatarDTO) or declare body: UploadAvatarDTO on the route.

⚠ LTC007 unused-provider                                    src/legacy/legacy-mailer.ts:8
   LegacyMailer is registered in module "notifications" and injected by nothing.
   Fix: remove it from providers, or export it if it is part of the module's public surface.

⚠ LTC008 over-exposed-module                                src/users/user.module.ts:12
   Module "users" exports 9 of 11 providers; 6 exports are imported by no other module.
   Fix: remove UserMapper, UserCache, PasswordHasher, TokenStore, AvatarStore, MailTemplate
   from exports.

⚠ LTC015 n-plus-one-event-fanout                            src/orders/order-service.ts:88
   OrderService publishes ItemShipped inside a loop over order.items; 3 handlers each read
   from ShipmentRepository (up to 300 queries for a 100-item order).
   Fix: publish one OrderShipped carrying all item ids, or batch the handler reads.

2 errors · 3 warnings · 0 info      exit code 1
```

Renderers: `--format=text` (default), `--format=json` (the `Finding[]` array, schema-published),
`--format=sarif` for GitHub code scanning. `lattice doctor --fix` applies only the rules that
declare a safe autofix (currently LTC007 export removal and LTC011 stub insertion) and prints a
diff before writing.

**Tests**

- Snapshot of the text renderer for a fixture app with one finding per rule.
- Zero findings on all four `examples/` apps at default severities (the false-positive gate).
- `--format=json` output validates against `doctor-findings.schema.json`.
- Every rule's `fix` string is non-empty, imperative, and ≤ 200 chars — asserted by a meta-test
  over the rule registry.
- Every rule has a fixture that triggers it and a fixture that does not (both required to register).

**Depends on** — P4-01, P4-02.

**Size** — 4 days · ~900 LOC (engine and renderers only; rules are P4-05).

- [ ] `Rule` interface, registry, severity override resolution
- [ ] text / json / sarif renderers with stable ordering
- [ ] `--fix` framework with diff preview
- [ ] meta-tests over the rule registry
- [ ] `doctor-findings.schema.json`

---

### P4-05 · The doctor rule catalogue

**Goal** — Ship the full catalogue. A rule is not done until it has an id, a severity, a fix
message, a triggering fixture, a non-triggering fixture and a docs page.

| Rule id | Name | Sev | Detects | Fix message |
| ------- | ---- | --- | ------- | ----------- |
| LTC001 | circular-dependency | error | A cycle in `injects` edges, or an `imports` cycle between modules | "Break the cycle at `A → B`: extract the shared contract into a third module, or inject a factory instead of the instance." |
| LTC002 | scope-widening | error | A provider injecting a narrower-scoped provider (singleton ← request/tenant, tenant ← request) | "Change `X` to `Scope.Request`, or take the value from `ctx` in the method instead of injecting it." |
| LTC003 | unexported-provider-access | error | A module injecting a provider that its source module does not `export` | "Add `Y` to the `exports` of module `m`, or move the consumer into `m`." |
| LTC004 | unresolved-token | error | An `inject` entry with no matching provider anywhere in the visible graph | "Register a provider for token `T` in module `m`, or import the module that exports it. Nearest matches: …" |
| LTC005 | duplicate-route | error | Two `RouteNode`s with the same method and normalised path | "`GET /users/:id` is declared in both `A` and `B`. Delete one or change its path." |
| LTC006 | ambiguous-route | error | Two routes that a radix tree resolves by declaration order (`/users/:id` vs `/users/me`) | "Declare the static segment `/users/me` before the parameter route, or rename the parameter path." |
| LTC007 | unused-provider | warning | A provider with no inbound `injects` edge and not exported, not a controller, not a handler | "Remove `X` from the module's `providers`, or export it if other modules should use it." |
| LTC008 | over-exposed-module | warning | `exports.length / providers.length > exportRatio` (default 0.4), or an export imported by nobody | "Remove the unused exports listed above; a module's exports are its API surface." |
| LTC009 | unused-module-import | warning | Module A imports B but injects nothing B exports | "Remove `B` from the `imports` of `A`." |
| LTC010 | unvalidated-body | error | A POST/PUT/PATCH route with no body DTO | "Add a body DTO with `@Body(CreateUserDTO)` — unvalidated bodies reach your handler as `unknown`." |
| LTC011 | undocumented-route | warning | A route with no `summary` and no `tags` | "Add `@ApiDoc({ summary, tags })` or a `summary` on the route — it becomes your OpenAPI description." |
| LTC012 | missing-response-schema | warning | A route with no success response DTO | "Declare the 2xx response DTO so OpenAPI and serialization agree on the shape." |
| LTC013 | missing-health-check | warning | An adapter provider (db/cache/queue/transport) with no registered health check | "Call `health.register(\"postgres\", …)` in the module that provides it — readiness is lying without it." |
| LTC014 | no-readiness-gate | warning | The app has external dependencies but `/health/ready` has zero critical checks | "Register at least one critical readiness check, or the load balancer will route to a broken instance." |
| LTC015 | n-plus-one-event-fanout | warning | `events.publish` inside a loop in a handler/service body, where the event's handlers touch a repository (fan-out × loop > `fanoutLimit`) | "Publish one batched event carrying all ids, or make the handlers read in bulk." |
| LTC016 | orphan-event | warning | An event that is published but has zero handlers | "Add a handler, or delete the event — a published event nobody consumes is dead weight in the contract." |
| LTC017 | orphan-handler | warning | A handler for an event that nothing in this graph publishes | "Delete the handler, or annotate the event as externally published with `event(…).external()`." |
| LTC018 | missing-idempotency-key | warning | A workflow step or event handler that performs a write and declares no idempotency key, on an at-least-once path | "Add `.idempotencyKey(fn)` — this step will re-run after a crash and duplicate its effect." |
| LTC019 | publish-outside-transaction | warning | `events.publish` inside a `uow.run` block without `{ transaction: tx }` | "Pass `{ transaction: tx }` so the event goes through the outbox and cannot be published for a rolled-back write." |
| LTC020 | no-dlq-configured | warning | A handler with `dlq: false` and finite retries | "Enable the DLQ for `H`, or failures after 5 attempts vanish silently." |
| LTC021 | unbounded-retry | error | `retry.attempts > 50` or a retry policy with no maximum | "Cap `attempts` (≤ 10 is typical) and set `maxMs` — unbounded retry is an outage amplifier." |
| LTC022 | missing-timeout | warning | A workflow step, RPC send or outbound adapter call with no timeout | "Set `.timeout(\"10s\")` — a step with no timeout holds its lease until the process dies." |
| LTC023 | no-compensation | warning | A workflow step that writes (has a repository or transport dependency) and declares no `.compensate()` in a workflow with `onFailure: \"compensate\"` | "Add `.compensate(fn)` for `step`, or set the workflow's `onFailure` to `\"fail\"` and say so explicitly." |
| LTC024 | cache-without-ttl | warning | `cache.set` / `getOrSet` with no `ttl` and no tag | "Set a `ttl` or a `tags` entry — entries with neither are only evicted by memory pressure." |
| LTC025 | route-without-authz | warning | A non-public route with no guard, in an app that has at least one guard registered | "Add a guard to `POST /admin/users`, or mark it `@Public()` to state the intent." |
| LTC026 | secret-in-config-log | error | A config field matching `/secret|password|token|key/i` not marked `.secret()` | "Mark `STRIPE_API_KEY` as `.secret()` so it is redacted in logs and in `lattice doctor` output." |
| LTC027 | large-module | info | A module with more than `moduleProviderLimit` providers (default 25) | "Split module `m` — 41 providers usually means two bounded contexts sharing a file." |
| LTC028 | cross-module-repository-access | warning | A provider in module A injecting a `Repository` node owned by module B | "Depend on `B`'s service, not its repository — repositories are a module's private data access." |
| LTC029 | transient-in-hot-path | info | A Transient provider injected by a route handler resolved > 1 000×/s in the last profile, or injected in more than 10 places | "Make `X` a singleton unless it holds per-resolve state — Transient allocates on every resolve." |
| LTC030 | weak-schema | warning | A DTO field typed `unknown()`/`any()`/passthrough object used in a request body | "Give `metadata` a concrete shape or a `record(string(), string())` — a passthrough body is an unvalidated body." |
| LTC031 | deprecated-without-sunset | info | A route or event marked deprecated with no `sunset` date | "Add `sunset: \"2027-01-01\"` so consumers know the deadline." |
| LTC032 | stale-build-artifact | error | `dist/graph.json` checksum does not match a fresh analysis | "Run `lattice build` — the committed artifacts are behind the source." |

Grouping in the output: **correctness** (LTC001–006, LTC032), **contracts** (LTC010–012, LTC030,
LTC031), **reliability** (LTC013–014, LTC018–024), **architecture** (LTC007–009, LTC027–029),
**security** (LTC025, LTC026).

**Tests**

- 32 triggering fixtures + 32 clean fixtures under `packages/devtools/test/fixtures/doctor/`.
- Zero findings across all four `examples/` apps.
- Threshold rules (LTC008, LTC015, LTC027, LTC029) respect `thresholds` config.
- Rules run in < 400 ms total on the 400-provider fixture; each rule's own budget is < 25 ms.

**Depends on** — P4-04.

**Size** — 6 days · ~1 800 LOC across 32 rule files.

- [ ] LTC001–006 correctness rules
- [ ] LTC007–009, LTC027–029 architecture rules
- [ ] LTC010–012, LTC030–031 contract rules
- [ ] LTC013–014, LTC018–024 reliability rules
- [ ] LTC025–026 security rules, LTC032 artifact rule
- [ ] 64 fixtures, per-rule docs pages, per-rule timing budget

---

### P4-06 · Devtools UI

**Goal** — A local web app that reads `graph.json` and makes the application legible. It is a
**static SPA plus an optional live channel**; with no server it still works from a file.

**Files**

```text
packages/devtools/ui/src/app.tsx
packages/devtools/ui/src/views/module-explorer.tsx
packages/devtools/ui/src/views/route-explorer.tsx
packages/devtools/ui/src/views/dependency-visualiser.tsx
packages/devtools/ui/src/views/event-flow.tsx
packages/devtools/ui/src/views/workflow-runs.tsx
packages/devtools/ui/src/views/metrics.tsx
packages/devtools/src/ui/serve.ts                    mounts the SPA + /__lattice/api
```

Access, without inventing a CLI command (CANON §13 fixes the command list):

- `lattice dev` mounts the UI at `http://localhost:<port>/__lattice` in development only.
- `lattice graph --format=html` writes a single self-contained `graph.html` with `graph.json`
  inlined — openable from a file, shareable in a PR, no server.

Views:

| View                   | Reads                      | What it shows |
| ---------------------- | -------------------------- | ------------- |
| Module explorer        | `graph.json`               | Tree of modules → providers/controllers/handlers, with public (exported) vs internal split rendered exactly as CANON §5 visibility defines it. Click a provider → its injectors and injectees. |
| Route explorer         | `routes.json`, `schemas.json` | Filterable table (method, path, module, guards, tags), request/response schema panes, "try it" against the dev server, per-route doctor findings inline. |
| Dependency visualiser  | `graph.json`               | Force-directed graph with module clustering; edge kinds coloured; filters for scope, module, and "show only paths between X and Y"; cycles highlighted in red with the full path listed. |
| Event flow             | `graph.json`               | Publishers → event → handlers → events they publish, i.e. the reachable async chain from a single origin. Fan-out counts annotated (this is what LTC015 flags). |
| Workflow runs          | live API                   | Runs by status, step timeline per run with attempts and compensations, and a "resume"/"cancel" action in development only. |
| Live metrics           | live API (SSE)             | Request rate, p50/p95/p99 latency by route, DI resolve counts by scope, cache hit ratio, event lag, DLQ depth, tenant container count. |

The live channel is `GET /__lattice/api/stream` (server-sent events) exposed **only** when
`NODE_ENV !== "production"` or `devtools.expose` is explicitly set with an auth token. The
production default is off, and the route does not exist in the graph when off (same rule as the
Swagger plugin, P2-08).

Implementation constraints: no runtime dependency on a charting library heavier than the
hand-rolled SVG we need; the whole bundle must stay under 400 KB gzipped so `graph.html` is
emailable; the UI degrades to the static views when the live API is absent.

**Tests**

- UI renders the 400-provider fixture with first paint < 500 ms (Playwright, cold cache).
- `graph.html` opens from `file://` with no network requests (asserted by request interception).
- Dependency visualiser highlights a seeded cycle and lists the exact path.
- Live metrics stream reconnects after a dev-server restart without a page reload.
- The `/__lattice` routes are absent from `lattice routes` output in production mode.

**Depends on** — P4-02; workflow/metrics views depend on phase 3.

**Size** — 8 days · ~2 500 LOC.

- [ ] SPA shell, routing, graph loader (file or API)
- [ ] module and route explorers with inline doctor findings
- [ ] dependency visualiser with clustering, filters, cycle highlighting
- [ ] event flow and workflow run views
- [ ] SSE metrics channel and production gating
- [ ] `graph.html` self-contained emitter under the size budget

---

### P4-07 · Mermaid and architecture doc generation

**Goal** — `lattice graph --format=mermaid` and a generated architecture document that a team can
paste into an RFC and that CI can diff.

**Files**

```text
packages/devtools/src/render/mermaid.ts
packages/devtools/src/render/architecture-md.ts
packages/devtools/src/render/c4.ts                   C4 container/component views
packages/devtools/src/render/asyncapi.ts             events → AsyncAPI 3.0
```

```bash
lattice graph --format=mermaid --scope=modules > docs/architecture/modules.mmd
lattice graph --format=mermaid --scope=events --focus=UserCreated
lattice graph --format=markdown > docs/architecture/overview.md
```

Mermaid rendering rules: modules become `subgraph`s, providers become nodes, `injects` edges are
solid, `publishes`/`handles` are dotted, cycles are styled red. Graphs above 150 nodes are
collapsed to module level automatically with a note, because an unreadable diagram is worse than
no diagram.

The generated `overview.md` contains: a module table (providers, routes, events, exports, LOC), a
Mermaid module diagram, a route inventory, an event catalogue with publishers and subscribers, a
workflow catalogue with step lists, and a "boundaries" section listing every cross-module edge —
which is the artifact architecture reviews actually want. AsyncAPI 3.0 output is the event-side
sibling of OpenAPI (P2-07) and is generated from the same `EventNode`s and `schemas.json`.

**Tests**

- Mermaid output parses with the mermaid parser for all four examples.
- `overview.md` is byte-stable across runs of the same commit (CI diff check).
- AsyncAPI output validates against the 3.0 schema.
- A 400-node graph collapses to module level and stays under 150 rendered nodes.

**Depends on** — P4-02.

**Size** — 3 days · ~800 LOC.

- [ ] mermaid renderer with scopes, focus and auto-collapse
- [ ] architecture markdown generator
- [ ] C4 container/component views
- [ ] AsyncAPI 3.0 emitter

---

### P4-08 · VS Code extension

**Goal** — Put the graph in the editor. The extension reads `.lattice/cache` and `dist/*.json`;
it contains no framework logic of its own.

**Files**

```text
tools/vscode-latticejs/src/extension.ts
tools/vscode-latticejs/src/graph-client.ts          watches artifacts, runs analyze on save
tools/vscode-latticejs/src/providers/codelens.ts
tools/vscode-latticejs/src/providers/definition.ts
tools/vscode-latticejs/src/providers/diagnostics.ts
tools/vscode-latticejs/src/views/explorer.ts
```

Published to the marketplace as `latticejs.latticejs`, versioned independently of the six
packages (it is tooling, not framework).

Surface:

| Feature                | Behaviour |
| ---------------------- | --------- |
| CodeLens on providers  | "3 injectors · 1 module · singleton" — click to see the list |
| CodeLens on controllers| "GET /users · POST /users" — click to open the route in the devtools UI |
| Go-to-definition on tokens | `@Inject(USER_REPOSITORY)` jumps to the provider that supplies it, not to the token declaration |
| Diagnostics            | Doctor findings as squiggles, with the `fix` string as the message and a quick fix where the rule declares an autofix |
| Graph explorer view    | The module tree in the sidebar, mirroring the devtools module explorer |
| Route explorer view    | Routes grouped by module, with a "send request" action |
| Hover on a DTO         | Rendered JSON Schema and the routes/events that use it |
| Command palette        | "LatticeJS: Show Graph", "Rebuild Graph", "Run Doctor" — thin wrappers over the CLI |

Analysis runs debounced (600 ms) in a worker using the P4-01 incremental cache, so a large
workspace does not stall typing. If `dist/` artifacts exist and are fresh, they are used directly.

**Tests**

- Extension integration tests against the `examples/rest-api` workspace: CodeLens counts, one
  go-to-definition through a symbol token, one diagnostic with a quick fix.
- Analysis debounce keeps main-thread blocking under 16 ms per keystroke.
- Extension activates in < 1 s on the 400-provider fixture.

**Depends on** — P4-01, P4-04, P4-05.

**Size** — 5 days · ~1 400 LOC.

- [ ] graph client with incremental analysis in a worker
- [ ] CodeLens, go-to-definition, hover, diagnostics + quick fixes
- [ ] sidebar module and route explorers
- [ ] command palette wrappers and marketplace publishing pipeline

---

### P4-09 · Plugin marketplace

**Goal** — Make "a database integration is a framework plugin" (CANON §2) discoverable and
verifiable, without building a package registry — npm is the registry; we add a manifest, a
validator and an index.

**Files**

```text
packages/core/src/plugin/plugin.ts                   Plugin interface (already exists, extended)
packages/devtools/src/marketplace/manifest.ts        parse + validate lattice.plugin.json
packages/devtools/src/marketplace/manifest.schema.json
packages/devtools/src/marketplace/verify.ts          compatibility + capability checks
tools/registry/                                       static index generator for latticejs.dev/plugins
```

**Manifest** — `lattice.plugin.json`, committed at the root of the plugin package:

```json
{
  "manifestVersion": 1,
  "name": "@latticejs/adapter-postgres",
  "displayName": "PostgreSQL",
  "description": "PostgreSQL DatabaseAdapter with transactions, savepoints and health checks.",
  "version": "2.1.0",
  "category": "database",
  "author": { "name": "LatticeJS", "url": "https://latticejs.dev" },
  "license": "MIT",
  "repository": "https://github.com/latticejs/lattice",
  "compatibility": {
    "lattice": ">=1.0.0 <2.0.0",
    "node": ">=20.11",
    "runtimes": ["node", "bun"]
  },
  "entry": "./dist/index.js",
  "factory": "postgres",
  "capabilities": {
    "providers":  ["DATABASE", "UNIT_OF_WORK"],
    "routes":     [],
    "events":     [],
    "healthChecks": ["postgres"],
    "cliCommands": [],
    "configSchema": "./dist/config.schema.json",
    "doctorRules": ["LTP-PG-001"]
  },
  "peerAdapters": [],
  "verified": false,
  "keywords": ["postgres", "database", "sql"]
}
```

`capabilities` is a **declaration that is checked**: `verify.ts` boots the plugin in an analysis
sandbox and asserts that it registers exactly the providers, routes, events, health checks and CLI
commands it declares — nothing undeclared. A plugin that registers an undeclared route fails
verification. That check is what makes `verified: true` mean something; the flag is set by the
registry pipeline, never by the author.

Plugins may contribute doctor rules under a namespaced id (`LTP-<VENDOR>-<NNN>`); core `LTC*` ids
are reserved. Contributed rules run in the same engine with the same `Finding` shape and can be
disabled per-project like any other rule.

The registry is a static site generated from npm: packages with a `lattice-plugin` keyword and a
valid manifest are indexed by category (database, cache, transport, http-adapter, auth,
observability, storage, other), with compatibility, download counts and verification status.
`lattice generate` learns no new subcommand; installation stays `pnpm add @latticejs/adapter-x`
followed by `app.use(x())`, which is already the documented plugin flow.

**Tests**

- Manifest schema validation, including a rejection case for every required field.
- Capability verification catches an undeclared route, an undeclared provider and an undeclared
  CLI command.
- Compatibility check rejects a plugin declaring `lattice: ">=2.0.0"` against a 1.x app, with a
  message naming both versions.
- Registry generator produces a deterministic index from a fixture npm search response.

**Depends on** — P4-01 (analysis sandbox), phase 1 plugin API.

**Size** — 4 days · ~1 000 LOC.

- [ ] `lattice.plugin.json` schema and parser
- [ ] capability verification in the analysis sandbox
- [ ] compatibility resolution and clear mismatch errors
- [ ] namespaced third-party doctor rules
- [ ] static registry index generator

---

## Dependency order

```text
P4-01 static analysis
   └─> P4-02 build output contracts
          ├─> P4-03 AOT runtime
          ├─> P4-04 doctor engine ──> P4-05 rule catalogue ──> P4-08 vscode
          ├─> P4-06 devtools UI
          └─> P4-07 mermaid / architecture docs
P4-01 ──> P4-09 marketplace verification
```

Critical path: **P4-01 → P4-02 → P4-04 → P4-05 → P4-08** (25 days). P4-03 and P4-06 run in
parallel once P4-02 lands. Total phase 4 estimate: **~46 person-days**, ~6 calendar weeks with
three people.

---

## Phase 4 exit checklist

- [ ] `lattice build` completes in < 8 s on the 400-provider fixture and emits `graph.json`,
      `routes.json`, `providers.json`, `schemas.json` and `runtime.js`.
- [ ] All four JSON artifacts validate against their published JSON Schemas, pass referential
      integrity, and are byte-reproducible (identical `checksum` across two builds of one commit).
- [ ] Static analysis produces a graph equal to the runtime graph for all four `examples/` apps,
      with dynamically registered nodes tagged `origin: "runtime"`.
- [ ] `lattice build` and `lattice doctor` run in CI with no database, no Redis and no secrets.
- [ ] The AOT runtime boots from `dist/`, is ≥ 40 % faster to cold start than discovery mode, and
      refuses to run against a stale artifact (`LATTICE_AOT_STALE_ARTIFACT`).
- [ ] The full example test suite passes parameterised over both runtime modes with identical
      responses and identical graphs.
- [ ] All 32 doctor rules ship, each with an id, severity, fix message, docs page, a triggering
      fixture and a clean fixture.
- [ ] `lattice doctor` reports **zero findings** on all four `examples/` apps and completes in
      < 400 ms from `dist/`.
- [ ] `--format=json` and `--format=sarif` outputs are schema-valid; SARIF renders in GitHub code
      scanning.
- [ ] Devtools UI ships with module explorer, route explorer, dependency visualiser, event flow,
      workflow runs and live metrics; first paint < 500 ms; bundle < 400 KB gzipped.
- [ ] `lattice graph --format=html` produces a self-contained file that opens from `file://` with
      zero network requests; `/__lattice` is absent in production.
- [ ] `lattice graph --format=mermaid` output parses for every example; `overview.md` is
      byte-stable and diffed in CI; AsyncAPI 3.0 output validates.
- [ ] VS Code extension published, activating in < 1 s on the 400-provider fixture, with CodeLens,
      token go-to-definition, doctor diagnostics and quick fixes.
- [ ] `lattice.plugin.json` manifest schema published; capability verification rejects undeclared
      providers, routes and CLI commands; the registry index generates deterministically.
- [ ] No new top-level CLI command was added — the surface is still the one in CANON §13, extended
      only by flags.
- [ ] `@latticejs/devtools` still imports only `@latticejs/core`; the dependency lint is green.
- [ ] Coverage: `devtools` ≥ 80 % lines; every artifact schema change carries a Changeset.
- [ ] `docs/guides/graph.md`, `docs/guides/doctor.md` (one section per rule) and
      `docs/guides/plugins.md` are published on the docs site.

---

**Related:** [CANON](../CANON.md) · [Phase 2](./04-phase-2.md) · [Phase 3](./05-phase-3.md) ·
[Core spec](../packages/core.md) · [Devtools spec](../packages/devtools.md) ·
[CLI spec](../packages/cli.md) · [Graph guide](../guides/graph.md) ·
[Doctor guide](../guides/doctor.md) · [Plugins guide](../guides/plugins.md) ·
[ADR index](../adr/README.md)
