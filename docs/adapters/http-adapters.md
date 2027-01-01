# HTTP Transport Adapters

LatticeJS decouples your routes, DTO contracts, 11-stage middleware pipeline, health probes, and dependency injection container from the underlying HTTP server through a slim `HttpAdapter` interface. Swapping servers requires a single configuration line inside `HttpModule.forRoot({ adapter })` without modifying a single controller or test.

```bash
# Install any official HTTP adapter alongside latticejs-http:
npm install latticejs-adapter-bun      # Web standard Request/Response on Bun.serve()
npm install latticejs-adapter-fastify  # Fastify v5 + plugin interoperability
npm install latticejs-adapter-express  # Express v4/v5 mounting interoperability
```

## 1. `NodeHttpAdapter` (Built-In Default)

Shipped directly inside `latticejs-http` with zero third-party dependencies. Executes Lattice's RadixTree dispatch and streaming pipeline directly over Node's `node:http` (`createServer`) with native RFC 6455 upgrade delegation (`onUpgrade`), keep-alive socket tracking, and configurable `shutdownGraceMs` drain.

## 2. `BunHttpAdapter` (`latticejs-adapter-bun`)

Runs the Lattice pipeline natively on `Bun.serve()` via Web standard `Request`/`Response` adapters (`BunAdapterRequest`, `BunAdapterResponse`), eliminating Node HTTP emulation overhead when running under Bun `>= 1.1`.

```ts
import { Application, Module } from "latticejs-core"
import { HttpModule } from "latticejs-http"
import { BunHttpAdapter } from "latticejs-adapter-bun"
import { OrdersModule } from "./orders/orders.module.js"

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      adapter: new BunHttpAdapter({ keepAliveTimeout: 5_000 }),
      security: {},
    }),
    OrdersModule,
  ],
})
export class AppModule {}

const app = await Application.create(AppModule)
await app.listen(3000)
```

For headless unit testing under Node (`vitest run`), pass a custom `{ serve }` implementation in `new BunHttpAdapter({ serve })` (`BunAdapterOptions`) without requiring a global `Bun` runtime.

## 3. `FastifyHttpAdapter` (`latticejs-adapter-fastify`)

Integrates Fastify v5 through an `onRequest` hook + `reply.hijack()`, handing the raw socket stream back to Lattice after Fastify's server lifecycle runs. You keep Fastify ecosystem plugins, custom hooks, and logging (`new FastifyHttpAdapter({ instance })`) while preserving Lattice's compressed radix tree, `@Contract()` validation, `Scope.Tenant` / `Scope.Request` containers, and OpenAPI synthesis:

```ts
import Fastify from "fastify"
import { Module } from "latticejs-core"
import { HttpModule } from "latticejs-http"
import { FastifyHttpAdapter } from "latticejs-adapter-fastify"
import { OrdersModule } from "./orders/orders.module.js"

const fastify = Fastify({ logger: false, trustProxy: true })
// Register any third-party Fastify plugin directly via `instance`
const adapter = new FastifyHttpAdapter({ instance: fastify })

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      adapter,
      openapi: { path: "/openapi.json" },
    }),
    OrdersModule,
  ],
})
export class AppModule {}
```

Notice `FastifyHttpAdapter` exposes `.instance` (`FastifyInstance`) and attaches upgrade handlers directly onto `instance.server`, so RFC 6455 `defineSocket()` WebSockets work seamlessly alongside Fastify.

## 4. `ExpressHttpAdapter` (`latticejs-adapter-express`)

Runs Lattice controllers and contracts inside an existing Express application (`app.use(...)`), enabling gradual migration of legacy Express codebases into modular Lattice domains without rewriting everything on day one:

