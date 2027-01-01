# Modules & Dependency Injection

LatticeJS replaces runtime metadata reflection (`reflect-metadata` + `emitDecoratorMetadata`) with explicit compile-safe declarations lowered into the **Application Graph** before any service constructor executes. This page explains modules, tokens, provider kinds, all five dependency injection scopes, scope-widening prevention, conditional providers, and per-tenant variants.

## Defining Modules (`@Module` and `defineModule`)

Every domain feature lives inside a module declaring its `name`, imported modules, `providers`, `controllers`, and `exports`. Decorated classes and functional `defineModule()` definitions produce identical `ModuleDefinition` structures.

```ts
import { defineModule, Module, token } from "latticejs-core"

export interface PaymentGateway {
  charge(orderId: string, cents: number): Promise<string>
}

export const PAYMENT_GATEWAY = token<PaymentGateway>("PaymentGateway")

// Decorator style (ES Stage 3 decorators)
@Module({
  name: "billing",
  imports: [],
  providers: [{ provide: PAYMENT_GATEWAY, useClass: StripeGateway }, BillingService],
  controllers: [BillingController],
  exports: [PAYMENT_GATEWAY],
})
export class BillingModule {}

// Functional style (100% equivalent graph node)
export const FunctionalBillingModule = defineModule({
  name: "billing",
  providers: [StripeGateway, BillingService],
  exports: [BillingService],
})
```

### Visibility and Encapsulation Rules

- **Private by default:** Every provider in `providers` is private to its owning module unless explicitly listed in `exports`.
- **No implicit leakage:** Importing `BillingModule` into `OrdersModule` grants visibility only to providers listed in `BillingModule.exports`. If `OrdersService` tries to inject `StripeGateway` when only `PAYMENT_GATEWAY` was exported, bootstrap fails immediately with `LATTICE_MODULE_BOUNDARY_VIOLATION`.
- **Global infrastructure modules:** Built-in infrastructure (`HttpModule`, `DatabaseModule`, `CacheModule`, `EventsModule`, `QueuesModule`, `WorkflowsModule`, `TenancyModule`) set `global: true` so every feature module can inject `DATABASE`, `CACHE`, `EVENT_BUS`, `JOB_QUEUE`, `WORKFLOW_ENGINE`, or `TENANT` once imported in the root module.

## Tokens & Declaring Dependencies

Injection keys (`InjectionToken<T>`) take one of three forms:

1. **Class reference:** `@Injectable({ deps: [OrdersRepo] })` or `static deps = [OrdersRepo]`.
2. **Typed token:** Created with `token<T>("Description")` for interfaces, primitive values, and replaceable ports.
3. **Functional service:** Created with `defineService({ name, scope, deps, factory })`.

```ts
import { defineService, Injectable, Scope, token } from "latticejs-core"

export const CLOCK = token<() => Date>("Clock")

// 1. Class with static deps (or @Injectable({ deps: [...] }))
@Injectable({ scope: Scope.Singleton, deps: [CLOCK] })
export class AuditLogger {
  constructor(private readonly now: () => Date) {}

  record(event: string) {
    return `${this.now().toISOString()} :: ${event}`
  }
}

// 2. Functional service without decorators
export const AuditService = defineService({
  name: "AuditService",
  scope: Scope.Singleton,
  deps: [AuditLogger],
  factory: (logger) => ({
    logOrder: (id: string) => logger.record(`order:${id}`),
  }),
})
```

### Supported Provider Forms

| Provider Shape | Syntax | Behavior |
| --- | --- | --- |
| Class shorthand | `UserService` | Normalized to `kind: "class"`, reads `static deps` / `@Injectable()` |
| Explicit class | `{ provide: PORT, useClass: Impl, scope, deps }` | Maps interface token to concrete class implementation |
| Static value | `{ provide: CONFIG, useValue: obj }` | Immediately cached singleton value (`kind: "value"`) |
| Factory | `{ provide: POOL, useFactory: (cfg) => ..., inject: [CONFIG], scope }` | Async or sync factory receiving resolved `inject` dependencies |
| Alias (`useExisting`) | `{ provide: LEGACY_PORT, useExisting: MODERN_PORT }` | Shares the single resolved instance under another token |
| Conditional | `{ provide: MAIL, when: env("NODE_ENV"), use: { production: SesMail }, fallback: ConsoleMail }` | Selects concrete branch at graph construction time |
| Tenant variant | `tenantProvider({ provide: PRICING, byTenant: { vip: VipPricing }, fallback: StdPricing })` | Resolves distinct tenant implementations dynamically at runtime |

## The Five DI Scopes & Scope Widening Prevention

LatticeJS defines five strictly ordered scopes in `packages/core/src/di/scope.ts`:

