# Caching and Database Transactions

`latticejs-data` implements stampede-safe caching and a savepoint transaction coordinator once against narrow driver contracts — meaning in-memory unit tests and live Postgres/Redis deployments execute identical ordering, invalidation, and rollback rules.

**Package:** `latticejs-data` · **Adapters:** `latticejs-adapter-postgres`, `latticejs-adapter-redis`

---

## 1. Stampede-Safe Caching (`CacheModule`)

High-concurrency endpoints suffer from thundering herds when a popular cache entry expires simultaneously under hundreds of callers. `CacheModule` prevents duplicate upstream work through singleflight request coalescing:

- **Singleflight deduplication:** Concurrent misses for the same key await one shared loader promise rather than slamming Postgres.
- **Tag-based invalidation:** Associate cached entries with semantic tags (e.g. `["user:42", "org:acme"]`) to invalidate related views atomically after mutations.
- **Stale-While-Revalidate (SWR):** Serve stale values immediately within a grace window while triggering asynchronous background refresh.
- **Automatic tenant partitioning:** When `TenancyModule` is active, keys automatically incorporate the active tenant prefix to prevent cross-tenant cache bleed.

```ts
const profile = await cache.remember(
  `user:${id}`,
  () => userRepo.findById(id),
  { ttlMs: 30_000, swrMs: 10_000, tags: [`user:${id}`] },
)
```

---

## 2. Savepoint Transactions & Hooks (`DatabaseModule`)

Instead of reimplementing transaction semantics in each database adapter, `runTransaction` manages commit/rollback lifecycle, nested savepoints, double-settlement guards, and post-commit callbacks around any `TransactionDriver` (`PostgresDatabase` or memory test driver):

```ts
import { runTransaction } from "latticejs-data"

await runTransaction(database, async (tx) => {
  await tx.execute({
    text: "INSERT INTO ledger_entries (id, amount) VALUES ($1, $2)",
    params: [entryId, 5000],
  })

  tx.onCommit(async () => {
    await metrics.increment("ledger.committed")
  })

  // Nested calls safely create PostgreSQL SAVEPOINTs instead of nesting BEGIN:
  await runTransaction(tx, async (nestedTx) => {
    await nestedTx.execute({
      text: "UPDATE accounts SET updated_at = NOW() WHERE id = $1",
      params: [accountId],
    })
  })
})
```

ORM query builders (**Drizzle**, **Kysely**, **Prisma**) plug straight into `tx.execute()` via clean helpers under `examples/orm-integrations/`.
