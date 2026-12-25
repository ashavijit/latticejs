# Testing, Overrides, and Hardening

Isolated unit tests without global state, live HTTP harnesses via `createTestServer`, drain-safe streaming, and graceful process shutdown.

**Packages:** `latticejs-core` (`createTestApp`), `latticejs-http` (`createTestServer`), `latticejs-events` (`InMemoryRepository`)

---

## Isolated provider overrides (`createTestApp`)

Because decorators do not mutate global registries, parallel Vitest suites can override any provider token in complete isolation:

```ts
import { createTestApp } from "latticejs-core"
import { AppModule } from "../src/app.module.js"

const app = await createTestApp(AppModule)
  .override(PaymentGateway)
  .useValue(fakeGateway)
  .compile()
```

---

## Hardening & graceful shutdown

- **Drain-safe streaming & abort links:** Disconnected client sockets trigger request `AbortSignal` cleanup cleanly.
- **Health probes & 503-on-drain:** During `app.close(gracePeriodMs)`, `/ready` flips immediately to `503` so load balancers stop routing new traffic while in-flight requests drain before socket close.
- **Zero-warning Biome & strict TS:** Every workspace package & adapter enforces no `any` in `src/` and strict downward module boundaries in CI.
