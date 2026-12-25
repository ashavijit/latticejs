# OpenAPI 3.1 and AsyncAPI 3.0

Because HTTP routes, domain events, job queues, RFC 6455 WebSocket channels, and DTO contracts all compile into the same `ApplicationGraph`, LatticeJS emits both REST (**OpenAPI 3.1**) and asynchronous/realtime (**AsyncAPI 3.0**) specs from one canonical truth — guaranteeing docs and runtime validators never diverge.

**Packages:** `latticejs-http` (`openApiDocument`), `latticejs-events` (`buildAsyncApiDocument`, `asyncApiDocument`), `latticejs-cli`

---

## 1. OpenAPI 3.1 Generation (`openApiDocument`)

Routes annotated with `@Contract({ params, query, headers, body, response })` register typed JSON Schema 2020-12 references directly on `RouteNode` objects:

```ts
import { Application } from "latticejs-core"
import { openApiDocument } from "latticejs-http"
import { AppModule } from "./app.module.js"

const { graph } = await Application.inspect(AppModule)
const document = openApiDocument(graph, {
  info: { title: "SaaS Billing API", version: "0.1.0" },
})
```

To expose the spec dynamically while serving traffic, configure `openapi` inside `HttpModule.forRoot()`:

```ts
HttpModule.forRoot({
  port: 3000,
  openapi: { path: "/openapi.json", info: { title: "SaaS Billing API", version: "0.1.0" } },
})
```

---

## 2. AsyncAPI 3.0 Generation (`buildAsyncApiDocument`)

Parallel to OpenAPI assembly, `latticejs-events` lowers event-driven surfaces into an **AsyncAPI 3.0** specification:

- **Domain Events (`EventNode`):** Extracts every `event(name, dto)` schema alongside `@OnEvent()` and `defineHandler()` bindings (`publish` / `subscribe` operations).
- **Persistent Job Queues (`QueueNode`):** Documents `defineQueue()` channels, payload schemas, and worker topology from `QueuesModule`.
- **WebSocket Channels:** Incorporates `defineSocket()` upgrade routes and room payload structures registered on `HttpModule.forRoot({ sockets })`.

```ts
import { buildAsyncApiDocument } from "latticejs-events"

const asyncSpec = buildAsyncApiDocument(graph, {
  info: { title: "Orders Event Fabric", version: "0.1.0" },
})
```

---

## 3. Offline CLI Export for CI Pipelines

Generate both artifacts in CI without booting Postgres, Redis, Kafka, or HTTP servers:

```bash
lattice openapi --out dist/openapi.json
lattice asyncapi --out dist/asyncapi.json
lattice doctor --rules uncontracted-route
```