```ts
import express from "express"
import { ExpressHttpAdapter } from "latticejs-adapter-express"
import { HttpModule } from "latticejs-http"

const expressApp = express()
// Legacy Express endpoints continue working alongside Lattice routes
expressApp.get("/legacy-ping", (_req, res) => res.json({ legacy: true }))

const adapter = new ExpressHttpAdapter({ app: expressApp })

@Module({
  name: "app",
  imports: [HttpModule.forRoot({ port: 3000, adapter })],
})
export class AppModule {}
```

## Implementing a Custom `HttpAdapter`

Every HTTP transport implements the interface defined in `packages/http/src/adapter/adapter.ts`:

```ts
export interface HttpAdapter {
  readonly name: string
  bind(dispatch: Dispatch): void
  listen(options: ListenOptions): Promise<TransportAddress>
  close(gracePeriodMs?: number): Promise<void>
  onUpgrade?(handler: UpgradeHandler): void
}
```

Translate incoming server request headers, method, normalized path, query (`parseQuery`), body, and client IP (`clientAddress`) into `HttpRequest` / `HttpResponse`, invoke `await dispatch(req, res)`, and trigger `AbortController` on premature client disconnect so streaming handlers abort cleanly.

### Required `HttpRequest` & `HttpResponse` Adapter Responsibilities

When authoring a custom adapter (e.g. HTTP/2, AWS Lambda API Gateway event bridge, or Cloudflare/WinterCG Fetch runtime):
1. **Normalize paths early:** Pass incoming URLs through `normalizePath()` before calling `dispatch(req, res)` so trailing slashes and encoded slashes match compressed `RadixTree` rules consistently.
2. **Parse query strings safely:** Use exported `parseQuery(search)` to produce uniform `string | readonly string[]` `QueryValue` entries.
3. **Preserve `AbortSignal` propagation:** Connect underlying socket `close` events (`!writableEnded`) to an `AbortController` on `req.signal` so `timeout()` and streaming SQL cancellation work reliably across adapters.
4. **Skip bodies on bodyless methods:** Use `isBodyless(method, status)` when writing headers so `HEAD`, `204`, and `304` responses never emit illegal entity chunks.
5. **Respect graceful shutdown deadlines:** Reject new connections immediately inside `close(gracePeriodMs)` and wait up to `gracePeriodMs` (`10_000ms` default) before destroying lingering keep-alive sockets.

## Adapter Feature Compatibility Matrix

| Capability | `NodeHttpAdapter` | `BunHttpAdapter` | `FastifyHttpAdapter` | `ExpressHttpAdapter` |
| --- | --- | --- | --- | --- |
| Zero external adapter deps | Built-in (`http`) | **0 deps** (uses `Bun.serve`) | Uses `fastify` | Uses `express` |
| RFC 6455 WebSocket `onUpgrade` | Native | Bun / custom upgrade | Via `fastify.server` | Via Node `http.Server` |
| `AdapterOptions` timeouts | Native `node:http` | `stop()` grace race | `instance.server` timeouts | Wrapped HTTP server |
| Existing plugin ecosystem reuse | Pure Lattice pipeline | Web Standard handlers | Fastify hooks & plugins | Express router mounting |

### Verifying `NodeHttpAdapter` Shutdown & Keep-Alive Options

Tune socket deadlines globally on `NodeHttpAdapter` via `HttpModule.forRoot({ adapterOptions: { keepAliveTimeout: 5_000, headersTimeout: 10_000, requestTimeout: 30_000 } })` so idle ALB/Nginx upstream sockets never reset prematurely under HTTP/1.1 keep-alive pooling.

## Related Reading

- [Routing, Pipeline & Middleware](/docs/concepts/routing-and-pipeline) — How `dispatch(req, res)` executes the 11-stage pipeline.
- [API Reference: `latticejs-http`](/docs/packages/http) — Complete `AdapterOptions`, `HttpRequest`, and `HttpResponse` definitions.
- [Benchmarks & Performance Budgets](/docs/reference/performance-and-migration) — Measuring adapter overhead against raw `node:http`.
