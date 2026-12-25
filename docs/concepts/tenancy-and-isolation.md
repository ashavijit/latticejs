# Multi-Tenancy and Isolation

LatticeJS treats multi-tenancy as a first-class runtime primitive rather than an afterthought glued into request middleware. Active tenant identity isolates dependency injection containers, database repositories, cache keys, and async event correlations end to end.

**Packages:** `latticejs-core` (`TenancyModule`, `createTenant`, `headerResolver`), `latticejs-data` (`CacheModule`), `latticejs-http`

---

## 1. Configuring TenancyModule and Resolvers

Configure `TenancyModule.forRoot()` with any built-in tenant resolver (header, subdomain, path prefix, query param, JWT claim, or custom predicate) and a strict registry:

```ts
import { createTenant, headerResolver, Module, Scope, Injectable, TenancyModule } from "latticejs-core"

@Injectable({ scope: Scope.TENANT })
export class PricingStrategy {
  discountPct() {
    return 0
  }
}

@Module({
  name: "saas",
  imports: [
    TenancyModule.forRoot({
      resolver: headerResolver("x-tenant-id"),
      registry: [
        createTenant("acme", { tier: "enterprise" }),
        createTenant("globex", { tier: "starter" }),
      ],
      required: true,
    }),
  ],
  providers: [PricingStrategy],
})
export class SaasModule {}
```

When `required: true` is configured, incoming HTTP requests missing a resolvable or registered tenant identifier are rejected automatically before invoking controller handlers.

---

## 2. Per-Tenant Provider Variants and Advisory Rules

Because `Scope.TENANT` instances are keyed and lifecycle-managed per tenant ID inside `ScopeManager`, enterprise tenants can resolve specialized providers (`EnterprisePricing`) while standard tenants resolve default implementations cleanly:

- **Scope widening guard:** Bootstrap graph validation guarantees no `SINGLETON` can accidentally capture a `TENANT`-scoped service (`Singleton -> Tenant` throws immediately at boot).
- **`variant-without-fallback` check:** `lattice doctor` inspects tenant-scoped variant maps and emits an advisory warning if a provider configures tenant overrides without a safe default fallback binding.
- **Automatic cache namespacing:** `CacheModule` automatically includes the active tenant prefix inside Redis and memory keys, eliminating accidental cross-tenant reads under shared clusters.
- **Event correlation propagation:** Events emitted inside a tenant request automatically capture tenant metadata inside `EventInstance.correlation`, carrying isolation seamlessly across async boundaries.
