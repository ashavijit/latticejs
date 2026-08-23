# @latticejs/devtools

> **NOT YET IMPLEMENTED.** This spec predates implementation. Doctor rules currently
> live in core's graph validator and the CLI; this package starts when the rule
> catalogue outgrows them. See [`../plan/STATUS.md`](../plan/STATUS.md).

Everything that reads the Application Graph and tells you the truth about your app: analysis rules, renderers, route and module explorers, health, metrics, OpenTelemetry wiring and the architecture analyzer.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 1. Scope and the hard constraint

```text
@latticejs/devtools
├── Application Graph     loadGraph, diff, query
├── Dependency Analyzer   cycles, unused, scope widening, visibility leaks
├── Route Explorer        route table, conflicts, coverage
├── Module Explorer       module tree, coupling, cohesion
├── Health                registry, checkers, probe payloads
├── Metrics               catalogue + recorder implementation
├── OpenTelemetry         SDK wiring, span nesting, exporters
├── Debugging             resolution traces, graph diff, request timeline
└── Architecture Analyzer layering and boundary rules
```

**The constraint (CANON §2):** `devtools → core` only. It must not import `@latticejs/http`, `@latticejs/data` or `@latticejs/events`. CI fails the build on violation.

This is not a limitation, it is the design. DevTools never inspects live objects; it reads `ApplicationGraph`, which is plain JSON with string ids and no class references. Everything below therefore works three ways with identical results: against a running app, against `dist/graph.json` produced by `lattice build`, and against a graph committed to a PR for review.

### 1.1 How devtools instruments packages it cannot import

`core` owns the seams; devtools supplies the implementations; `http`, `data` and `events` only ever talk to core.

```text
@latticejs/http ──record──►┐
@latticejs/data ──record──►│  core-owned tokens:            ┌─◄──implements── @latticejs/devtools
@latticejs/events ─record──►│  Tracer · MetricsRecorder ·   │
                            │  HealthProbe · GraphSink      │
                            └───────────────────────────────┘
```

| Token | Declared in | Consumed by | Implemented by |
| --- | --- | --- | --- |
| `Tracer` | core | http, data, events | devtools (OTel) — no-op by default |
| `MetricsRecorder` | core | http, data, events | devtools (OTel) — no-op by default |
| `HealthProbe` | core | http (auto-mounts routes if resolvable) | devtools |
| `GraphSink` | core | http, data, events (register nodes) | core itself |

No package imports devtools, and devtools imports no package. The arrows all point at core.

---

## 2. Programmatic API

```ts
import {
  loadGraph, analyze, rules, defineRule,
  renderTree, renderMermaid, renderJson, renderDot,
} from "@latticejs/devtools"
```

### 2.1 loadGraph

```ts
type GraphSource =
  | { file: string }                 // dist/graph.json or any serialized graph
  | { app: ApplicationHandle }       // a live Application; reads its frozen graph
  | { project: string }              // project root; runs discovery without listening
  | { graph: ApplicationGraph }      // already in memory

function loadGraph(source: GraphSource): Promise<LoadedGraph>

interface LoadedGraph {
  readonly graph: ApplicationGraph
  readonly meta: { latticeVersion: string; builtAt: string; nodeCount: number; edgeCount: number }

  module(id: string): ModuleNode | null
  provider(id: string): ProviderNode | null
  route(id: string): RouteNode | null
  event(id: string): EventNode | null

  dependents(id: string): string[]        // who points at me
  dependencies(id: string): string[]      // who I point at
  path(from: string, to: string): string[] | null
  cycles(): string[][]                    // Tarjan SCCs of size > 1, plus self-loops
  subgraph(filter: NodeFilter): ApplicationGraph
  diff(other: LoadedGraph): GraphDiff
}
```

```ts
const loaded = await loadGraph({ file: "dist/graph.json" })
console.log(loaded.path("provider:users/UserService", "provider:billing/PaymentGateway"))
// [ "provider:users/UserService", "provider:billing/BillingService", "provider:billing/PaymentGateway" ]
```

`{ project }` boots the application in **analysis mode**: modules are constructed, the graph is built and validated, then the process stops before `onStart`. No ports are bound, no database connects, no relay starts. That is what makes `lattice doctor` safe to run in CI.

### 2.2 analyze

