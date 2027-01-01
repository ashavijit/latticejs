# Database Integration & Transactions

`latticejs-data` provides a vendor-neutral `Database` and `Repository<T, Id>` abstraction alongside explicit transaction boundaries, nested SQL savepoints, isolation levels, post-commit hooks (`tx.onCommit`), and clean interop with Postgres, Drizzle ORM, Kysely, and Prisma.

## Registering `DatabaseModule`

Import `DatabaseModule.forRoot()` once at your root module. Omit `adapter` to use `MemoryDatabase` during local prototyping and tests, or pass `PostgresDatabase` from `latticejs-adapter-postgres` in production:

```ts
import { Module } from "latticejs-core"
import { DatabaseModule } from "latticejs-data"
import { PostgresDatabase } from "latticejs-adapter-postgres"

@Module({
  name: "app",
  imports: [
    DatabaseModule.forRoot({
      adapter:
        process.env["DATABASE_URL"] !== undefined
          ? new PostgresDatabase({ url: process.env["DATABASE_URL"], poolSize: 20 })
          : undefined,
    }),
  ],
})
export class AppModule {}
```

`DatabaseModule` automatically binds `DATABASE` globally, hooks `ping()` into `OnHealthCheck` for `/health/ready`, and calls `close()` during `onApplicationShutdown`.

## The `Database` and `Transaction` Contracts

Notice `Repository` methods accept an optional `tx?: Transaction` parameter rather than reading hidden ambient globals. That makes transactional boundaries explicit and readable:

```ts
import { Injectable } from "latticejs-core"
import { DATABASE, type Database, type Repository, RecordNotFound } from "latticejs-data"
import { EVENT_BUS, type EventBus, Outbox, type OutboxRecord } from "latticejs-events"

@Injectable({ deps: [DATABASE, EVENT_BUS] })
export class TransfersService {
  readonly #outbox: Outbox

  constructor(
    private readonly db: Database,
    outboxRepo: Repository<OutboxRecord>,
    bus: EventBus,
  ) {
    this.#outbox = new Outbox(outboxRepo, bus)
  }

  async transfer(fromAccount: string, toAccount: string, cents: number): Promise<void> {
    if (cents <= 0) throw new Error("Amount must be positive")

    await this.db.transaction(
      async (tx) => {
        const debited = await tx.query<{ balance: number }>(
          "UPDATE accounts SET balance = balance - $1 WHERE id = $2 AND balance >= $1 RETURNING balance",
          [cents, fromAccount],
        )
        if (debited.rows.length === 0) {
          throw new RecordNotFound("Source account missing or insufficient balance")
        }

        await tx.execute({
          text: "UPDATE accounts SET balance = balance + $1 WHERE id = $2",
          params: [cents, toAccount],
        })

        // Written in the exact same SQL transaction — rolls back if the commit fails
        await this.#outbox.publish(
          TransferCompleted({ fromAccount, toAccount, cents }),
          { transaction: tx },
        )

        tx.onCommit(async () => {
          // Runs strictly after COMMIT succeeds; never on ROLLBACK
          await this.#outbox.relayOnce()
        })
      },
      { isolation: "serializable" },
    )
  }
}
```

### Nested Savepoints & `runTransaction`

Calling `db.transaction()` inside an existing transaction — or using `runTransaction(driver, fn, { parentTx })` directly — automatically creates named `SAVEPOINT`s (`sp_1`, `sp_2`, ...):
- If an inner block throws and the caller catches it, the savepoint rolls back cleanly (`ROLLBACK TO SAVEPOINT`) without poisoning the outer Postgres transaction.
- If an inner block succeeds, `RELEASE SAVEPOINT` commits into the parent transaction, and registered `onCommit()` callbacks wait until the outermost root transaction commits.

Supported `IsolationLevel` values (`packages/data/src/database/types.ts`): `"read-uncommitted" | "read-committed" | "repeatable-read" | "serializable"`, plus `{ readOnly: true }`.

### Nested Savepoint Pattern with Partial Rollback

