# Testing, Overrides, and Hardening

Because LatticeJS keeps module and provider metadata local rather than polluting global singletons, parallel Vitest suites run with zero cross-test leakage while sharing live production hardening guarantees.

**Packages:** `latticejs-core` (`createTestApp`), `latticejs-http` (`createTestServer`), `latticejs-events` (`InMemoryRepository`, `InMemoryWorkflowStore`)

---

## 1. Isolated Test Harnesses (`createTestApp` & `createTestServer`)

Override database drivers, external payment APIs, or tenant strategies cleanly per test without altering application source files:

```ts
import { afterEach, describe, expect, it } from "vitest"
import { createTestApp } from "latticejs-core"
import { createTestServer } from "latticejs-http"
import { AppModule } from "../src/app.module.js"
import { BillingGateway } from "../src/billing.service.js"

describe("Orders API", () => {
  it("creates an order with a mocked billing gateway", async () => {
    const app = await createTestApp(AppModule)
      .override(BillingGateway)
      .useValue({ charge: async () => ({ status: "ok" }) })
      .compile()

    const server = await createTestServer(app)
    const res = await fetch(`${server.url}/health`)
    expect(res.status).toBe(200)
    await server.close()
  })
})
```

Provider overrides replace every module binding of that token deterministically without global monkey-patching.

---

## 2. Production Hardening & Graceful Shutdown

LatticeJS bakes production safety invariants directly into `HttpModule` and `NodeHttpAdapter`:

- **Abort signal linking:** Socket disconnects abort downstream async handlers cleanly via `HttpRequest.signal`.
- **Drain-safe streams & Keep-Alive draining:** Active response streams wait safely for kernel backpressure drains, preventing silent buffer bloat.
- **Health probes & `503` on drain:** `/health`, `/live`, and `/ready` reflect registered `onHealthCheck()` probes. As soon as `app.close(gracePeriodMs)` begins shutdown, `/ready` transitions to `503` so load balancers shed traffic cleanly while in-flight requests finish before sockets close.
- **Lifecycle unwinding:** Any partial failure during multi-module initialization immediately invokes teardown hooks in reverse topological order.
