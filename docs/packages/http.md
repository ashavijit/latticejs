# @latticejs/http

Radix-tree routing, the request pipeline, built-in middleware, contracts, health probes,
OpenAPI generation and the Node adapter.

**Status:** Implemented and tested · **Written from the code, 2026-08-23** · Depends on core + data

---

## HttpModule

```ts
HttpModule.forRoot({
  port: 3000, host: "0.0.0.0",
  adapter,                       // defaults to Node http; Fastify/Bun are future adapters
  adapterOptions: { trustProxy, proxyDepth, keepAliveTimeout, requestTimeout, maxHeaderSize },
  routes: [apiRoutes],           // functional route groups
  use: [customStage()],          // appended after the built-ins

  // batteries — each `false` to disable, object to configure
  requestId: {},                 // ON by default: echoes/continues x-request-id + traceparent
  bodyParser: {},                // ON by default: json/urlencoded/text, streaming size limit
  health: {},                    // ON by default: /health, /health/live, /health/ready
  requestLogger: {}, security: {}, cors: {}, rateLimit: {}, timeout: {},
  compression: {}, etag: {}, cookies: {},

  openapi: { path: "/openapi.json", info: { title, version } },   // opt-in
  shutdownGraceMs: 10_000,
  tenancy: true | false,         // auto-detected from TenancyModule by default
})
```

Configuration errors (`cors({ origin: true, credentials: true })`, say) throw **at
`forRoot()`**, not at boot. Everything registered lands in the Application Graph, so
`lattice routes` shows exactly what the server matches.

## Routing

A compressed radix tree owned by the framework: static beats `:param` beats `*wildcard`, no
ordering rules to remember, bounded backtracking so `/users/new/edit` still reaches
`/users/:id/edit` when `/users/new` exists. Conflicts — including two patterns differing
only in parameter names — are rejected at bootstrap with both routes named. Unmatched paths
distinguish 404 from 405 + `Allow`. Application-wide stages wrap the *match*, so a CORS
preflight or a 404 still passes through them.

## Two authoring styles, identical graph nodes

```ts
@Controller("/users")                       // a controller is an ordinary provider
class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}

  @Get("/:id")
  @Contract({ params: UserParams, response: User })
  findOne(ctx: ContractContext<{ params: typeof UserParams }>) {
    return this.users.find(ctx.request.params.id)     // typed by the contract
  }
}
```

```ts
routes("/users")
  .get("/:id", { params: UserParams, response: User }, (ctx) => {
    ctx.request.params.id                              // inferred, no annotation
  })
  .post("/", { body: CreateUser }, (ctx) => ctx.request.body /* typed */)
```

There is no `@Param`/`@Query`/`@Body`/`@Inject` — parameter decorators do not exist in TC39
decorators. Validated values live on `ctx.request`; the functional form infers them, the
decorator form names them via `ContractContext<...>`. Method decorators: `@Get/@Post/@Put/
@Patch/@Delete/@Head/@Options`, `@HttpCode(n)`, `@Use(stage)` (class- or method-level),
`@Contract({...})`. Controllers may be `Request`- or `Tenant`-scoped; non-singletons are
resolved per request.

## Contracts

`validate(contract)` checks params, query and body in one pass and answers one 422 listing
every issue with source-prefixed paths (`body.email`, `params.id`). A `response` contract
strips undeclared fields from conforming results; a non-conforming result passes through
unchanged rather than being mangled. Contract names land on the `RouteNode`; the live
schemas power OpenAPI.

## Built-in middleware

`requestId` · `bodyParser` (hard byte ceiling enforced *while* streaming) · `cors`
(refuses credentialed wildcard, always `Vary: Origin`) · `securityHeaders` (CSP, HSTS,
COOP/CORP, strict defaults) · `compression` (br/gzip/deflate, negotiated,
`Vary: Accept-Encoding`) · `etag` (weak by default, RFC 9110 comparison, 304s) ·
`rateLimit` (fixed-window or token-bucket, keyed tenant+ip, `Retry-After`) · `cookies`
(HMAC signing, constant-time verify, key rotation) · `timeout` (aborts `ctx.signal`,
answers 408, never leaks the loser's rejection) · `requestLogger` (structured, slow-request
warnings). All first-party; no third-party runtime dependency.

