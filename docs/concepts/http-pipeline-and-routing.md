# HTTP Pipeline and Radix Routing

`latticejs-http` compiles controller routes into a compressed radix tree with bounded backtracking and an 11-stage middleware pipeline decoupled from the underlying HTTP server engine. Whether running on Node's `NodeHttpAdapter`, Fastify v5, Express, or `Bun.serve()`, routing precedence and pipeline execution remain identical.

**Package:** `latticejs-http` · **Adapters:** `NodeHttpAdapter`, `FastifyHttpAdapter`, `ExpressHttpAdapter`, `BunHttpAdapter`

---

## 1. Compressed Radix Router

At application bootstrap, all `@Controller()` and functional route definitions compile into an immutable radix trie (`Router`):

- Static path prefixes collapse into shared compressed nodes for constant-time comparisons.
- Dynamic path params (`:id`, `:postId`) and wildcard catch-alls execute with bounded backtracking so adversarial URL inputs cannot trigger regex denial-of-service.
- Overlapping or ambiguous route patterns across modules fail deterministically during graph compilation rather than unpredictably shadowing handlers at runtime.

---

## 2. Full 11-Stage Middleware Pipeline

```ts
import { bodyParser, cors, HttpModule, requestId, requestLogger, timeout } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  security: {},
  cors: cors({ origin: ["https://latticejs.avijits.in"] }),
  requestTimeoutMs: 5000,
  openapi: { path: "/openapi.json", info: { title: "Orders API", version: "0.1.0" } },
})
```

Each request traverses these deterministic stages:
1. **`requestId()`** — propagates or mints `requestId` and `traceId` inside `AsyncLocalStorage`.
2. **`requestLogger()`** — records structured latency, method, path, status, and correlation IDs.
3. **Security headers & `cors()`** — enforces origin predicates, preflight caching, and defensive HTTP headers.
4. **`timeout()` & Abort Signal** — wires socket close and request timeouts directly to `req.signal` (`AbortSignal`) so downstream database/fetch work aborts immediately on disconnect.
5. **`bodyParser()`** — enforces byte limits during streaming payload reads.
6. **Rate limiter** — executes in-memory or `RedisRateLimitStore` token-bucket checks.
7. **Tenancy resolver & auth guards** — populates tenant context prior to DTO extraction.
8. **DTO binding & validation** — parses params, query, and body against `@Contract()`.
9. **Controller handler** — runs application logic.
10. **Compression & ETag fast path** — bypasses response hashing when `Context.hasState` shows untouched static state.
11. **Health probes & error filter** — exposes default `/health`, `/live`, `/ready` probes (`503` while draining on shutdown).
