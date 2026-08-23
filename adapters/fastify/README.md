# @latticejs/adapter-fastify

Runs a LatticeJS application on Fastify's HTTP server instead of the built-in `node:http`
adapter. Everything above the adapter line — the radix-tree router, contracts, middleware,
tenancy, health probes, request scopes — behaves identically; the adapter suite re-runs the
Node adapter's guarantees to prove it.

```ts
import { HttpModule } from "@latticejs/http"
import { FastifyHttpAdapter } from "@latticejs/adapter-fastify"

@Module({
  name: "app",
  imports: [HttpModule.forRoot({ adapter: new FastifyHttpAdapter() }), UserModule],
})
class AppModule {}
```

## How it hooks in

The adapter registers a single Fastify `onRequest` hook and immediately calls
`reply.hijack()` — before Fastify parses the body or consults its own router. Lattice's
pipeline then owns the raw request/response streams end to end. Fastify contributes its
server lifecycle, socket handling, and plugin ecosystem; it does **not** route, parse, or
serialize, so there is no double-routing and no double body-parsing.

`adapter.instance` exposes the underlying Fastify instance for ecosystem plugins that
operate at the server level (metrics, low-level logging). Plugins that assume Fastify's
routing or serialization will not see Lattice routes — by design.

## When to use it

- You are migrating an existing Fastify deployment onto Lattice incrementally.
- You rely on server-level Fastify plugins or its battle-tested socket handling.

Otherwise the built-in Node adapter is the default and carries the perf budget.
