---
title: "LatticeJS vs NestJS: Architecture, DI Scopes, Benchmarks & Migration"
description: "An engineering side-by-side comparison between LatticeJS and NestJS across Stage 3 decorators, scope safety, cold starts, OpenAPI/AsyncAPI, and real code migration."
date: "2026-12-26"
tags: "comparison, nestjs, architecture, dependency-injection, migration"
series: "Architecture"
part: 2
---

# LatticeJS vs NestJS: Architecture, DI Scopes, Benchmarks & Migration

Developers coming from NestJS immediately recognize LatticeJS's vocabulary: `@Module`, `@Injectable`, `@Controller`, `@Get`, `@Post`, lifecycle hooks like `OnModuleInit` and `OnApplicationShutdown`, and vertical domain organization. That familiarity is intentional — structuring large TypeScript backends around bounded modules works well.

Where the two frameworks diverge completely is **how modules wire up, what metadata they rely on, how scopes behave under multi-tenancy, and what runtime cost your server pays**.

## Architectural Comparison Table

| Dimension | LatticeJS (`v0.1.0`) | NestJS (`v10 / v11`) |
| --- | --- | --- |
| **Decorator Standard** | Native ES Stage 3 decorators (`experimentalDecorators: false`) + `static deps` | Legacy TypeScript `experimentalDecorators` + `emitDecoratorMetadata` |
| **Reflection Dependency** | Zero (`reflect-metadata` not used anywhere) | Requires global `reflect-metadata` polyfill & RxJS |
| **Functional Authoring** | 1:1 non-decorator parity (`defineModule`, `defineService`, `routes()`) | Decorator-coupled; classes required for DI/controllers |
| **Core Package Deps** | **0 external npm deps** in `latticejs-core` | `@nestjs/core` + `@nestjs/common` pull RxJS, `tslib`, helpers, Express/Fastify platforms |
| **DI Scopes** | 5 scopes (`Singleton`, `Module`, `Tenant`, `Request`, `Transient`) | 3 scopes (`DEFAULT`, `REQUEST`, `TRANSIENT`) |
| **Scope Widening Safety** | Fails fast at bootstrap (`LATTICE_SCOPE_WIDENING`) | Request-scoped dependency silently forces upstream parents into Request scope |
| **Static CI Inspection** | `analyzeProject()` AST mode + `lattice build --static` (no constructors run) | `Test.createTestingModule()` / full runtime boot needed |
| **Schema & Docs** | Unified `dto()` -> TS + runtime + OpenAPI 3.1 + AsyncAPI 3.0 | Separate `class-validator` + `@ApiProperty()` + `@nestjs/swagger` |
| **Outbox, Sagas & Queues** | Native `Outbox`, `WorkflowEngine`, `JobQueue`, RFC 6455 WS in `latticejs-events`/`http` | Extra ecosystem packages (`@nestjs/bullmq`, `@nestjs/cqrs`, `@nestjs/websockets`) |
| **HTTP Transports** | `NodeHttpAdapter`, `BunHttpAdapter`, `FastifyHttpAdapter`, `ExpressHttpAdapter` | Express (default) or Fastify platform adapter |

## Deep Dive 1: Constructor Wiring Without `reflect-metadata`

NestJS relies on TypeScript emitting `design:paramtypes` runtime metadata for every constructor parameter. That design introduces subtle friction:
1. Fast bundlers (`esbuild`, `tsup`, Bun, SWC isolated modules) often strip or misemit `design:paramtypes` unless extra plugins run.
2. Injecting an interface or config value requires `@Inject(TOKEN)` parameter decorators on every argument.
3. Circular module imports force `forwardRef(() => UsersModule)` workarounds.

LatticeJS keeps wiring explicit cleanly with `static deps = [...]` (or `@Injectable({ deps: [...] })`) paired with standard ECMAScript Stage 3 decorators:

```ts
// NestJS style: requires reflect-metadata + @Inject for tokens + legacy TS decorators
@Injectable()
export class OrdersService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly db: Database,
    private readonly events: EventEmitter2,
  ) {}
}

// LatticeJS style: pure standard ES decorators, zero polyfills, exact static AST extraction
@Injectable({ scope: Scope.Singleton, deps: [DATABASE, EVENT_BUS] })
export class OrdersService {
  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
  ) {}
}
```

Because `OrdersService.deps` is a regular array property, `esbuild`, Node, Bun, and Vitest execute it natively without compiler hacks — and `latticejs-devtools` parses it statically straight from TypeScript ASTs in `lattice build --static`.

## Deep Dive 2: Preventing Request-Scope Poisoning & Tenant Leaks

Suppose `PricingStrategy` depends on which customer sent the request (`Scope.Tenant`), and `OrdersService` injects `PricingStrategy`.

- **In NestJS:** Marking one deep leaf provider as `Scope.REQUEST` causes NestJS to re-instantiate the entire upstream dependency chain (`OrdersService`, `OrdersController`, interceptors) **on every single HTTP request**, silently tanking throughput and allocating fresh objects per call.
- **In LatticeJS:** `Scope.Tenant` caches **one** instance per tenant inside an LRU-evicting `TenantScopeManager` (instead of reallocating every request!). And if you accidentally forget to mark a consuming controller or service compatible with `Scope.Tenant`, `validateGraph()` aborts bootstrap immediately with `LATTICE_SCOPE_WIDENING` rather than quietly changing lifetimes under load.

