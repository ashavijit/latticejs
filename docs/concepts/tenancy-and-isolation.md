# Multi-Tenancy & Isolation

LatticeJS elevates multi-tenancy from ad-hoc middleware into first-class runtime primitives across DI resolution, request context, database pools, and cache keys. One deployment serves isolated customers without cross-tenant leaks or hidden global state.

## Enabling Tenancy (`TenancyModule.forRoot`)

Import `TenancyModule.forRoot()` once inside your root `AppModule`. It registers `TENANCY_OPTIONS`, `TENANT_REGISTRY`, `TENANT_RESOLVER`, `TenantScopeManager`, and a request-scoped `TENANT` token (`Scope.Request`), and instructs `HttpTransport` automatically to resolve tenants on every inbound request.

```ts
import {
  compositeResolver,
  claimResolver,
  createTenant,
  headerResolver,
  Module,
  subdomainResolver,
  TenancyModule,
} from "latticejs-core"

@Module({
  name: "app",
  imports: [
    TenancyModule.forRoot({
      resolver: compositeResolver([
        claimResolver("org_id"),
        headerResolver("x-tenant-id"),
        subdomainResolver({ baseDomain: "app.example.com" }),
      ]),
      registry: [
        createTenant("acme", { tier: "enterprise", metadata: { plan: "annual" } }),
        createTenant("globex", { tier: "starter" }),
      ],
      scopes: {
        maxTenants: 250,
        idleTimeoutMs: 600_000,
      },
      required: true, // Reject requests lacking a known active tenant
    }),
  ],
})
export class AppModule {}
```

### Configuration Options (`TenancyOptions`)

| Field | Default | Description |
| --- | --- | --- |
| `registry` | *Required* | `TenantRegistry` implementation (database/Redis backed) or plain `Tenant[]` wrapped in `InMemoryTenantRegistry` |
| `resolver` | *Required* | Resolver extracting candidate `tenantId` from request headers, path, subdomain, JWT claims, or custom logic |
| `scopes` | LRU defaults | `TenantScopeManagerOptions`: `maxTenants` capacity and `idleTimeoutMs` before calling `dispose()` on tenant instances |
| `required` | `true` | Rejects unresolved work instead of silently falling back to a default tenant (prevents accidental data leaks) |
| `defaultTenant` | `undefined` | Fallback `Tenant` used only when `required: false` and no identifier was supplied |

## Built-In Tenant Resolvers

Five resolvers ship directly in `latticejs-core`:

1. **`headerResolver(names)`** — Reads a header string or ordered list of fallback headers (for example `headerResolver(["x-tenant-id", "x-org-id"])`).
2. **`subdomainResolver({ baseDomain })`** — Extracts the tenant prefix from `Host` (for example `acme.app.example.com -> "acme"`).
3. **`pathResolver(options)`** — Extracts tenant segment from URL prefixes (for example `/t/:tenant/projects`).
4. **`claimResolver(claimName)`** — Extracts tenant id from `ctx.user[claimName]` populated by authentication middleware.
5. **`compositeResolver([...resolvers])`** — Evaluates resolvers in order and accepts the first match.

## Per-Tenant DI Implementations (`tenantProvider`)

Rather than scattering `if (tenant.id === "acme")` branches across controllers and services, register per-tenant implementations behind a single token via `tenantProvider()`. Every variant is emitted as a real `VariantMap` node in `ApplicationGraph`:

```ts
import { defineService, Scope, tenantProvider, token } from "latticejs-core"

export interface PricingStrategy {
  calculateCents(seats: number): number
}

export const PRICING_STRATEGY = token<PricingStrategy>("PricingStrategy")

export const StandardPricing = defineService({
  name: "StandardPricing",
  factory: () => ({ calculateCents: (seats: number) => seats * 1500 }),
})

export const EnterprisePricing = defineService({
  name: "EnterprisePricing",
  factory: () => ({ calculateCents: (seats: number) => seats * 950 }),
})

export const PricingProvider = tenantProvider({
  provide: PRICING_STRATEGY,
  byTenant: { acme: EnterprisePricing },
  fallback: StandardPricing,
})
```