```ts
function analyze(loaded: LoadedGraph, options?: AnalyzeOptions): Promise<AnalysisReport>

interface AnalyzeOptions {
  rules?: Rule[]                                  // default: rules.defaults()
  severity?: Record<string, Severity | "off">     // per-rule override
  ignore?: string[]                               // node id globs, e.g. "provider:legacy/*"
  failOn?: Severity                               // default "error"
}

type Severity = "error" | "warning" | "info"

interface Finding {
  rule: string                 // "di/circular-dependency"
  severity: Severity
  message: string              // one line, present tense, states the fact
  fix: string                  // one line, imperative, states the action — mandatory
  nodes: string[]              // implicated node ids, in causal order
  file?: string
  line?: number
  data?: Record<string, unknown>
}

interface AnalysisReport {
  findings: Finding[]          // sorted: severity desc, then rule, then first node id
  counts: Record<Severity, number>
  durationMs: number
  ok: boolean                  // no finding at or above failOn
}
```

Every `Finding` carries a non-empty `fix`. A rule that cannot say what to do about its finding does not ship (CANON §13: every warning must say what to do about it). This is asserted by a meta-test over the rules registry.

### 2.3 Rules registry

```ts
const rules: {
  defaults(): Rule[]           // everything not tagged "opt-in"
  all(): Rule[]
  get(name: string): Rule | undefined
  byTag(tag: RuleTag): Rule[]  // "di" | "http" | "events" | "arch" | "perf" | "config"
  register(rule: Rule): void   // throws LATTICE_DUPLICATE_RULE on name collision
}
```

Built-in rules shipped at 1.0:

| Rule | Severity | Fires when |
| --- | --- | --- |
| `di/circular-dependency` | error | Providers form a cycle |
| `di/scope-widening` | error | A Singleton depends on a Request- or Tenant-scoped provider |
| `di/visibility-violation` | error | A module resolves a provider its owner does not export |
| `di/missing-provider` | error | A token is injected and never provided |
| `di/unused-provider` | warning | A provider is registered, never injected, never exported |
| `di/over-exported-module` | warning | A module exports more than 5 providers, or exports one nothing imports |
| `http/route-conflict` | error | Two routes match the same method and path shape |
| `http/undocumented-route` | warning | A route has no response DTO, so OpenAPI cannot describe it |
| `http/missing-validation` | warning | A route with a body has no request DTO |
| `events/no-consumer` | warning | An event is published and no handler listens |
| `events/undeclared-producer` | warning | An inferred `emits` edge has no declaration on the provider |
| `events/ordering-unsupported` | error | A handler declares ordering the bound transport cannot honour |
| `events/cycle` | warning | Events form a causal loop |
| `arch/layer-violation` | error | An edge crosses a layer boundary the wrong way |
| `arch/module-coupling` | warning | A module's efferent coupling exceeds the configured budget |
| `config/unvalidated-env` | warning | `process.env` is read outside a config schema |
| `perf/eager-heavy-provider` | info | A Singleton with an async factory blocks bootstrap for more than 50 ms |

Names are stable public API in the same way error codes are (CANON §18): once shipped, a rule name never changes.

### 2.4 Authoring a custom rule

Rules are pure functions over the graph. No I/O, no globals, deterministic ordering.

```ts
// tools/rules/no-controller-to-repository.ts
import { defineRule } from "@latticejs/devtools"

/**
 * Controllers must go through a service. A controller that injects a repository
 * directly is business logic that escaped into the transport layer.
 */
export const NoControllerToRepository = defineRule({
  name: "arch/no-controller-to-repository",
  tags: ["arch"],
  severity: "error",
  description: "Controllers must not depend on repositories directly.",

  check(graph, ctx) {
    for (const edge of graph.dependencies) {
      if (edge.kind !== "injects") continue

      const from = ctx.provider(edge.from)
      const to = ctx.provider(edge.to)
      if (!from || !to) continue
      if (from.role !== "controller") continue
      if (!to.name.endsWith("Repository")) continue

      ctx.report({
        message: `${from.name} injects ${to.name} directly.`,
        fix: `Introduce a service in module "${from.module}" and inject ${to.name} there instead.`,
        nodes: [from.id, to.id],
        file: from.file,
        line: from.line,
      })
    }
  },
})
```

Register it in the project config:

```ts
// lattice.config.ts
import { defineConfig } from "@latticejs/data/config"
import { NoControllerToRepository } from "./tools/rules/no-controller-to-repository.js"

export default defineConfig({
  devtools: {
    rules: [NoControllerToRepository],
    severity: { "di/unused-provider": "error", "perf/eager-heavy-provider": "off" },
    ignore: ["provider:legacy/*"],
  },
})
```

`lattice doctor` picks it up automatically. Unit-test a rule against a fixture graph — no application required:

```ts
import { runRule } from "@latticejs/devtools/testing"
import fixture from "./fixtures/controller-to-repo.graph.json"

const findings = await runRule(NoControllerToRepository, fixture)
expect(findings).toHaveLength(1)
expect(findings[0].nodes).toEqual(["provider:users/UserController", "provider:users/UserRepository"])
```

---

## 3. Renderers

Four renderers, one signature shape: `(loaded: LoadedGraph, options?) => string`. They are pure and snapshot-tested.

```ts
renderTree(loaded, { root?: string; depth?: number; color?: boolean }): string
renderMermaid(loaded, { direction?: "TD" | "LR"; group?: "module" | "none"; filter?: NodeFilter }): string
renderJson(loaded, { pretty?: boolean; filter?: NodeFilter }): string
renderDot(loaded, { rankdir?: "TB" | "LR"; cluster?: boolean }): string
```

### 3.1 tree — `lattice graph`

```text
$ lattice graph

AppModule
 ├── UserModule
 │    ├── UserController          route:GET /users, route:POST /users
 │    ├── UserService             singleton
 │    ├── UserRepository          singleton  → DatabaseModule
 │    └── UserEvents              emits event:UserCreated, event:UserDeleted
 ├── BillingModule
 │    ├── BillingController       route:GET /billing/invoices
 │    ├── BillingService          singleton  → UserModule.UserService
 │    └── PaymentGateway          singleton  ⚠ never injected
 └── DatabaseModule
      └── Database                singleton  (exported)

12 modules · 87 providers · 42 routes · 18 events · 149 edges
```

### 3.2 mermaid — `lattice graph --format=mermaid`

```mermaid
graph TD
  subgraph users["UserModule"]
    UserController["UserController"]
    UserService["UserService"]
    UserRepository["UserRepository"]
  end
  subgraph billing["BillingModule"]
    BillingService["BillingService"]
    PaymentGateway["PaymentGateway"]
  end
  UserController --> UserService
  UserService --> UserRepository
  BillingService --> UserService
  BillingService --> PaymentGateway
  users --> billing
```

### 3.3 json — `lattice graph --format=json`

```json
{
  "meta": { "latticeVersion": "1.0.0", "builtAt": "2026-08-22T09:14:02.114Z" },
  "modules": [
    { "id": "module:users", "name": "UserModule", "file": "src/users/user.module.ts",
      "imports": ["module:database"], "exports": ["provider:users/UserService"],
      "providers": ["provider:users/UserService", "provider:users/UserRepository"] }
  ],
  "providers": [
    { "id": "provider:users/UserService", "name": "UserService", "module": "module:users",
      "scope": "singleton", "role": "service", "file": "src/users/user-service.ts", "line": 12,
      "injects": ["provider:users/UserRepository"] }
  ],
  "routes": [
    { "id": "route:GET /users/:id", "method": "GET", "path": "/users/:id",
      "controller": "provider:users/UserController", "handler": "findOne",
      "requestSchema": null, "responseSchema": "schema:UserDTO", "guards": ["AuthGuard"] }
  ],
  "events": [
    { "id": "event:UserCreated", "kind": "event", "name": "UserCreated", "version": 1,
      "module": "module:users", "durable": true, "transport": "kafka",
      "handlers": ["provider:notifications/SendWelcomeEmail"] }
  ],
  "dependencies": [
    { "from": "provider:users/UserService", "to": "provider:users/UserRepository",
      "kind": "injects", "crossesModule": false }
  ]
}
```

This is exactly the file `lattice build` writes to `dist/graph.json`. `renderJson` adds nothing and removes nothing — byte-identical output is a test.

### 3.4 dot — `lattice graph --format=dot`

```dot
digraph lattice {
  rankdir=LR;
  node [shape=box, fontname="Inter"];
  subgraph cluster_users {
    label="UserModule"; style=rounded; color="#8899aa";
    "provider:users/UserController" [label="UserController"];
    "provider:users/UserService"    [label="UserService"];
  }
  "provider:users/UserController" -> "provider:users/UserService";
  "provider:billing/BillingService" -> "provider:users/UserService" [style=dashed, label="cross-module"];
}
```

Pipe it: `lattice graph --format=dot | dot -Tsvg > architecture.svg`.

### 3.5 Circular dependency rendering

Cycles get their own renderer because a wall of nodes is useless — what matters is the ring and the two module boundaries it crosses (CANON §5).

