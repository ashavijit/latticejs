# Introduction to LatticeJS

LatticeJS (`v0.1.0`) is a modular TypeScript application runtime built around a single, immutable **Application Graph** (`ApplicationGraph`). Instead of relying on global `reflect-metadata` state that only becomes coherent after constructors execute, LatticeJS lowers every module, provider, controller, HTTP route, WebSocket gateway, domain event, workflow saga, job queue, and tenant variant into a declarative JSON intermediate representation (IR) before instantiating services.

Because every framework subsystem reads the same graph, runtime behavior and static developer tooling cannot diverge:

- **The DI container** resolves dependencies from pre-validated graph bindings rather than metadata reflection at request time.
- **The HTTP router** binds controller routes straight into a compressed `RadixTree` and enforces typed request/response contracts.
- **OpenAPI 3.1 and AsyncAPI 3.0 generators** inspect the graph rather than scanning separate schema definitions.
- **The Devtools engine (`runDoctor`, `diffGraphs`, `dependentsOf`, `analyzeProject`)** inspects either a live runtime graph or a static AST graph in CI without opening database connections.

## Core Design Guarantees

1. **Zero external runtime dependencies in `latticejs-core`:** Core only imports Node built-in modules (`node:async_hooks`, `node:crypto`, `node:events`, `node:http`). Sub-30ms cold starts and zero transitive dependency bloat flow directly from that constraint.
2. **Stage 3 native TypeScript decorators + functional parity:** Decorators (`@Module`, `@Injectable`, `@Controller`, `@Get`, `@Contract`, `@OnEvent`) use standard ECMAScript Stage 3 decorator signatures (`experimentalDecorators: false`) paired with `static deps = [...]`. Every decorated API has a 1:1 functional counterpart (`defineModule`, `defineService`, `routes()`, `defineHandler`, `defineSocket`, `defineWorkflow`, `defineWorker`).
3. **Compile-time and bootstrap-time boundary enforcement:** Circular dependencies, missing exports across modules, and **scope widening** (a `Singleton` capturing a `Request` or `Tenant` dependency) abort during `Application.create()` with a `LatticeError` naming the exact code (`LATTICE_SCOPE_WIDENING`), node trace, and remediation hint.
4. **Adapter portability:** Application logic imports tokens (`DATABASE`, `CACHE`, `EVENT_BUS`, `JOB_QUEUE`) and contracts, while infrastructure (`PostgresDatabase`, `RedisCacheAdapter`, `NatsEventBridge`, `KafkaEventBridge`, `SqsEventBridge`, `BunHttpAdapter`, `FastifyHttpAdapter`, `ExpressHttpAdapter`) swaps via module configuration.

## Workspace Package Architecture

LatticeJS splits concerns across six canonical packages plus eight official adapters. All imports follow a strict downward dependency graph:

| Package | Responsibility | Core Exports | External Deps |
| --- | --- | --- | --- |
| `latticejs-core` | Modules, 5-scope DI, Graph IR, validator, 13 lifecycle hooks, tenancy, plugins, config, AOT boot | `Application`, `Module`, `Injectable`, `Scope`, `token`, `TenancyModule`, `bootAot` | **0** |
| `latticejs-data` | Schema/DTO engine, JSON Schema 2020-12, Standard Schema bridge, cache manager, savepoint transactions | `dto`, `string`, `uuid`, `CacheModule`, `CacheManager`, `DatabaseModule`, `runTransaction` | Core only |
| `latticejs-http` | Compressed radix router, 11-stage middleware pipeline, contracts, OpenAPI 3.1, RFC 6455 WebSockets | `HttpModule`, `Controller`, `routes`, `Contract`, `defineSocket`, `createTestServer` | Core + Data |
| `latticejs-events` | `EventBus` with retry/DLQ, transactional `Outbox`, compensating `WorkflowEngine`, `JobQueue`, AsyncAPI 3.0 | `EventsModule`, `QueuesModule`, `WorkflowsModule`, `event`, `defineWorkflow`, `Outbox` | Core + Data |
| `latticejs-devtools` | Static TypeScript AST analyzer, `runDoctor` advisories, graph diff/impact queries, Mermaid/DOT/HTML UI | `analyzeProject`, `runDoctor`, `diffGraphs`, `dependentsOf`, `createDevtoolsHandler` | Core + TS AST |
| `latticejs-cli` | 16 CLI commands (`new`, `generate`, `dev`, `build --static`, `ui`, `graph`, `doctor`, `diff`, `impact`, `openapi`, `asyncapi`) | `defineLatticeConfig`, CLI binary `lattice` | Core + Devtools |
| `latticejs` | Convenience umbrella package re-exporting disjoint symbols of `core`, `data`, and `http` | Re-exports `latticejs-core`, `latticejs-data`, `latticejs-http` | Umbrella |

