# 0005. Five DI Scopes and Static Resolution Rules

Ship five lifetime scopes, expose resolution only as `container.resolve()`, and turn scope widening, visibility violations and cycles into bootstrap errors found at graph validation.

**Status:** Accepted · **Owner:** core team · **Last updated:** 2026-08-22

- **Status:** Accepted
- **Date:** 2026-08-22
- **Deciders:** core team
- **Affects:** [CANON §5](../CANON.md), [CANON §6](../CANON.md), [CANON §9](../CANON.md), `@latticejs/core`

## Context

CANON §1 names advanced DI as the second pillar of the framework. "Advanced" has to mean something
concrete, and the concrete thing is: **the container refuses to start an application that is wired
wrong, and says exactly what is wrong.**

The state of the art we are measuring against:

| | NestJS | Angular | LatticeJS |
| --- | --- | --- | --- |
| Scopes | `DEFAULT`, `REQUEST`, `TRANSIENT` | root / module / element injectors | 5 explicit scopes |
| Resolution API | `get()`, `resolve()`, `select()` | `inject()`, `Injector.get()` | `resolve()` only |
| Scope widening | Silently promotes the consumer to REQUEST | N/A | Bootstrap error |
| Module visibility | Runtime error on first resolve | Enforced by injector tree | Bootstrap error |
| Cycle detection | Runtime, with `forwardRef()` escape hatch | Build-time in some cases | Bootstrap, full path in message |

Three of Nest's behaviours cost real production time and are the specific things we are designing
against:

1. **Silent request-scope bubbling.** In Nest, if a `DEFAULT`-scoped provider depends on a
   `REQUEST`-scoped one, the consumer is silently promoted to `REQUEST`. That promotion is
   transitive, so one badly scoped provider deep in a tree can convert most of an application to
   per-request instantiation. Teams discover it as a throughput regression, weeks later, with no
   error anywhere. This is the most expensive footgun in the category.
2. **`get()` vs `resolve()`.** Nest has both: `get()` for singletons, `resolve()` for scoped
   providers, and calling the wrong one throws at runtime. Two methods for one concept is a
   permanent source of confusion, and `resolve()` returning a Promise while `get()` does not makes
   it worse.
3. **Late errors.** "Nest can't resolve dependencies of the UserService (?)" arrives at
   instantiation with a question mark where the missing token should be. Which parameter, which
   module, and what to do about it are all left to the reader.

And one force from our own architecture: because the graph is the IR
([ADR 0003](0003-application-graph-as-ir.md)) and every dependency edge is an explicit token from a
literal array ([ADR 0002](0002-standard-decorators-no-reflect-metadata.md)), we **can** decide all of
this statically. Nest cannot, because its edges come from erased type metadata. Having bought that
property, we should spend it.

## Decision

### Five scopes

```text
Singleton   one per application            (default)
Module      one per module instance
Request     one per inbound request/message
Tenant      one per resolved tenant
Transient   new on every resolve
```

Lifetimes nest strictly. A provider may depend on its own scope or on any **narrower-lived**
container above it, never below:

```text
                Application
                     │
              ┌──────┴──────┐
              ▼             ▼
          Singleton     Module (one child container per module instance)
              │             │
              └──────┬──────┘
                     ▼
                  Tenant  (keyed by ctx.tenant, resolved before Request)
                     │
                     ▼
                  Request (one child container per inbound request/message)
                     │
                     ▼
                 Transient (never cached; created inside whichever container asks)
```

The legal dependency direction is **outward only**:

| Consumer ↓ / Dependency → | Singleton | Module | Tenant | Request | Transient |
| --- | --- | --- | --- | --- | --- |
| **Singleton** | ✓ | ✓ (own module) | ❌ widening | ❌ widening | ✓ |
| **Module** | ✓ | ✓ | ❌ widening | ❌ widening | ✓ |
| **Tenant** | ✓ | ✓ | ✓ | ❌ widening | ✓ |
| **Request** | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Transient** | ✓ | ✓ | ✓ | ✓ | ✓ |

A `Transient` provider inherits the effective scope of whatever resolves it, so it never widens — it
is a cache policy, not a lifetime.

