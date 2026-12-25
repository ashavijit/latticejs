# HTTP Server Adapters

Swap the underlying HTTP server while keeping the exact same Radix router, request pipeline, middleware stages, DTO validation contracts, tenancy resolution, and health probes.

---

## `latticejs-adapter-fastify`

Runs the Lattice pipeline on Fastify v5 with WebSocket `onUpgrade` support.

```ts
import { FastifyHttpAdapter } from "latticejs-adapter-fastify"
import { HttpModule } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  adapter: new FastifyHttpAdapter({ trustProxy: true }),
})
```

---

## `latticejs-adapter-express`

Adapts Express request/response streams to the Lattice pipeline (`ExpressHttpAdapter`), making incremental migrations and Express middleware interop straightforward.

```ts
import { ExpressHttpAdapter } from "latticejs-adapter-express"
import { HttpModule } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  adapter: new ExpressHttpAdapter({ trustProxy: true }),
})
```

---

## `latticejs-adapter-bun`

Runs directly on `Bun.serve()` using Web standard `Request` and `Response` objects (`BunHttpAdapter`), avoiding Node compatibility layers on Bun runtimes while supporting custom `serve` injection in tests.

```ts
import { BunHttpAdapter } from "latticejs-adapter-bun"
import { HttpModule } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  adapter: new BunHttpAdapter(),
})
```