Any service that injects `PRICING_STRATEGY` should run in `Scope.Tenant` or `Scope.Request` (`@Injectable({ scope: Scope.Tenant, deps: [PRICING_STRATEGY] })`), and consuming controllers must be `Scope.Request` (`@Controller("/projects", { scope: Scope.Request })`) so a singleton never captures one tenant's instance across requests.

## Namespaced Databases, Caches & Tenant Helpers

Inside handlers and services:
- **`requireTenant()`** returns the active `Tenant` (or throws `LATTICE_CONTEXT_UNAVAILABLE` if called outside tenant-bound execution).
- **`currentTenant()`** safely returns `Tenant | undefined`.
- **Cache isolation:** Call `cache.namespace(tenant.id)` to prefix keys per tenant cleanly (`"acme:projects:list"` vs `"globex:projects:list"`).
- **Per-tenant database (`TENANT_DATABASE`):** Bind a `Scope.Tenant` database factory when tenants use isolated Postgres schemas or databases, implementing `Disposable` (`dispose()`) so connections close when evicted from `TenantScopeManager`.

```ts
import { Injectable, Scope, TENANT, type Tenant } from "latticejs-core"
import { CACHE, type CacheManager } from "latticejs-data"

@Injectable({ scope: Scope.Tenant, deps: [TENANT, CACHE] })
export class ProjectsService {
  readonly #tenantCache: CacheManager

  constructor(private readonly tenant: Tenant, cache: CacheManager) {
    this.#tenantCache = cache.namespace(tenant.id)
  }

  async listProjects() {
    return this.#tenantCache.getOrSet("list", () => loadProjectsFor(this.tenant.id), { ttlMs: 30_000 })
  }
}
```

## Database & Registry Lifecycle Inside Multi-Tenant Apps

### Implementing a Custom Asynchronous `TenantRegistry`

Real B2B deployments store tenant plans, connection URLs, and suspension flags in Postgres or Redis rather than static arrays. Implement `TenantRegistry` (`find(id): Promise<Tenant | undefined>`) and wire it into `TenancyModule.forRoot({ registry })`:

```ts
import { createTenant, type Tenant, type TenantRegistry } from "latticejs-core"
import type { Database } from "latticejs-data"

export class PostgresTenantRegistry implements TenantRegistry {
  constructor(private readonly db: Database) {}

  async find(id: string): Promise<Tenant | undefined> {
    const res = await this.db.query<{ id: string; tier: string; status: "active" | "suspended" }>({
      text: "SELECT id, tier, status FROM tenants WHERE id = $1 LIMIT 1",
      params: [id],
    })
    const row = res.rows[0]
    if (row === undefined) return undefined
    return createTenant(row.id, { tier: row.tier, status: row.status })
  }
}
```

When `loadTenant()` runs on each inbound request:
1. Missing tenants reject cleanly (`LATTICE_NOT_FOUND` -> HTTP `404`) instead of silently routing traffic to a fallback customer.
2. Non-active tenants (`status: "suspended"` or `"disabled"`) fail `isServable(tenant)` immediately with explicit status metadata before controllers or databases run.

### Per-Tenant Memory Bounds & Eviction (`TenantScopeManager`)

Each active tenant owns a dedicated `Scope.Tenant` container cache inside `TenantScopeManager`. To prevent unbounded memory growth in SaaS deployments hosting thousands of inactive workspaces:
- Configure `scopes: { maxTenants: 250, idleTimeoutMs: 600_000 }` on `TenancyModule.forRoot()`.
- When capacity fills or idle timers expire, `TenantScopeManager` evicts the least-recently-used tenant scope and runs `container.closeScope()` — invoking `dispose()` on every disposable service (such as per-tenant Postgres pools or open buffers) in strict reverse creation order.
- A subsequent request for an evicted tenant seamlessly opens a fresh `Scope.Tenant` container instance without restarting the pod.

## Related Reading

- [Modules & Dependency Injection](/docs/concepts/modules-and-di) — Scope rank checking (`Tenant` rank 2 vs `Request` rank 3).
- [Reference Examples (`examples/saas`)](/docs/getting-started/examples) — Working Postgres + Redis multi-tenant blueprint.
- [API Reference: `latticejs-core`](/docs/packages/core) — Signatures for `loadTenant`, `TenantScopeManager`, and resolvers.
