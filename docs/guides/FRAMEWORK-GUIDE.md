# LatticeJS Framework Guide

How to work *on* LatticeJS: the mental model, the call stacks, the metadata layer, the extension recipes, the debugging tools, and the invariants that must never be broken.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

> This is the contributor-facing companion to [CANON](../CANON.md) and
> [Architecture](../plan/01-architecture.md). CANON decides *what* is true; Architecture describes
> *how it is shaped*; this guide tells you *where to put your hands*. If this file disagrees with
> CANON, CANON wins and this file is a bug.
>
> Related: [Code guide](./CODEGUIDE.md) · [Performance](./PERFORMANCE.md) ·
> [Repo structure](../plan/07-repo-structure.md) · [Core spec](../packages/core.md) ·
> [HTTP spec](../packages/http.md) · [Devtools spec](../packages/devtools.md) ·
> [Testing guide](./testing.md).

---

## 1. The mental model in one picture

Five states. Every line of framework code belongs to exactly one arrow or one box.

```text
  ┌────────────┐   collect    ┌────────────┐   lower    ┌────────────┐
  │  1 SOURCE  │─────────────►│ 2 METADATA │───────────►│  3 GRAPH   │
  │            │              │  RECORDS   │            │  (mutable) │
  │ decorators │              │            │            │            │
  │ define*()  │              │ Provider-  │            │ ModuleNode │
  │ plugins    │              │ Record[]   │            │ Provider-  │
  │ user code  │              │ Module-    │            │ Node …     │
  └────────────┘              │ Record[]   │            └─────┬──────┘
                              └────────────┘                  │ validate
                                                              ▼
  ┌────────────────────────────┐   instantiate    ┌────────────────────────┐
  │        5 RUNTIME           │◄─────────────────│  4 VALIDATED GRAPH     │
  │                            │                  │      (frozen)          │
  │ Container · Router ·       │                  │                        │
  │ Pipeline · EventBus ·      │  reads only ────►│ JSON-serializable      │
  │ LifecycleManager           │                  │ stable ids · no fns    │
  └────────────────────────────┘                  └───────────┬────────────┘
                                                              │ reads only
                                        ┌─────────────────────┼──────────────────┐
                                        ▼                     ▼                  ▼
                                  lattice graph          OpenAPI            devtools UI
                                  lattice doctor         Mermaid/DOT        IDE plugin
```

**The rule that follows from the picture:** state 4 has exactly one writer (the builder) and many
readers. State 5 never writes back. Tooling never reads state 1, 2 or 5. Every bug we will ever have
in this framework is some form of "someone crossed one of those arrows backwards".

### 1.1 Where each state lives

| State | Owner package | Directory | Primary types |
| --- | --- | --- | --- |
| 1 Source | user land + `adapters/*` | anywhere | classes, `defineX()` records, `Plugin` |
| 2 Metadata records | `@latticejs/core` | `packages/core/src/metadata/` | `ModuleRecord`, `ProviderRecord`, `ControllerRecord` |
| 3 Graph (mutable) | `@latticejs/core` | `packages/core/src/graph/lower.ts` | `GraphDraft` |
| 4 Validated graph | `@latticejs/core` | `packages/core/src/graph/` | `ApplicationGraph` and all `*Node` / `*Edge` types |
| 5 Runtime | `core`, `http`, `events` | `application/`, `di/`, `pipeline/`, `router/`, `bus/` | `ApplicationRef`, `Container`, `Dispatch` |
| Consumers | `devtools`, `cli` | `packages/devtools/src/`, `packages/cli/src/commands/` | `AnalysisReport`, renderers |

### 1.2 The file map you will use every day

```text
packages/core/src/
├── application/
│   ├── builder.ts             phases 1–4. Pure. No I/O. The App Builder.
│   ├── application-ref.ts     phases 5–9, lifecycle, shutdown, app.use()
│   └── options.ts             ResolvedAppOptions, defaults, env overrides
├── metadata/
│   ├── symbol.ts              Symbol.metadata polyfill  ← import this before decorated classes
│   ├── registry.ts            metadataKey/get/set/pushMetadata/readClassMetadata
│   ├── module-record.ts       ModuleRecord + collectModuleRecords() (the BFS)
│   └── provider-record.ts     ProviderRecord + the class-ref registry
├── di/
│   ├── token.ts               token(), isToken, tokenName
│   ├── scope.ts               Scope, isScopeCompatible, scopeRank
│   ├── provider.ts            every provider form → NormalizedProvider
│   ├── injectable.ts          @Injectable, readInjectable, readDeclaredDeps
│   ├── define-service.ts      defineService()
│   └── container.ts           resolve/resolveSync, scope caches, disposal
├── graph/
│   ├── types.ts               every node and edge type. The IR contract.
│   ├── ids.ts                 id construction + collision detection
│   ├── lower.ts               records → nodes/edges. The ONLY lowering path.
│   ├── validate/              one file per validator, eight files
│   ├── freeze.ts              deepFreeze + JSON round-trip assertion (dev builds)
│   └── serialize.ts           graphToJSON / graphFromJSON
├── plugin/define-plugin.ts    definePlugin(), PluginRegistry
├── errors/                    AppError, LatticeError, LatticeErrorCode
└── internal/debug.ts          LATTICE_DEBUG namespaces (§10)

packages/http/src/
├── adapter/node-adapter.ts    the built-in Node http adapter
├── router/radix.ts            the radix tree; build once, match many
├── pipeline/
│   ├── stages/*.ts            one file per stage, nine files
│   ├── compile.ts             RouteNode → a single nested closure
│   └── dispatch.ts            the Dispatch function handed to the adapter
└── openapi/                   RouteNode[] + schemas.json → OpenAPI 3.1
```

---

## 2. Walking a request end to end

This is the actual call stack for `GET /users/42` on the default Node adapter, with two guards, a
body-less request and a response DTO. Read it top-down for the request, bottom-up for the response.

