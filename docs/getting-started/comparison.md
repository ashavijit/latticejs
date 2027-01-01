# Framework Comparison

An engineering comparison between **LatticeJS (`v0.1.0`)**, **NestJS**, **Fastify**, **Express**, and **Hono**, focusing on dependency graphs, runtime safety, cold starts, transport abstractions, and developer tooling.

## Architecture & Capability Matrix

| Dimension | LatticeJS (`v0.1.0`) | NestJS | Fastify | Express | Hono |
| --- | --- | --- | --- | --- | --- |
| **Intermediate Representation** | First-class immutable `ApplicationGraph` JSON IR | Runtime-only DI tree built across modules | Encapsulated plugin tree | Flat mutable middleware array | Flat route matcher + context |
| **Core Runtime Deps** | **0 external deps** (`node:*` built-ins only) | `reflect-metadata`, RxJS, `class-*` ecosystems | Fastify plugin & schema ecosystem | Node HTTP + Connect middleware stack | **0 deps** (Web Standards) |
| **Decorator Standard** | Native ES Stage 3 decorators + `static deps` **plus** 1:1 functional API | Legacy `experimentalDecorators` + `emitDecoratorMetadata` | Functional plugins only | Imperative router functions | Functional route chaining |
| **DI Scopes & Safety** | 5 scopes (`Singleton`, `Module`, `Tenant`, `Request`, `Transient`) with **bootstrap scope-widening rejection** | 3 scopes (`DEFAULT`, `REQUEST`, `TRANSIENT`); request bubbling causes implicit runtime cascade | Manual decorator hooks (`fastify.decorate`) | None built in | Per-request `c.set` / `c.get` |
| **Static CI Inspection** | `analyzeProject()` AST analysis + `lattice build --static` + `runDoctor` + `diffGraphs` without executing constructors | Requires booting runtime `TestingModule` | None built in | None built in | None built in |
| **Routing & Contracts** | Compressed `RadixTree` + native `dto()` (0 deps) + **Standard Schema v1** (Zod/Valibot/ArkType) | Route reflection + `class-validator` + `class-transformer` | `find-my-way` radix + Ajv JSON Schema | Linear regexp scanning | RegExpRouter / TrieRouter + Zod validator |
| **API Spec Emission** | Built-in **OpenAPI 3.1** and **AsyncAPI 3.0** derived directly from graph | `@nestjs/swagger` + third-party AsyncAPI | `@fastify/swagger` plugin | Manual OpenAPI authoring | `@hono/zod-openapi` |
| **Durability & Messaging** | Built-in `Outbox`, compensating `WorkflowEngine`, `JobQueue`, RFC 6455 `SocketServer`, Bridges (Redis/NATS/Kafka/SQS) | External `@nestjs/bull`, `@nestjs/cqrs`, `@nestjs/microservices` | Community plugins | External libraries | External workers / queues |
| **Multi-Tenancy** | Native `TenancyModule` (5 resolvers + `TenantScopeManager` LRU/idle eviction + `tenantProvider`) | Custom ALS middleware + request providers | Custom plugin hooks | Manual `AsyncLocalStorage` | Middleware + context variables |
| **Transport Portability** | Swap `NodeHttpAdapter`, `BunHttpAdapter`, `FastifyHttpAdapter`, or `ExpressHttpAdapter` with identical handlers | Express or Fastify platform adapters | Node HTTP / HTTP2 | Node HTTP only | Edge runtimes, Bun, Node adapter |

## Deep Architectural Differences

### 1. Declarative Graph IR vs Reflection Metadata

In frameworks built around `reflect-metadata` and `emitDecoratorMetadata`, class relationships exist primarily inside runtime `WeakMap` metadata attached to constructors. Extracting a dependency diagram, computing blast radius across modules, or emitting AsyncAPI/OpenAPI specs typically requires importing the entire application, resolving environment variables, and running constructors.

LatticeJS lowers modules into an explicit `ApplicationGraph` JSON document first. Because every node is serializable plain data:

- `Application.inspect()` validates wiring and produces the full graph without starting transports or database pools.
- `analyzeProject()` builds the graph statically directly from TypeScript ASTs (`lattice build --static`) when CI has zero runtime secrets.
- `lattice diff main.json pr.json` computes structural architectural changes in pull requests.

### 2. Captive Dependency Prevention (Scope Widening)

In NestJS or manual DI containers, injecting a `Request`-scoped logger/context into a `Singleton` service either forces every upstream singleton to become `Request`-scoped automatically (slowing down throughput silently) or leaks request #1's data into request #2.

