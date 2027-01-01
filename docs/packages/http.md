# API Reference: `latticejs-http`

`latticejs-http` implements the compiled radix router, 11-stage middleware pipeline, decorator and functional route controllers, DTO contract validator, OpenAPI 3.1 document builder, RFC 6455 WebSocket server, and HTTP test server harness.

```bash
npm install latticejs-core latticejs-data latticejs-http
```

---

## `HttpModule.forRoot(options?)`

Registers HTTP routing, health probes, OpenAPI synthesis, and optional WebSockets cleanly into your application graph.

- **Options (`HttpModuleOptions`):**
  - `port?: number` (`3000`) & `host?: string` (`"127.0.0.1"`)
  - `adapter?: HttpAdapter` (defaults to `NodeHttpAdapter`)
  - `adapterOptions?: AdapterOptions` (`keepAliveTimeout`, `requestTimeout`, `headersTimeout`, `maxRequestsPerSocket`)
  - `routes?: readonly (RouteBuilder | RouteSpec)[]` — Functional routes composed alongside controllers
  - `sockets?: readonly SocketDefinition[]` — WebSocket endpoints created via `defineSocket`
  - `use?: readonly NamedStage[]` — Custom global middleware stages appended cleanly
  - Toggleable built-in stages (pass options object or `false` to disable):
    - `requestId`, `requestLogger`, `security`, `cors`, `rateLimit`, `timeout`, `compression`, `etag`, `cookies`, `bodyParser`
  - `shutdownGraceMs?: number` — Drain duration on shutdown
  - `tenancy?: boolean` — Auto-enabled when `TenancyModule` is present
  - `health?: HealthOptions | false` — Mounts `/health`, `/health/live`, `/health/ready`
  - `openapi?: { path?: string; info?: OpenApiInfo }` — Serves OpenAPI 3.1 JSON document
- **Injected Symbols:** `SOCKETS` (`SocketServer` token).

```ts
import { Module } from "latticejs-core"
import { HttpModule } from "latticejs-http"

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      cors: { origin: ["https://app.example.com"], credentials: true },
      security: {},
      compression: { threshold: 1024 },
      rateLimit: { limit: 300, windowMs: 60_000 },
      openapi: { path: "/openapi.json", info: { title: "Orders API", version: "1.0.0" } },
    }),
  ],
})
export class AppModule {}
```

---

## Route Declarations & Contracts

### Decorators

- `@Controller(prefix?: string, options?: { scope?: Scope; deps?: readonly InjectionToken[] })`
- HTTP method decorators: `@Get(path?)`, `@Post(path?)`, `@Put(path?)`, `@Patch(path?)`, `@Delete(path?)`, `@Options(path?)`, `@Head(path?)`
- `@HttpCode(status: number)` — Overrides default success HTTP status (`200` on GET/PUT/PATCH/DELETE, `201` on POST)
- `@Use(...stages: readonly NamedStage[])` — Class or method level middleware stages
- `@Contract(contract: RouteContract, options?: ValidateOptions)` — Attaches `params`, `query`, `body`, and `response` validation & serialization

### Functional Route Builder (`routes`)

- `routes(prefix?: string): RouteBuilder`
- Chainable methods: `.use(...stages)`, `.get(...)`, `.post(...)`, `.put(...)`, `.patch(...)`, `.delete(...)`, `.options(...)`, `.head(...)`
- Accepts `(path, handler, options?)` or contracted overload `(path, contract, handler, options?)`.

### Pipeline & Context Helpers

- `compose(stages)` — Compiles `NamedStage[]` into linear onion dispatcher
- `named(name, stage): NamedStage` — Tags custom middleware for stack traces & graph inspection
- `HttpContext` exposes `request`, `response`, `params`, `route`, `container`, `scope`, `logger`, `state`, `signal`, and `tenant`.

---

## Built-In Middleware & Security Primitives

- `requestId(opts?)`, `readCorrelation(headers)`
- `requestLogger(opts?)`
- `securityHeaders(opts?)` — Configures CSP, HSTS, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`
- `cors(opts?)` — Origin allowlist / predicate (`OriginPredicate`) + credentials + preflight cache
- `rateLimit(opts?)`, `MemoryRateLimitStore`
- `timeout({ timeoutMs })`
- `compression(opts?)`, `negotiateEncoding`
- `etag(opts?)`, `computeEtag`, `matchesEtag`
- `cookies(opts?)`, `signValue`, `verifyValue`
- `bodyParser(opts?)` (`maxBytes` JSON/text/form ceiling)

---

## Built-In HTTP Error Classes

All subclasses inherit `AppError` with `expose = true` and serialize cleanly:

| Class | Status | Typical Cause |
| --- | --- | --- |
| `BadRequest` | `400` | Malformed input or business precondition failure |
| `Unauthorized` | `401` | Missing or invalid bearer token / session |
| `Forbidden` | `403` | Authenticated user lacks required permission |
| `NotFound` | `404` | Entity does not exist |
| `MethodNotAllowed` | `405` | Path matched on different HTTP verb |
| `RequestTimeout` | `408` | Upstream/handler exceeded request deadline |
| `Conflict` | `409` | State or uniqueness conflict |
| `PayloadTooLarge` | `413` | Request body exceeded `bodyParser` byte ceiling |
| `UnsupportedMediaType` | `415` | Disallowed `Content-Type` header |
| `TooManyRequests` | `429` | Rate limit exhausted |
| `ServiceUnavailable` | `503` | Dependency unhealthy or pod draining |

---

## OpenAPI, WebSockets & Testing

- **OpenAPI 3.1:** `buildOpenApiDocument(graph, info?)`, `openApiDocument(graph)`.
- **RFC 6455 WebSockets:** `defineSocket(options)`, `SocketServer.hub(path)`, `SocketHub` (`.to(room).send(...)`, `.broadcast(...)`), `WebSocketConnection` (`.join()`, `.leave()`, `.send()`, `.close()`).
- **Testing:** `createTestServer(root, options?)` returns `TestServer` with `.url`, `.app`, `.fetch(path, init?)`, `.close()`.

## Related Reading

- [Routing, Pipeline & Middleware](/docs/concepts/routing-and-pipeline) — Detailed walkthrough of the 11-stage pipeline.
- [Job Queues & WebSockets](/docs/guides/queues-and-websockets) — End-to-end WebSocket hub & CSWSH defense patterns.
- [HTTP Transport Adapters](/docs/adapters/http-adapters) — Running identical handlers over Bun, Fastify, or Express.