```text
 frame  module                                                    what happens
 ─────  ────────────────────────────────────────────────────────  ─────────────────────────────
  0     node:http  (kernel)                                       socket → IncomingMessage
  1     packages/http/src/adapter/node-adapter.ts                  wraps req/res into
        server.on("request", …)                                    LatticeRequest / LatticeResponse
                                                                   NO parsing, NO routing here
  2     packages/http/src/pipeline/dispatch.ts                     dispatch(req, res)
        dispatch()                                                 the single entry point the
                                                                   adapter was handed by mount()
  3     packages/http/src/router/radix.ts                          match(method, path)
        match()                                                    → { routeId, params } | null
                                                                   flat arrays, first-byte switch,
                                                                   no backtracking, no regex unless
                                                                   the route declared a constraint
  4     packages/http/src/pipeline/dispatch.ts                     table[routeId] → CompiledRoute
        (dispatch table lookup)                                    one property read, no build work
  5     packages/http/src/pipeline/compile.ts (built at bootstrap) compiled.run(req, res, params)
        the nested closure                                         the stage array no longer exists
                                                                   at runtime — it was folded
 ── stages, in RouteNode.pipeline order ─────────────────────────────────────────────────────────
  6     packages/http/src/pipeline/stages/context.ts               makes ctx: requestId, traceId,
                                                                   spanId, logger child, and a
                                                                   LAZY request container handle
  6a      packages/core/src/di/container.ts                        createRequestScope(root)
                                                                   allocates nothing until the
                                                                   first request-scoped resolve
  6b      node:async_hooks                                         als.enterWith(ctx) — once
  7     packages/http/src/pipeline/stages/auth.ts                  resolves ctx.user or 401
  8     packages/http/src/pipeline/stages/authz.ts                 Guard[] in declaration order;
                                                                   resolves ctx.tenant; 403
  9     packages/http/src/pipeline/stages/validation.ts            compiled DTO validators
  9a      packages/data/src/dto/compile.ts                         monomorphic parse fns built at
                                                                   bootstrap; 422 with field paths
 10     packages/http/src/pipeline/stages/rate-limit.ts            token bucket; 429 + Retry-After
 11     packages/http/src/pipeline/stages/transaction.ts           opt-in; ctx.transaction opened
 12     packages/http/src/pipeline/stages/handler.ts               Interceptor[] wrap, then invoke
 12a      packages/core/src/di/container.ts                        resolveSync(controllerId)
                                                                   singleton controller: one Map.get
 12b      user code                                                UserController#findById(ctx, id)
 13     packages/http/src/pipeline/stages/serialization.ts         DTO.serialize() — allowlist,
                                                                   content negotiation
 14     packages/http/src/pipeline/stages/response.ts              status, headers, body write;
                                                                   commit tx; dispose request
                                                                   scope; end span; access log
 ── unwind ──────────────────────────────────────────────────────────────────────────────────────
 15     packages/http/src/adapter/node-adapter.ts                  res.end() → socket
```

### 2.1 The error path

Any stage that throws lands in the `onError` chain compiled into the same closure — there is no
second dispatcher:

```text
throw ──► compile.ts catch
            ├─ packages/http/src/errors/map-error.ts   ErrorMapper[] in registration order
            │     AppError        → { code, status, message } as declared
            │     LatticeError    → 500, code logged, never exposed (expose === false)
            │     anything else   → 500 INTERNAL, message replaced, cause logged
            ├─ stages/transaction.ts  rollback()
            ├─ core/src/di/container.ts  disposeRequestScope()   ← in a finally, exactly once
            └─ stages/response.ts     writes the CANON §9 wire format
```

`disposeRequestScope()` runs in a `finally` that wraps stages 6–14 as a whole, not per stage. That is
deliberate: one `try/finally` per request, not nine (see [Performance §5](./PERFORMANCE.md)).

### 2.2 What the request path is *not* allowed to touch

| Forbidden on the request path | Why | Where it belongs |
| --- | --- | --- |
| `graph.routes.find(...)` | O(n) per request, and the graph is a build-time structure | precomputed dispatch table, bootstrap |
| `container.resolve()` for a singleton with `await` | adds a microtask per request | `resolveSync`, singletons are eager |
| Building a DTO validator | schema tree walk | `packages/data/src/dto/compile.ts`, bootstrap |
| `new RegExp(...)` | recompiles per request | route compile, bootstrap |
| `Object.assign(ctx, ...)` / spread on `ctx` | megamorphic shape, kills inline caches | fixed `ctx` shape, `decorateContext` at bootstrap |
| Reading `process.env` | syscall-ish, uncached | `defineConfig`, phase 2 |

---

## 3. Walking a bootstrap end to end

The nine phases are specified in [Architecture §3](../plan/01-architecture.md). Here is the call
stack, which is what you actually need when you are adding to it.

```text
 user code   await Application.create(AppModule, { plugins: [redisCache()] })
    │
    ▼
 packages/core/src/application/application-ref.ts :: Application.create()
    │
    ├─► options.ts :: resolveOptions(raw)                       frozen ResolvedAppOptions
    │
    ├─► builder.ts :: build(root, options)          ┌── PURE. No socket, no user instance. ──┐
    │     │
    │     ├─ PHASE 1  loadRoot()
    │     │    metadata/module-record.ts :: asModuleRecord(root)
    │     │    if dist/manifest.json fresh → graph/serialize.ts :: graphFromJSON()  → skip 2–4
    │     │
    │     ├─ PHASE 2  collectMetadata()
    │     │    metadata/module-record.ts :: collectModuleRecords(root)     BFS over imports
    │     │      ├─ metadata/registry.ts :: readClassMetadata()            decorator form
    │     │      ├─ define-module.ts record read                           declarative form
    │     │      └─ dynamic modules materialized + deduped by (ref, optionsHash)
    │     │    plugin/define-plugin.ts :: runPluginSetup(plugins)          declaration order
    │     │
    │     ├─ PHASE 3  buildGraph()
    │     │    graph/ids.ts :: moduleId/providerId/routeId/eventId/edgeId   collision → hard error
    │     │    graph/lower.ts :: lowerRecords(records)                      records → nodes
    │     │      └─ di/provider.ts :: normalizeProvider()                   every form → one shape
    │     │    graph/lower.ts :: deriveEdges(nodes)                         edges are DERIVED
    │     │
    │     └─ PHASE 4  validate()
    │          graph/validate/index.ts :: runValidators(draft)              all 8, always all 8
    │          graph/freeze.ts :: freezeGraph(draft)                        deepFreeze + JSON probe
    │                                                                       ↳ ApplicationGraph
    │     └─────────────────────────────────────────────────────────────────────────────────┘
    │
    ├─► di/container.ts :: new Container(graph)                  token table built from nodes
    │
    ├─ PHASE 5  instantiateSingletons()
    │    graph/plan.ts :: layers(graph)  (or providers.json in production)
    │    for each layer: await Promise.all(layer.map(construct))
    │      di/provider.ts :: NormalizedProvider.create(deps)
    │
    ├─ PHASE 6  lifecycle/manager.ts :: runInit()                onModuleInit → onModuleReady
    │                                                            leaves first, hookTimeout 10 s
    ├─ PHASE 7  connectAdapters()                                every node with adapter: true
    │    plugin.connect(app) in parallel, connectTimeout 5 s
    │    health.register() already done in setup(), so /ready is honest immediately
    │
    ├─ PHASE 8  migrations (opt-in, advisory-locked)
    │
    └─ PHASE 9  ready()
         lifecycle: onApplicationReady()
         @latticejs/http :: HttpModule.bind(graph)
           router/radix.ts :: buildRouter(graph.routes)          once
           pipeline/compile.ts :: compileRoutes(graph.routes)    once, per route
           pipeline/dispatch.ts :: createDispatch(table)
           adapter.mount(dispatch); adapter.listen({ port })
         readiness: booting → ready
         boot summary printed
```