LatticeJS models scopes mathematically via `scopeRank`: `Singleton (0) < Module (1) < Tenant (2) < Request (3) < Transient (4)`. During bootstrap graph validation (`validateGraph`), if any provider injects a dependency with a narrower rank (`!isScopeCompatible(consumer, dependency)`), boot aborts immediately with `LATTICE_SCOPE_WIDENING` naming the exact token chain.

### 3. Code Comparison: Typed Endpoint + Outbox Safety

Notice how concise standard LatticeJS handlers remain while keeping full static type inference and graph traceability:

```ts
// LatticeJS — 0 runtime reflection overhead, typed ContractContext, automatic OpenAPI 3.1
@Controller("/invoices")
export class InvoicesController {
  static deps = [InvoicesService]
  constructor(private readonly invoices: InvoicesService) {}

  @Post()
  @Contract({ body: CreateInvoiceDto, response: InvoiceDto })
  create(ctx: ContractContext<{ body: typeof CreateInvoiceDto }>) {
    return this.invoices.issue(ctx.request.body)
  }
}
```

And if a team prefers zero decorators, `routes("/invoices").post("/", { body: CreateInvoiceDto, response: InvoiceDto }, handler)` lowers into the **exact same** `RouteNode` in `ApplicationGraph`.

### 4. Built-In Async Choreography vs Fragmented Middleware Packages

Compare wiring a reliable domain event + background receipt queue across frameworks:

- **Express / Hono / Fastify:** You select and wire a queue package (BullMQ, Bee-Queue, pg-boss), install `ajv` or `zod` separately, hand-write transaction outbox polling SQL, stitch AsyncLocalStorage trace headers manually across async jobs, and author AsyncAPI YAML by hand.
- **NestJS:** You install `@nestjs/cqrs` + `@nestjs/bullmq` + `@nestjs/event-emitter`, configure decorator metadata across modules, and maintain Swagger/AsyncAPI decorators separately from payload validators.
- **LatticeJS:** `event()`, `Outbox`, `defineWorkflow()`, `defineQueue()`, and `EventBus` come natively inside `latticejs-events` sharing the exact `dto()` schemas, `AsyncLocalStorage` correlation IDs (`requestId`, `traceId`, `spanId`), and `Repository` transaction abstraction used by HTTP controllers — and automatically export complete **AsyncAPI 3.0.0** documents via `lattice asyncapi`.

### 5. Bundle Weight, Dependency Graph & Cold Start Profile

| Characteristic | LatticeJS (`v0.1.0`) | NestJS (`v10+`) |
| --- | --- | --- |
| Third-party packages inside `core` | **0 dependencies** (`node:*` only) | `reflect-metadata`, `rxjs`, `tslib`, `iterare`, platform adapters |
| Metadata resolution at HTTP runtime | Zero reflection on request path | Dynamic container + metadata scanner lookups |
| Cold-start benchmark (`benchmarks/cold-start.mjs`) | **`27.6 ms`** median (`Application.create + listen`) | Often `150 ms–500 ms+` as module count grows |
| CI architecture diffing (`lattice diff`) | Built-in JSON IR comparison | Not built in |
| Static AST analysis without running code | Built-in (`analyzeProject` / `--static`) | Not built in |

## Honest Trade-Offs: When to Choose Something Else

Every architectural model carries trade-offs. Choose another tool when:

- **You need a tiny single-file edge worker (< 20KB) for Cloudflare Workers / Vercel Edge:** Choose **Hono** — Hono targets stateless edge fetch handlers without a server DI container, outbox workers, or Node lifecycle orchestration.
- **Your org is standardized around existing NestJS ecosystem libraries (`@nestjs/graphql`, `@nestjs/typeorm`, `@nestjs/passport`):** Migrating solely for aesthetic reasons costs velocity unless you specifically want zero-reflection builds, `Scope.Tenant` isolation, static CI AST verification, and sub-30ms cold starts.
- **You want raw minimal JSON serialization benchmarks with manual plugin callbacks:** Run raw **Fastify** directly or run LatticeJS **over** Fastify via `FastifyHttpAdapter` (`latticejs-adapter-fastify`) when you still want Fastify plugins alongside LatticeJS DI and contracts.
- **You prefer minimal Express glue around legacy CommonJS middleware:** You can wrap that existing Express instance inside `ExpressHttpAdapter` (`latticejs-adapter-express`) incrementally rather than rewriting old endpoints up front.

## Related Reading

- [Why LatticeJS / Introduction](/docs/getting-started/introduction) — Design principles and six-package boundaries.
- [Architecture & Performance Budgets](/docs/reference/performance-and-migration) — Exact cold-start (`27.6ms`) and HTTP overhead (`14%`) benchmarks.
- [Architecture Canon](/docs/reference/architecture-canon) — Architectural invariants across decorators, ASTs, and adapters.