```text
$ lattice doctor

❌ di/circular-dependency

  UserService  (src/users/user-service.ts:12)
      ↓ injects
  BillingService  (src/billing/billing-service.ts:20)   ← crosses module:users → module:billing
      ↓ injects
  InvoiceService  (src/billing/invoice-service.ts:8)
      ↓ injects
  UserService  (src/users/user-service.ts:12)           ← crosses module:billing → module:users

  Cycle length 3, crossing 2 module boundaries.

  Fix: break the cycle at the weakest edge — InvoiceService → UserService.
       Extract the shared contract into a token in a module both import, or invert
       the dependency by having UserService listen for event:InvoiceIssued.
```

`renderMermaid(loaded, { filter: cycleFilter })` marks the ring in red so the same cycle can be pasted into a PR.

### 3.6 DevTools summary panel

Printed by `lattice dev` on boot and by `lattice doctor --summary`.

```text
Lattice DevTools
─────────────────────────────

Modules       12
Providers     87
Routes        42
Events        18
Jobs           3

Dependency Graph

UserModule
   ↓
AuthModule
   ↓
DatabaseModule

⚠ Circular dependency detected   UserService → BillingService → UserService
⚠ 3 providers are never used     PaymentGateway, LegacyMailer, TokenCache
⚠ UserModule exposes 5 internal providers

Graph built in 41 ms · run `lattice doctor` for the full report
```

And the full doctor pass, ordered by severity, every line actionable:

```text
$ lattice doctor

✓ Configuration valid                    18 keys, 0 unvalidated env reads
✓ Dependency graph valid                 87 providers, 149 edges
✓ No circular dependencies
✓ Routes valid                           42 routes, 0 conflicts
✓ DTO schemas valid                      31 schemas
⚠ 3 providers are never used             remove them, or export them if they are public API
⚠ UserModule exposes 5 internal providers  export only UserService; the other 4 are used in-module
⚠ event:UserDeleted has no consumer      add a handler or delete the definition
❌ di/scope-widening                      ReportService (singleton) injects RequestContext (request)

3 warnings · 1 error · 122 ms
```

Exit code is `1` when any finding is at or above `failOn`.

---

## 4. Dependency Analyzer

The analyzer is the rules in the `di` tag plus the graph queries behind them.

```ts
interface DependencyAnalysis {
  cycles: { nodes: string[]; crossesModules: string[][] }[]
  unused: string[]
  scopeWidening: { from: string; to: string; fromScope: Scope; toScope: Scope }[]
  visibilityLeaks: { consumer: string; provider: string; owningModule: string }[]
  fanIn: Record<string, number>
  fanOut: Record<string, number>
  depth: Record<string, number>      // longest path from a root
  criticalPath: string[]             // longest async-factory chain — bounds cold start
}

function analyzeDependencies(loaded: LoadedGraph): DependencyAnalysis
```

Cycles use Tarjan's SCC algorithm on `dependencies` filtered to `kind: "injects"` (event edges are analysed separately by `events/cycle`, since they are legal). `criticalPath` is the sequence of async factories that must resolve in order at bootstrap and is the first thing to look at when the < 100 ms cold-start bar (CANON §16) is missed.

---

## 5. Route Explorer

```ts
function explainRoutes(loaded: LoadedGraph, filter?: RouteFilter): RouteTable
```

```text
$ lattice routes

METHOD  PATH                 HANDLER                      GUARDS         REQUEST         RESPONSE
GET     /users               UserController.findAll       —              —               UserDTO[]
POST    /users               UserController.create        AuthGuard      CreateUserDTO   UserDTO
GET     /users/:id           UserController.findOne       AuthGuard      —               UserDTO
PATCH   /users/:id           UserController.update        AuthGuard,     UpdateUserDTO   UserDTO
                                                          OwnerGuard
DELETE  /users/:id           UserController.remove        AdminGuard     —               204
GET     /billing/invoices    BillingController.list       AuthGuard      —               InvoiceDTO[]

6 routes · 4 guarded · 2 unvalidated bodies · 0 conflicts
```

`lattice routes --format=json` emits the `RouteNode[]` slice verbatim; `--format=openapi` is not here — OpenAPI generation belongs to `@latticejs/http`, which owns the serializer. DevTools only reports.

Conflict detection normalises parameter names, so `/users/:id` and `/users/:userId` collide and are reported as `http/route-conflict` with both files.

---

## 6. Module Explorer