`app.listen(3000)` is `create()` + phase 9 when `create()` was called without `{ listen: false }`;
`app.init()` stops after phase 8, which is what `createTestApp()` and worker processes use.

**Shutdown is the exact inverse** and lives in `application-ref.ts :: close()`: readiness →
`draining`, `adapter.close({ graceMs })`, `onModuleDestroy()` root-first, `plugin.disconnect()`,
`onApplicationShutdown(signal)`, then `container.dispose()` in reverse construction order.

---

## 4. The metadata collection layer

This is the part of the framework people get wrong, because there is no `reflect-metadata` to hide
behind. Read [ADR 0001](../adr/0001-standard-decorators.md) first; this section is the mechanism.

### 4.1 What TC39 decorators actually give us

Standard decorators receive `(value, context)`. The context carries:

| Field | Available on | What we use it for |
| --- | --- | --- |
| `context.kind` | all | `"class" \| "method" \| "field" \| "getter" \| "setter" \| "accessor"` |
| `context.name` | all | the member name; on a class, the binding name |
| `context.metadata` | all | **the shared bag** — one object per class, inherited from the base class |
| `context.addInitializer(fn)` | all | defer work until the class (or instance) is fully constructed |
| `context.static` | members | static vs prototype member |

There is **no parameter decorator** and **no type information**. That is not a limitation we work
around; it is the design ([CANON §4](../CANON.md#4-authoring-model--dual-api-neither-is-second-class)).
Constructor dependencies come from `@Injectable({ deps })`, `static deps`, or `inject:` — nowhere
else.

`context.metadata` is exposed after class definition as `Class[Symbol.metadata]`. Node 20 does not
have `Symbol.metadata`, so core ships a two-line polyfill in
`packages/core/src/metadata/symbol.ts`. **Any module that defines or reads decorator metadata must
import it before evaluating a decorated class.** That import is the entire compatibility burden and
it keeps core at zero runtime dependencies.

### 4.2 The two storage layers, and why there are two

```text
 layer A: context.metadata          layer B: module-level WeakMap keyed by class ref
 ────────────────────────────       ──────────────────────────────────────────────────
 owner:  the decorated class        owner:  the package that defines the decorator
 shape:  Record<symbol, unknown>    shape:  WeakMap<Constructor, Record>
 lives:  on Class[Symbol.metadata]  lives:  in packages/*/src/**/registry module scope
 used for:                          used for:
   member → class communication       the finished, normalized record the builder reads
   (@Get tells @Controller)           cross-package handoff without a shared global
   inheritance (subclass sees base)   identity-keyed lookup that survives minification
```

Layer A is how a *method* decorator talks to the *class* decorator, because class decorators run
after member decorators. Layer B is how the class decorator talks to the *builder*, because the
builder has a class reference and nothing else.

Both are already implemented: `packages/core/src/metadata/registry.ts` exports
`metadataKey`/`getMetadata`/`setMetadata`/`pushMetadata`/`readClassMetadata`, and each decorator
module owns its own `WeakMap`. Keys are namespaced `latticejs.metadata.<package>.<concept>` via
`Symbol.for`, so two copies of `@latticejs/http` in a pnpm tree still agree.

### 4.3 The real mechanism, end to end

A method decorator writes to layer A:

```ts
// packages/http/src/routes/get.ts
import { metadataKey, pushMetadata } from "@latticejs/core"
import "@latticejs/core/internal/metadata-symbol"

export interface RouteMetadata {
  readonly method: "GET"
  readonly path: string
  readonly handlerName: string
}

export const ROUTES = metadataKey<RouteMetadata>("http.routes")

export function Get(path = "/") {
  return function decorate(
    _value: (...args: never[]) => unknown,
    context: ClassMethodDecoratorContext,
  ): void {
    pushMetadata(context, ROUTES, {
      method: "GET",
      path,
      handlerName: String(context.name),
    })
  }
}
```

The class decorator harvests layer A and writes layer B — **inside `addInitializer`**:

```ts
// packages/http/src/routes/controller.ts
import { getMetadata, readDeclaredDeps, type Constructor } from "@latticejs/core"
import { ROUTES, type RouteMetadata } from "./get.js"

export interface ControllerRecord {
  readonly ref: Constructor
  readonly displayName: string
  readonly basePath: string
  readonly routes: readonly RouteMetadata[]
  readonly deps: readonly unknown[]
}

const controllers = new WeakMap<Constructor, ControllerRecord>()

export function Controller(basePath = "/") {
  return function decorate(value: Constructor, context: ClassDecoratorContext): void {
    // Harvest here: member decorators have already run, so context.metadata is complete.
    const routes = getMetadata(context, ROUTES) ?? []

    // Register there: `static deps = [...]` is initialised AFTER class decorators are applied,
    // so reading it in this function body would see `undefined`. addInitializer runs after
    // static field initialisation, which is the only correct place to read it.
    context.addInitializer(function registerController(this: Constructor): void {
      controllers.set(this, {
        ref: this,
        displayName: String(context.name ?? this.name),
        basePath,
        routes,
        deps: readDeclaredDeps(this),
      })
    })
  }
}

export function readController(ref: Constructor): ControllerRecord | undefined {
  return controllers.get(ref)
}
```

> **The `static deps` ordering rule is the single sharpest edge in this codebase.** Evaluation order
> for a decorated class is: member decorators → class decorators → static field initialisers → class
> `addInitializer` callbacks. Anything that must observe a `static` member therefore belongs in
> `addInitializer`, never in the decorator body. A regression test for this lives at
> `packages/core/test/metadata/static-deps-ordering.test.ts` and must not be deleted.

The builder then reads layer B by class reference during phase 2:

```ts
// packages/core/src/metadata/module-record.ts (sketch)
for (const ref of moduleDefinition.controllers) {
  const record = readController(ref)
  if (record === undefined) {
    throw new LatticeError(
      LatticeErrorCode.MISSING_METADATA,
      `${ref.name} is listed in the controllers of module "${moduleName}" but is not a controller.`,
      {
        location: ref.name,
        fix: "Add @Controller(path) to the class, or register it with defineController({ ... }).",
      },
    )
  }
  records.push(toControllerRecord(record, moduleName))
}
```

### 4.4 Inheritance, and the trap in it

`context.metadata` prototypally inherits from the base class's metadata object. A subclass therefore
*sees* the base's routes — and if you `push` naively you mutate the base's array for every sibling
subclass. `pushMetadata` in `registry.ts` already guards this with
`Object.getOwnPropertyDescriptor`, copying inherited arrays before appending. If you add a new
array-shaped metadata key, use `pushMetadata`. If you add an object-shaped key, copy explicitly.

### 4.5 The declarative path bypasses all of this

`defineController({ ... })` returns a record directly. Both paths converge on the same
`ControllerRecord`, and `lowerRecords()` is the only code that turns a record into a node. Decorators
have **no lowering code of their own** — that is the mechanical guarantee behind dual-API parity.

---

## 5. Recipe: add a new provider form

Worked example: a **lazy import provider**, `{ provide, useImport, export, inject }`, which defers
loading a heavy ESM module until first resolve.

```ts
// target API
{
  provide: PDF_RENDERER,
  useImport: () => import("@acme/pdf"),
  export: "createRenderer",
  inject: [CONFIG],
  scope: Scope.Singleton,
}
```

### 5.1 Checklist

- [ ] **Type** — add the interface and extend the union in `packages/core/src/di/provider.ts`.
- [ ] **Normalizer** — add a branch to `normalizeProvider()` producing a `NormalizedProvider`.
- [ ] **Graph form** — add `"import"` to `ProviderForm` in `packages/core/src/graph/types.ts`, bump
      nothing (the union is additive; `schemaVersion` only changes on a *breaking* shape change).
- [ ] **Lowering** — map the normalized provider to `ProviderNode.form` in `graph/lower.ts`; set
      `async: true`, `lazy: true`.
- [ ] **Validators** — `missing-token` and `scope-widening` already work off `deps`. Add a rule only
      if the form introduces a new failure mode; a lazy import can't be eagerly constructed, so add
      `lazy-import-not-eager` to `graph/validate/`.
- [ ] **Serializer** — nothing to do *if* the node stays JSON-clean. The `useImport` thunk must not
      reach `ProviderNode`; only the specifier string does.
- [ ] **Declarative parity** — the same shape must be expressible in `defineModule({ providers })`.
      It is, because provider objects are shared by both styles. Add a fixture pair.
- [ ] **Devtools** — teach the tree renderer a label (`[import]`) in
      `packages/devtools/src/renderers/tree.ts`.
- [ ] **Docs** — `docs/packages/core.md` §5, this file, and a changeset.
- [ ] **Tests** — normalizer unit test, graph snapshot, parity test, resolution integration test.

### 5.2 The code

```ts
// packages/core/src/di/provider.ts

export interface ImportProvider<T = unknown> {
  provide: InjectionToken<T>
  /** Thunk returning a dynamic import. Never stored in the graph. */
  useImport: () => Promise<Record<string, unknown>>
  /** Named export to call. Must be a factory taking the injected deps. */
  export: string
  inject?: readonly InjectionToken[]
  scope?: Scope
  /** Recorded in the graph so devtools and doctor can name the module. */
  specifier: string
}

export type Provider<T = unknown> =
  | Constructor<T>
  | ServiceDefinition<T>
  | ValueProvider<T>
  | ClassProvider<T>
  | FactoryProvider<T>
  | ExistingProvider<T>
  | ConditionalProvider<T>
  | ImportProvider<T>

export type ProviderKind = "value" | "class" | "factory" | "alias" | "import"
```

```ts
// inside normalizeProvider(), before the final throw
if ("useImport" in provider) {
  const { useImport, export: exportName, specifier } = provider
  return {
    token: provider.provide,
    name,
    kind: "import",
    scope: provider.scope ?? Scope.Singleton,
    deps: provider.inject ?? [],
    create: async (resolved) => {
      const mod = await useImport()
      const factory = mod[exportName]
      if (typeof factory !== "function") {
        throw new LatticeError(
          LatticeErrorCode.INVALID_PROVIDER,
          `Module "${specifier}" has no callable export "${exportName}".`,
          {
            location: name,
            fix: `Check the export name, or use { useFactory } and import it yourself.`,
            details: { specifier, available: Object.keys(mod) },
          },
        )
      }
      return (factory as (...args: unknown[]) => unknown)(...resolved)
    },
    aliasOf: undefined,
    implementation: `${specifier}#${exportName}`,
  }
}
```

### 5.3 Rules for any new form

1. It must reduce to `NormalizedProvider`. If it needs a new field there, you are probably adding a
   feature, not a form — write an ADR.
2. It must be expressible in both authoring styles, or it does not ship
   ([CANON §4](../CANON.md#4-authoring-model--dual-api-neither-is-second-class)).
3. It must be fully described by a `ProviderNode` with no functions. If the graph cannot describe it,
   `lattice doctor` cannot reason about it, and it is not a framework feature yet.
4. Errors must name the token, the module and the fix. `LATTICE_INVALID_PROVIDER` with a bare message
   is a rejected PR.

---

## 6. Recipe: add a new pipeline stage

Worked example: an **idempotency** stage that short-circuits repeated `POST`s carrying the same
`Idempotency-Key`. It sits between `rateLimit` and `transaction`.

The stage order is *fixed and named* — it is not a middleware array users can reorder. Adding a stage
is therefore a framework change, and it touches core because `PipelineStage` is a graph type.

### 6.1 Checklist

- [ ] `packages/core/src/graph/types.ts` — add `"idempotency"` to the `PipelineStage` union.
- [ ] `packages/http/src/pipeline/order.ts` — insert it in `STAGE_ORDER` (the canonical array).
- [ ] `packages/http/src/pipeline/stages/idempotency.ts` — the stage itself.
- [ ] `packages/http/src/pipeline/compile.ts` — nothing, if the stage follows the standard signature.
- [ ] `graph/lower.ts` — include the stage in `RouteNode.pipeline` **only when the route opts in**.
      A stage that is always present costs every route.
- [ ] `graph/validate/` — a rule if the stage has prerequisites (this one needs a cache provider).
- [ ] `packages/devtools/src/renderers/routes.ts` — show it in `lattice routes --verbose`.
- [ ] `docs/packages/http.md` §5 and `docs/guides/http-pipeline.md`.
- [ ] Benchmark: prove the zero-opt-in case costs **0 ns** (see [Performance §5](./PERFORMANCE.md)).

### 6.2 The stage contract

```ts
// packages/http/src/pipeline/stage.ts
export type StageNext = () => Promise<void>

