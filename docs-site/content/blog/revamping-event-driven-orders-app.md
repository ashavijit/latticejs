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

## Why Revamp vs Keep Minimal Toy Demos?

- **Why multi-module blueprints matter:** Teams adopting LatticeJS copy patterns directly from `examples/`. Ensuring `examples/event-driven` models tenant variants, dual sagas, 0-warning OpenAPI/AsyncAPI contracts, and `lattice build --static` prevents copying anti-patterns into real production services.
- **Why not push everything into one example?** Keep single-concern CRUD simple in `examples/rest-api`, multi-tenant DB/Redis toggling in `examples/saas`, ORM SQL bridges in `examples/orm-integrations`, and async choreography in `examples/event-driven`.

## Next Steps

- Explore all four example repos: [Reference Examples](/docs/getting-started/examples)
- Master reliable messaging: [Domain Events, Outbox & Sagas Guide](/docs/guides/events-outbox-and-sagas)
- Try Devtools commands directly: [CLI Reference](/docs/packages/cli)
