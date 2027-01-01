# Application Lifecycle & Error Model

LatticeJS manages startup, readiness probing, error reporting, and graceful shutdown through thirteen deterministic hooks paired with automatic reverse-order (LIFO) unwinding whenever initialization fails partway through.

## Startup & Shutdown Sequence

`packages/core/src/lifecycle/hooks.ts` defines the exact execution order enforced by `LifecycleManager`:

### Startup Hooks (`STARTUP_HOOKS`)

1. **`onConfigLoaded(config)`** — Runs immediately after `defineConfig().load()`, before any provider is instantiated. The last moment configuration can adjust module choices.
2. **`onGraphReady(graph)`** — Runs after `buildGraph()` validates wiring and plugins contribute routes/events, right before `ApplicationGraph` is frozen. Mutating the graph afterwards throws.
3. **`onModuleInit()`** — Runs on providers in strict topological dependency order as each owning module initializes (`Database` -> `OrdersService` -> `OrdersController`).
4. **`onApplicationBootstrap()`** — Runs across all initialized providers before network ports open (ideal for starting `Outbox` relays, `JobQueue` pollers, or warming caches).
5. **`onModuleReady()`** — Runs after every module has finished bootstrapping.
6. **`onApplicationListen(addresses)`** — Runs immediately after HTTP/WS transports bind listening sockets (receives bound URL strings like `["http://127.0.0.1:3000"]`).
7. **`onApplicationReady()`** — Runs once the runtime is ready to accept production traffic and `/health/ready` reports `200 OK`.

### Shutdown & Recovery Hooks (`SHUTDOWN_HOOKS`)

When `app.close(signal)` runs (manually or via `SIGINT`/`SIGTERM` when `shutdownHooks: true`):

1. **`beforeApplicationShutdown(signal)`** — Runs first while listeners are draining; marks readiness probes unavailable (`503`) so load balancers stop routing new requests.
2. **`HttpTransport.close()`** — Stops accepting new connections and waits up to `shutdownGraceMs` (default graceful drain) for in-flight HTTP responses and WebSocket frames to finish.
3. **`onModuleDestroy()`** — Fires in **strict reverse initialization order** across modules to stop workers and queues safely.
4. **`onApplicationShutdown(signal)`** — Closes database pools, Redis sockets, and broker bridges last.

### Failure Unwinding Guarantee

If step 3 (`RedisCacheAdapter.onModuleInit()`) throws after Postgres and Config initialized:
- `LifecycleManager` catches the exception, walks backward through every provider whose init hooks **already succeeded** in strict LIFO order, invokes their `onModuleDestroy()` / `onApplicationShutdown()` hooks to prevent leaked sockets/file descriptors, and rethrows `LatticeErrorCode.LIFECYCLE_FAILED` with both the failing hook and any cleanup errors.

```ts
import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnHealthCheck,
} from "latticejs-core"
import { DATABASE, type Database } from "latticejs-data"

@Injectable({ deps: [DATABASE] })
export class RelayWorker implements OnApplicationBootstrap, OnApplicationShutdown, OnHealthCheck {
  #running = false

  constructor(private readonly db: Database) {}

  onApplicationBootstrap(): void {
    this.#running = true
  }

  async onHealthCheck(): Promise<boolean> {
    return this.#running && (await this.db.ping())
  }

  async onApplicationShutdown(): Promise<void> {
    this.#running = false
  }
}
```

### Runtime & Request-Scoped Hooks

- **`onApplicationError(error, context)`** — Invoked whenever an unhandled exception escapes an HTTP request, event subscriber, or workflow step (reporting only; exceptions thrown inside this hook are caught and logged).
- **`dispose()`** (`Disposable`) — Automatically invoked in reverse creation order on instances cached inside `Scope.Request` or `Scope.Tenant` scopes when the scope closes.

## Structured Error Model (`AppError` vs `LatticeError`)

LatticeJS separates **safe client-facing application errors** (`AppError`) from **internal framework / wiring failures** (`LatticeError`).

### `AppError` (Exposed over HTTP & Events)

Subclasses (`BadRequest`, `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`, `ValidationError`, `TooManyRequests`, `PayloadTooLarge`, `ServiceUnavailable`) set `expose = true`, a stable machine-readable `code`, HTTP `status`, optional serializable `details`, and internal `cause` (logged server-side, never leaked to clients):

