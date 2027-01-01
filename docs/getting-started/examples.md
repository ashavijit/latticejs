# Reference Examples

The repository ships four complete reference applications under `examples/`. All four compile cleanly with `tsc`, run against Vitest integration suites in CI, expose `lattice.config.ts` where applicable, and run identically in-memory locally or against real infrastructure containers.

## 1. `examples/rest-api` — Modular Contracted CRUD API

A clean baseline REST service illustrating modular separation, DTO contracts, caching, persistence, security headers, and OpenAPI 3.1 emission.

- **Key concepts demonstrated:**
  - Vertical slicing (`src/users/users.module.ts`, `users.controller.ts`, `users.service.ts`, `users.dto.ts`)
  - `HttpModule.forRoot({ port: 3000, security: {}, openapi: { path: "/openapi.json" } })`
  - `DatabaseModule.forRoot()` + `CacheModule.forRoot()`
  - Strict validation rejecting bad payloads with structured `422 Unprocessable Entity` issue paths
- **Files:** `examples/rest-api/src/app.module.ts`, `examples/rest-api/src/users/*`, `examples/rest-api/tests/rest-api.test.ts`

```bash
pnpm --filter latticejs-example-rest-api start
npx vitest run examples/rest-api
```

## 2. `examples/saas` — Multi-Tenant Isolation & Live Postgres/Redis

A multi-tenant B2B workspace API proving how tenant-scoped DI, per-tenant strategy overrides, and namespaced caches compose cleanly behind `TenancyModule`.

- **Key concepts demonstrated:**
  - `TenancyModule.forRoot({ resolver: headerResolver("x-tenant-id"), registry: [createTenant("acme", { tier: "enterprise" }), createTenant("globex", { tier: "starter" })], required: true })`
  - `tenantProvider({ provide: PRICING_STRATEGY, byTenant: { acme: EnterprisePricing }, fallback: StandardPricing })` producing explicit graph variant nodes (`acme` vs `fallback`)
  - `ProjectsController` declared at `Scope.Request` injecting `Scope.Tenant` `ProjectsService` while `Application.create` enforces zero scope widening
  - Seamless toggle between in-memory test doubles and live `PostgresDatabase` (`PG_URL`) + `RedisCacheAdapter` (`REDIS_URL`) when `SAAS_USE_LIVE_STORES=1`

```bash
# Run in-memory integration test
npx vitest run examples/saas

# Run with real Postgres + Redis containers
SAAS_USE_LIVE_STORES=1 \
PG_URL="postgres://postgres:postgres@127.0.0.1:5432/lattice" \
REDIS_URL="redis://127.0.0.1:6379" \
pnpm --filter latticejs-example-saas start
```

## 3. `examples/event-driven` — Multi-Module Outbox, Sagas, Queues & WebSockets

Our flagship production blueprint demonstrating asynchronous domain coordination across three domain modules (`OrdersModule`, `BillingModule`, `NotificationsModule`):

- **Key concepts demonstrated:**
  - **Atomic Outbox writes:** `OrdersService.createOrder()` inserts an order row and calls `outbox.publish(OrderPlaced(...), { transaction: tx })` inside the same database transaction — rolling back `failAfterWrite: "abort"` leaves zero orphaned outbox rows.
  - **Compensating Sagas:** `OrderFulfillmentWorkflow` executes `reserve-inventory -> charge-payment -> create-shipment` and unwinds inventory automatically in reverse order when card payment declines. `InvoiceSettlementWorkflow` triggers off `SettlementScheduled`.
  - **Tenant Fee Policy:** `BillingService` (`Scope.Tenant`) resolves `FeePolicy` (`@vip` vs fallback) per tenant.
  - **Background Job Queues:** `SendReceiptQueue` (`concurrency: 2`) and `WebhookDispatchQueue` (`concurrency: 4`).
  - **RFC 6455 WebSockets:** `/ws/orders` and `/ws/audit` emit real-time room broadcasts on fulfillment/compensation.
  - **Zero-warning Graph + AsyncAPI 3.0:** Every HTTP endpoint carries `@Contract(...)`, `runDoctor(graph)` reports zero warnings, and `asyncApiDocument(graph)` exports complete channels and DTO schemas.

```bash
npx vitest run examples/event-driven

# Inspect static AOT build & interactive local Devtools explorer
cd examples/event-driven
npx lattice build --static
npx lattice ui
# Open http://127.0.0.1:4100/__lattice
```

