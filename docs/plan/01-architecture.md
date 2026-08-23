# LatticeJS Architecture

> **Superseded for status.** This file was generated before implementation; the API it
> describes changed while being built (notably: no parameter decorators exist). For what is
> actually implemented and what is next, read [`STATUS.md`](STATUS.md). CANON still rules on
> decisions; treat the work packages here as historical planning input.

How the framework itself is built: the runtime layers, the bootstrap sequence, the Application Graph IR, the package boundary, the plugin system, and the build-time/runtime split.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

> This document elaborates [CANON](../CANON.md) §§2–7, §13 and §17. Where the two disagree, CANON
> wins and this file is wrong. Sibling documents:
> [Overview](./00-overview.md) ·
> [DI & modules](./02-di-and-modules.md) ·
> [HTTP](./03-http.md) ·
> [Contracts](./04-contracts.md) ·
> [Events & workflows](./05-events-and-workflows.md) ·
> [CLI & devtools](./06-cli-and-devtools.md) ·
> [Repo structure](./07-repo-structure.md) ·
> [Testing & quality](./08-testing-and-quality.md).

---

## 1. The one-sentence architecture

LatticeJS reads your source once, lowers every authoring style into a single JSON-serializable
**Application Graph**, validates that graph, and then instantiates a runtime *from the graph* —
so the router, the container, the OpenAPI document, `lattice doctor` and the devtools UI are all
readers of the same data structure rather than five independent re-implementations of "what the app
contains".

Everything below is a consequence of that sentence.

---

## 2. Layered runtime picture

```text
┌───────────────────────────────────────────────────────────────────────────────┐
│ L6  ENTRY                                                                     │
│                                                                               │
│   lattice dev · lattice build · lattice start        Application.create(Root)  │
│   lattice graph · routes · doctor · modules          app.listen(3000)          │
│         @latticejs/cli                                    @latticejs/core      │
└───────────────────────────────┬───────────────────────────────────────────────┘
                                │ RootModule + AppOptions + Plugin[]
┌───────────────────────────────▼───────────────────────────────────────────────┐
│ L5  APP BUILDER                          packages/core/src/application/        │
│                                                                               │
│   loadRoot() → collectMetadata() → applyPlugins() → buildGraph() → validate()  │
│   Pure and side-effect free. Produces an ApplicationGraph. Touches no socket,  │
│   opens no connection, constructs no user object. Fully unit-testable.         │
└───────────────────────────────┬───────────────────────────────────────────────┘
                                │ frozen ApplicationGraph
┌───────────────────────────────▼───────────────────────────────────────────────┐
│ L4  APPLICATION RUNTIME                  packages/core/src/application/        │
│                                                                               │
│   ApplicationRef: owns the graph, the root container, the lifecycle manager,   │
│   the plugin instances, the shutdown token and the readiness state machine.    │
│   Public surface: create · init · listen · close · resolve · use · graph       │
└───────┬───────────────────────┬───────────────────────────┬───────────────────┘
        │                       │                           │
┌───────▼────────┐    ┌─────────▼─────────┐    ┌────────────▼──────────────┐
│ L3a MODULE     │    │ L3b DI CONTAINER  │    │ L3c LIFECYCLE MANAGER     │
│     REGISTRY   │    │                   │    │                           │
│ module records │◄──►│ 5 scopes, token   │◄──►│ topological ordered hooks │
│ import closure │    │ table, resolution │    │ onModuleInit → ready →    │
│ export/visib.  │    │ stack, cycle trap │    │ shutdown, with timeouts   │
│ dynamic module │    │ child containers  │    │ and signal handling       │
│ dedupe by hash │    │ disposal registry │    │                           │
└───────┬────────┘    └─────────┬─────────┘    └────────────┬──────────────┘
        │                       │                           │
        └───────────────────────┼───────────────────────────┘
                                │  every layer above reads from, and only from:
┌───────────────────────────────▼───────────────────────────────────────────────┐
│ L2  APPLICATION GRAPH  (the IR)          packages/core/src/graph/              │
│                                                                               │
│   ModuleNode[] · ProviderNode[] · RouteNode[] · EventNode[] · DependencyEdge[] │
│   Frozen after validation. JSON-serializable. Stable string ids. No functions. │
│   Consumers: runtime · CLI · devtools · OpenAPI · Mermaid · docs · IDE plugin  │
└───────┬───────────────────────┬───────────────────────────┬───────────────────┘
        │                       │                           │
┌───────▼────────┐    ┌─────────▼─────────┐    ┌────────────▼──────────────┐
│ L1a HTTP       │    │ L1b EVENTS        │    │ L1c WORKFLOW  (phase 3)   │
│ @latticejs/http│    │ @latticejs/events │    │ @latticejs/events         │
│                │    │                   │    │                           │
│ radix router   │    │ EventBus          │    │ step runner, saga         │
│ 9-stage        │    │ outbox relay      │    │ compensation, timers,     │
│ pipeline       │    │ retry · DLQ       │    │ persistence, idempotency  │
│ guards/interc. │    │ scheduler · queue │    │                           │
│ serialization  │    │                   │    │                           │
└───────┬────────┘    └─────────┬─────────┘    └────────────┬──────────────┘
        │                       │                           │
        └───────────────────────┼───────────────────────────┘
                                │  bound through adapter interfaces only
┌───────────────────────────────▼───────────────────────────────────────────────┐
│ L0  INFRASTRUCTURE                       adapters/*                            │
│                                                                               │
│   node:http (default) · fastify · express · bun     postgres · mongodb        │
│   redis · kafka · nats · sqs                        OpenTelemetry exporters    │
│   No user code and no L1–L5 code imports these packages by name. Ever.         │
└───────────────────────────────────────────────────────────────────────────────┘
```

Reading rules for the diagram:

| Rule | Meaning |
| --- | --- |
| Arrows point downward only | L4 may call L3; L3 may not call L4. There is no upward import in the runtime. |
| L2 is the waist | L1 and L3 both talk *through* the graph, never directly to each other. |
| L0 is reached via interfaces | `HttpAdapter`, `DatabaseAdapter`, `CacheAdapter`, `TransportAdapter`, `Exporter`. |
| L5 is pure | If a unit test of the App Builder needs a network stub, the design is wrong. |

---

## 3. Bootstrap sequence

