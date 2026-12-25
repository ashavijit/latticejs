# Data and Cache Adapters

Production Postgres and Redis drivers for `latticejs-data` and `latticejs-events`. Both drivers plug cleanly into `DatabaseModule.forRoot()` and `CacheModule.forRoot()` without tying domain services or repository tests to live database SDKs.

**Packages:** `latticejs-adapter-postgres`, `latticejs-adapter-redis` (`v0.1.0`)

---

## 1. `latticejs-adapter-postgres` (`pg` Pool, Savepoints & Repository)

Built on top of `pg`, `PostgresDatabase` implements Lattice's `TransactionDriver` contract so `runTransaction()`, nested savepoints, `statement_timeout`, and `onCommit` / `onRollback` hooks execute with deterministic SQL semantics.

```ts
import { Module } from "latticejs-core"
import { DatabaseModule, runTransaction } from "latticejs-data"
import { PostgresDatabase, PostgresRepository, quoteIdentifier } from "latticejs-adapter-postgres"

const pg = new PostgresDatabase({
  connectionString: process.env["PG_URL"]!,
  max: 20,
  statementTimeoutMs: 5000,
})

@Module({
  name: "app",
  imports: [DatabaseModule.forRoot({ adapter: pg })],
})
export class AppModule {}
```

**Exports verified from `latticejs-adapter-postgres`:**
- `PostgresDatabase` & `type PostgresDatabaseOptions`
- `PostgresRepository` — quoted-identifier CRUD repository (`quoteIdentifier`) safe against reserved column names and tenant schema separation
- `type SqlExecutor` — shared execution signature compatible with raw SQL, Drizzle (`tx.execute`), Kysely, and Prisma bridges

---

## 2. `latticejs-adapter-redis` (Zero-Dep RESP Client, Cache, Rate Limit & Events)

Speaks the Redis RESP wire protocol directly with **zero external runtime dependencies**, providing three distinct infrastructure capabilities:

1. **`RedisCacheAdapter`:** Backs `CacheModule` with stampede-safe get-or-load coordination, tag invalidation sets, Stale-While-Revalidate (SWR), and automatic tenant namespace prefixing.
2. **`RedisRateLimitStore`:** Enforces cost-aware token bucket rate limits atomically across worker processes using an embedded Lua script.
3. **`RedisEventBridge`:** Bridges in-process `EventBus` emissions across multiple instances using Redis Pub/Sub channels.

```ts
import { RedisCacheAdapter, RedisClient, RedisEventBridge, RedisRateLimitStore } from "latticejs-adapter-redis"
import { CacheModule } from "latticejs-data"

const cacheAdapter = new RedisCacheAdapter({ url: process.env["REDIS_URL"]! })

CacheModule.forRoot({
  adapter: cacheAdapter,
  defaultTtlMs: 30_000,
})
```

---

## Local Testing & CI Parity

When `REDIS_URL` or `PG_URL` is omitted (for example in unit suites), `DatabaseModule.forRoot()` and `CacheModule.forRoot()` default cleanly to serialized memory drivers so test logic runs identically without external containers.