`Tenant` sits **above** `Request` because a tenant outlives the request that resolved it: a
tenant-scoped connection pool is created once per tenant and reused across that tenant's requests,
and is evicted by an LRU with a configurable ceiling (`tenant: { max: 100, ttl: "30m" }`).

### `resolve()`, never `get()`

One method:

```ts
interface Container {
  resolve<T>(token: Token<T>): T
  resolveAsync<T>(token: Token<T>): Promise<T>
  has(token: Token<unknown>): boolean
  createChild(scope: "module" | "tenant" | "request", key?: string): Container
}
```

`resolve()` is synchronous and total: by the time the application is running, every provider it can
be asked for has been validated to exist, to be visible, and to be constructible. Async factories
are awaited during bootstrap in topological order (CANON §5), so the container never hands out a
Promise for a provider the user declared synchronously. `resolveAsync()` exists only for lazily
initialised providers explicitly marked `lazy: true`.

There is no `get()`, no `select()`, no `getModuleRef()`. If a user needs a container they take
`ctx.container` (CANON §6), which is already the correct child for the current request or tenant.

### Provider forms

```ts
{ provide: TOKEN, useValue }
{ provide: TOKEN, useClass }
{ provide: TOKEN, useFactory, inject: [] }
{ provide: TOKEN, useExisting }
{ provide: TOKEN, when: env("PAYMENT_PROVIDER"), cases: { stripe: Stripe, razorpay: Razorpay } }
```

Conditional providers are resolved **at graph build**, so `graph.json` reflects the branch that will
actually run and `lattice doctor` checks the real wiring, not all possible wirings. The unselected
branches are recorded on the `ProviderNode` as `alternatives` so devtools can show what else was
possible.

### Tokens

```ts
const CLOCK = token<{ now(): Date }>("Clock")   // symbol under the hood, carries the type
```

Symbols are preferred for interfaces; a class or `defineService()` reference is its own token. String
tokens work and are discouraged, because two packages can collide on `"CONFIG"`. `token()` returns a
unique symbol wrapped so the type parameter survives, which is what makes the `Tokens<Args>` mapped
type in [ADR 0002](0002-standard-decorators-no-reflect-metadata.md) able to typecheck `deps`.

### Three classes of error, all at bootstrap

**1. Scope widening — `LATTICE_SCOPE_WIDENING`.** Detected during graph validation by walking
`dependencies` edges and comparing scope ranks. Never silently promoted.

```text
❌ LATTICE_SCOPE_WIDENING

  Singleton provider 'ReportService' depends on Request-scoped 'RequestContext'.
  A Singleton is created once; a Request-scoped provider does not exist yet at that point.

    provider:reports/ReportService   (singleton)  src/reports/report-service.ts:14
      └─▶ provider:core/RequestContext (request)  src/core/request-context.ts:9

  Fix one of:
    · make ReportService @Injectable({ scope: Scope.Request })
    · inject `ctx` into the method instead of the constructor
    · depend on a factory: { provide: REPORT_CTX, useFactory: () => ctx.get(), scope: Scope.Request }
```

