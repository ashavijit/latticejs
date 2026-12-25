# Data & Cache Adapters

Production storage and caching drivers for `latticejs-data`, implementing savepoint transactions, quoted identifiers, RESP pipelining, tag invalidation, and distributed rate limiting.

---

## `latticejs-adapter-postgres`

`pg`-backed `Database` driver with nested savepoint transactions, `statement_timeout`, and quoted-identifier CRUD repositories.

```ts
import { PostgresDatabase } from "latticejs-adapter-postgres"
import { DatabaseModule } from "latticejs-data"

DatabaseModule.forRoot({
  adapter: new PostgresDatabase({ connectionString: process.env["PG_URL"]! }),
})
```

Exports: `PostgresDatabase`, `PostgresRepository`, `quoteIdentifier`, `type PostgresDatabaseOptions`, `type SqlExecutor`.

---

## `latticejs-adapter-redis`

Zero-dependency RESP protocol client providing a stampede-safe cache backend (`RedisCacheAdapter`), cost-aware Lua rate-limit store (`RedisRateLimitStore`), and pub/sub event bridge (`RedisEventBridge`).

```ts
import { RedisCacheAdapter, RedisRateLimitStore } from "latticejs-adapter-redis"
import { CacheModule } from "latticejs-data"

CacheModule.forRoot({
  adapter: new RedisCacheAdapter({ url: process.env["REDIS_URL"] }),
})
```

Exports: `RedisClient`, `RedisCacheAdapter`, `RedisRateLimitStore`, `RedisEventBridge`, `RespDecoder`, `RespError`, `encodeCommand`.
