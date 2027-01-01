# OpenAPI 3.1 & AsyncAPI 3.0

Documentation drifts whenever API specs live separately from request handlers and event emitters. LatticeJS generates both **OpenAPI 3.1.0** (for HTTP routes and DTOs) and **AsyncAPI 3.0.0** (for domain events, job queues, and WebSocket endpoints) strictly from the frozen `ApplicationGraph`.

## OpenAPI 3.1 Generation (`latticejs-http`)

Every controller method annotated with `@Contract({ params, query, body, response })` — or functional route created with `routes().post(path, contract, handler)` — registers its route metadata into `ApplicationGraph` and links DTO schemas directly into `#/components/schemas/*`.

### Serving Live `/openapi.json`

Configure `openapi` inside `HttpModule.forRoot(...)`:

```ts
import { Module } from "latticejs-core"
import { HttpModule } from "latticejs-http"

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      openapi: {
        path: "/openapi.json",
        info: {
          title: "Billing Service API",
          version: "1.4.0",
          description: "Contracted HTTP endpoints for billing & orders",
        },
      },
    }),
  ],
})
export class AppModule {}
```

### Reading or Exporting Programmatically & via CLI

```ts
import { Application } from "latticejs-core"
import { buildOpenApiDocument, openApiDocument } from "latticejs-http"
import { AppModule } from "./app.module.js"

const { graph } = await Application.inspect(AppModule)
// Retrieve the document registered during finalize(), or build fresh from graph:
const spec = openApiDocument(graph) ?? buildOpenApiDocument(graph, { title: "Billing API", version: "1.4.0" })
console.log(spec.openapi) // "3.1.0"
```

Emit from the terminal straight into CI artifacts or SDK generators:

```bash
npx lattice openapi --out=openapi.json
npx lattice openapi --pretty
```

## AsyncAPI 3.0 Generation (`latticejs-events`)

In the same way HTTP routes feed OpenAPI 3.1, `EventsModule`, `QueuesModule`, and `HttpModule` (`sockets`) register schema contributions keyed by `ApplicationGraph` identity (`registerAsyncApiContributions`) without introducing cross-package dependencies.

`buildAsyncApiDocument(graph, info)` merges:
- **Event channels (`event_<name>`):** Payload schemas from `event(name, shape)` plus producer/consumer operations.
- **Job queue channels (`queue_<name>`):** Payload schemas from `defineQueue(name, shape)` plus send/receive queue worker operations.
- **WebSocket channels (`ws__ws_<path>`):** Channel entries for every `defineSocket({ path })` registered on `HttpModule`.

```ts
import { Application } from "latticejs-core"
import { asyncApiDocument, buildAsyncApiDocument } from "latticejs-events"
import { AppModule } from "./app.module.js"

const { graph } = await Application.inspect(AppModule)
const doc = asyncApiDocument(graph) ?? buildAsyncApiDocument(graph, {
  title: "Orders Event Fabric",
  version: "0.1.0",
})

console.log(doc.asyncapi) // "3.0.0"
console.log(Object.keys(doc.channels))
// ["event_OrderPlaced", "event_OrderFulfilled", "queue_send-receipt", "ws__ws_orders"]
```

Generate directly from CLI:

```bash
npx lattice asyncapi --out=asyncapi.json
npx lattice asyncapi --title="Orders Async API" --version="0.1.0"
```

## Naming DTOs Cleanly for Clean `$ref` Output

Always pass explicit schema names inside `dto(shape, { name: "Order" })`:

- Named DTOs produce clean components: `$ref: "#/components/schemas/Order"`.
- Unnamed DTOs auto-generate sequential names (`Anonymous1`, `Anonymous2`), which pollute generated TypeScript/OpenAPI SDK clients.
- `event("OrderPlaced", shape)` automatically sets `dto(shape, { name: "OrderPlaced" })`, and `defineQueue("send-receipt", shape)` preserves clean message schema names.

## Enforcing Spec Hygiene in CI (`uncontracted-route`)

`runDoctor(graph)` flags any HTTP route missing `@Contract(...)` as a `"warning"` with rule `"uncontracted-route"`. Adding a strict doctor gate (`lattice doctor --strict`) in CI guarantees 100% of HTTP routes stay contracted and present in `/openapi.json`.

## Related Reading

- [Contracts, DTOs & Schemas](/docs/concepts/contracts-and-schemas) — How `dto()` converts schemas to JSON Schema 2020-12.
- [API Reference: `latticejs-cli`](/docs/packages/cli) — Flags for `lattice openapi` and `lattice asyncapi`.
- [API Reference: `latticejs-events`](/docs/packages/events) — Signatures for `buildAsyncApiDocument` and `registerAsyncApiContributions`.
