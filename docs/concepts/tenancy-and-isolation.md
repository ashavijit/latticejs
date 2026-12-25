# Multi-Tenancy and Isolation

First-class multi-tenancy isolates tenant configuration, DI providers, cache keys, and async event correlation across every request.

**Packages:** `latticejs-core` (`TenancyModule`), `latticejs-data`, `latticejs-http`

---

## Configuring TenancyModule

Register `TenancyModule.forRoot()` in your root module with one of the built-in resolvers (`headerResolver`, subdomain, path, or query resolvers) and a tenant registry:

```ts
import { createTenant, headerResolver, Module, TenancyModule } from "latticejs-core"

@Module({
  name: "app",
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
})
export class AppModule {}
```

---

## Per-tenant providers & fallback advisory

Services bound with tenant variants (`variant-without-fallback` checked by `lattice doctor`) swap behavior cleanly per tenant without polluting business logic with `if (tenant === ...)` branches:

- Enterprise tenants can resolve a dedicated `EnterprisePricing` provider while starter tenants receive `StandardPricing`.
- `lattice doctor` checks every variant provider and warns if any tenant-scoped binding lacks a safe fallback implementation.
- Cache entries under `CacheModule` automatically namespace keys by tenant ID when a tenant context is active.