```ts
import { AppError } from "latticejs-core"

export class InsufficientInventoryError extends AppError {
  constructor(sku: string, requested: number, available: number) {
    super(`Only ${available} units left for ${sku}`, {
      code: "INSUFFICIENT_INVENTORY",
      status: 409,
      details: { sku, requested, available },
    })
  }
}
```

HTTP wire serialization returned to the caller:

```json
{
  "error": {
    "code": "INSUFFICIENT_INVENTORY",
    "message": "Only 2 units left for sku-pro",
    "requestId": "req_01J..." ,
    "details": { "sku": "sku-pro", "requested": 5, "available": 2 }
  }
}
```

Any thrown non-`AppError` (for instance `new Error("ECONNREFUSED")` or database credentials failure) automatically collapses into HTTP `500 Internal Server Error` with `{ error: { code: "INTERNAL_ERROR", message: "Internal Server Error", requestId } }` so sensitive stack frames never leak over the network.

### `LatticeError` (Bootstrap & CLI Diagnostics)

`LatticeError` extends `AppError` with `expose = false`, carrying `code: LatticeErrorCode`, `fix: string`, optional `location`, and `trace`. Calling `error.format()` prints clean multi-line terminal guidance naming the exact broken node and how to fix it. Never create user errors using the `LATTICE_` code prefix.

### Complete Reference of `LatticeErrorCode` Values

Every framework error emits one stable code defined in `packages/core/src/errors/error-codes.ts`:

| Code | Trigger Context |
| --- | --- |
| `LATTICE_CIRCULAR_DEPENDENCY` | Provider constructor cycle detected during `buildGraph` / `validateGraph` |
| `LATTICE_UNRESOLVED_DEPENDENCY` | Missing provider or token in module scope |
| `LATTICE_DUPLICATE_PROVIDER` | Duplicate provider token registered inside the same module |
| `LATTICE_SCOPE_WIDENING` | Wider-lived provider (`Singleton`) depends on narrower (`Tenant` / `Request`) |
| `LATTICE_MODULE_BOUNDARY_VIOLATION` | Consumer injects a private unexported provider from an imported module |
| `LATTICE_DUPLICATE_MODULE` / `UNKNOWN_MODULE` | Colliding module names or missing module lookup |
| `LATTICE_CONFIG_INVALID` | One or more `defineConfig()` env variables missing or invalid |
| `LATTICE_LIFECYCLE_FAILED` | Lifecycle init/shutdown hook threw (includes reverse-unwinding details) |
| `LATTICE_AOT_STALE_ARTIFACT` | Runtime graph SHA-256 differs from `aot.manifest.json` inside `bootAot()` |
| `LATTICE_CONTEXT_UNAVAILABLE` | `requireContext()` or `requireTenant()` called outside active ALS unit of work |
| `LATTICE_SCOPE_UNAVAILABLE` | `Scope.Request` or `Scope.Tenant` provider resolved without an active scope |
| `LATTICE_ROUTE_CONFLICT` | Overlapping route patterns compiled inside `Router` |

### Writing Safe Custom Error Hierarchies

Domain errors intended for HTTP callers or event DLQ telemetry should subclass `AppError` cleanly with stable HTTP statuses and serializable metadata:

```ts
import { AppError } from "latticejs-core"

export class QuotaExceededError extends AppError {
  constructor(orgId: string, limit: number) {
    super(`Organization ${orgId} exceeded monthly quota (${limit})`, {
      code: "QUOTA_EXCEEDED",
      status: 429,
      details: { orgId, limit },
    })
  }
}
```

When thrown inside any controller or middleware stage, `toErrorResponse()` maps `QuotaExceededError` directly to HTTP `429`, sets `x-request-id` / `requestId`, and preserves `details` cleanly without exposing stack frames in production.

## Related Reading

- [Modules & Dependency Injection](/docs/concepts/modules-and-di) — How `Disposable` cleans up request/tenant resources.
- [Testing & Security Hardening](/docs/concepts/testing-and-hardening) — How `AppError` prevents stack-trace leaks and configures graceful drains.
- [API Reference: `latticejs-http`](/docs/packages/http) — Complete list of built-in HTTP error subclasses.