> **JSR distribution:** On [JSR (`jsr.io/@latticejs/latticejs`)](https://jsr.io/@latticejs/latticejs), the runtime is published as a single scoped package `@latticejs/latticejs` bundling `core`, `data`, and `http` with subpath exports (`.`, `./core`, `./data`, `./http`). Releases are published on `v*` git tags via `.github/workflows/publish-jsr.yml` using GitHub Actions OIDC.

## Complete Hello-Graph Example

The example below defines a schema contract, a service, a controller, and an HTTP application module, then boots the graph, resolves incoming HTTP calls, and closes cleanly:

```ts
import { Application, Injectable, Module } from "latticejs-core"
import { dto, string, uuid } from "latticejs-data"
import { Contract, type ContractContext, Controller, Get, HttpModule, NotFound, Post } from "latticejs-http"

const CreateGreetingDto = dto({ name: string().min(2).max(60) }, { name: "CreateGreeting" })
const GreetingDto = dto({ id: uuid(), message: string() }, { name: "Greeting" })
const GreetingParamsDto = dto({ id: uuid() }, { name: "GreetingParams" })

@Injectable()
export class GreetingService {
  readonly #items = new Map<string, { id: string; message: string }>()

  create(name: string) {
    const entry = { id: crypto.randomUUID(), message: `Hello, ${name}` }
    this.#items.set(entry.id, entry)
    return entry
  }

  findById(id: string) {
    return this.#items.get(id)
  }
}

@Controller("/greetings")
export class GreetingController {
  static deps = [GreetingService]

  constructor(private readonly greetings: GreetingService) {}

  @Post()
  @Contract({ body: CreateGreetingDto, response: GreetingDto })
  create(ctx: ContractContext<{ body: typeof CreateGreetingDto }>) {
    return this.greetings.create(ctx.request.body.name)
  }

  @Get("/:id")
  @Contract({ params: GreetingParamsDto, response: GreetingDto })
  findOne(ctx: ContractContext<{ params: typeof GreetingParamsDto }>) {
    const record = this.greetings.findById(ctx.request.params.id)
    if (record === undefined) throw new NotFound("Greeting not found")
    return record
  }
}

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      openapi: { path: "/openapi.json", info: { title: "Greeting API", version: "0.1.0" } },
    }),
  ],
  providers: [GreetingService],
  controllers: [GreetingController],
})
export class AppModule {}

const app = await Application.create(AppModule, { name: "greetings" })
await app.listen(3000)
```

When `Application.create(AppModule)` completes, `app.graph` already contains every module, provider, route, and OpenAPI schema reference, and `/health`, `/health/live`, `/health/ready`, and `/openapi.json` are immediately served alongside `/greetings`.

## How Execution Differs From Reflect-Based Frameworks

To understand why LatticeJS behaves predictably under strict bundling (`esbuild`, `tsup`, SWC, Bun) and multi-tenant isolation, trace the four distinct bootstrap phases inside `Application.create(AppModule)`:

```text
Stage 1: Discover & Lower Module Tree
  ModuleTree (AppModule -> imports)  ==>  Normalized Provider & Controller Bindings
  (Reads explicit `static deps` / `@Injectable` symbols; never touches constructor code)

Stage 2: Freeze & Validate Graph IR
  validateGraph(graph)  ==>  Detects cycles, private imports, duplicate tokens, and scope widening
  plugins.setup / plugins.finalize  ==>  Appends HTTP routes, AsyncAPI events, queues, workflows

Stage 3: Deterministic Singleton Instantiation & Startup Hooks
  Topologically sorts dependency DAG  ==>  Instantiates singletons once
  Runs STARTUP_HOOKS (`onConfigLoaded` -> ... -> `onApplicationReady`) with LIFO rollback on failure

Stage 4: Transport Binding & Request Fast Path
  Controllers bind once by graph ID onto compressed RadixTree leaves
  Requests run lazy `LatticeContext` over `AsyncLocalStorage` without re-walking metadata
```

## Functional vs Decorated Authoring Equivalence

Every abstraction in LatticeJS exports both an ergonomic Stage 3 decorator surface and a plain TypeScript factory function. Both forms emit the **exact same `ApplicationGraph` node IDs and runtime bindings**, so teams can write zero-decorator modules without sacrificing OpenAPI, AsyncAPI, or Devtools UI support:

```ts
import { Application, defineModule, defineService, Scope } from "latticejs-core"
import { dto, string } from "latticejs-data"
import { HttpModule, routes } from "latticejs-http"

const EchoOut = dto({ echoed: string(), ts: string() }, { name: "EchoOut" })

const ClockService = defineService({
  name: "ClockService",
  scope: Scope.Singleton,
  factory: () => ({ nowIso: () => new Date().toISOString() }),
})

const echoRoutes = routes("/echo").get(
  "/:text",
  { response: EchoOut },
  async (ctx) => {
    const clock = await ctx.container.resolve(ClockService)
    return { echoed: ctx.request.params["text"] ?? "", ts: clock.nowIso() }
  },
)

export const FunctionalAppModule = defineModule({
  name: "app",
  imports: [HttpModule.forRoot({ port: 3000, routes: [echoRoutes] })],
  providers: [ClockService],
})

const { graph } = await Application.inspect(FunctionalAppModule)
console.log(graph.routes.map((r) => r.id)) // ["route:GET /echo/:text", "route:GET /health", ...]
```

## Runtime Environments & Versioning Policy

- **Node.js `>= 20.11`:** Primary runtime across `NodeHttpAdapter`, `FastifyHttpAdapter`, `ExpressHttpAdapter`, `PostgresDatabase`, `RedisClient`, `NatsClient`, `KafkaEventBridge`, and `SqsEventBridge`.
- **Bun `>= 1.1`:** Supported via `BunHttpAdapter` (`latticejs-adapter-bun`), running the full middleware pipeline and `@Contract` layer natively over `Bun.serve()`.
- **Package stability (`v0.1.0`):** Every public symbol documented under `/docs/packages/*` is covered by Vitest unit and export-collision tests (`packages/latticejs/tests/meta.test.ts`), and framework error codes under `LatticeErrorCode` are frozen once shipped.

## Next Steps

- **Install and run your first app:** [Quickstart](/docs/getting-started/quickstart)
- **Organize modules and files:** [Project Structure](/docs/getting-started/project-structure)
- **Evaluate architectural trade-offs:** [Framework Comparison](/docs/getting-started/comparison)
- **Study production wiring patterns:** [Reference Examples](/docs/getting-started/examples)
