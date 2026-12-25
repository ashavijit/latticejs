# Caching and Database Transactions

`latticejs-data` implements stampede-safe caching and a savepoint transaction engine once against narrow driver interfaces — so in-memory tests and live Postgres/Redis behave identically.

**Package:** `latticejs-data` · **Adapters:** `latticejs-adapter-postgres`, `latticejs-adapter-redis`

---

## Stampede-safe caching (`CacheModule`)

- **Singleflight deduplication:** Concurrent cache misses for the same key share one upstream loader execution.
- **Tags & invalidation:** Group keys by logical tag (`users`, `org:acme`) to invalidate cohorts in one call.
- **Stale-while-revalidate (SWR):** Serve fresh-enough cached payloads immediately while refreshing asynchronously in the background.
- **Tenant namespacing:** Active tenant IDs automatically partition cache entries to eliminate cross-tenant data leaks.

---

## Nested savepoints & hooks (`DatabaseModule`)

`runTransaction` handles ordering, nested savepoints, `onCommit` / `onRollback` callbacks, and double-settlement guards against `TransactionDriver`:

- Runs with `InMemoryRepository` / memory transaction driver in unit tests.
- Backs onto `PostgresDatabase` (`statement_timeout`, `SAVEPOINT`, `RELEASE SAVEPOINT`) in production, and seamlessly bridges compiled SQL queries from **Drizzle**, **Kysely**, and **Prisma**.