```ts
function explainModules(loaded: LoadedGraph): ModuleReport

interface ModuleReport {
  tree: ModuleTreeNode
  metrics: Record<string, ModuleMetrics>
}

interface ModuleMetrics {
  providers: number
  exported: number
  afferent: number       // modules that depend on this one (Ca)
  efferent: number       // modules this one depends on (Ce)
  instability: number    // Ce / (Ca + Ce), 0 = stable, 1 = unstable
  cohesion: number       // intra-module edges / total edges touching the module
}
```

```text
$ lattice modules

MODULE           PROVIDERS  EXPORTED  Ca  Ce  INSTABILITY  COHESION
DatabaseModule           4         1   6   0         0.00      1.00
AuthModule               7         2   4   1         0.20      0.83
UserModule              11         1   3   2         0.40      0.79
BillingModule           14         3   1   4         0.80      0.51   ⚠ low cohesion
NotificationsModule      6         0   0   3         1.00      0.66

⚠ BillingModule: cohesion 0.51 — 14 providers with 4 outbound module dependencies.
  Fix: split invoice generation from payment capture into two modules.
```

Instability near 1 with high afferent coupling is the classic "everything imports the unstable thing" smell; the analyzer reports it as `arch/module-coupling` when a budget is configured (§10).

---

## 7. Health

The registry lives in devtools; the HTTP endpoints are mounted by `@latticejs/http` when the core-owned `HealthProbe` token resolves (§1.1). Health works headlessly — a worker with no HTTP server still exposes `probe.check()` for a Kubernetes `exec` probe.

```ts
import { health } from "@latticejs/devtools"

health.register("postgres", db, { kind: "readiness", timeout: "2s", critical: true })
health.register("redis", cache, { kind: "readiness", timeout: "500ms", critical: false })
health.register("kafka", transport, { kind: "readiness", timeout: "2s", critical: true })

health.register("disk", {
  async check() {
    const freePct = await freeSpacePercent("/data")
    if (freePct < 5) return { status: "unhealthy", detail: `${freePct}% free` }
    if (freePct < 15) return { status: "degraded", detail: `${freePct}% free` }
    return { status: "healthy", detail: `${freePct}% free` }
  },
}, { kind: "liveness", timeout: "1s", interval: "30s" })
```

```ts
interface HealthChecker {
  check(signal: AbortSignal): Promise<HealthResult> | HealthResult
}

interface HealthResult {
  status: "healthy" | "degraded" | "unhealthy"
  detail?: string
  data?: Record<string, string | number | boolean>
}

interface HealthOptions {
  kind?: "liveness" | "readiness" | "startup"   // default "readiness"
  timeout?: Duration                            // default "2s"
  interval?: Duration                           // background cadence; default "10s"
  critical?: boolean                            // default true — a non-critical failure degrades, never fails
  cache?: Duration                              // serve cached result for this long; default = interval
}
```

Any object exposing `check()` is a checker, which is why `health.register("postgres", db)` works — `Database` and `EventTransport` implement it. Timeouts are enforced with an `AbortSignal`; a checker that ignores the signal is abandoned and recorded as `unhealthy` with detail `timeout after 2s`. Checks run on their `interval` in the background and endpoints serve the cached snapshot, so a health scrape never causes load — a hammered `/health/ready` cannot take down the database.

Aggregation: `unhealthy` in any **critical** readiness check ⇒ overall `unhealthy` (503). Any `degraded`, or `unhealthy` in a non-critical check ⇒ overall `degraded` (200, so traffic keeps flowing while you get paged).

### 7.1 Payloads

`GET /health` — full detail, HTTP 200 healthy/degraded, 503 unhealthy:

```json
{
  "status": "degraded",
  "version": "1.4.2",
  "uptimeSeconds": 88214,
  "checkedAt": "2026-08-22T09:14:02.114Z",
  "checks": {
    "postgres": { "status": "healthy", "durationMs": 3 },
    "redis":    { "status": "degraded", "durationMs": 512, "detail": "p99 latency 480ms" },
    "kafka":    { "status": "healthy", "durationMs": 11 },
    "outbox":   { "status": "healthy", "durationMs": 2, "data": { "pending": 14 } },
    "disk":     { "status": "healthy", "durationMs": 1, "detail": "42% free" }
  }
}
```

`GET /health/live` — is the process wedged? No dependencies are consulted; only `kind: "liveness"` checks run. A dead database must never restart the pod.

```json
{ "status": "healthy", "uptimeSeconds": 88214 }
```

`GET /health/ready` — should this instance receive traffic? Readiness plus startup checks, names and statuses only, no details, because readiness is scraped every second and is often unauthenticated:

```json
{ "status": "healthy", "checks": { "postgres": "healthy", "redis": "healthy", "kafka": "healthy" } }
```