```ts
export const Scope = {
  Singleton: "singleton", // Rank 0 — one instance per application
  Module: "module",       // Rank 1 — one instance per module
  Tenant: "tenant",       // Rank 2 — one instance per active tenant (LRU managed)
  Request: "request",     // Rank 3 — one instance per HTTP request / job / event
  Transient: "transient", // Rank 4 — new instance on every resolution (never cached)
} as const
```

### Why Captive Dependencies Are Caught at Boot

In frameworks without static rank checking, injecting a `Scope.Request` object into a `Scope.Singleton` service either caches request #1 forever (cross-request data leak) or silently demotes the singleton into request scope.

LatticeJS checks `isScopeCompatible(dependentScope, dependencyScope)` (`RANK[dependent] >= RANK[dependency]`, with `Scope.Transient` compatible everywhere because it is uncached) during `validateGraph()`:

```text
Singleton (0) -> Singleton (0)  ✓ Allowed
Request (3)   -> Tenant (2)     ✓ Allowed
Request (3)   -> Singleton (0)  ✓ Allowed
Singleton (0) -> Tenant (2)     ✗ LATTICE_SCOPE_WIDENING (Aborts bootstrap)
Singleton (0) -> Request (3)    ✗ LATTICE_SCOPE_WIDENING (Aborts bootstrap)
Tenant (2)    -> Request (3)    ✗ LATTICE_SCOPE_WIDENING (Aborts bootstrap)
```

If an invalid edge exists, `Application.create()` throws immediately with both node names and remediation guidance:

```text
LATTICE_SCOPE_WIDENING

BillingService is singleton-scoped but depends on FeePolicy, which is tenant-scoped.

  at module:billing

Fix: Widen FeePolicy or narrow BillingService (e.g. scope: Scope.Tenant) and mark consuming controllers Scope.Request.
```

## Disposing Scoped Resources

Providers cached within `Request` or `Tenant` scopes that implement `dispose(): void | Promise<void>` are automatically invoked in strict reverse creation order when `container.closeScope(scope)` runs at the end of a request or tenant eviction.

```ts
import { type Disposable, Injectable, Scope, TENANT, type Tenant } from "latticejs-core"

@Injectable({ scope: Scope.Tenant, deps: [TENANT] })
export class TenantAuditBuffer implements Disposable {
  readonly #pending: string[] = []

  constructor(private readonly tenant: Tenant) {}

  append(action: string): void {
    this.#pending.push(`${this.tenant.id}:${action}`)
  }

  async dispose(): Promise<void> {
    if (this.#pending.length > 0) {
      await flushBatchToStorage(this.tenant.id, this.#pending.splice(0))
    }
  }
}
```

## Module Composition Recipes & Edge Cases

### Dynamic Infrastructure Binding (`forRoot`)

Modules export plain static methods returning `ModuleDefinition` objects via `defineModule({ name, global, internal, providers, exports })`. Conditional infrastructure wiring belongs cleanly inside `AppModule.imports` without polluting service classes:

```ts
@Module({
  name: "app",
  imports: [
    DatabaseModule.forRoot(
      process.env["DATABASE_URL"]
        ? { adapter: new PostgresDatabase({ url: process.env["DATABASE_URL"], poolSize: 20 }) }
        : {},
    ),
    OrdersModule,
  ],
})
export class AppModule {}
```

### Resolving Provider Cycles Cleanly

When `OrdersService` and `BillingService` both inject each other (`LATTICE_CIRCULAR_DEPENDENCY`), break the structural cycle using one of three Lattice patterns:

1. **Event decoupling:** Have `OrdersService` emit `OrderPlaced` onto `EVENT_BUS` and let `BillingService` react via `@OnEvent(OrderPlaced)` so `OrdersService` no longer imports `BillingService`.
2. **Extracted domain core:** Move shared calculations (`LedgerCalculator`) into a leaf `SharedModule` imported by both modules.
3. **Aliased tokens (`useExisting`):** Bind a smaller read-only token interface via `{ provide: ORDER_READER, useExisting: OrdersService }` when consumers only need non-mutating queries.

### Checking Resolution Inside Non-HTTP Code

When scripts or queue workers outside HTTP handlers need direct DI resolution:

```ts
const requestScope = app.container.createRequestScope()
try {
  const svc = await app.container.resolve(BillingService, { module: "billing", scope: requestScope })
  await svc.reconcileDaily()
} finally {
  await app.container.closeScope(requestScope) // Always triggers Disposable.dispose()
}
```

## Related Reading

- [Application Graph IR](/docs/concepts/application-graph) — How module providers become serializable graph nodes.
- [Multi-Tenancy & Isolation](/docs/concepts/tenancy-and-isolation) — Deep dive into `tenantProvider()` and `TenantScopeManager`.
- [API Reference: `latticejs-core`](/docs/packages/core) — Full type signatures for `Container`, `Scope`, `token`, and providers.