## 4. `examples/orm-integrations` — Drizzle, Kysely & Prisma inside Lattice Transactions

Demonstrates how external query builders and ORMs share a single SQL `Transaction` boundary with Lattice `Outbox` without creating competing connection pools:

- **Drizzle (`src/drizzle-bridge.ts`):** Uses `PgDialect` (`query.toSQL()`) passed into `tx.execute({ text: compiled.sql, params: compiled.params })`.
- **Kysely (`src/kysely-bridge.ts`):** Builds queries against `DummyDriver` + `PostgresQueryCompiler` (`createKyselyBuilder()`) and executes compiled queries via `tx.execute(...)`.
- **Prisma (`src/prisma-bridge.ts`):** `withPrismaOutbox(prisma, fn)` wraps Prisma `$transaction(async (tx) => ...)` alongside `prismaOutboxRepository` so outbox rows commit atomically inside Prisma's interactive transaction.

```bash
npx vitest run examples/orm-integrations
```

## Running All Examples Together & Troubleshooting

Execute every example suite across the workspace from repository root after building workspace artifacts:

```bash
pnpm build
npx vitest run examples/rest-api examples/saas examples/event-driven examples/orm-integrations
```

### Live Postgres + Redis Docker Quickstart for `examples/saas`

When validating savepoint transactions and RESP3 caching locally against live servers rather than memory doubles:

```bash
docker run -d --name lattice-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=lattice -p 5432:5432 postgres:16-alpine
docker run -d --name lattice-redis -p 6379:6379 redis:7-alpine

SAAS_USE_LIVE_STORES=1 \
PG_URL="postgres://postgres:postgres@127.0.0.1:5432/lattice" \
REDIS_URL="redis://127.0.0.1:6379" \
npx vitest run examples/saas
```

### Inspecting Any Example Graph Visually

Every example containing `lattice.config.ts` (`rest-api`, `saas`, `event-driven`) supports CLI graph commands:

```bash
# Static AST build + Devtools SPA in event-driven
cd examples/event-driven
npx tsx ../../packages/cli/dist/bin.js build --static --no-metadata
npx tsx ../../packages/cli/dist/bin.js graph --format=mermaid
npx tsx ../../packages/cli/dist/bin.js ui --port=4100
```

Expected artifacts written to `examples/event-driven/dist/`:
- `graph.json` (`10` modules, `21` providers, `14` routes/sockets, `4` events, `2` workflows, `2` queues, `42` dependency edges)
- `aot.manifest.json` (`sha256:...` checksum + `10`-stage deterministic topological initialization order)
- `openapi.json` (generated by `lattice openapi`) and `asyncapi.json` (generated by `lattice asyncapi`)

### Curl Smoke Requests Against `examples/event-driven`

Once booted via `pnpm --filter latticejs-example-event-driven start` on port `3002`:

```bash
# Place a valid order triggering Outbox -> Saga -> Receipt Queue -> WebSocket broadcast
curl -s -X POST http://localhost:3002/orders \
  -H "content-type: application/json" \
  -d '{"customerEmail":"buyer@acme.io","sku":"sku-pro","quantity":1,"amountCents":4900,"cardToken":"tok_valid"}'

# Check health readiness and live ledger totals
curl -s http://localhost:3002/orders/stats
curl -s http://localhost:3002/health/ready
```

## Verified Commands Matrix

| Blueprint | Modules | Transports & Drivers | Test Verification Command |
| --- | --- | --- | --- |
| `rest-api` | `app`, `users` | HTTP + OpenAPI + Memory DB/Cache | `npx vitest run examples/rest-api` |
| `saas` | `app`, `projects` | HTTP + Tenancy + Postgres/Redis adapters | `npx vitest run examples/saas` |
| `event-driven` | `app`, `orders`, `billing`, `notifications` | HTTP + WS + Outbox + Sagas + Queues | `npx vitest run examples/event-driven` |
| `orm-integrations` | Bridge helpers | Drizzle, Kysely, Prisma | `npx vitest run examples/orm-integrations` |

## Related Reading

- [Database & Transactions Guide](/docs/guides/database-and-transactions) — Detailed ORM bridge walkthroughs and savepoints.
- [Events, Outbox & Sagas Guide](/docs/guides/events-outbox-and-sagas) — Deep dive into idempotency and compensating workflows.
- [Tenancy & Isolation](/docs/concepts/tenancy-and-isolation) — How `saas` resolves tenants and caches scoped providers.