export interface PipelineStageFn {
  /** Must match a member of the PipelineStage union in @latticejs/core. */
  readonly name: PipelineStage
  /** Bootstrap-time: decide whether this route needs the stage at all. */
  appliesTo(route: RouteNode): boolean
  /** Bootstrap-time: build the per-route closure. Do all setup here. */
  compile(route: RouteNode, container: Container): (ctx: Context, next: StageNext) => Promise<void>
}
```

`compile()` runs once per route at bootstrap. Everything expensive — resolving providers, reading
config, building keys — happens there. The returned closure is the only thing on the hot path.

```ts
// packages/http/src/pipeline/stages/idempotency.ts
import { Scope, type Container, type Context } from "@latticejs/core"
import { CACHE, type CacheManager } from "@latticejs/data/cache"
import type { RouteNode } from "@latticejs/core"
import type { PipelineStageFn, StageNext } from "../stage.js"

export const idempotencyStage: PipelineStageFn = {
  name: "idempotency",

  appliesTo: (route) => route.tags.includes("idempotent") && route.method !== "GET",

  compile(route: RouteNode, container: Container) {
    // Bootstrap-time work: one resolve, one key prefix, one TTL read.
    const cache = container.resolveSync<CacheManager>(CACHE)
    const prefix = `idem:${route.operationId}:`
    const ttlMs = 24 * 60 * 60 * 1000

    return async function idempotency(ctx: Context, next: StageNext): Promise<void> {
      const key = ctx.request.header("idempotency-key")
      if (key === undefined) return next()

      const cached = await cache.get<{ status: number; body: string }>(prefix + key)
      if (cached !== undefined) {
        ctx.response.status(cached.status).header("idempotent-replay", "true")
        await ctx.response.send(cached.body)
        return
      }

      await next()
      await cache.set(prefix + key, ctx.response.capture(), { ttlMs })
    }
  },
}
```

### 6.3 Rules for any new stage

1. **Order is fixed.** A stage has one position in `STAGE_ORDER`. If your feature needs to run in two
   places, it is two stages or it is an interceptor.
2. **Opt-in by default.** `appliesTo()` must return `false` for the MVP route, so the five-stage
   straight line stays five stages. The `< 15%` overhead budget is spent already.
3. **No allocation without work.** A stage that returns `next()` immediately must allocate nothing.
4. **It appears in `RouteNode.pipeline`.** If the stage runs but is invisible in the graph,
   `lattice routes` lies, and we have broken the one thing that makes this framework worth using.
5. **Errors go through the `onError` chain**, never a bespoke catch.

---

## 7. Recipe: add a new graph node type

This is the highest-ceremony change in the repo, because the graph is the contract every consumer
reads. Worked example: `WorkflowNode` (phase 3, designed now per
[CANON §11](../CANON.md#11-workflows-phase-3-designed-for-now)).

### 7.1 The full checklist — all nine items, no exceptions

| # | Item | File | Done when |
| --- | --- | --- | --- |
| 1 | **Node type** | `packages/core/src/graph/types.ts` | Type added; `ApplicationGraph` gains `workflows: WorkflowNode[]`; every field concrete or `unknown` |
| 2 | **Id scheme** | `packages/core/src/graph/ids.ts` | `workflowId(name)` → `workflow:UserSignup`; collisions throw naming both sources |
| 3 | **Record + collector** | `packages/core/src/metadata/workflow-record.ts` | Both `@Workflow` and `defineWorkflow()` produce the same record |
| 4 | **Builder** | `packages/core/src/graph/lower.ts` | Records → nodes; new edge kinds (`"step"`, `"compensates"`) derived, never authored |
| 5 | **Validator rules** | `packages/core/src/graph/validate/workflow-*.ts` | At minimum: step provider exists, compensation is reachable, no step cycle, timeout ≤ workflow timeout |
| 6 | **Serializer** | `packages/core/src/graph/serialize.ts` | `graphToJSON`/`graphFromJSON` round-trip; the round-trip test in `freeze.ts` still passes |
| 7 | **Devtools renderer** | `packages/devtools/src/renderers/{tree,mermaid,json,dot}.ts` | All four renderers handle the node; snapshots updated; Mermaid still parses under mermaid 11 |
| 8 | **CLI surface** | `packages/cli/src/commands/graph.ts` (+ `doctor.ts`) | Node counted in the summary; at least one doctor rule |
| 9 | **Docs + changeset** | `docs/plan/01-architecture.md` §4, `docs/packages/core.md` §12, this file, `.changeset/*.md` | Public API change ⇒ changeset in the same PR ([CANON §16](../CANON.md#16-quality-bars-non-negotiable)) |

Plus two tests that are not optional:

- `packages/core/test/graph/authoring-equivalence.test.ts` gains a decorator/`define*()` fixture pair
  producing byte-identical JSON.
- `packages/core/test/graph/serialization.test.ts` asserts
  `JSON.parse(JSON.stringify(graph))` deep-equals `graph` with the new node present.

### 7.2 The type, done right

```ts
// packages/core/src/graph/types.ts

export type WorkflowId = `workflow:${string}`

export type WorkflowStep = {
  /** Unique within the workflow: "payment". */
  name: string
  /** Provider holding the step implementation. */
  providerId: ProviderId
  methodName: string
  /** Retry policy; attempts === 1 means no retry. */
  retry: { attempts: number; backoff: "fixed" | "exponential"; baseMs: number; maxMs: number }
  timeoutMs: number
  /** Step name that undoes this one; null when the step is not compensable. */
  compensates: string | null
  /** Steps that may run concurrently with this one. */
  parallelWith: string[]
  /** Payload field used for idempotency; null disables dedupe. */
  idempotencyKey: string | null
  source: SourceLocation
}

