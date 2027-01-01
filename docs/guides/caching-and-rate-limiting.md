# Caching & Rate Limiting

`latticejs-data` provides `CacheManager` with stampede-protected reads (`getOrSet`), tag-based bulk invalidation, stale-while-revalidate (SWR), and multi-tenant key namespacing. `latticejs-http` pairs that with fixed/sliding window rate limiters backed by memory locally or Redis scripts in clustered deployments.

## Configuring `CacheModule`

Import `CacheModule.forRoot()` once at your root module. Without options it binds `MemoryCacheAdapter`; in multi-pod clusters supply `RedisCacheAdapter` from `latticejs-adapter-redis`.

```ts
import { Module } from "latticejs-core"
import { CacheModule } from "latticejs-data"
import { RedisCacheAdapter } from "latticejs-adapter-redis"

@Module({
  name: "app",
  imports: [
    CacheModule.forRoot({
      defaultTtlMs: 60_000,
      prefix: "app:",
      adapter:
        process.env["REDIS_URL"] !== undefined
          ? new RedisCacheAdapter({ url: process.env["REDIS_URL"] })
          : undefined,
    }),
  ],
})
export class AppModule {}
```

## Stampede Coalescing & Stale-While-Revalidate (`getOrSet`)

Under high concurrency, a naive `get()` -> compute -> `set()` pattern causes cache stampedes: when a popular key expires, hundreds of concurrent requests query the database simultaneously.

`CacheManager.getOrSet()` (`packages/data/src/cache/cache-manager.ts`) coalesces concurrent misses per cache key so only **one** factory runs while sibling callers await the same promise, tracked via `cache.stats` (`hits`, `misses`, `stale`, `coalesced`):

```ts
import { Injectable } from "latticejs-core"
import { CACHE, type CacheManager } from "latticejs-data"

@Injectable({ deps: [CACHE] })
export class CatalogService {
  constructor(private readonly cache: CacheManager) {}

  async getProductCatalog(orgId: string) {
    // Isolate keys cleanly per tenant/organization
    const scoped = this.cache.namespace(orgId)

    return scoped.getOrSet(
      "catalog:v1",
      async () => {
        return fetchCatalogFromPostgres(orgId)
      },
      {
        ttlMs: 30_000,              // Fresh window: 30s
        staleWhileRevalidateMs: 60_000, // Serve stale immediately for +60s while refreshing async
        tags: [`org:${orgId}`, "catalog"],
      },
    )
  }

  async invalidateOrgCatalog(orgId: string): Promise<void> {
    await this.cache.invalidateByTag(`org:${orgId}`)
  }
}
```

### How SWR Refreshes Work Safely

1. When `now <= expiresAt`, `getOrSet()` returns immediately (`hits += 1`).
2. When `expiresAt < now <= staleUntil`, `getOrSet()` returns the stale payload immediately with near-zero latency (`stale += 1`), triggers **at most one** deduplicated background refresh (`#state.refreshing`), and calls `onRefreshError` if background regeneration rejects rather than crashing the request.
3. If `invalidateByTag(...)` or `delete(...)` runs while a factory/refresh is already in flight (`generation` counter bumps), stale in-flight writes never overwrite newer invalidations.

### Choosing Cache Options (`CacheSetOptions`)

- **`ttlMs`:** Time in milliseconds before entry expires (`defaultTtlMs` fallback).
- **`staleWhileRevalidateMs`:** Extra duration past expiry where stale values serve immediately during async refresh.
- **`tags`:** Logical labels indexed by the adapter (`invalidateByTag(tag)` drops all tagged keys in one call).

## Rate Limiting HTTP Routes

Protect endpoints with `rateLimit(options)` globally in `HttpModule.forRoot({ rateLimit })`, on controllers (`@Use(...)`), or on specific functional routes (`routes().post(..., { stages: [rateLimit(...)] })`):

```ts
import { Module } from "latticejs-core"
import { HttpModule } from "latticejs-http"
import { RedisRateLimitStore } from "latticejs-adapter-redis"

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      rateLimit: {
        limit: 120,
        windowMs: 60_000,
        keyBy: (ctx) => ctx.tenant?.id ?? ctx.request.ip,
        store:
          process.env["REDIS_URL"] !== undefined
            ? new RedisRateLimitStore({ url: process.env["REDIS_URL"] })
            : undefined, // Defaults to MemoryRateLimitStore
      },
    }),
  ],
})
export class AppModule {}
```

Responses automatically include standard rate-limit headers (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`), and callers exceeding the quota fail early in stage 5 with HTTP `429 Too Many Requests` + `Retry-After` before touching request-scoped DI or controllers.

## Testing Caching & Coalescing

`createTestCache()` constructs an isolated `CacheManager` over `MemoryCacheAdapter`. Inspect `(await cache.stats()).coalesced` in concurrency tests to verify cache stampedes remain bounded.

## Related Reading

- [Official Data Adapters (`RedisCacheAdapter`)](/docs/adapters/data-adapters) — RESP3 implementation, pipelining, and Redis rate limiting.
- [Multi-Tenancy & Isolation](/docs/concepts/tenancy-and-isolation) — Combining `cache.namespace(tenant.id)` with `Scope.Tenant`.
- [API Reference: `latticejs-data`](/docs/packages/data) — Full signatures for `CacheManager`, `CacheAdapter`, and `CacheStats`.