## Health

On by default. `/health/live` (process up), `/health/ready` (503 while any check fails or
once shutdown begins — load balancers drain before connections fail), `/health` (full
report). Checks are every provider implementing `onHealthCheck`, each raced against
`timeoutMs` so a hanging dependency reads `timeout` instead of hanging the probe.

## OpenAPI 3.1

`buildOpenApiDocument` assembles paths from the compiled routing table and components from
the same Dtos that validate at runtime — the document cannot drift from behaviour. Named
body/response contracts become `$ref`ed components; params/query dtos decompose into inline
parameters; contracted routes gain a 422 response. Framework routes (health, the spec
itself) are excluded. Serve it with the `openapi` option; generate it with
`lattice openapi`; read it programmatically via `openApiDocument(app.graph)`.

## Adapter & transport

`HttpAdapter` is the whole server abstraction: `bind(dispatch)`, `listen`, `close(grace)`.
The built-in `NodeHttpAdapter` normalizes headers (arrays joined once, zero-copy when none),
exposes a client-disconnect `AbortSignal` chained into `ctx.signal`, drains unread request
bodies so keep-alive connections never wedge, and survives clients vanishing mid-stream.
The transport opens a lazy request scope (materialized only if something request-scoped
resolves), runs the pipeline inside `runInContext`, serializes results (JSON for objects,
raw for strings/bytes/streams), applies ETag then compression to the serialized body, and
maps errors: `AppError` reaches the wire intact, anything else is an opaque 500 —
messages of unexpected errors never leak.

Graceful shutdown waits for in-flight requests up to `shutdownGraceMs`, then closes.

## Testing

`createTestServer(AppModule, { overrides })` → `{ app, url, fetch, close }` on an ephemeral
port, through the real adapter and sockets.

## Performance

Measured against bare `node:http` doing identical work (see `benchmarks/`): cold start
~25 ms (budget 100 ms ✓); request overhead ~20% on a 2 KB payload against a 15% budget —
tracked as open work in `docs/plan/STATUS.md`, with Fastify (~1–6%) as the reference that
the budget is reachable. What the overhead buys, per request: ambient context with
correlation ids, DI scope availability, abort propagation, and the validation pipeline.

## WebSockets

Zero-dependency RFC 6455 endpoints served off the same port via HTTP upgrade:

```ts
const chat = defineSocket({
  path: "/ws/chat",
  authorize: ({ query }) => sessions.isValid(query["token"]),   // false → HTTP 401, no upgrade
  onConnect: (socket) => socket.join("lobby"),
  onMessage: (socket, data, { hub }) => hub.to("lobby").send(String(data)),
  onClose: (socket, code) => presence.left(socket.id),
})

HttpModule.forRoot({ sockets: [chat] })
```

Text arrives as strings, binary as Buffers; `socket.send()` takes strings, bytes, or any
object (JSON-serialized). Rooms are `socket.join/leave` plus `hub.to(room).send(...)`; for
server-initiated pushes resolve the `SOCKETS` token and take the path's hub. Protocol
violations close with the correct code (unmasked frame → 1002, oversized message → 1009,
default ceiling 1 MiB via `maxMessageBytes`), fragmented messages are reassembled, and
pings are answered automatically. On shutdown every connection receives a 1001 close
*before* the HTTP server drains, so live sockets cannot hold shutdown hostage.

Each endpoint appears in the graph as a `WS <path>` route, visible in `lattice routes`.
The built-in Node adapter hosts the upgrade; a custom adapter opts in by implementing
`onUpgrade`. Fan-out across instances is the event bridge adapters' job — pair a hub
broadcast with a Redis/NATS-bridged event when running more than one replica.