**2. Module visibility — `LATTICE_PROVIDER_NOT_EXPORTED`.** A provider is private to its module
unless listed in `exports`. Reaching an unexported provider is an error, not a warning
([`raw.md`](../../raw.md) §7's public/internal split, enforced):

```text
❌ LATTICE_PROVIDER_NOT_EXPORTED

  'BillingService' (module:billing) resolves 'UserRepository', which is private to module:users.

    module:users exports: [UserService]
    module:users private: [UserRepository, UserMapper]

  Fix one of:
    · add UserRepository to UserModule's `exports` (widens users' public surface)
    · depend on UserService instead — it already wraps UserRepository   ← recommended
```

Visibility is computed from the import graph: a module sees its own providers, the `exports` of
modules it directly imports, and anything from a `@Global()` module. Transitive imports are **not**
visible; re-export explicitly.

**3. Cycles — `LATTICE_CIRCULAR_DEPENDENCY`.** Detected by Tarjan's algorithm over the
`dependencies` edges at graph build. The message prints the full path and names the module
boundaries crossed:

```text
❌ LATTICE_CIRCULAR_DEPENDENCY

  provider:users/UserService        src/users/user-service.ts:11
    └─▶ provider:billing/BillingService   ← crosses module:users → module:billing
          └─▶ provider:users/UserService  ← crosses module:billing → module:users

  Two module boundaries are crossed, so this is an architecture problem, not a wiring one.
  Fix one of:
    · extract the shared behaviour into a third module both depend on
    · invert one direction with an event: BillingService listens for UserCreated
```

**There is no `forwardRef()`.** A cycle is a design error and we do not ship the escape hatch that
makes it survivable. This is deliberate and it will be unpopular.

### Eager singletons

All non-`lazy` Singleton and Module-scoped providers are instantiated during bootstrap, in
topological order, before `app.listen()` resolves. A provider whose constructor throws fails
startup rather than the first request that touches it. `lazy: true` opts out for genuinely expensive
providers, and `lattice doctor` reports the count.

## Consequences

### Positive

- **Nest's silent request-scope bubbling cannot happen.** The single most expensive DI footgun in
  the category is a startup error with a fix list.
- **All wiring errors arrive before traffic**, in `lattice dev`, in CI, and in `lattice doctor`
  against a checked-in `dist/graph.json` — with no database or broker running
  ([ADR 0003](0003-application-graph-as-ir.md)).
- **One resolution method.** No `get()` vs `resolve()` decision, no sync/async mismatch, no
  `ModuleRef` to learn.
- **Module boundaries are architecture, not convention.** The private-by-default rule makes the
  public/internal split in `raw.md` §7 real; a module's `exports` list is its API and shows up in
  the graph.
- **Tenant scope makes multi-tenant SaaS a first-class case** rather than a pattern users assemble
  from request scope plus a Map, which is where connection-pool leaks come from.
- **Eager singletons turn deployment failures into startup failures**, which is what health checks
  and rolling deploys are built to handle.
- Static validation is only possible because dependency edges are explicit tokens
  ([ADR 0002](0002-standard-decorators-no-reflect-metadata.md)); this ADR is where that decision
  pays back its ergonomic cost.

### Negative

- **Five scopes is more to learn than three.** Most applications will use two (Singleton and
  Request). Tenant and Module scope need clear "you need this when…" documentation or they become
  cargo cult.
- **No `forwardRef()` will lose us users.** Real codebases have cycles, often introduced by
  refactoring rather than design, and the migration answer "restructure your modules" is expensive
  on a Friday. We are betting that a framework which makes cycles impossible produces better
  codebases than one which makes them survivable. This bet has an escape route: a future ADR could
  add an explicitly-annotated lazy edge (`{ token, lazy: true }`) that breaks the cycle at the
  provider level. We are not shipping it at 1.0.
- **Strict visibility means more `exports` churn.** Early in a project, providers move between
  private and exported often, and each move is an edit in a second file. It is friction we are
  choosing on purpose.
- **Eager instantiation raises cold start.** Every Singleton constructor runs before the port opens.
  Against the < 100 ms budget (CANON §16) this is the main pressure, and it is why `lazy: true`
  exists and why `lattice doctor` reports the ten slowest provider constructors.
- **Tenant-scoped containers are a memory-shaped feature.** A tenant cache with no ceiling is a leak;
  a ceiling that is too low is thrash. We ship a default (`max: 100`, `ttl: 30m`) that will be wrong
  for someone, and the failure mode (silently reconstructing tenant state) is subtle.
- **Conditional providers resolved at build time mean `graph.json` is environment-specific.** The
  graph produced by `lattice build` in CI is not the graph that runs in production unless the same
  environment variables are set. `dist/graph.json` records the resolved condition keys so the
  mismatch is detectable, but it is a genuine wrinkle.

### Neutral

- `Transient` is a cache policy rather than a lifetime, and cannot cause widening. Worth stating
  explicitly because users assume five scopes means five lifetimes.
- Providers are `Singleton` unless declared otherwise. That default is right for ~90% of providers
  and wrong loudly rather than quietly, thanks to the widening check.
- `ctx.container` is always the narrowest live container, so user code rarely names a scope when
  resolving. Scope is a declaration concern, not a resolution concern.
- Async factories exist and are ordered topologically, but they run at bootstrap, so they do not make
  `resolve()` async.

## Alternatives considered

### A. Nest's three scopes (`DEFAULT`, `REQUEST`, `TRANSIENT`)

Ship the smaller, familiar set and let users build module- and tenant-scoped behaviour themselves.

**Why rejected:** the two we would drop are the two that carry the framework's differentiation.
Without **Module** scope, "one instance per module instance" is unexpressible, which breaks
`DatabaseModule.forFeature()`-style patterns — every consumer would share one connection or manage
its own. Without **Tenant** scope, multi-tenant applications hand-roll a `Map<tenantId, Deps>` inside
a request-scoped provider, which leaks (nothing evicts), breaks tracing (spans attach to the wrong
tenant), and is invisible to the graph, so `lattice doctor` cannot see it. Three scopes is not
simpler; it moves the same complexity into user code where it is unchecked.

### B. Keep five scopes but drop Tenant

Ship Singleton, Module, Request, Transient. Add Tenant later if demand appears.

**Why rejected:** tenant resolution is not additive. It has to happen between authentication and
request-scope creation, which means the pipeline order (CANON §7), the context shape (`ctx.tenant`,
CANON §6), the container hierarchy and the widening table all have to know about it. Adding it later
is a breaking change to all four. CANON §17 already schedules tenant DI for phase 3 — that is about
when the *runtime* lands, not whether the *model* accommodates it. The scope is in the design from
day one; the implementation is not.

### C. Lazy singleton resolution instead of eager

Instantiate Singletons on first resolve, like Nest and most DI containers, rather than at bootstrap.

**Why rejected:** it moves construction failures from startup to first traffic, which is exactly
backwards for a platform with health endpoints and rolling deploys. A pod that starts, reports ready,
and then 500s on the first request that touches a misconfigured provider is worse than a pod that
never reports ready. It also makes startup timing unmeasurable — a "40 ms cold start" that defers 60
ms of construction into the first request is not a 40 ms cold start, and the benchmark in
`benchmarks/` would be measuring nothing. Lazy remains available per-provider via `lazy: true`,
where the cost is visible and intentional.

### D. Silent scope promotion (Nest's behaviour)

When a Singleton depends on a Request-scoped provider, promote the Singleton to Request scope
automatically and print a warning.

**Why rejected:** warnings at startup are not read, and the consequence is a throughput cliff nobody
attributes to the right cause. Promotion is also transitive and unbounded: one Request-scoped
provider at the bottom of a common dependency can convert a large fraction of the container to
per-request instantiation, and nothing in the system reports that it happened. The correct fix is
almost always a small local change (take `ctx` as a method parameter), and an error is what causes
that fix to be made. This is the single behaviour we most want to differ from Nest on.

### E. Visibility as a lint rule rather than a bootstrap error

Allow cross-module resolution of unexported providers at runtime, and flag it in `lattice doctor`.

**Why rejected:** an architectural boundary that can be crossed is not a boundary. The moment
reaching into another module's internals works, it happens under deadline, and the lint warning is
suppressed. The whole value of the public/internal split is that it holds when someone is in a
hurry. Making it a bootstrap error costs a real fix in the moment and saves the architecture.

### F. Property/setter injection to break cycles

Support injecting a dependency after construction, which resolves most cycles without `forwardRef()`.

**Why rejected:** it makes every injected field mutable and possibly-undefined between construction
and injection, which breaks constructor-time initialisation and makes providers untestable with a
plain `new`. It also hides the cycle rather than removing it — the graph still contains it, so
lifecycle ordering and shutdown order remain ambiguous. Rejected for the same reasons as
alternative E in [ADR 0002](0002-standard-decorators-no-reflect-metadata.md).

## References

- [CANON §5 — DI](../CANON.md)
- [CANON §6 — Application context](../CANON.md)
- [CANON §9 — Errors](../CANON.md)
- [CANON §16 — Quality bars](../CANON.md)
- [raw.md §4, §5, §7, §17 — scopes, provider forms, module visibility, tenant DI](../../raw.md)
- [ADR 0002 — Standard decorators, no reflect-metadata](0002-standard-decorators-no-reflect-metadata.md)
- [ADR 0003 — Application Graph as IR](0003-application-graph-as-ir.md)
- [Core package spec](../packages/core.md)
- [DI guide](../guides/dependency-injection.md)
- [Error catalogue](../reference/errors.md)
