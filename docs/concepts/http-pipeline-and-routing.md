# HTTP Pipeline and Radix Routing

`latticejs-http` compiles controller routes into a compressed radix tree with bounded backtracking and an 11-stage middleware pipeline decoupled from the underlying server adapter.

**Package:** `latticejs-http` · **Adapters:** Node (`NodeHttpAdapter`), Fastify, Express, Bun

---

## Compressed radix router

Routes attached via `@Controller`, `@Get`, `@Post`, `@Put`, `@Patch`, `@Delete` (or functional route builders) are compiled once at startup:

- Static path segments match in direct prefix comparisons.
- Parametric segments (`:id`) and wildcards share backtracking bounds so malformed paths never trigger catastrophic regex behavior.
- Route conflicts and duplicate bindings fail deterministically during startup graph compilation.

---

## Request pipeline stages

Every incoming HTTP request traverses a well-defined pipeline:

1. **Request Context & ID (`requestId`)** — binds correlation & trace IDs via `AsyncLocalStorage`.
2. **Structured Logger (`requestLogger`)** — emits request/response latency and status metrics.
3. **CORS & Security Headers (`cors`, security presets)** — configurable origins, methods, and hardening headers.
4. **Timeout (`timeout`)** — links `AbortSignal` to response lifecycle so clients disconnecting mid-stream clean up work cleanly.
5. **Body Parser (`bodyParser`)** — streaming payload decoding with explicit byte limits.
6. **Rate Limit** — memory or `RedisRateLimitStore` token bucket enforcement.
7. **Tenancy & Auth** — resolves active tenant ID and verifies guards before parameter parsing.
8. **DTO Binding & Validation** — validates body/query/params using attached `@Contract()` schemas.
9. **Controller Execution** — invokes thin handler method.
10. **Compression & ETag** — skips unnecessary hashing via `Context.hasState` fast-path checks.
11. **Error Filter & Health Probes** — serves default `/health`, `/live`, `/ready` probes (returning `503` while draining on shutdown).
