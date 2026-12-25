# Reference Examples & ORMs

All four reference applications under `examples/` are tested in Vitest alongside the core packages and work both in-memory and with live infrastructure.

---

## 1. `examples/rest-api`

Modular CRUD REST service wired cleanly around contracts, DTO schemas, caching, and repository persistence.

- Demonstrates: `HttpModule.forRoot({ openapi, security })`, `DatabaseModule`, `CacheModule`, controller routes, typed `dto()` schemas, and CLI inspection via `lattice.config.ts`.
- Run locally:

```bash
pnpm --filter latticejs-example-rest-api start
```

---

## 2. `examples/saas`

Multi-tenant B2B application demonstrating per-tenant DI resolution (`EnterprisePricing` vs `StandardPricing`), tenant registry headers (`x-tenant-id`), Postgres repository storage, and Redis caching.

- Demonstrates:
  - `TenancyModule.forRoot({ resolver: headerResolver("x-tenant-id"), registry, required: true })`
  - Tenant-scoped providers wired through `PRICING_STRATEGY`
  - Optional live backing stores (`SAAS_USE_LIVE_STORES=1`, `PG_URL`, `REDIS_URL`) falling back seamlessly to in-memory stores for local runs and CI.

---

## 3. `examples/event-driven`

End-to-end event-driven order pipeline built on `latticejs-events`, `latticejs-http`, and `latticejs-data`.

- Demonstrates:
  - Typed domain events (`OrderPlaced`, `OrderFulfilled`, `OrderCompensated`)
  - Transactional `Outbox` writes synchronized with domain updates
  - Compensating `WorkflowEngine` steps (`OrderFulfillmentWorkflow`) with rollback handlers
  - Background worker queues (`QueuesModule.forRoot` polling `SendReceiptQueue`)
  - Live WebSocket broadcasts (`OrdersSocket`) registered via `HttpModule.forRoot({ sockets: [OrdersSocket] })`

---

## 4. `examples/orm-integrations`

Typed SQL builders and ORMs execute safely inside LatticeJS transactions without creating duplicate connection pools or bypassing outbox atomicity.

### Drizzle ORM (`src/drizzle-bridge.ts`)

`executeDrizzle(tx, query)` compiles any Drizzle `PgDialect` query via `.toSQL()` and executes it through Lattice's active `Transaction` (`tx.execute`), keeping business writes and `Outbox.publish(..., { transaction: tx })` in one atomic commit/rollback.

### Kysely (`src/kysely-bridge.ts`)

`createKyselyBuilder()` constructs a typed Kysely SQL builder paired with `executeKysely(tx, compiled)` so compiled queries share Lattice's active transaction connection.

### Prisma (`src/prisma-bridge.ts`)

`withPrismaOutbox(prisma, fn)` enrolls `OutboxRecord` persistence inside `prisma.$transaction`, while `prismaOutboxRepository(model)` adapts a Prisma model delegate to `Repository<OutboxRecord>` for relay polling.
