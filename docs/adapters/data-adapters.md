# Data & Cache Adapters

Production services swap `MemoryDatabase` and `MemoryCacheAdapter` for persistent storage engines without changing repository calls or service tests. LatticeJS ships first-class Postgres (`latticejs-adapter-postgres`) and zero-dependency RESP3 Redis (`latticejs-adapter-redis`) drivers wired straight into `DatabaseModule`, `CacheModule`, and `rateLimit`.

```bash
npm install latticejs-adapter-postgres latticejs-adapter-redis
```

## 1. PostgreSQL Adapter (`latticejs-adapter-postgres`)

Wraps `pg` (`Pool` / `PoolClient` or any custom `SqlExecutor`) behind Lattice's `Database`, `Transaction`, and `Repository` interfaces (`PostgresDatabase`, `PostgresRepository`, `quoteIdentifier`).

### Wiring `PostgresDatabase`

```ts
import { Module } from "latticejs-core"
import { DatabaseModule } from "latticejs-data"
import { PostgresDatabase } from "latticejs-adapter-postgres"

@Module({
  name: "app",
  imports: [
    DatabaseModule.forRoot({
      adapter: new PostgresDatabase({
        connectionString: process.env["DATABASE_URL"],
        max: 20,
        idleTimeoutMillis: 30_000,
      }),
    }),
  ],
})
export class AppModule {}
```

### Nested Savepoints & Typed Repositories

Inside `db.transaction(async (tx) => ..., { isolation, readOnly })`:
- Outermost calls issue `BEGIN` (with optional `ISOLATION LEVEL ...` and `READ ONLY`), committing (`COMMIT`) cleanly on success and running registered `tx.onCommit()` callbacks afterwards.
- Nested calls inside an active `tx` automatically allocate numbered SQL savepoints (`SAVEPOINT sp_1`), executing `RELEASE SAVEPOINT sp_1` on success or `ROLLBACK TO SAVEPOINT sp_1` on error without aborting the outer transaction.
- Postgres error code `23505` is normalized into `UniqueViolation`, and `readOnly` transaction write failures throw `TransactionReadOnly`.
- `PostgresRepository<Row>(db, tableName, columns)` provides parameterized `findById`, `findMany`, `create`, `update`, and `delete` queries with identifier escaping via `quoteIdentifier()` to prevent SQL identifier injection.

```ts
import { PostgresDatabase, PostgresRepository } from "latticejs-adapter-postgres"
import type { OutboxRecord } from "latticejs-events"

const db = new PostgresDatabase({ connectionString: process.env["DATABASE_URL"] })
const outboxRepo = new PostgresRepository<OutboxRecord>(db, "lattice_outbox")

await db.transaction(async (tx) => {
  await outboxRepo.create(record, tx)
})
```

## 2. Zero-Dependency Redis Adapter (`latticejs-adapter-redis`)

Unlike heavier Redis packages, `latticejs-adapter-redis` implements a pure Node socket **RESP wire protocol** encoder/decoder (`encodeCommand`, `RespDecoder`, `RespError`) with zero external npm dependencies.

### Exports & Responsibilities

- **`RedisClient`:** Persistent TCP/TLS socket connection manager supporting automatic reconnects, command pipelining, authentication (`password`, `username`, `db`), Pub/Sub subscriptions, and `ping()` health checks.
- **`RedisCacheAdapter`:** Implements `CacheAdapter` (`get`, `set`, `delete`, `invalidateByTag`, `clear`, `ping`) with serialized metadata preserving `expiresAt` and `staleUntil` timestamps for full Stale-While-Revalidate (`staleWhileRevalidateMs`) support alongside atomic tag indexes.
- **`RedisRateLimitStore`:** Implements distributed fixed/sliding window counters over atomic `INCR` + `PEXPIRE` commands so HTTP rate limiting enforces consistent quotas across horizontally scaled containers.
- **`RedisEventBridge`:** Broadcasts local `EventBus` domain events across cluster instances via Redis Pub/Sub (documented in [Messaging Bridges](/docs/adapters/messaging-adapters)).

### Combined SaaS Configuration Example

```ts
import { Module } from "latticejs-core"
import { CacheModule, DatabaseModule } from "latticejs-data"
import { HttpModule } from "latticejs-http"
import { PostgresDatabase } from "latticejs-adapter-postgres"
import { RedisCacheAdapter, RedisRateLimitStore } from "latticejs-adapter-redis"

const redisUrl = process.env["REDIS_URL"] ?? "redis://127.0.0.1:6379"

@Module({
  name: "app",
  imports: [
    DatabaseModule.forRoot({
      adapter: new PostgresDatabase({ connectionString: process.env["DATABASE_URL"]! }),
    }),
    CacheModule.forRoot({
      defaultTtlMs: 30_000,
      adapter: new RedisCacheAdapter({ url: redisUrl, keyPrefix: "prod:" }),
    }),
    HttpModule.forRoot({
      port: 3000,
      rateLimit: {
        limit: 200,
        windowMs: 60_000,
        store: new RedisRateLimitStore({ url: redisUrl }),
      },
    }),
  ],
})
export class AppModule {}
```

## Health Checks & Connection Draining

Passing `PostgresDatabase` into `DatabaseModule` and `RedisCacheAdapter` into `CacheModule` registers their `ping()` and `close()` methods automatically onto `OnHealthCheck` (`/health/ready`) and `onApplicationShutdown`, preventing pod termination from dropping active SQL transactions or leaving open TCP sockets.

## Related Reading

- [Database Integration & Transactions](/docs/guides/database-and-transactions) — Complete transaction, Drizzle, Kysely, and Prisma usage guide.
- [Caching & Rate Limiting](/docs/guides/caching-and-rate-limiting) — Stampede coalescing (`getOrSet`) and SWR tuning.
- [Reference Example: `examples/saas`](/docs/getting-started/examples) — Toggle between in-memory doubles and live Postgres/Redis.
