---
title: "Revamping an Example App: Scaling Orders into Multi-Module Outbox, Sagas & Live Devtools"
description: "How we upgraded examples/event-driven from a minimal demo into a multi-module system with transactional outbox, tenant fee policies, dual workflows, queues, WebSockets, and live Devtools telemetry."
date: "2026-12-26"
tags: "examples, event-driven, outbox, sagas, devtools, multi-tenancy"
series: "Architecture"
part: 4
---

# Revamping an Example App: Scaling Orders into Multi-Module Outbox, Sagas & Live Devtools

Toy todo-list examples hide the exact architectural failures production TypeScript teams hit three months into a project: dual-write bugs between Postgres and event buses, partial failures mid-checkout requiring reverse compensation, accidental tenant scope leaks across modules, and stale Swagger documentation.

To stress-test every layer of LatticeJS together — and give developers a copyable blueprint — we revamped [`examples/event-driven`](https://github.com/ashavijit/latticejs/tree/main/examples/event-driven) from a minimal single-controller demo into a cohesive **10-module, 21-provider, 14-route, zero-warning event-driven backend**.

## Before vs After Architecture

Originally, the example only wired an `OrdersService`, one workflow, one queue, and two uncontracted endpoints (`POST /orders`, `GET /orders/:id`). In the revamped architecture, domains split cleanly across bounded modules inside `src/app.module.ts`:

```text
AppModule
├── Infrastructure (global: true)
│   ├── DatabaseModule       (in-memory or Postgres savepoints)
│   ├── EventsModule         (OrderPlaced, OrderFulfilled, OrderCompensated, SettlementScheduled)
│   ├── QueuesModule         (send-receipt [2 workers], webhook-dispatch [4 workers])
│   ├── WorkflowsModule      (order-fulfillment, invoice-settlement)
│   └── HttpModule           (14 HTTP + WS endpoints + /openapi.json + health probes)
├── OrdersModule             (OrdersService, OrdersLedger, OrderProjectionHandlers, OrdersController)
├── BillingModule            (Scope.Tenant FEE_POLICY [@vip vs fallback], BillingService, BillingController)
└── NotificationsModule      (NotificationSubscribers, NotificationsController)
```

## 1. Guaranteeing Zero Scope Leaks Across Tenant Billing

Adding multi-tenant settlement fees immediately exercises LatticeJS's scope safety validator. In `src/billing.module.ts`, `FEE_POLICY` uses `tenantProvider()` to resolve `2.90%` fees for standard customers and `1.40%` for `@vip` tenants:

```ts
export const FEE_POLICY = token<{ feeBps: number; tier: string }>("FeePolicy")

const StandardFeePolicy = defineService({
  name: "StandardFeePolicy",
  factory: () => ({ feeBps: 290, tier: "standard" }),
})

const VipFeePolicy = defineService({
  name: "VipFeePolicy",
  factory: () => ({ feeBps: 140, tier: "vip" }),
})

const FeePolicy = tenantProvider({
  provide: FEE_POLICY,
  byTenant: { vip: VipFeePolicy },
  fallback: StandardFeePolicy,
})
```

When we initially left `@Injectable({ deps: [FEE_POLICY, EVENT_BUS] })` on `BillingService` as default `Scope.Singleton`, `Application.create()` refused to start with a clear safety diagnosis:

```text
LATTICE_SCOPE_WIDENING
BillingService is singleton-scoped but depends on FeePolicy, which is tenant-scoped.
```

Setting `scope: Scope.Tenant` on `BillingService` and `{ scope: Scope.Request }` on `BillingController` resolved the graph invariant cleanly — and `BillingModule` compiled cleanly with zero captive state bugs.

## 2. Atomic Outbox Writes Paired with Reverse LIFO Compensation

Inside `src/orders.service.ts`, order creation inserts into `orders` and appends an `OutboxRecord` inside the same database transaction:

```ts
return this.#db.transaction(async (tx) => {
  const order = await this.#ordersRepo.create({ id: orderId, status: "pending", ...input }, tx)
  await this.#outbox.publish(OrderPlaced({ orderId: order.id, ...input }), { transaction: tx })
  if (input.failAfterWrite === "abort") throw new Error("Simulated transaction abort")
  return order
})
```

Our integration suite (`tests/event-driven.test.ts`) proves three hard production paths end-to-end:
1. **Happy path:** Transaction commits -> `Outbox` relays `OrderPlaced` -> `OrderFulfillmentWorkflow` reserves inventory, charges payment, creates shipment -> enqueues `SendReceiptQueue` -> pushes live frame over `/ws/orders`.
2. **Rollback path (`failAfterWrite: "abort"`):** Database aborts transaction -> both order row and outbox event vanish atomically -> `orders.pendingOutbox()` stays empty and inventory remains untouched.
3. **Saga compensation path (`cardToken: "decline"`):** Step 1 (`reserve-inventory`) deducts stock; Step 2 (`charge-payment`) fails -> `WorkflowEngine` automatically executes `compensate()` on Step 1 in reverse order, emits `OrderCompensated`, updates order status, and notifies connected WebSocket clients.

## 3. Enforcing 100% Contract Hygiene & Inspecting Live on `lattice ui`

When adding list/stats/outbox inspection routes (`GET /orders`, `GET /orders/stats`, `GET /orders/outbox/pending`, `GET /payments/ledger`, `GET /notifications/deliveries`), running Vitest + `runDoctor(server.app.graph)` caught missing DTO response schemas via `"uncontracted-route"`. Attaching `array(OrderDto)`, `OrderStatsDto`, `array(OutboxEntryDto)`, `array(SettlementDto)`, and `array(DeliveryDto)` brought warnings down to **0**, while populating both `/openapi.json` and `asyncApiDocument()` (`3.0.0`).

Running the CLI directly inside `examples/event-driven` shows how clean AOT and visual Devtools work together:

```bash
cd examples/event-driven

# Zero-side-effect static AST analysis & AOT manifest in 23ms:
npx lattice build --static --no-metadata
# -> Emits dist/graph.json (12.7 KB), routes.json, providers.json, schemas.json, aot.manifest.json

# Launch interactive Emerald Devtools UI on http://127.0.0.1:4100/__lattice:
npx lattice ui --port=4100
```

Opening `http://127.0.0.1:4100/__lattice` displays the interactive SVG dependency canvas (highlighting `BillingService` -> `FeePolicy@vip`, `OrdersController` -> `OrdersService`, and event triggers), live RSS/heap metrics, AOT topological stages, and zero doctor warnings.

## 4. What Static JSON Artifacts Were Actually Emitted?

Inspecting the generated JSON outputs under `examples/event-driven/dist/` reveals why Devtools and runtime stay 100% synchronized:

```json
{
  "schemaVersion": 1,
  "checksum": "sha256:64064339cf0...",
  "root": "module:app",
  "order": [
    "provider:orders/OrdersLedger",
    "provider:orders/OrdersService",
    "provider:orders/OrderProjectionHandlers",
    "provider:orders/OrdersController",
    "provider:billing/StandardFeePolicy",
    "provider:billing/VipFeePolicy",
    "provider:billing/FeePolicy",
    "provider:billing/BillingService",
    "provider:billing/BillingController",
    "provider:notifications/NotificationSubscribers"
  ]
}
```

And inspecting `/__lattice/api/graph` confirms the complete topology counts across the revamped service:
- **10 Modules:** `app`, `database`, `events`, `http`, `lattice`, `queues`, `workflows`, plus domain modules `orders`, `billing`, and `notifications`.
- **21 Providers:** Including explicit `@vip` variant node (`variantOf: "vip"`) alongside singleton projection handlers, tenant-scoped `BillingService`, and request-scoped `BillingController`.
- **14 Routes & Sockets:** `POST /orders`, `GET /orders`, `GET /orders/stats`, `GET /orders/outbox/pending`, `GET /orders/:id`, `POST /payments/settle`, `GET /payments/ledger`, `GET /notifications/deliveries`, `WS /ws/orders`, `WS /ws/audit`, `/openapi.json`, and `/health/*`.
- **4 Events, 2 Sagas, 2 Queues, 42 Edges:** All wired and verified inside a single deterministic `vitest run examples/event-driven` test passing in `< 700ms`.

### Verifying Billing & Notifications in `tests/event-driven.test.ts`

```ts
// Trigger tenant-specific settlement (@vip tenant vs standard fallback)
const settleRes = await server.fetch("/payments/settle", {
  method: "POST",
  headers: { "content-type": "application/json", "x-tenant-id": "vip" },
  body: JSON.stringify({ orderId: okOrder.id, tenant: "vip", grossCents: 10_000 }),
})
expect(settleRes.status).toBe(201)

const statsRes = await server.fetch("/orders/stats")
expect(statsRes.status).toBe(200)
```

Notice how `POST /payments/settle` automatically triggers `SettlementScheduled` -> `InvoiceSettlementWorkflow` (`verify-ledger-balance -> compute-net-payout -> record-clearing-batch`), records an audit delivery entry in `NotificationSubscribers`, and keeps every route verifiable in `/openapi.json`.

## Why Revamp vs Keep Minimal Toy Demos?

- **Why multi-module blueprints matter:** Teams adopting LatticeJS copy patterns directly from `examples/`. Ensuring `examples/event-driven` models tenant variants, dual sagas, 0-warning OpenAPI/AsyncAPI contracts, and `lattice build --static` prevents copying anti-patterns into real production services.
- **Why not push everything into one example?** Keep single-concern CRUD simple in `examples/rest-api`, multi-tenant DB/Redis toggling in `examples/saas`, ORM SQL bridges in `examples/orm-integrations`, and async choreography in `examples/event-driven`.

## Next Steps

- Explore all four example repos: [Reference Examples](/docs/getting-started/examples)
- Master reliable messaging: [Domain Events, Outbox & Sagas Guide](/docs/guides/events-outbox-and-sagas)
- Try Devtools commands directly: [CLI Reference](/docs/packages/cli)