```ts
await db.transaction(async (outerTx) => {
  await ordersRepo.create(order, outerTx)

  try {
    // Nested transaction allocates a named savepoint (sp_1)
    await db.transaction(async (innerTx) => {
      await rewardsRepo.creditBonus(order.customerId, 500, innerTx)
    }, { parentTx: outerTx })
  } catch {
    // Inner savepoint rolled back safely; outer order write still commits!
  }
})
```

### Database Error Types

Adapters translate driver error codes into typed domain errors in `packages/data/src/database/errors.ts`:

- `UniqueViolation` (e.g. Postgres `23505`) — duplicate primary or unique key violation
- `RecordNotFound` — missing entity lookup
- `TransactionReadOnly` — write attempted inside `{ readOnly: true }` transaction
- `TransactionSettled` — operation attempted after transaction already committed or rolled back
- `DatabaseError` — base connection/query error carrying underlying driver cause

## Bridging External ORMs Inside Lattice Transactions

You do not need to abandon Drizzle, Kysely, or Prisma to use Lattice transactions and `Outbox`. All three live patterns are verified in `examples/orm-integrations`:

### Drizzle ORM

Compile queries with `PgDialect` and execute through Lattice's `tx.execute`:

```ts
import { PgDialect } from "drizzle-orm/pg-core/dialect"
import type { Transaction } from "latticejs-data"

export async function runDrizzle<T>(tx: Transaction, query: { toSQL(): { sql: string; params: unknown[] } }) {
  const { sql, params } = query.toSQL()
  return (await tx.execute<T>({ text: sql, params })).rows
}
```

### Kysely

Configure Kysely with `DummyDriver` + `PostgresAdapter` + `PostgresQueryCompiler` so Kysely acts purely as a typed SQL AST compiler feeding `tx.execute({ text: compiled.sql, params: compiled.parameters })`.

### Prisma `$transaction`

Wrap Prisma interactive transactions with `OutboxRecord` insertion in `examples/orm-integrations/src/prisma-bridge.ts` (`withPrismaOutbox(prisma, async (tx, publish) => ...)`), ensuring domain writes and outbox events share Prisma's ACID commit boundary.

## Production Connection Pooling & Retry Guidelines

1. **Always register `onError` on `PostgresDatabase`:** Idle pool clients emit `"error"` when Postgres restarts or cloud VPN links drop; supplying `onError: (err) => logger.warn("Idle pool client error", { err })` prevents unhandled Node EventEmitter crashes.
2. **Enforce `statementTimeoutMs` on API pods:** Set `statementTimeoutMs: 5_000` (matching HTTP request timeouts) so runaway analytics queries cancel on the Postgres server rather than exhausting connection pool capacity.
3. **Avoid nested commits inside `tx.onCommit` that throw silently:** `tx.onCommit()` listeners execute strictly after the outermost SQL `COMMIT` succeeds; wrap best-effort side effects like `outbox.relayOnce()` with error logging because SQL state is already durable.
4. **Always pass `tx` explicitly across repository methods:** Repositories never rely on fragile implicit transaction globals; omitting `tx` executes standalone auto-committed statements intentionally.

### Complete Test Recipe Using `createTestDatabase()`

```ts
import { createTestDatabase } from "latticejs-data"

const db = createTestDatabase()
await db.transaction(async (tx) => {
  await tx.execute({ text: "INSERT INTO audit (id) VALUES ($1)", params: ["a_1"] })
  tx.onCommit(() => console.log("Committed audit record a_1"))
})
await db.close()
```

Run `db.ping()` inside custom readiness probes to confirm database connectivity at zero SQL allocation cost, and inspect `db.close()` during shutdown hooks so connection pools close cleanly without leaving dangling sockets behind in tests or pods.

## Related Reading

- [Official Data Adapters (`PostgresDatabase`)](/docs/adapters/data-adapters) — Connection pooling and `PostgresRepository`.
- [Domain Events, Outbox & Sagas](/docs/guides/events-outbox-and-sagas) — Atomic outbox guarantees and idempotent consumers.
- [API Reference: `latticejs-data`](/docs/packages/data) — Full `Database`, `Transaction`, and `Repository` type signatures.
