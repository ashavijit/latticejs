# Testing & Security Hardening

LatticeJS treats testability and HTTP hardening as core runtime properties rather than afterthoughts bolted on in production. Applications boot cleanly in-process on ephemeral loopback ports (`createTestServer`), swap dependencies without corrupting graph structure (`overrides`), and ship safe defaults against body floods, header injection, and stalled connections.

## Testing Applications (`createTestApp` & `createTestServer`)

Use `createTestApp(AppModule)` when testing DI wiring, lifecycle hooks, event flows, or databases without binding TCP sockets. Use `createTestServer(AppModule)` when testing end-to-end HTTP routing, DTO contracts, serialization, WebSockets, or health endpoints.

```ts
import { afterEach, describe, expect, it } from "vitest"
import { token } from "latticejs-core"
import { createTestServer, type TestServer } from "latticejs-http"
import { AppModule } from "../src/app.module.js"

const servers: TestServer[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
})

export const EMAIL_SENDER = token<{ send(to: string, msg: string): Promise<void> }>("EmailSender")

describe("Signup flow", () => {
  it("uses provider overrides while keeping the production graph intact", async () => {
    const sent: string[] = []
    const server = await createTestServer(AppModule, {
      overrides: [
        {
          provide: EMAIL_SENDER,
          useValue: {
            async send(to: string, msg: string) {
              sent.push(`${to}:${msg}`)
            },
          },
        },
      ],
    })
    servers.push(server)

    const res = await server.fetch("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "dev@example.com", name: "Ada" }),
    })

    expect(res.status).toBe(201)
    expect(sent).toHaveLength(1)
  })
})
```

### Why `overrides` Preserves Graph Safety

When you pass `overrides` to `createTestApp` or `createTestServer`:
- LatticeJS keeps the exact production `ApplicationGraph`, routes, validation rules, and dependency edges intact.
- Only the runtime binding behind an existing token changes (and overrides cannot declare extra unvalidated dependencies of their own).
- `silent: true` and `shutdownHooks: false` are automatically applied so parallel test suites never leak `SIGINT`/`SIGTERM` listeners or clutter test logs.

## In-Memory Backing Doubles (`createTestDatabase`, `createTestCache`)

Avoid mocking SQL drivers with fragile spies:
- `createTestDatabase()` provides `MemoryDatabase` implementing full savepoint-capable `transaction(async (tx) => ...)` semantics matching `PostgresDatabase`.
- `createTestCache()` provides `MemoryCacheAdapter` wrapped inside `CacheManager`, faithfully reproducing TTL expiry, `staleWhileRevalidate`, tag invalidation (`invalidateByTag`), and stampede coalescing.
- Assert architectural cleanliness inside unit tests directly with Devtools:

```ts
import { runDoctor } from "latticejs-devtools"

expect(runDoctor(server.app.graph).filter((f) => f.severity === "warning")).toEqual([])
```

## HTTP Hardening & Fault Tolerance Defaults

Enable and tune security protections directly on `HttpModule.forRoot(...)`:

1. **Request body size bounds (`bodyParser`):** Enforces explicit byte limits (`limit`, defaulting to `1024 * 1024` bytes / `1 MiB`, returning `413 Payload Too Large` before buffering oversized JSON trees in memory) and checks claimed media types (`json`, `urlencoded`, `text`, plus `unknown: "raw" | "ignore" | "reject"` returning `415 Unsupported Media Type`).
2. **Slow-client / Slowloris timeouts (`timeout` & `adapterOptions`):**
   - Pipeline stage `timeout({ ms: 10_000, message: "Upstream timed out" })` aborts stalled handlers cleanly via `AbortSignal` (`ctx.signal`) and returns `408 Request Timeout` while suppressing unhandled rejection crashes from the losing downstream promise.
   - `adapterOptions: { requestTimeout, headersTimeout, keepAliveTimeout }` enforces socket-level header & body deadlines across Node, Fastify, and Express adapters.
3. **Security headers (`security: {}`):** Applies strict defense-in-depth headers by default (`Content-Security-Policy` with `default-src 'self'` and `object-src 'none'`, `Strict-Transport-Security` when HTTPS is active, `X-Frame-Options: DENY` / `SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`, and `hidePoweredBy: true`).
4. **CORS Credential Guard (`cors`):** Refuses insecure configurations at startup (`TypeError` thrown immediately if `origin: "*"` or `origin: true` is paired with `credentials: true`), and sets `Vary: Origin` whenever origin varies by request.
5. **Rate limiting (`rateLimit`):** Enforces fixed-window or token-bucket quotas (`limit`, `windowMs`, `strategy`, `key`, `skip`, `headers`, `maxEntries`) returning `429 Too Many Requests` + `RateLimit-*` / `Retry-After` headers using either `MemoryRateLimitStore` locally or `RedisRateLimitStore` horizontally across pods.
6. **Graceful readiness draining (`health` + `shutdownGraceMs`):** As soon as `beforeApplicationShutdown` triggers, `/health/ready` flips to `503 Service Unavailable` so ingress load balancers stop sending traffic while `HttpTransport` waits `shutdownGraceMs` for active requests to complete.

## Hardened Production HttpModule Example

```ts
import { HttpModule } from "latticejs-http"

HttpModule.forRoot({
  port: 3000,
  shutdownGraceMs: 15_000,
  timeout: { ms: 10_000 },
  bodyParser: { limit: 512 * 1024, unknown: "reject" },
  cors: {
    origin: ["https://app.example.com", "https://admin.example.com"],
    credentials: true,
    maxAge: 86_400,
  },
  security: {
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "script-src": ["'self'", "https://cdn.example.com"],
      },
    },
    frameOptions: "DENY",
  },
  rateLimit: {
    limit: 200,
    windowMs: 60_000,
    strategy: "token-bucket",
    key: (ctx) => ctx.tenant?.id ?? ctx.request.ip,
    headers: true,
  },
})
```

## Integration Testing Error Paths & Timeouts

Inside Vitest suites using `createTestServer(AppModule)`, verify boundary defenses explicitly:
- Post a payload exceeding `bodyParser.limit` and assert HTTP `413` (`PayloadTooLarge`).
- Pass conflicting origin/credential pairs in unit tests to confirm startup throws synchronously.
- Stub a slow repository with `ctx.signal.addEventListener("abort", ...)` under `timeout({ ms: 25 })` to verify downstream SQL/HTTP work cancels cleanly with HTTP `408`.
- Verify `securityHeaders()` policies directly in Vitest (`expect(res.headers.get("x-content-type-options")).toBe("nosniff")`) and confirm `Strict-Transport-Security` activates automatically behind HTTPS reverse proxies (`x-forwarded-proto: https`).

## Related Reading

- [API Reference: `latticejs-http`](/docs/packages/http) — All options for `securityHeaders`, `rateLimit`, `timeout`, `bodyParser`, and `createTestServer`.
- [Application Lifecycle & Error Model](/docs/concepts/lifecycle-and-errors) — How `AppError` prevents internal error details from leaking to clients.
- [Static AST, AOT Boot & Deployment](/docs/guides/aot-and-production-deployment) — Running `lattice doctor` and `lattice diff` in CI pipelines.