export type WorkflowNode = {
  kind: "workflow"
  id: WorkflowId
  name: string                 // "UserSignup" — PascalCase, part of the public contract
  moduleId: ModuleId
  /** Id into schemas.json for the workflow input DTO. */
  inputSchemaId: string
  steps: WorkflowStep[]
  /** Whole-workflow ceiling; must be >= sum of step timeouts on the longest path. */
  timeoutMs: number
  persistence: "none" | "database"
  visibility: Visibility
  version: number
  pluginId: string | null
  tags: string[]
  source: SourceLocation
}
```

Note what is absent: no function, no class reference, no `Date`, no `undefined`. `compensates` is a
step *name*, not a callback. That is the difference between a node type and a config object.

### 7.3 Rules for any new node type

1. **JSON-clean or it does not exist.** `graph/freeze.ts` runs a `structuredClone` + round-trip probe
   in dev builds; a function or symbol in a node fails the build, not a review.
2. **Ids are derived from user-visible names**, stable across runs and across authoring styles.
3. **Edges are derived.** Users declare `steps: [a, b, c]`; the builder emits `"step"` edges. Nobody
   hand-authors an edge, ever.
4. **All four renderers, in the same PR.** A node type that only the JSON renderer knows about makes
   `lattice graph` silently incomplete, which is worse than not having the feature.
5. **At least one doctor rule**, with a non-empty `fix` string. Enforced by the meta-test over
   `rules.all()` in `packages/devtools/test/`.
6. **`schemaVersion` bumps only on a breaking shape change** — adding an optional array to
   `ApplicationGraph` is additive; renaming a field is not.

---

## 8. Recipe: add a CLI command

Worked example: `lattice explain <node-id>`, printing the resolution story for one node.

### 8.1 Checklist

- [ ] `packages/cli/src/commands/explain.ts` — one file, one primary export, kebab-case.
- [ ] `packages/cli/src/commands/index.ts` — register in the command table.
- [ ] `packages/cli/src/internal/optional-package.ts` — use it if the command needs `http`, `data`
      or `events`. **No static import of those three from `packages/cli/src/`, ever.**
- [ ] Exit codes: `0` ok, `1` user error, `2` usage error, `78` config error.
- [ ] `--json` flag if the output is data. Every command that prints a table prints JSON on demand.
- [ ] `packages/cli/test/commands/explain.test.ts` — snapshot of stdout for a fixture graph.
- [ ] `docs/packages/cli.md` and `lattice --help` text in the same PR.

### 8.2 The code

```ts
// packages/cli/src/commands/explain.ts
import { explainResolution, loadGraph } from "@latticejs/devtools"
import { defineCommand } from "../internal/define-command.js"