During boot, `/health/ready` returns 503 with `{ "status": "starting" }` until every `startup` check has passed once. On `SIGTERM` it flips to 503 immediately while `/health/live` stays 200 for the drain window, which is how a rolling deploy loses zero requests.

---

## 8. Metrics catalogue

DevTools implements the core `MetricsRecorder` token; `http`, `data` and `events` record through it. Instrument names are OTel-style dotted names. The Prometheus exporter maps `.` to `_` and appends `_total` to counters and the unit to histograms — `lattice.http.server.duration` becomes `lattice_http_server_duration_seconds`.

**Label discipline:** never put a raw URL, a user id, a tenant id or an event id in a label. Route labels are the *route template* (`/users/:id`), which is available because the router owns a radix tree (CANON §7). Cardinality budget per instrument is 1 000 series; exceeding it drops new series and logs `LATTICE_METRIC_CARDINALITY` once per instrument per hour.

### HTTP

| Instrument | Type | Labels |
| --- | --- | --- |
| `lattice.http.server.duration` | histogram (s) | `http.method`, `http.route`, `http.status_code` |
| `lattice.http.server.requests` | counter | `http.method`, `http.route`, `http.status_code` |
| `lattice.http.server.active` | up-down counter | `http.method`, `http.route` |
| `lattice.http.server.request.size` | histogram (bytes) | `http.method`, `http.route` |
| `lattice.http.server.response.size` | histogram (bytes) | `http.method`, `http.route` |
| `lattice.http.server.errors` | counter | `http.route`, `error.code` |
| `lattice.http.pipeline.stage.duration` | histogram (s) | `stage` (`auth`\|`authz`\|`validation`\|`ratelimit`\|`transaction`\|`handler`\|`serialization`) |

### DI

| Instrument | Type | Labels |
| --- | --- | --- |
| `lattice.di.resolve.duration` | histogram (s) | `token`, `scope` |
| `lattice.di.resolve.count` | counter | `token`, `scope`, `cached` |
| `lattice.di.instances.active` | up-down counter | `scope` |
| `lattice.di.bootstrap.duration` | histogram (s) | `phase` (`discovery`\|`graph`\|`validation`\|`instantiation`\|`start`) |

Only `Transient` and `Request` resolutions are recorded per call; Singleton resolution after the first is a map read and is not instrumented, because measuring it would cost more than it does.

### Events

| Instrument | Type | Labels |
| --- | --- | --- |
| `lattice.events.published` | counter | `event.name`, `transport`, `durable` |
| `lattice.events.handled` | counter | `event.name`, `handler`, `outcome` (`ok`\|`retry`\|`dead_letter`) |
| `lattice.events.handler.duration` | histogram (s) | `event.name`, `handler` |
| `lattice.events.handler.inflight` | up-down counter | `handler` |
| `lattice.events.retries` | counter | `event.name`, `handler`, `attempt` |
| `lattice.events.dead_letters` | up-down counter | `event.name`, `handler` |
| `lattice.events.outbox.pending` | gauge | `topic` |
| `lattice.events.outbox.relay.duration` | histogram (s) | `topic`, `outcome` |
| `lattice.events.outbox.lag` | histogram (s) | `topic` — commit → publish |
| `lattice.queue.depth` | gauge | `queue` |
| `lattice.queue.job.duration` | histogram (s) | `queue`, `outcome` |
| `lattice.scheduler.runs` | counter | `job`, `outcome` (`ok`\|`skipped`\|`failed`) |
| `lattice.scheduler.leader` | gauge | — (1 on the leader, 0 elsewhere) |

### Workflows (phase 3)

| Instrument | Type | Labels |
| --- | --- | --- |
| `lattice.workflow.started` | counter | `workflow` |
| `lattice.workflow.duration` | histogram (s) | `workflow`, `outcome` (`completed`\|`failed`\|`compensated`) |
| `lattice.workflow.step.duration` | histogram (s) | `workflow`, `step`, `outcome` |
| `lattice.workflow.step.retries` | counter | `workflow`, `step` |
| `lattice.workflow.compensations` | counter | `workflow`, `step` |
| `lattice.workflow.active` | up-down counter | `workflow` |

Also emitted: `lattice.db.query.duration` (`operation`, `table`, `outcome`) and `lattice.cache.operations` (`operation`, `result` = `hit`\|`miss`), recorded by `@latticejs/data` through the same token.

Custom metrics use the same recorder from context, so they inherit resource attributes and exemplars:

```ts
ctx.metrics.counter("app.signups", { plan: user.plan }).add(1)
ctx.metrics.histogram("app.invoice.total_cents").record(invoice.totalCents, { currency: "INR" })
```

---

## 9. OpenTelemetry

```ts
await app.enableObservability({
  serviceName: "payments",
  serviceVersion: process.env.GIT_SHA,
  environment: "production",
  traces: { sampler: { type: "parentbased_traceidratio", ratio: 0.1 }, exporter: "otlp" },
  metrics: { exporter: "prometheus", port: 9464 },
  logs: { correlate: true },
})
```

`enableObservability` is implemented in devtools and installs the `Tracer` and `MetricsRecorder` implementations against the core tokens. Exporters are adapters (`@latticejs/adapter-otlp`, `@latticejs/adapter-prometheus`); devtools itself depends on `@opentelemetry/api` only, which is an interface package with no SDK weight.

Auto-instrumentation covers HTTP server, HTTP client, DB, cache, events, queues, scheduler jobs and workflow steps — every one of them because the graph already knows the boundaries. There is nothing to configure per route or per handler.

### 9.1 Span nesting

```text
SERVER  POST /users                                     [trace 4bf92f...]
  ├─ INTERNAL  lattice.pipeline auth                    2ms
  ├─ INTERNAL  lattice.pipeline validation              1ms    schema=CreateUserDTO
  ├─ INTERNAL  lattice.di.resolve UserService           0.1ms  scope=request
  ├─ INTERNAL  lattice.transaction                      24ms
  │    ├─ CLIENT  db.insert users                        6ms   db.system=postgresql
  │    └─ CLIENT  db.insert lattice_outbox               2ms   outbox=true
  ├─ INTERNAL  lattice.pipeline serialization            1ms
  └─ (commit)
                                                        ← trace continues via traceparent
PRODUCER  UserCreated publish                            [same trace, new span]
  └─ links: span of the SERVER above
CONSUMER  UserCreated SendWelcomeEmail                   [same trace, linked]
  ├─ INTERNAL  lattice.idempotency check                 1ms   hit=false
  └─ CLIENT    smtp.send                                180ms
```

Rules that make this hold:

- Every span is prefixed `lattice.` unless a semantic convention already names it (`db.*`, `http.*`, `messaging.*`).
- The producer span is a child of whatever created the event. The consumer span is a **new root linked** to the producer span, not a child — a consumer that retries for 20 minutes must not keep an HTTP trace open for 20 minutes. Cross-process causality survives via `traceparent` on the envelope plus the span link.
- The relay adds `PRODUCER lattice.outbox.relay` between commit and transport publish, carrying the original `traceparent`, so a slow relay is visible as latency in the original trace's waterfall.
- Retry attempts are sibling spans with `messaging.attempt` set, never nested; the DLQ write sets `otel.status_code = ERROR` on the final one.
- `requestId`, `traceId` and `spanId` are injected into every log line by the core logger without the user threading them (CANON §12). With `logs.correlate`, OTel log records carry the same ids.

Sampling: `parentbased_traceidratio` by default so a sampled request stays sampled through its events. Errors are always sampled regardless of ratio via a tail rule in the OTLP exporter config.

---

## 10. Architecture Analyzer

Layers and boundaries are declared once and enforced by `lattice doctor` in CI.

```ts
// lattice.arch.ts
import { defineArchitecture } from "@latticejs/devtools"

export default defineArchitecture({
  layers: [
    { name: "transport", match: ["provider:*/\\*Controller", "route:*"] },
    { name: "application", match: ["provider:*/\\*Service", "provider:*/\\*Handler"] },
    { name: "domain", match: ["provider:*/\\*Policy", "provider:*/\\*Entity"] },
    { name: "infrastructure", match: ["provider:*/\\*Repository", "provider:*/\\*Gateway", "provider:*/\\*Client"] },
  ],

  // A layer may depend downward only.
  allow: [
    ["transport", "application"],
    ["application", "domain"],
    ["application", "infrastructure"],
    ["infrastructure", "domain"],
  ],

  boundaries: [
    { module: "module:billing", mayImport: ["module:users", "module:database"] },
    { module: "module:users", mayNotImport: ["module:billing"] },
  ],

  budgets: {
    maxEfferentPerModule: 4,
    maxProvidersPerModule: 20,
    minCohesion: 0.6,
    maxCycleLength: 0,
  },
})
```