## Deep Dive 3: Side-by-Side Controller & Validation Migration

Notice how NestJS requires separate `ValidationPipe`, `class-validator` decorators, and `@ApiResponse` decorators on top of runtime class reflection:

```ts
// Migrated LatticeJS Controller + Contract + OpenAPI in one declaration
import { Contract, type ContractContext, Controller, Get, NotFound, Post } from "latticejs-http"
import { dto, integer, string, uuid } from "latticejs-data"

export const CreateOrderDto = dto(
  { customerEmail: string().min(3), amountCents: integer().min(100) },
  { name: "CreateOrder", strict: true },
)
export const OrderDto = dto(
  { id: uuid(), customerEmail: string(), amountCents: integer(), status: string() },
  { name: "Order" },
)
export const OrderParamsDto = dto({ id: uuid() }, { name: "OrderParams" })

@Controller("/orders")
export class OrdersController {
  static deps = [OrdersService]
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @Contract({ body: CreateOrderDto, response: OrderDto })
  create(ctx: ContractContext<{ body: typeof CreateOrderDto }>) {
    return this.orders.create(ctx.request.body)
  }

  @Get("/:id")
  @Contract({ params: OrderParamsDto, response: OrderDto })
  async findOne(ctx: ContractContext<{ params: typeof OrderParamsDto }>) {
    const order = await this.orders.findById(ctx.request.params.id)
    if (order === undefined) throw new NotFound("Order not found")
    return order
  }
}
```

Already invested heavily in Zod or Valibot schemas inside your NestJS repo? Use `fromStandardSchema(zodSchema)` directly inside `@Contract(...)` without rewriting a single schema.

## Deep Dive 4: Side-by-Side Testing Infrastructure (`createTestServer` vs `TestingModule`)

In NestJS, overriding providers and spinning up an HTTP integration suite requires configuring `Test.createTestingModule`, calling `.overrideProvider(...).useValue(...)`, compiling, initializing the HTTP adapter, and ensuring `supertest` does not clash with global pipes that weren't attached manually in tests.

In LatticeJS, `createTestServer(AppModule, { overrides })` boots the **entire production graph** — including global `security`, `rateLimit`, `timeout`, `@Contract` validation, and `/health/ready` — on an ephemeral `127.0.0.1:0` loopback port while keeping signal hooks silent so parallel Vitest suites never conflict:

```ts
import { afterEach, describe, expect, it } from "vitest"
import { token } from "latticejs-core"
import { createTestServer, type TestServer } from "latticejs-http"
import { AppModule } from "../src/app.module.js"

const PAYMENT_CLIENT = token<{ charge(cents: number): Promise<string> }>("PaymentClient")

const servers: TestServer[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
})

describe("Orders integration", () => {
  it("preserves full HTTP pipeline & DTO stripping under test overrides", async () => {
    const server = await createTestServer(AppModule, {
      overrides: [
        { provide: PAYMENT_CLIENT, useValue: { async charge() { return "ch_test_1" } } },
      ],
    })
    servers.push(server)

    const res = await server.fetch("/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerEmail: "dev@acme.test", amountCents: 4200 }),
    })
    expect(res.status).toBe(201)
  })
})
```

Notice also that because `overrides` operates strictly on existing graph node IDs without mutating topology edges, broken production scopes (`LATTICE_SCOPE_WIDENING`) still fail loudly in tests instead of being accidentally masked by mocks!

## Deep Dive 5: Incremental Express / Fastify Adapter Bridge During Migration

Wait — what if you cannot pause feature delivery to migrate every route at once? Wrap your legacy Express app inside `ExpressHttpAdapter` (`latticejs-adapter-express`) or your existing Fastify server inside `FastifyHttpAdapter` (`latticejs-adapter-fastify`). Legacy routes continue serving untouched while every new module gains strict boundaries, `@Contract()` OpenAPI emission, and `Outbox` safety from day one.

## When NestJS Still Wins

Stick with NestJS if your team relies directly on Nest-specific ecosystem packages (`@nestjs/graphql` federation plugins, `@nestjs/passport` strategies, or large internal legacy decorator libraries) and changing build tooling (`experimentalDecorators: false`) across a monorepo is not feasible right now.

Choose **LatticeJS** when starting new TypeScript services, standardizing multi-tenant SaaS domains, embedding transactional outboxes & compensating workflows without external broker sprawl, or enforcing strict static architecture checks (`lattice doctor`, `lattice diff`) in CI.

## Next Steps

- [Framework Comparison Matrix](/docs/getting-started/comparison) — Full feature breakdown vs Fastify, Express, and Hono.
- [Performance & Migration Guide](/docs/reference/performance-and-migration) — Mapping every NestJS decorator/hook to LatticeJS.
- [Inside the Benchmarks](/blogs/benchmarks-and-performance-budget) — See cold-start and throughput numbers vs raw `node:http`.