export const explainCommand = defineCommand({
  name: "explain",
  summary: "Explain how one graph node is constructed and who depends on it",
  args: [{ name: "nodeId", required: true, description: "e.g. provider:users/UserService" }],
  flags: {
    json: { type: "boolean", default: false, description: "Emit machine-readable output" },
    graph: { type: "string", description: "Path to a prebuilt graph.json" },
  },

  async run(ctx) {
    const graph = await loadGraph(
      ctx.flags.graph === undefined ? { project: ctx.cwd } : { file: ctx.flags.graph },
    )
    const report = explainResolution(graph, ctx.args.nodeId)

    if (report === null) {
      ctx.stderr(`Unknown node id: ${ctx.args.nodeId}`)
      ctx.stderr(`Run \`lattice graph --format=json\` to list every id.`)
      return 1
    }

    if (ctx.flags.json) {
      ctx.stdout(JSON.stringify(report, null, 2))
      return 0
    }

    ctx.stdout(report.render())
    return 0
  },
})
```

### 8.3 CLI output rules

`lattice doctor` output is a product surface ([CANON §13](../CANON.md#13-cli-surface)), and every
other command inherits its rules:

- Ordered by severity, errors first.
- Every warning ends with a `Fix:` line that is an imperative sentence.
- `✓`, `⚠`, `❌` only — no other symbols, no colour as the sole signal, and everything degrades to
  plain ASCII when `NO_COLOR` is set or stdout is not a TTY.
- Timings printed when `--timings` is passed, never by default.
- Anything a human reads goes to stdout; anything a script parses goes to stdout under `--json`;
  diagnostics go to stderr.

---

## 9. Recipe: write a plugin — a complete Redis cache plugin

A plugin registers seven kinds of thing and nothing else
([Architecture §7.1](../plan/01-architecture.md)). It has no privileged path: everything it registers
lands in the graph and is validated exactly like user code.

This is the whole plugin, in the order you would write it.

### 9.1 Config schema

```ts
// adapters/redis/src/config.ts
import { defineConfig, env } from "@latticejs/data/config"

export const RedisConfig = defineConfig({
  url: env.string("REDIS_URL").default("redis://127.0.0.1:6379"),
  keyPrefix: env.string("REDIS_KEY_PREFIX").default("lattice:"),
  connectTimeoutMs: env.number("REDIS_CONNECT_TIMEOUT_MS").default(5_000),
  defaultTtlMs: env.number("REDIS_CACHE_TTL_MS").default(60_000),
  password: env.string("REDIS_PASSWORD").optional().secret(),
})
```

`.secret()` marks the field redacted in logs, in `lattice doctor` and in the startup validation
report. Validation happens in bootstrap phase 2 — a bad `REDIS_URL` fails the boot, not the first
cache read.

### 9.2 Tokens and the client provider

```ts
// adapters/redis/src/tokens.ts
import { token } from "@latticejs/core"
import type { RedisClient } from "./client.js"

export const REDIS = token<RedisClient>("REDIS")
```

### 9.3 The plugin

```ts
// adapters/redis/src/plugin.ts
import { definePlugin, Scope, type Context } from "@latticejs/core"
import { CACHE, type CacheAdapter, type CacheManager } from "@latticejs/data/cache"
import { RedisConfig } from "./config.js"
import { createRedisClient, type RedisClient } from "./client.js"
import { RedisCacheAdapter } from "./cache-adapter.js"
import { REDIS } from "./tokens.js"

export interface RedisCacheOptions {
  /** Overrides REDIS_CACHE_TTL_MS for this registration. */
  defaultTtlMs?: number
  /** Register the adapter as the application CacheManager backend. Default true. */
  asDefaultCache?: boolean
}

export const redisCache = definePlugin<RedisCacheOptions>({
  name: "@latticejs/adapter-redis",
  version: "0.1.0",
  provides: ["cache"],

  // Phase 2. Pure registration. No sockets are opened here.
  setup(registry, options) {
    const config = registry.config(RedisConfig)
    const ttlMs = options.defaultTtlMs ?? config.defaultTtlMs

    registry.provider({
      provide: REDIS,
      scope: Scope.Singleton,
      inject: [],
      useFactory: (): RedisClient =>
        createRedisClient({
          url: config.url,
          password: config.password,
          connectTimeoutMs: config.connectTimeoutMs,
          keyPrefix: config.keyPrefix,
        }),
    })

    if (options.asDefaultCache !== false) {
      registry.provider({
        provide: CACHE,
        scope: Scope.Singleton,
        inject: [REDIS],
        useFactory: (client: RedisClient): CacheAdapter =>
          new RedisCacheAdapter(client, { defaultTtlMs: ttlMs }),
      })
    }

    registry.health("redis", async (signal: AbortSignal) => {
      const started = performance.now()
      const client = registry.resolve(REDIS)
      try {
        await client.ping({ signal })
        return { status: "healthy", latencyMs: Math.round(performance.now() - started) }
      } catch (cause) {
        return { status: "unhealthy", detail: cause instanceof Error ? cause.message : "ping failed" }
      }
    })

    registry.command({
      name: "cache:flush",
      description: "Delete every key under the configured Redis prefix",
      flags: { yes: { type: "boolean", default: false, description: "Skip confirmation" } },
      async run(ctx) {
        if (!ctx.flags.yes && !(await ctx.confirm(`Flush all "${config.keyPrefix}*" keys?`))) {
          return 0
        }
        const removed = await ctx.resolve(REDIS).deleteByPrefix(config.keyPrefix)
        ctx.stdout(`✓ removed ${removed} keys`)
        return 0
      },
    })

    registry.decorateContext("cache", (ctx: Context): CacheManager =>
      ctx.container.resolveSync<CacheManager>(CACHE),
    )

    registry.logger.debug("redis cache plugin registered", {
      url: config.url,
      defaultTtlMs: ttlMs,
      asDefaultCache: options.asDefaultCache !== false,
    })
  },

  // Phase 7. This is where the socket is opened.
  async connect(app) {
    await app.resolve(REDIS).connect()
  },

  // Shutdown, before onApplicationShutdown.
  async disconnect(app) {
    await app.resolve(REDIS).quit()
  },
})
```

### 9.4 Using it

```ts
const app = await Application.create(AppModule)
app.use(redisCache({ defaultTtlMs: 30_000 }))
await app.listen(3000)
```

### 9.5 What lands in the graph

```text
module:plugin/latticejs-adapter-redis
 ├── provider:plugin/latticejs-adapter-redis/REDIS          singleton · adapter: true · pluginId set
 ├── provider:plugin/latticejs-adapter-redis/CACHE          singleton · injects REDIS
 └── provider:plugin/latticejs-adapter-redis/health:redis   role: "adapter"