```text
$ lattice doctor --arch

❌ arch/layer-violation                  2 findings

  UserRepository (infrastructure) → BillingService (application)
    src/users/user-repository.ts:41
    Fix: infrastructure may not call application. Move the call into BillingService,
         or emit event:UserPersisted and let BillingService handle it.

  UserController (transport) → Database (infrastructure)
    src/users/user-controller.ts:18
    Fix: transport may only reach application. Inject UserService instead of Database.

⚠ arch/module-coupling                   1 finding

  BillingModule imports 6 modules, budget is 4
    Fix: merge PricingModule and TaxModule, or invert the DiscountModule dependency
         behind a token BillingModule owns.
```

The analyzer also computes a **stable-dependencies violation** score: an edge from a stable module (low instability) to an unstable one is reported at `info`, because that is the direction in which architectures rot.

---

## 11. Debugging

```ts
import { explainResolution, traceRequest, diffGraphs } from "@latticejs/devtools"
```

`explainResolution` answers "why is this thing being constructed, and by whom":

```text
$ lattice doctor --explain provider:billing/PaymentGateway

provider:billing/PaymentGateway
  scope        singleton
  declared     src/billing/payment-gateway.ts:9
  provided by  module:billing  (not exported)
  injects      HttpClient, BillingConfig
  injected by  provider:billing/BillingService
  resolution   AppModule → BillingModule → BillingService → PaymentGateway
  constructed  eagerly at bootstrap, 34ms (async factory: connects to Stripe)
  ⚠ perf/eager-heavy-provider: 34ms of the 61ms bootstrap is this provider.
    Fix: mark it lazy — { provide: PaymentGateway, useFactory, lazy: true }.
```

`diffGraphs` turns architecture drift into a reviewable diff. Run it in CI against the graph on `main`:

```text
$ lattice graph --diff dist/graph.main.json

+ module:reporting                      ReportingModule
+ provider:reporting/ReportService      singleton
+ route:GET /reports/:id
+ edge  provider:reporting/ReportService → provider:users/UserService  (crosses modules)
- edge  provider:billing/BillingService → provider:users/UserRepository
~ route:POST /users                     requestSchema CreateUserDTO → CreateUserV2DTO  (breaking)

1 new module · 3 new nodes · 1 removed edge · 1 breaking schema change
```

`traceRequest` (dev only) records one request's full timeline — pipeline stages, DI resolutions, queries, emitted events — and prints it inline in `lattice dev`. It is off in production and gated behind `NODE_ENV !== "production"` at the token level, not by a runtime flag.

---

## 12. Acceptance criteria

- [ ] `loadGraph({ file })`, `{ project }` and `{ app }` produce identical `AnalysisReport`s for the same application; asserted in `packages/devtools/test/parity.test.ts`.
- [ ] `analyze()` over a 500-module synthetic graph completes in under **300 ms**.
- [ ] Every built-in rule has a fixture graph that fires it, a fixture that does not, and a non-empty `fix` string; enforced by a meta-test over `rules.all()`.
- [ ] All four renderers are snapshot-tested; `renderJson` output is byte-identical to `dist/graph.json`.
- [ ] The generated Mermaid parses under mermaid 11 and the generated DOT parses under Graphviz 12, both asserted in CI.
- [ ] `import`s in `packages/devtools/src/**` never reference `@latticejs/http`, `@latticejs/data` or `@latticejs/events`; a dependency-cruiser check fails the build otherwise (CANON §2).
- [ ] A health checker that ignores its `AbortSignal` is reported `unhealthy` within `timeout + 50 ms`.
- [ ] `/health/ready` returns 503 within 100 ms of `SIGTERM` while `/health/live` stays 200 for the drain window.
- [ ] Observability disabled adds **0 allocations** on the request path — the no-op recorder and tracer are monomorphic and asserted by a mitata benchmark within noise of the uninstrumented baseline.
- [ ] Every instrument in §8 is emitted by an integration test that asserts name, type and exact label set.
- [ ] Coverage on `packages/devtools` ≥ 80% lines (CANON §16).

---

## 13. See also

- [Core spec](./core.md) — the graph IR, `Tracer`, `MetricsRecorder`, `HealthProbe` tokens
- [HTTP spec](./http.md) — pipeline stages the metrics and spans are named after
- [Events spec](./events.md) — `EventNode`, producer/consumer edges, outbox metrics
- [CLI spec](./cli.md) — `lattice graph`, `lattice routes`, `lattice modules`, `lattice doctor`
- [Observability guide](../guides/observability.md) — end-to-end setup with OTLP and Prometheus
- [CANON](../CANON.md) §2, §3, §12, §13 — the locked decisions this document implements
