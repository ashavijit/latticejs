# OpenAPI 3.1 and AsyncAPI 3.0

Because HTTP routes, domain events, job queues, WebSockets, and DTO schemas all inhabit the exact same `ApplicationGraph`, LatticeJS derives both REST and event-driven API specifications from one compiled representation — eliminating manual spec drift.

**Packages:** `latticejs-http` (`openApiDocument`), `latticejs-events` (`buildAsyncApiDocument`, `asyncApiDocument`), `latticejs-cli`

---

## Emitting OpenAPI 3.1 (`openApiDocument`)

Every `@Get`, `@Post`, `@Put`, `@Patch`, and `@Delete` route decorated with `@Contract({ params, query, body, response })` contributes typed schemas into the OpenAPI 3.1 assembler:

```ts
import { Application } from "latticejs-core"
import { openApiDocument } from "latticejs-http"
import { AppModule } from "./app.module.js"

const { graph } = await Application.inspect(AppModule)
const spec = openApiDocument(graph, {
  info: { title: "Orders Service", version: "0.1.0" },
})
```

You can also serve the spec live during runtime by passing `openapi: { path: "/openapi.json", info }` to `HttpModule.forRoot()`, or export it offline in CI:

```bash
lattice openapi --out openapi.json
```

---

## Emitting AsyncAPI 3.0 (`buildAsyncApiDocument`)

Parallel to OpenAPI generation for HTTP, `latticejs-events` inspects every `EventNode`, `QueueNode`, and WebSocket channel (`SocketDefinition`) attached to the graph and compiles an **AsyncAPI 3.0** document:

- **`EventNode` channels:** Emits publish/subscribe operations from `event(name, dto)` definitions and `@OnEvent` / `defineHandler()` listeners, preserving correlation and payload JSON Schemas.
- **`QueueNode` channels:** Maps persistent background worker queues registered via `defineQueue()` and `QueuesModule.forRoot()` into strongly typed message channels.
- **WebSocket channels:** Converts `defineSocket()` upgrade paths and room message contracts registered on `HttpModule` into bidirectional AsyncAPI operations.

Run statically via the CLI without connecting to Redis, Postgres, NATS, Kafka, or SQS:

```bash
lattice asyncapi --out asyncapi.json
lattice asyncapi --format yaml --out asyncapi.yaml
```