```

Verify it with `lattice graph --format=json | jq '.providers[] | select(.pluginId != null)'`. If a
plugin registers something that does not show up there, the plugin is doing something the framework
does not support, and it will break at the next release.

### 9.6 Plugin rules

| Rule | Consequence if broken |
| --- | --- |
| No I/O in `setup()` | Bootstrap phases 1–6 stop being offline-testable; the CI no-network job fails |
| Every provider gets `pluginId` | `lattice doctor` cannot attribute a slow provider to its plugin |
| Health check honours its `AbortSignal` | Reported `unhealthy` within `timeout + 50 ms` anyway; the check is just slower and noisier |
| `requires: [...]` declares ordering | Non-deterministic setup order; a plugin sees a half-built registry |
| No prototype patching, no post-freeze mutation | `LATTICE_PLUGIN_ILLEGAL_MUTATION` in dev builds |
| Config is validated in `setup()` | A typo in an env var becomes a 3 a.m. page instead of a boot failure |

### 9.7 Testing a plugin

```ts
// adapters/redis/test/plugin.test.ts
import { createTestApp } from "@latticejs/core/testing"
import { expect, test } from "vitest"
import { redisCache } from "../src/plugin.js"
import { REDIS } from "../src/tokens.js"

test("registers the client, the cache backend and one health check", async () => {
  const app = await createTestApp(AppModule, {
    plugins: [redisCache({ asDefaultCache: true })],
    // Stops after phase 6: the graph is built and validated, nothing dialled out.
    connect: false,
  })

  const providers = app.graph.providers.filter((p) => p.pluginId === "@latticejs/adapter-redis")
  expect(providers.map((p) => p.name).sort()).toEqual(["CACHE", "REDIS"])
  expect(app.graph.providers.find((p) => p.name === "REDIS")?.adapter).toBe(true)
  expect(app.health.checks()).toContain("redis")
  expect(() => app.container.resolveSync(REDIS)).not.toThrow()
})
```

---

## 10. Debugging the framework

### 10.1 `LATTICE_DEBUG` namespaces

`LATTICE_DEBUG` takes a comma-separated list of namespaces, with `*` as a suffix wildcard. It is read
once, at module load, into a bitmask — a disabled namespace costs one integer test, so debug calls
can sit on the hot path.

```bash
LATTICE_DEBUG=graph,di lattice dev
LATTICE_DEBUG='http:*' lattice dev
LATTICE_DEBUG='*' lattice dev 2> boot.log
```

| Namespace | Emits |
| --- | --- |
| `boot` | Phase entry/exit with elapsed ms, per phase; the same data `--timings` prints |
| `graph:build` | Each node as it is created, with its id and source location |
| `graph:validate` | Each validator, its duration, and every diagnostic it produced |
| `graph:freeze` | Round-trip probe result and the byte size of `graph.json` |
| `di:resolve` | Every resolution, with the resolution stack and the scope it was served from |
| `di:construct` | Provider construction with duration; the input to eager-heavy-provider warnings |
| `di:dispose` | Disposal order per scope |
| `metadata` | Every decorator registration: class ref, key, and which storage layer it hit |
| `plugin` | `setup`/`connect`/`disconnect` per plugin, with durations |
| `http:route` | Radix tree construction and, per request, the matched route id |
| `http:pipeline` | Per-stage entry/exit for the first N requests (`LATTICE_DEBUG_LIMIT`, default 20) |
| `events:bus` | Publish/subscribe, handler dispatch, retry decisions |
| `cli` | Command resolution, optional-package loading, exit codes |

```ts
// packages/core/src/internal/debug.ts
const enabled = parseNamespaces(process.env["LATTICE_DEBUG"] ?? "")

export function debug(namespace: string): (msg: string, fields?: Record<string, unknown>) => void {
  if (!enabled.has(namespace)) return noop
  const stream = process.stderr
  return (msg, fields) => {
    stream.write(`${namespace} ${msg}${fields === undefined ? "" : " " + JSON.stringify(fields)}\n`)
  }
}
```

Call `debug("di:resolve")` **once at module scope**, not per call. A `debug()` call inside a hot
function is a performance bug even when it returns `noop`.

### 10.2 Dumping the graph

```bash
lattice graph --format=json > /tmp/graph.json      # the whole IR
lattice graph                                       # tree renderer, human-first
lattice graph --format=mermaid | pbcopy             # paste into a PR description
lattice graph --format=dot | dot -Tsvg > graph.svg  # 500+ nodes
lattice build && jq '.providers | length' dist/graph.json
```

Programmatically, from a test or a REPL:

```ts
const app = await Application.create(AppModule, { listen: false })
await writeFile("/tmp/graph.json", JSON.stringify(app.graph, null, 2))
```

`app.graph` is the frozen `ApplicationGraph`. It is safe to serialize, safe to diff, and safe to
attach to a bug report — it contains no secrets, because config *values* are never nodes.

Three queries that solve most wiring bugs:

```bash
# Who injects UserService?
jq '.dependencies[] | select(.to == "provider:users/UserService" and .kind == "injects") | .from' dist/graph.json

# Which edges cross a module boundary without an export?
jq '.dependencies[] | select(.crossesModuleBoundary and .viaExportOf == null)' dist/graph.json

# Every provider that is never injected and has no lifecycle hook
jq '.diagnostics[] | select(.code == "LATTICE_UNUSED_PROVIDER")' dist/graph.json
```

### 10.3 Diffing the graph

```bash
lattice build --out dist/graph.main.json   # on main
lattice graph --diff dist/graph.main.json  # on your branch
```

Architecture drift becomes a reviewable diff. Run it in CI on every PR and post the output as a
comment; a new cross-module edge should be a deliberate conversation, not a merge nobody noticed.

### 10.4 Tracing resolution

```bash
lattice doctor --explain provider:billing/PaymentGateway
```

```text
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

For a live request, `traceRequest` (dev only, gated at the token level by
`NODE_ENV !== "production"`) prints one request's full timeline inline in `lattice dev`: stage
durations, DI resolutions, queries, emitted events.

### 10.5 When bootstrap fails