`Application.create(RootModule, options)` runs nine ordered phases. Each phase has a name, an owner
module, a failure mode, and a budget. The budgets sum to the **< 100 ms cold start** bar in
[CANON §16](../CANON.md#16-quality-bars-non-negotiable), measured on `examples/rest-api` on Node 22,
warm page cache.

```text
 ┌──────────────────────────────────────────────────────────────────────────┐
 │ 1. LOAD                    resolve the root module + plugin list         │
 │ 2. COLLECT METADATA        walk imports, read decorators / define*()     │
 │ 3. BUILD GRAPH             lower every record into nodes and edges       │
 │ 4. VALIDATE                cycles · scope widening · visibility · unused │
 │ 5. INSTANTIATE SINGLETONS  topological construction of scope=singleton   │
 │ 6. INIT MODULES            onModuleInit in dependency order              │
 │ 7. CONNECT INFRASTRUCTURE  adapters dial out; health checks registered   │
 │ 8. RUN MIGRATIONS          opt-in, gated, before readiness               │
 │ 9. READY → SERVE           onApplicationReady, bind port, flip /ready    │
 └──────────────────────────────────────────────────────────────────────────┘
```

### 3.1 Phase table

| # | Phase | Does | Fails with | Budget |
| --- | --- | --- | --- | --- |
| 1 | Load | Imports the root module; in `NODE_ENV=production` with `dist/graph.json` present, loads the prebuilt graph and jumps to phase 5 | `LATTICE_ROOT_MODULE_INVALID` | 8 ms |
| 2 | Collect metadata | Breadth-first walk of `imports`, materializing dynamic modules, reading the decorator metadata store and `define*()` records, then running `plugin.setup()` | `LATTICE_MODULE_NOT_REGISTERED` | 12 ms |
| 3 | Build graph | Assigns stable ids, produces `ModuleNode`/`ProviderNode`/`RouteNode`/`EventNode`, derives every `DependencyEdge` | `LATTICE_DUPLICATE_NODE_ID` | 10 ms |
| 4 | Validate | Runs the eight validators of §3.3 and freezes the graph with `Object.freeze` + `structuredClone` guard | `LATTICE_GRAPH_INVALID` (aggregate) | 6 ms |
| 5 | Instantiate singletons | Topological construction; async factories awaited in dependency order, siblings in parallel via `Promise.all` | `LATTICE_PROVIDER_CONSTRUCTION_FAILED` | 20 ms |
| 6 | Init modules | `onModuleInit()` then `onModuleReady()` per module, leaves first | `LATTICE_MODULE_INIT_FAILED` | 15 ms |
| 7 | Connect infrastructure | `adapter.connect()` for every registered adapter, in parallel, each with `connectTimeout` (default 5 s) | `LATTICE_ADAPTER_CONNECT_TIMEOUT` | not counted (I/O) |
| 8 | Run migrations | Only when `migrations.runOnBoot === true`; advisory-locked, idempotent | `LATTICE_MIGRATION_FAILED` | not counted (I/O) |
| 9 | Ready → serve | `onApplicationReady()`, `httpAdapter.listen()`, readiness flips to `ready`, boot summary printed | `LATTICE_LISTEN_FAILED` | 10 ms |

Phases 1–6 are **deterministic and offline**. A CI job asserts that phases 1–6 complete for
`examples/rest-api` with the network namespace disabled — if any of them needs a socket, that is a
bug in the layering.

### 3.2 Phases 1–4 in detail

**Phase 1 — Load.** The root is a class (decorator form) or a `defineModule()` record. Options are
normalized into a frozen `ResolvedAppOptions`. Plugins passed to `Application.create(Root, { plugins })`
or later to `app.use(...)` are collected but not yet run. If `LATTICE_GRAPH_FILE` or
`dist/graph.json` exists **and** `options.prebuiltGraph !== false`, the graph is read, its
`schemaVersion` and `sourceChecksum` are checked, and phases 2–4 are skipped entirely (see §8).

**Phase 2 — Collect metadata.** A breadth-first walk from the root over `imports`. For each module
the collector produces a `ModuleRecord`:

```ts
// packages/core/src/metadata/module-record.ts
export type ModuleRecord = {
  ref: unknown                 // class or define-record identity, used only for dedupe
  name: string                 // "users"
  imports: ModuleRecord[]
  providers: ProviderRecord[]
  controllers: ProviderRecord[]
  exports: TokenLike[]
  global: boolean
  dynamic: boolean
  optionsHash: string | null   // sha256 of stable-stringified dynamic-module options
  source: SourceLocation
}
```

Dynamic modules (`DatabaseModule.forRoot({...})`) are materialized here and deduplicated by
`(ref, optionsHash)`, so importing the same configured module from six places yields one node.
Plugin `setup()` runs at the end of this phase, appending records to a synthetic
`module:plugin/<name>` — a plugin can therefore see modules that were declared before it, and later
plugins can see records added by earlier ones. Order is declaration order; it is stable and part of
the contract.

**Phase 3 — Build graph.** Records are lowered into nodes. Id assignment is pure and total:

| Node | Id format | Example |
| --- | --- | --- |
| Module | `module:<kebab-name>` | `module:users` |
| Provider | `provider:<module>/<token-name>` | `provider:users/UserService` |
| Route | `route:<METHOD> <full-path>` | `route:GET /users/:id` |
| Event | `event:<EventName>` | `event:UserCreated` |
| Edge | `edge:<fromId>-><toId>#<kind>` | `edge:provider:users/UserService->provider:users/UserRepository#injects` |

Collisions are a hard error naming both source locations, because a colliding id would make
`graph.json` lossy.

**Phase 4 — Validate.** Eight validators run over the finished graph. All of them run even after the
first failure; the thrown `LATTICE_GRAPH_INVALID` carries every diagnostic so a first-run user fixes
their app in one pass instead of eight.

| Validator | Rule | Severity |
| --- | --- | --- |
| `cycles` | No cycle in `#injects` edges; error names the full path and the two module boundaries crossed | error |
| `scope-widening` | A `singleton` provider may not depend on `request`/`tenant`; `module` may not depend on `request`/`tenant` | error |
| `visibility` | Every cross-module `#injects` edge must terminate at a provider listed in the target module's `exports`, or in a `global: true` module | error |
| `missing-token` | Every dependency token resolves to exactly one `ProviderNode` in scope | error |
| `duplicate-provider` | Two providers in the same module may not claim the same token unless one is `override: true` | error |
| `route-conflict` | No two `RouteNode`s share `(method, normalized path)`; static segments beat params, ambiguity is an error | error |
| `contract-coverage` | Every route with a body/query/params binding references a schema id present in `schemas` | error |
| `unused` | Providers with no inbound edge and no lifecycle hook; over-broad `exports` | warning |

Warnings never block `lattice dev` or `Application.create`. They are what
[`lattice doctor`](./06-cli-and-devtools.md) prints and what CI can promote to errors with
`--strict`.

### 3.3 Phases 5–9 in detail

**Phase 5 — Instantiate singletons.** Kahn's algorithm over `#injects` edges restricted to
`scope: "singleton"` nodes gives layers; each layer is constructed with `Promise.all`, so N
independent adapters do not serialize. Construction failures are wrapped with the provider id, the
resolution stack and the source file. `useValue` providers are recorded, never constructed.
`lazy: true` providers are skipped and constructed on first `resolve()`.

**Phase 6 — Init modules.** `onModuleInit()` for every module, ordered leaves-first over the import
graph; then a second pass of `onModuleReady()`. Each hook gets `options.hookTimeout` (default 10 s);
a timeout names the module and the hook.

**Phase 7 — Connect infrastructure.** Every provider whose node carries `adapter: true` receives
`connect()`. Each adapter simultaneously registers a health check, so `/health/ready` describes
reality from the first millisecond rather than after the first probe.

**Phase 8 — Run migrations.** Off by default. When enabled, migrations run under a database advisory
lock so that N replicas booting together produce one migration run. Failure aborts boot; the process
exits with code 78 (`EX_CONFIG`) rather than serving a schema-mismatched app.

**Phase 9 — Ready → serve.** `onApplicationReady()` fires, the HTTP adapter binds, readiness flips
from `booting` to `ready`, and the boot summary is written to stdout:

```text
LatticeJS
✓ Application initialized
✓ 2 modules   ✓ 1 provider   ✓ 1 controller   ✓ 1 route
HTTP server running on http://localhost:3000
```

**Shutdown** is the exact inverse: readiness flips to `draining` (so `/health/ready` fails and the
load balancer removes the pod), the HTTP adapter stops accepting connections and drains in-flight
requests up to `shutdownTimeout` (default 15 s), `onModuleDestroy()` runs root-first, adapters
`disconnect()`, and `onApplicationShutdown(signal)` fires last. `SIGTERM` and `SIGINT` are handled;
a second signal during draining exits immediately with code 130.

---

## 4. The Application Graph

The graph is the intermediate representation. It lives in `packages/core/src/graph/` and is the only
thing in the framework that both the runtime and the tooling are allowed to depend on.

### 4.1 Invariants

1. **Built once, frozen before the first request.** Nothing mutates the graph after phase 4. Runtime
   state (instances, counters, open sockets) lives beside the graph, never inside it.
2. **JSON round-trips losslessly.** `JSON.parse(JSON.stringify(graph))` is deep-equal to `graph`.
   No functions, no class references, no `Symbol` values, no `undefined` — absent means absent.
3. **Ids are stable across runs and across authoring styles.** Two programs that differ only in
   decorator-vs-`define*()` produce byte-identical `graph.json`.
4. **Edges are derived, never authored.** Users declare dependencies; the builder derives edges.
5. **Anything not representable in the graph is not a framework feature yet.**

### 4.2 Envelope and shared types

```ts
// packages/core/src/graph/types.ts

export type ApplicationGraph = {
  schemaVersion: 1
  generator: { name: "@latticejs/core"; version: string }
  /** sha256 over the sorted list of contributing source files and their contents. */
  sourceChecksum: string
  createdAt: string            // ISO 8601, UTC
  root: ModuleId
  modules: ModuleNode[]
  providers: ProviderNode[]
  routes: RouteNode[]
  events: EventNode[]
  dependencies: DependencyEdge[]
  diagnostics: Diagnostic[]    // warnings that survived validation
}

export type ModuleId = `module:${string}`
export type ProviderId = `provider:${string}`
export type RouteId = `route:${string}`
export type EventId = `event:${string}`
export type EdgeId = `edge:${string}`
export type NodeId = ModuleId | ProviderId | RouteId | EventId

export type Scope = "singleton" | "module" | "request" | "tenant" | "transient"

/** Whether a node may be referenced from outside its declaring module. */
export type Visibility = "exported" | "internal"

export type AuthoringStyle = "decorator" | "define" | "plugin" | "generated"

export type SourceLocation = {
  /** Repo-relative POSIX path: "packages/../src/users/user-service.ts". */
  file: string
  line: number                 // 1-based
  column: number               // 1-based
  /** Named export the node was authored as; null for anonymous/inline records. */
  exportName: string | null
  style: AuthoringStyle
}

export type TokenDescriptor =
  | { form: "class"; name: string }
  | { form: "symbol"; description: string }
  | { form: "string"; value: string }

export type Diagnostic = {
  code: string                 // "LATTICE_UNUSED_PROVIDER"
  severity: "error" | "warning" | "info"
  message: string
  nodeId: NodeId | null
  source: SourceLocation | null
  /** Imperative sentence: "Remove UserMapper from exports of module:users." */
  fix: string
}
```

### 4.3 `ModuleNode`

```ts
export type LifecycleHookName =
  | "onModuleInit" | "onModuleReady" | "onModuleDestroy"
  | "onApplicationBootstrap" | "onApplicationReady" | "onApplicationShutdown"

export type ModuleNode = {
  kind: "module"
  id: ModuleId
  /** Kebab-case slug used in the id: "users". */
  name: string
  /** Source symbol as written: "UserModule". */
  displayName: string
  /** Import closure, direct edges only, in declaration order. */
  imports: ModuleId[]
  /** Every provider declared here, including controllers and event handlers. */
  providers: ProviderId[]
  controllers: ProviderId[]
  routes: RouteId[]
  /** Events declared (not merely handled) in this module. */
  events: EventId[]
  /** Subset of `providers` reachable from other modules. */
  exports: ProviderId[]
  /** Exported into every module without an explicit import. */
  global: boolean
  /** Produced by forRoot()/forFeature()/register(). */
  dynamic: boolean
  /** sha256 of the dynamic-module options; null for static modules. */
  optionsHash: string | null
  /** Present when contributed by a plugin: "@latticejs/adapter-postgres". */
  pluginId: string | null
  lifecycleHooks: LifecycleHookName[]
  /** Free-form labels for filtering in devtools: ["domain", "billing"]. */
  tags: string[]
  source: SourceLocation
}
```

### 4.4 `ProviderNode`

```ts
export type ProviderRole =
  | "service" | "controller" | "repository" | "factory" | "value"
  | "adapter" | "guard" | "interceptor" | "event-handler" | "workflow-step"

export type ProviderForm = "class" | "factory" | "value" | "existing" | "conditional"

export type ConditionDescriptor = {
  /** How the branch is selected. */
  source: "env" | "config" | "feature-flag"
  /** Env var name, config path, or flag key. */
  key: string
  /** Case used when the key is unset; null makes the provider required. */
  fallback: string | null
}

export type DependencyRef = {
  token: TokenDescriptor
  /** Resolved target; null only when `optional` is true and nothing satisfied it. */
  target: ProviderId | null
  /** Constructor parameter index, or index in the `inject:` array. */
  position: number
  optional: boolean
  /** Injects an array of every provider registered under a multi-token. */
  multi: boolean
  /** Deferred via forwardRef(); excluded from cycle detection at construction time. */
  lazy: boolean
}

export type ProviderNode = {
  kind: "provider"
  id: ProviderId
  token: TokenDescriptor
  /** "UserService" — the token's display name, unique within the module. */
  name: string
  moduleId: ModuleId
  role: ProviderRole
  form: ProviderForm
  scope: Scope
  visibility: Visibility
  /** Positional dependency list; the runtime constructs from exactly this. */
  dependencies: DependencyRef[]
  /** Factory returns a Promise, so construction is awaited during phase 5. */
  async: boolean
  /** Constructed on first resolve rather than during phase 5. */
  lazy: boolean
  /** Implements dispose()/onModuleDestroy(); registered with the disposal registry. */
  disposable: boolean
  /** Has connect()/disconnect(); participates in bootstrap phase 7. */
  adapter: boolean
  /** Set only when form === "conditional". */
  condition: ConditionDescriptor | null
  /** Case key → the provider chosen for that case. Only when form === "conditional". */
  cases: Record<string, ProviderId> | null
  /** Set when form === "existing": the token this one aliases. */
  aliasOf: ProviderId | null
  /** Replaces a provider of the same token from an imported or global module. */
  override: boolean
  pluginId: string | null
  tags: string[]
  source: SourceLocation
}
```

### 4.5 `RouteNode`

```ts
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"

export type ParamSource = "path" | "query" | "body" | "header" | "cookie" | "context" | "container"

export type RouteBinding = {
  /** Handler parameter index this binding fills. */
  position: number
  source: ParamSource
  /** Path/query/header key; null when the whole object is bound. */
  key: string | null
  /** Id into ApplicationGraph-adjacent schemas.json; null for unvalidated bindings. */
  schemaId: string | null
  required: boolean
}

export type PipelineStage =
  | "context" | "auth" | "authz" | "validation"
  | "rateLimit" | "transaction" | "handler" | "serialization" | "response"

export type RouteNode = {
  kind: "route"
  id: RouteId
  method: HttpMethod
  /** Full normalized path including prefixes: "/api/v1/users/:id". */
  path: string
  /** Radix segments; ":" prefix = param, "*" = wildcard. */
  segments: string[]
  moduleId: ModuleId
  /** null for functional routes registered via router.get(...). */
  controllerId: ProviderId | null
  /** Method name, or the function's name for functional routes. */
  handlerName: string
  handlerKind: "method" | "function"
  bindings: RouteBinding[]
  /** statusCode → schema id. "200", "404", "default". */
  responses: Record<string, string>
  guards: ProviderId[]
  interceptors: ProviderId[]
  /** Stages actually enabled for this route, in execution order. */
  pipeline: PipelineStage[]
  /** DI scope the handler executes under. "request" unless tenancy is enabled. */
  scope: Extract<Scope, "request" | "tenant">
  /** "internal" routes are excluded from the OpenAPI document. */
  visibility: Visibility
  /** Events this handler is statically known to publish. */
  emits: EventId[]
  operationId: string          // "users.findById" — stable, used by OpenAPI clients
  summary: string | null
  tags: string[]
  deprecated: boolean
  pluginId: string | null
  source: SourceLocation
}
```

### 4.6 `EventNode`

```ts
export type DeliveryMode = "in-memory" | "outbox" | "queue"

export type EventSubscription = {
  /** The provider holding the handler. */
  handlerId: ProviderId
  /** Method on that provider; "handle" by convention. */
  methodName: string
  /** Max concurrent invocations for this subscription. */
  concurrency: number
  retry: { attempts: number; backoff: "fixed" | "exponential"; baseMs: number; maxMs: number }
  /** Failure destination; null means failures are logged and dropped. */
  deadLetter: string | null
  /** Payload field used for idempotency; null disables dedupe. */
  idempotencyKey: string | null
  source: SourceLocation
}

export type EventNode = {
  kind: "event"
  id: EventId
  /** "UserCreated" — PascalCase, stable, part of the public contract. */
  name: string
  /** Id into schemas.json for the payload DTO. */
  payloadSchemaId: string
  /** Module that declared the event. */
  moduleId: ModuleId
  /** Providers and routes statically known to publish this event. */
  publishers: Array<ProviderId | RouteId>
  subscribers: EventSubscription[]
  delivery: DeliveryMode
  /** Adapter package id for non-in-memory delivery: "@latticejs/adapter-kafka". */
  transport: string | null
  /** "per-key" preserves order within a partition key. */
  ordering: "none" | "per-key"
  /** Payload field used as the partition key when ordering === "per-key". */
  partitionKey: string | null
  visibility: Visibility
  version: number              // bumped on breaking payload changes
  pluginId: string | null
  tags: string[]
  source: SourceLocation
}
```

### 4.7 `DependencyEdge`

```ts
export type EdgeKind =
  | "injects"     // provider → provider, constructor/factory dependency
  | "imports"     // module → module
  | "exports"     // module → provider
  | "declares"    // module → provider | route | event
  | "routes"      // route → provider (the controller backing the route)
  | "handles"     // provider → event (subscription)
  | "publishes"   // provider | route → event
  | "aliases"     // provider → provider (useExisting)
  | "conditional" // provider → provider (one branch of a `cases` map)

export type DependencyEdge = {
  kind: EdgeKind
  id: EdgeId
  from: NodeId
  to: NodeId
  /** Token that produced the edge; null for structural edges (imports/declares). */
  token: TokenDescriptor | null
  optional: boolean
  /** Constructor/inject index for "injects"; null otherwise. */
  position: number | null
  /** Deferred via forwardRef(); excluded from the cycle validator. */
  lazy: boolean
  /** True when `from` and `to` live in different modules. */
  crossesModuleBoundary: boolean
  /** The module whose `exports` legitimized a cross-boundary edge; null if same-module. */
  viaExportOf: ModuleId | null
  /** Scopes at each end — the input to the scope-widening validator. */
  scopeFrom: Scope | null
  scopeTo: Scope | null
  /** Only set for "conditional": which case selects this edge. */
  case: string | null
  source: SourceLocation
}
```

### 4.8 Worked example

The Phase 1 MVP program from [CANON §17](../CANON.md#phase-1-mvp-acceptance) lowers to exactly this
(abridged — `source` omitted):

```json
{
  "schemaVersion": 1,
  "root": "module:app",
  "modules": [
    { "kind": "module", "id": "module:app", "name": "app", "displayName": "AppModule",
      "imports": ["module:users"], "providers": [], "controllers": [], "routes": [],
      "events": [], "exports": [], "global": false, "dynamic": false, "optionsHash": null,
      "pluginId": null, "lifecycleHooks": [], "tags": [] },
    { "kind": "module", "id": "module:users", "name": "users", "displayName": "UserModule",
      "imports": [], "providers": ["provider:users/UserService", "provider:users/UserController"],
      "controllers": ["provider:users/UserController"], "routes": ["route:GET /users"],
      "events": [], "exports": [], "global": false, "dynamic": false, "optionsHash": null,
      "pluginId": null, "lifecycleHooks": [], "tags": [] }
  ],
  "providers": [
    { "kind": "provider", "id": "provider:users/UserService",
      "token": { "form": "class", "name": "UserService" }, "name": "UserService",
      "moduleId": "module:users", "role": "service", "form": "class", "scope": "singleton",
      "visibility": "internal", "dependencies": [], "async": false, "lazy": false,
      "disposable": false, "adapter": false, "condition": null, "cases": null,
      "aliasOf": null, "override": false, "pluginId": null, "tags": [] },
    { "kind": "provider", "id": "provider:users/UserController",
      "token": { "form": "class", "name": "UserController" }, "name": "UserController",
      "moduleId": "module:users", "role": "controller", "form": "class", "scope": "singleton",
      "visibility": "internal",
      "dependencies": [ { "token": { "form": "class", "name": "UserService" },
                          "target": "provider:users/UserService", "position": 0,
                          "optional": false, "multi": false, "lazy": false } ],
      "async": false, "lazy": false, "disposable": false, "adapter": false,
      "condition": null, "cases": null, "aliasOf": null, "override": false,
      "pluginId": null, "tags": [] }
  ],
  "routes": [
    { "kind": "route", "id": "route:GET /users", "method": "GET", "path": "/users",
      "segments": ["users"], "moduleId": "module:users",
      "controllerId": "provider:users/UserController", "handlerName": "findAll",
      "handlerKind": "method", "bindings": [], "responses": { "200": "schema:users/UserList" },
      "guards": [], "interceptors": [],
      "pipeline": ["context", "validation", "handler", "serialization", "response"],
      "scope": "request", "visibility": "exported", "emits": [],
      "operationId": "users.findAll", "summary": null, "tags": ["users"],
      "deprecated": false, "pluginId": null }
  ],
  "events": [],
  "dependencies": [
    { "kind": "imports", "id": "edge:module:app->module:users#imports",
      "from": "module:app", "to": "module:users", "token": null, "optional": false,
      "position": null, "lazy": false, "crossesModuleBoundary": true, "viaExportOf": null,
      "scopeFrom": null, "scopeTo": null, "case": null },
    { "kind": "injects",
      "id": "edge:provider:users/UserController->provider:users/UserService#injects",
      "from": "provider:users/UserController", "to": "provider:users/UserService",
      "token": { "form": "class", "name": "UserService" }, "optional": false, "position": 0,
      "lazy": false, "crossesModuleBoundary": false, "viaExportOf": null,
      "scopeFrom": "singleton", "scopeTo": "singleton", "case": null }
  ],
  "diagnostics": []
}
```

---

## 5. How the two authoring styles lower to identical nodes

[CANON §4](../CANON.md#4-authoring-model--dual-api-neither-is-second-class) requires that both styles
support every capability and produce identical graph nodes. That is achieved by making the decorator
path a thin front end over the `define*()` path — decorators do not have their own lowering code.

```text
  @Injectable()                      defineService({ ... })
  @Controller("/users")              defineController({ ... })
  @Module({ ... })                   defineModule({ ... })
         │                                    │
         │  decorator body calls              │  returns the record directly
         ▼                                    ▼
   ┌───────────────────────────────────────────────────┐
   │  ProviderRecord | ControllerRecord | ModuleRecord  │   packages/core/src/metadata/
   └───────────────────────┬───────────────────────────┘
                           ▼
                    lowerRecords(records)                  packages/core/src/graph/lower.ts
                           ▼
              ProviderNode · RouteNode · ModuleNode
```

Concretely, `@Injectable()` is:

```ts
// packages/core/src/di/injectable.ts
export function Injectable(options: InjectableOptions = {}) {
  return function <T extends abstract new (...args: never[]) => unknown>(
    target: T,
    context: ClassDecoratorContext,
  ): T {
    registerProviderRecord({
      ref: target,
      name: options.name ?? String(context.name),
      form: "class",
      scope: options.scope ?? "singleton",
      // Parameter tokens come from @Inject or `static deps`, never from type metadata.
      deps: collectDeclaredDeps(target),
      source: captureSource(),
      style: "decorator",
    })
    return target
  }
}
```

`collectDeclaredDeps` reads, in order: `@Inject(Token)` parameter registrations, then a
`static deps` array, then an empty list. There is no `reflect-metadata`, no
`emitDecoratorMetadata`, and no `design:paramtypes` lookup anywhere in the codebase — a lint rule
forbids importing `reflect-metadata` in any package.

The equivalence test lives at `packages/core/test/graph/authoring-equivalence.test.ts` and is
mechanical:

```ts
import { expect, test } from "vitest"
import { buildGraph } from "@latticejs/core/internal/graph"
import { AppModule as DecoratorApp } from "./fixtures/decorator-app.js"
import { AppModule as DefineApp } from "./fixtures/define-app.js"

test("both authoring styles produce byte-identical graphs", async () => {
  const a = normalize(await buildGraph(DecoratorApp))
  const b = normalize(await buildGraph(DefineApp))
  expect(JSON.stringify(a)).toBe(JSON.stringify(b))
})

/** Drops fields that legitimately differ: file paths, line numbers and authoring style. */
function normalize(graph: ApplicationGraph): unknown {
  return JSON.parse(JSON.stringify(graph, (key, value) =>
    key === "source" || key === "createdAt" || key === "sourceChecksum" ? undefined : value))
}
```

Every fixture pair added to `packages/core/test/fixtures/` is automatically covered. A capability
that cannot be expressed in one of the two styles fails this suite, which is the enforcement
mechanism for "neither is second-class".

Side-by-side, for a conditional, request-scoped, exported provider:

| Capability | Decorator form | Declarative form |
| --- | --- | --- |
| Scope | `@Injectable({ scope: "request" })` | `defineService({ scope: "request", ... })` |
| Explicit token | `constructor(@Inject(Repo) r: Repo)` | `inject: [Repo]` |
| Conditional | `@Injectable({ when: env("PAYMENTS"), cases: { stripe: Stripe, razorpay: Razorpay } })` | `defineService({ when: env("PAYMENTS"), cases: { ... } })` |
| Route | `@Get("/:id")` on a method | `router.get("/:id", validate({ params: UserIdDTO }), handler(fn))` |
| Export | `@Module({ exports: [UserService] })` | `defineModule({ exports: [UserService] })` |

---

## 6. Package boundary and its enforcement

### 6.1 The rules

```text
                        ┌──────────────┐
                        │     core     │  zero runtime deps, zero internal deps
                        └──┬───┬───┬───┘
              ┌────────────┘   │   └────────────┐
              ▼                ▼                ▼
        ┌──────────┐    ┌─────────────┐   ┌──────────┐
        │   data   │    │  devtools   │   │   cli    │
        └──┬────┬──┘    └─────────────┘   └────┬─────┘
           │    │         reads graph only     │ + devtools
     ┌─────┘    └─────┐                        │ (http/data/events loaded
     ▼                ▼                        │  dynamically if installed)
┌──────────┐    ┌──────────┐                   │
│   http   │    │  events  │◄──────────────────┘ dynamic import only
└──────────┘    └──────────┘

adapters/* → exactly one of the six, as a peerDependency
```

| Package | May import | May **not** import |
| --- | --- | --- |
| `core` | nothing internal, no runtime deps at all | everything `@latticejs/*` |
| `data` | `core` | `http`, `events`, `devtools`, `cli` |
| `http` | `core`, `data` | `events`, `devtools`, `cli` |
| `events` | `core`, `data` | `http`, `devtools`, `cli` |
| `devtools` | `core` | `http`, `data`, `events`, `cli` |
| `cli` | `core`, `devtools` | `http`, `data`, `events` statically |
| `latticejs` (meta) | all six, re-export only | any logic of its own |
| `adapters/*` | the one package they adapt (peer) | sibling adapters |

Two rules deserve their reasons stated, because they will feel inconvenient:

- **`devtools` must not import `http`.** Devtools renders routes from `RouteNode`s. If it could
  import `http`, the first PR to add "just one more field" would put router internals into the
  devtools surface and the graph would stop being sufficient. The constraint is what keeps the graph
  honest.
- **`cli` loads `http`/`data`/`events` only via `await import()`.** `lattice graph` must work in a
  project that installed only `core`. Dynamic loading is wrapped in
  `packages/cli/src/internal/optional-package.ts`, which returns `null` on `ERR_MODULE_NOT_FOUND`
  and produces an actionable message otherwise.

### 6.2 Enforcement, three layers

**Layer 1 — `package.json`.** A package can only import what it declares. `pnpm` with
`node-linker=isolated` (the default) makes undeclared imports fail at runtime, not silently resolve
through a hoisted `node_modules`.

**Layer 2 — ESLint.** `eslint.config.js` carries an `import-x/no-restricted-paths` block generated
from a single table, so the rule and the docs cannot drift. See
[Repo structure §6](./07-repo-structure.md#6-eslint-flat-config-and-the-boundary-rule) for the config.

**Layer 3 — CI boundary job.** `scripts/check-boundaries.ts` parses every
`packages/*/src/**/*.ts` import specifier, maps it to a workspace package, and asserts the edge
exists in the table above. It also asserts:

- `@latticejs/core/package.json` has an empty `dependencies` object;
- no file outside `src/internal/` is imported across package boundaries;
- no package imports `reflect-metadata`;
- every `adapters/*` package declares a `peerDependencies` range on exactly one core package;
- every static `import` in `packages/cli/src/` of `http`/`data`/`events` is absent (only
  `await import()` inside `optional-package.ts` is allowed).

The job runs on every PR, takes under 5 s, and prints the offending file, line and edge:

```text
❌ boundary violation
   packages/devtools/src/routes/explorer.ts:12
   devtools → http  (not allowed: devtools may import core only)
   Fix: read RouteNode[] from the graph instead of importing the router.
```

---

## 7. Plugins and extension points

### 7.1 What a plugin is

A plugin is a function that, given options, returns a `Plugin` record. `app.use(...)` registers it;
its `setup()` runs at the end of bootstrap phase 2, so everything it registers lands in the graph
and is validated exactly like user code. There is no privileged path: a plugin that registers a
provider with an unexported cross-module dependency fails validation with the same error a user
would get.

A plugin may register **seven** kinds of thing, and nothing else:

| Kind | API | Lands in graph as |
| --- | --- | --- |
| Providers | `registry.provider(def)` | `ProviderNode` with `pluginId` set |
| Routes | `registry.route(def)` | `RouteNode` with `pluginId` set |
| Events | `registry.event(def)` / `registry.handler(def)` | `EventNode`, `EventSubscription` |
| Health checks | `registry.health(name, check)` | provider with `role: "adapter"` |
| Config | `registry.config(schema)` | schema entry + a `value` provider |
| CLI commands | `registry.command(def)` | not in the graph; discovered by `lattice` |
| Context fields | `registry.decorateContext(key, factory)` | recorded on the plugin's module node |

Anything else — patching prototypes, monkey-patching the router, mutating the graph after freeze —
is not supported and will throw `LATTICE_PLUGIN_ILLEGAL_MUTATION` in development builds.

### 7.2 `definePlugin()`

```ts
// packages/core/src/plugin/define-plugin.ts

export type PluginRegistry = {
  /** Register a provider in the plugin's synthetic module. */
  provider(definition: ProviderDefinition): void
  /** Register an HTTP route. Throws if @latticejs/http is not installed. */
  route(definition: RouteDefinition): void
  /** Declare an event contract. */
  event(definition: EventDefinition): void
  /** Subscribe a provider method to an event. */
  handler(definition: EventHandlerDefinition): void
  /** Register a readiness/liveness check surfaced at /health. */
  health(name: string, check: HealthChecker): void
  /** Validate and expose a config slice; returns the parsed, frozen value. */
  config<T>(schema: ConfigSchema<T>): T
  /** Add a subcommand to the `lattice` binary. */
  command(definition: CliCommandDefinition): void
  /** Attach a lifecycle hook without owning a module class. */
  hook(name: LifecycleHookName, fn: (app: ApplicationRef) => void | Promise<void>): void
  /** Add a typed field to `ctx`, built per request/message. */
  decorateContext<K extends string, V>(key: K, factory: (ctx: Context) => V): void
  /** Structured logger scoped to this plugin. */
  readonly logger: Logger
}

export type PluginSpec<TOptions> = {
  /** Unique, npm-style: "@latticejs/adapter-postgres". */
  name: string
  version: string
  /** Plugin names that must be registered before this one. Bootstrap fails if missing. */
  requires?: readonly string[]
  /** Capability strings this plugin satisfies: ["database", "transaction"]. */
  provides?: readonly string[]
  /** Runs in bootstrap phase 2. Pure registration — no I/O here. */
  setup(registry: PluginRegistry, options: TOptions, app: ApplicationRef): void | Promise<void>
  /** Runs in bootstrap phase 7. This is where sockets are opened. */
  connect?(app: ApplicationRef): Promise<void>
  /** Runs during shutdown, before onApplicationShutdown. */
  disconnect?(app: ApplicationRef): Promise<void>
}

export declare function definePlugin<TOptions = void>(
  spec: PluginSpec<TOptions>,
): (options: TOptions) => Plugin
```

A real adapter, end to end:

```ts
// adapters/postgres/src/plugin.ts
import { definePlugin, token } from "@latticejs/core"
import { defineConfig, env } from "@latticejs/data/config"

export const POSTGRES = token<PostgresClient>("postgres")

const PostgresConfig = defineConfig({
  url: env.string("DATABASE_URL"),
  poolSize: env.number("DB_POOL_SIZE").default(10),
})

export const postgres = definePlugin<{ migrations?: string }>({
  name: "@latticejs/adapter-postgres",
  version: "0.1.0",
  provides: ["database", "transaction"],
  setup(registry, options) {
    const config = registry.config(PostgresConfig)
    registry.provider({
      provide: POSTGRES,
      scope: "singleton",
      inject: [],
      useFactory: () => createPool(config.url, config.poolSize),
    })
    registry.health("postgres", async () => {
      const client = await registry.logger.time("ping", () => pingPool())
      return client.ok ? { status: "healthy" } : { status: "unhealthy", detail: client.error }
    })
    registry.command({
      name: "migrate",
      description: "Apply pending Postgres migrations",
      run: async (ctx) => runMigrations(ctx.resolve(POSTGRES), options.migrations ?? "migrations"),
    })
    registry.decorateContext("transaction", (ctx) => createTransactionHandle(ctx, POSTGRES))
  },
  async connect(app) {
    await app.resolve(POSTGRES).connect()
  },
  async disconnect(app) {
    await app.resolve(POSTGRES).end()
  },
})
```

Used as:

```ts
const app = await Application.create(AppModule)
app.use(postgres({ migrations: "db/migrations" }), redis(), swagger({ path: "/docs" }))
await app.listen(3000)
```

### 7.3 Extension points

Beyond plugins, the framework exposes exactly these seams. Each is an interface in `core` or `http`,
each is implementable from user land, and each is represented in the graph.

| Seam | Interface | Registered by | Runs |
| --- | --- | --- | --- |
| HTTP adapter | `HttpAdapter` | `Application.create({ adapter })` | phase 9 |
| Database adapter | `DatabaseAdapter` | plugin | phase 7 |
| Cache adapter | `CacheAdapter` | plugin | phase 7 |
| Event transport | `TransportAdapter` | plugin | phase 7 |
| Guard | `Guard` | route/controller/module | pipeline stage `authz` |
| Interceptor | `Interceptor` | route/controller/module/global | wraps `handler` |
| Pipeline stage | `PipelineStageFn` | `app.pipeline.insert(before, stage)` | its declared position |
| Error mapper | `ErrorMapper` | `app.onError(mapper)` | any stage's `onError` |
| Serializer | `Serializer` | `app.serializer(contentType, s)` | stage `serialization` |
| Config source | `ConfigSource` | `defineConfig({ sources })` | phase 2 |
| Health check | `HealthChecker` | `health.register(name, fn)` | on probe |
| Doctor rule | `DoctorRule` | `devtools.rule(rule)` | `lattice doctor` |

### 7.4 The request pipeline

Nine stages, fixed order, each with an `onError` branch. This is a pipeline, not a middleware pile:
the stages are named, ordered, individually skippable per route, and visible in `RouteNode.pipeline`.

```text
  inbound request
        │
        ▼
 ┌─────────────────┐   creates ctx: requestId, traceId, spanId, logger, container child
 │ 1 context       │   opens the request-scoped container; AsyncLocalStorage.run()
 └────────┬────────┘
          ▼
 ┌─────────────────┐   resolves ctx.user; may short-circuit 401
 │ 2 auth          │
 └────────┬────────┘
          ▼
 ┌─────────────────┐   runs Guard[]; may short-circuit 403; resolves ctx.tenant
 │ 3 authz         │
 └────────┬────────┘
          ▼
 ┌─────────────────┐   DTO parse of params/query/body/headers; 422 with field paths
 │ 4 validation    │
 └────────┬────────┘
          ▼
 ┌─────────────────┐   token bucket keyed by ctx.user ?? ip; 429 + Retry-After
 │ 5 rateLimit     │
 └────────┬────────┘
          ▼
 ┌─────────────────┐   begins ctx.transaction when the route opts in
 │ 6 transaction   │
 └────────┬────────┘
          ▼
 ┌─────────────────┐   Interceptor[] wrap the handler; controller method or fn invoked
 │ 7 handler       │
 └────────┬────────┘
          ▼
 ┌─────────────────┐   DTO.serialize(); content negotiation; strips unlisted fields
 │ 8 serialization │
 └────────┬────────┘
          ▼
 ┌─────────────────┐   status, headers, body write; commits the transaction; disposes
 │ 9 response      │   the request container; ends the span; emits the access log
 └────────┬────────┘
          ▼
   outbound response

  any stage throws ──► onError chain ──► ErrorMapper[] ──► AppError wire format
                                          rollback tx · dispose container · end span
```

Guarantees:

- The request-scoped container is disposed exactly once, in a `finally`, even on a thrown
  `onError` handler.
- A transaction opened in stage 6 commits in stage 9 and rolls back in `onError`. Events published
  with `{ transaction: tx }` go to the outbox inside that transaction — see
  [Events](./05-events-and-workflows.md).
- Stage skipping is static: a route with no guards has no `authz` entry in `RouteNode.pipeline`, so
  the runtime does not even enter the stage. The zero-middleware route is a straight line of five
  stages, which is where the **< 15% overhead** budget comes from.

---

## 8. Build-time / runtime hybrid

`lattice build` moves phases 2, 3 and 4 from every process start to one CI step.

### 8.1 What `lattice build` emits

```text
dist/
├── graph.json        the full frozen ApplicationGraph (§4.2)
├── routes.json       flattened radix table, pre-sorted, ready to load without re-sorting
├── providers.json    topologically ordered singleton construction plan
├── schemas.json      every DTO reachable from a route or event, keyed by schema id
├── openapi.json      generated from routes.json + schemas.json (when @latticejs/http present)
├── manifest.json     { schemaVersion, sourceChecksum, generator, builtAt, nodeCounts }
└── <compiled JS>     tsup output of the app itself
```

| File | Shape | Consumer |
| --- | --- | --- |
| `graph.json` | `ApplicationGraph` | devtools, `lattice graph/doctor/modules`, docs |
| `routes.json` | `{ version, routes: Array<{ id, method, segments, controllerId, handlerName, pipeline, bindingIds }> }` | router construction at phase 9 |
| `providers.json` | `{ version, layers: ProviderId[][], nodes: Record<ProviderId, ConstructionPlan> }` | phase 5 |
| `schemas.json` | `Record<string, JsonSchema>` | validation, serialization, OpenAPI |
| `manifest.json` | integrity + counts | staleness detection |

`providers.json` is the interesting one: it is the *result* of the topological sort, so production
never runs Kahn's algorithm.

```ts
export type ConstructionPlan = {
  id: ProviderId
  form: ProviderForm
  /** Module-relative specifier of the compiled file holding the implementation. */
  module: string
  /** Named export to construct or call. */
  export: string
  /** Positional dependency ids; already validated, already ordered. */
  deps: ProviderId[]
  scope: Scope
  async: boolean
  lazy: boolean
}
```

### 8.2 What the production runtime skips

With `dist/manifest.json` present and `sourceChecksum` matching, `lattice start` runs:

| Phase | Dev (`lattice dev`) | Production (`lattice start`) |
| --- | --- | --- |
| 1 Load | import root module | read `manifest.json` + `graph.json` |
| 2 Collect metadata | full BFS over imports, decorator evaluation, plugin setup | **skipped** |
| 3 Build graph | full lowering, id assignment, edge derivation | **skipped** |
| 4 Validate | all 8 validators | **skipped** (already ran in CI) |
| 5 Instantiate singletons | topological sort + construct | construct from `providers.json` layers |
| 6 Init modules | same | same |
| 7 Connect infrastructure | same | same |
| 8 Migrations | same | same |
| 9 Ready → serve | build radix tree from `RouteNode[]` | load pre-sorted `routes.json` |

Additionally skipped in production: DTO schema compilation (`schemas.json` holds the compiled JSON
Schema, validators are built lazily on first use per route), OpenAPI generation, source-location
capture, and the file watcher.

**Staleness is a hard error, never a silent fallback.** If `sourceChecksum` in `manifest.json` does
not match the checksum of the loaded source, `lattice start` exits with:

```text
❌ LATTICE_GRAPH_STALE
   dist/manifest.json was built from a different source tree.
   built:   2026-08-21T18:04:11Z  checksum 9f1c…4a2e
   current:                       checksum b73d…0c81
   Fix: run `lattice build` before `lattice start`, or pass --no-prebuilt-graph.
```

Silently rebuilding would make a production start 4× slower than measured in CI, which is precisely
the failure mode this feature exists to prevent.

### 8.3 Measured effect

Target numbers for `examples/rest-api` (12 modules, 87 providers, 42 routes), asserted in
`benchmarks/cold-start.bench.ts`:

| Path | Phases 1–4 | Phase 5–9 | Total |
| --- | --- | --- | --- |
| `lattice dev` (discovery) | 36 ms | 51 ms | 87 ms |
| `lattice start` (prebuilt) | 4 ms | 44 ms | 48 ms |

Both are under the 100 ms bar; the prebuilt path exists so that the bar still holds at 10× the
module count.

---

## 9. Consequences to hold the line on

- **No feature ships without a graph representation.** If a proposal cannot name the node or edge it
  adds, it is not ready. This is the single most load-bearing rule in the project.
- **No runtime state in the graph.** Instance counts, latencies and open connections are separate
  structures keyed by node id. `graph.json` must be reproducible from source alone.
- **No upward imports.** L3 never imports L4. When a lower layer needs something from a higher one,
  the higher one passes it in.
- **No `any` in any type above.** Every field is concrete or `unknown` with a narrowing helper, per
  [CANON §16](../CANON.md#16-quality-bars-non-negotiable).

---

## 10. Implementation checklist

- [ ] `packages/core/src/graph/types.ts` — all node/edge types from §4, exported from `@latticejs/core`
- [ ] `packages/core/src/graph/ids.ts` — id construction + collision detection
- [ ] `packages/core/src/metadata/module-record.ts` — record shapes shared by both authoring styles
- [ ] `packages/core/src/graph/lower.ts` — records → nodes, single lowering path
- [ ] `packages/core/src/graph/validate/` — one file per validator, eight files
- [ ] `packages/core/src/graph/freeze.ts` — deep freeze + JSON round-trip assertion in dev builds
- [ ] `packages/core/src/application/builder.ts` — phases 1–4, pure, no I/O
- [ ] `packages/core/src/application/application-ref.ts` — phases 5–9, lifecycle, shutdown
- [ ] `packages/core/src/plugin/define-plugin.ts` — `definePlugin()` + `PluginRegistry`
- [ ] `packages/http/src/pipeline/` — nine stage files plus `onError` chain
- [ ] `packages/cli/src/commands/build.ts` — emits the six artefacts of §8.1
- [ ] `packages/cli/src/internal/optional-package.ts` — dynamic loading of http/data/events
- [ ] `scripts/check-boundaries.ts` — CI layer 3 of §6.2
- [ ] `packages/core/test/graph/authoring-equivalence.test.ts` — §5 equivalence suite
- [ ] `benchmarks/cold-start.bench.ts` — asserts the §8.3 table
