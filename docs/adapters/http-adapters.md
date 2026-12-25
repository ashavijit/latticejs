# HTTP Server Adapters

Swap the underlying HTTP server engine while preserving identical Radix route matching, 11-stage middleware execution, DTO contract validation, multi-tenancy resolution, OpenAPI 3.1 emission, and `/health` / `/live` / `/ready` probes. Every HTTP adapter implements the `HttpAdapter` interface from `latticejs-http`.

**Packages:** `latticejs-adapter-fastify`, `latticejs-adapter-express`, `latticejs-adapter-bun` (`v0.1.0`)

---

## 1. `latticejs-adapter-fastify` (Fastify v5 + WebSockets)

Runs the full Lattice pipeline inside Fastify v5 while preserving WebSocket `onUpgrade` socket dispatch (`defineSocket()`).

```ts
import { FastifyHttpAdapter } from "latticejs-adapter-fastify"
import { HttpModule } from "latticejs-http"

export const AppHttpModule = HttpModule.forRoot({
  port: 3000,
  host: "0.0.0.0",
  adapter: new FastifyHttpAdapter({
    trustProxy: true,
    bodyLimitBytes: 1_048_576,
  }),
})
```

**Why use Fastify adapter:** Take advantage of Fastify's Node stream ecosystem and HTTP internals while keeping your application portable and free of Fastify-specific handler boilerplate.

---

## 2. `latticejs-adapter-express` (Express Interop)

Adapts Express requests and responses cleanly to Lattice's normalized `HttpRequest` / `HttpResponse` abstractions so teams migrating legacy Express apps can adopt typed contracts, modules, and DI incrementally.

```ts
import { ExpressHttpAdapter } from "latticejs-adapter-express"
import { HttpModule } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  adapter: new ExpressHttpAdapter({
    trustProxy: true,
  }),
})
```

---

## 3. `latticejs-adapter-bun` (`Bun.serve()` Native)

Runs Lattice handlers directly on `Bun.serve()` using native Web standard `Request` and `Response` primitives with zero Node HTTP emulation overhead. Also accepts a structural `serve` override in `BunAdapterOptions` so Node test runners (`vitest`) can typecheck and unit-test adapter behavior cleanly.

```ts
import { BunHttpAdapter } from "latticejs-adapter-bun"
import { HttpModule } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  adapter: new BunHttpAdapter(),
})
```

---

## Adapter Behavior Comparison

| Feature | Node Default (`NodeHttpAdapter`) | Fastify v5 | Express | Bun (`Bun.serve()`) |
| --- | --- | --- | --- | --- |
| Radix Router & Contracts | Identical | Identical | Identical | Identical |
| Abort Signal & Client Disconnect | Supported | Supported | Supported | `request.signal` native |
| Graceful Drain (`close(ms)`) | Supported | Supported | Supported | `server.stop()` timeout race |
| RFC 6455 WebSocket `onUpgrade` | Built-in | Supported | HTTP transport | WebSocket native / `HttpModule` |