Every `LatticeError` has `.format()` and prints location, chain and fix. If you hit one that does
not name the file, the module and the action — **that is the bug**, not the wiring. Fix the error
message in the same PR ([CANON §9](../CANON.md#9-errors)).

Debugging order that works:

1. `LATTICE_DEBUG=boot` — which phase?
2. `LATTICE_DEBUG=graph:build,graph:validate` — which node or validator?
3. `lattice graph --format=json` + `jq` — is the node even there?
4. `lattice doctor --explain <id>` — what does the framework think it is?
5. `LATTICE_DEBUG=di:construct` — did construction actually start, and how long did it take?

### 10.6 Profiling

```bash
node --cpu-prof --cpu-prof-dir=/tmp/prof node_modules/.bin/lattice dev
node --inspect-brk node_modules/.bin/lattice start        # then chrome://inspect
pnpm bench:http --scenario=hello-json --profile           # CPU profile + allocation report
```

See [Performance §7](./PERFORMANCE.md) for heap snapshots and leak hunting.

---

## 11. Invariants that must never be broken

These are the load-bearing walls. Each one has a mechanical enforcement, because an invariant that
depends on reviewer vigilance is a wish.

### 11.1 The graph is frozen after bootstrap

Nothing mutates `ApplicationGraph` after phase 4. Runtime state — instance counts, latencies, open
sockets — lives in structures keyed by node id, beside the graph, never inside it.

*Enforced by:* `graph/freeze.ts` deep-freezes every node and edge; dev builds additionally run a
`structuredClone` probe and re-compare after phase 9. A write attempt throws
`LATTICE_GRAPH_FROZEN`. Test: `packages/core/test/graph/frozen.test.ts`.

*Why:* if any consumer can mutate the graph, `lattice graph`, the OpenAPI document and the devtools
UI stop agreeing with the running process, and the central claim of the framework is false.

### 11.2 `@latticejs/core` imports nothing internal, and has zero runtime dependencies

*Enforced by:* `scripts/check-boundaries.ts` (CI job `boundary`, < 10 s) asserts
`@latticejs/core/package.json` has an empty `dependencies` object and that no file under
`packages/core/src/` imports `@latticejs/*`. ESLint `import-x/no-restricted-paths` catches it in the
editor first.

*Why:* core is the one package everything else depends on. A dependency there is a dependency for
every LatticeJS user forever, plus a dual-package hazard, plus a CVE surface, plus module-load time
on the cold-start critical path.

### 11.3 `devtools` may import only `core`; `cli` loads `http`/`data`/`events` dynamically

*Enforced by:* the same boundary job, which additionally asserts no static import of those three from
`packages/cli/src/` outside `internal/optional-package.ts`.

*Why:* devtools renders routes from `RouteNode`. The moment it can import `http`, someone adds "just
one field" from the router and the graph stops being sufficient. The constraint is what keeps the
graph honest. And `lattice graph` must work in a project that installed only `core`.

### 11.4 The graph is JSON-serializable, losslessly

No functions, no class references, no symbols, no `Date`, no `undefined` — absent means absent. Nodes
reference each other by stable string id.

*Enforced by:* `packages/core/test/graph/serialization.test.ts` asserts
`JSON.parse(JSON.stringify(graph))` deep-equals `graph`, run against every fixture app. `freeze.ts`
repeats it at runtime in dev builds.

*Why:* it is what makes `lattice build`, `dist/graph.json`, the devtools UI, graph diffing and the
IDE plugin possible at all.

### 11.5 Dual-API parity

Every capability works via decorators *and* via `defineX()`, and both produce identical graph nodes.

*Enforced by:* `packages/core/test/graph/authoring-equivalence.test.ts` normalizes away `source`,
`createdAt` and `sourceChecksum`, then asserts byte-identical JSON for each fixture pair in
`packages/core/test/fixtures/`. Every new capability ships a fixture pair in the same PR.

*Why:* the moment one style lags, it becomes second-class, and the framework has two mental models
instead of one. It also proves that decorators own no lowering code.

### 11.6 Ids are stable across runs and authoring styles

`module:users`, `provider:users/UserService`, `route:GET /users/:id`, `event:UserCreated`.

*Enforced by:* `graph/ids.ts` is pure and total; collisions throw naming both source locations. The
parity test above is the cross-style check.

*Why:* unstable ids make graph diffing, baseline comparison, OpenAPI `operationId`s and every saved
devtools view worthless.

### 11.7 Edges are derived, never authored

Users declare dependencies, imports, exports and steps. The builder derives `DependencyEdge`s.

*Enforced by:* `deriveEdges()` is the only function that constructs an edge, and `graph/lower.ts`
exports no edge constructor. Review rule: a PR that adds an `edges.push(...)` outside
`deriveEdges()` is rejected.

### 11.8 Bootstrap phases 1–6 do no I/O

*Enforced by:* a CI job runs `examples/rest-api` through phases 1–6 with the network namespace
disabled. If a phase needs a socket, the layering is wrong.

*Why:* it is what makes the App Builder unit-testable without stubs, and what makes `lattice build`
possible in CI without a database.

### 11.9 Every error names the location and the fix

*Enforced by:* `LatticeError`'s constructor requires `fix`. A meta-test over `LatticeErrorCode`
asserts each code has at least one test that produces it and that the message contains a `Fix:` line.

*Why:* "Cannot resolve dependency" with no path is a bug in our error message, not a user error
([CANON §9](../CANON.md#9-errors)).

### 11.10 No feature ships without a graph representation

If a proposal cannot name the node or edge it adds, it is not ready. This is the single most
load-bearing rule in the project, and it is the one most likely to be argued away under deadline.

---

## 12. The contributor's PR checklist

Copy this into the PR description. Everything here is enforced somewhere; the list just tells you
where the build will stop.

```text
- [ ] Change is representable in the graph (node/edge named in the description)
- [ ] Both authoring styles work; fixture pair added to packages/core/test/fixtures/
- [ ] Files kebab-case, one primary export, index.ts re-exports only
- [ ] No `any` in a public signature
- [ ] No import that crosses a boundary in CANON §2
- [ ] New error codes are SCREAMING_SNAKE, documented, and carry a `fix`
- [ ] Coverage still ≥ 90% (core/data) / 80% (elsewhere)
- [ ] Benchmarks unchanged, or the delta is explained and the baseline updated in this commit
- [ ] Changeset added if the public surface changed
- [ ] Docs updated in the same PR (which file?)
```

---

## 13. See also

- [CANON](../CANON.md) — the decisions this guide implements
- [Architecture](../plan/01-architecture.md) — layers, bootstrap phases, graph IR, plugin spec
- [Repo structure](../plan/07-repo-structure.md) — the tree, CI jobs, boundary enforcement
- [Performance guide](./PERFORMANCE.md) — budgets, benchmark suite, hot-path rules
- [Code guide](./CODEGUIDE.md) — house style for the code you are about to write
- [Core spec](../packages/core.md) · [HTTP spec](../packages/http.md) ·
  [Data spec](../packages/data.md) · [Events spec](../packages/events.md) ·
  [Devtools spec](../packages/devtools.md)
- [Testing guide](./testing.md) — which layer a test belongs to
- [ADR 0001](../adr/0001-standard-decorators.md) · [ADR 0003](../adr/0003-graph-as-ir.md) ·
  [ADR 0006](../adr/0006-explicit-injection-tokens.md)
