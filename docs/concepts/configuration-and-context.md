# Configuration & Ambient Context

Production backends must validate environment configuration cleanly at startup rather than crashing mid-request when an environment variable is missing, and propagate request/correlation metadata safely across async boundaries without threading extra arguments through every function. LatticeJS solves both with `defineConfig()` + `env.*` and `AsyncLocalStorage`-backed `Context`.

## Typed Environment Configuration (`defineConfig` + `env`)

Defined in `packages/core/src/config/`, `defineConfig()` declares nested configuration schemas verified in a single startup pass. Instead of failing on the first missing key, `load()` reports **all missing or invalid environment variables simultaneously** with a `LATTICE_CONFIG_INVALID` error.

```ts
import { defineConfig, env, type InferConfig } from "latticejs-core"

export const AppConfig = defineConfig({
  server: {
    port: env.port("PORT").default(3000),
    env: env.enum("NODE_ENV", ["development", "test", "production"]).default("development"),
  },
  database: {
    url: env.url("DATABASE_URL").secret(),
    poolMax: env.number("DB_POOL_MAX").default(20),
    ssl: env.boolean("DB_SSL").default(false),
  },
  features: {
    webhooksEnabled: env.boolean("WEBHOOKS_ENABLED").default(true),
  },
})

export type AppConfigType = InferConfig<typeof AppConfig.shape>

// Load once at startup (throws LatticeError listing every invalid variable if misconfigured)
export const config = AppConfig.load()
```

### Supported `env` Field Builders

| Method | Validation Rule | Modifiers |
| --- | --- | --- |
| `env.string(name)` | Non-empty trimmed string unless `.optional()` | `.default(val)`, `.optional()`, `.secret()`, `.describe(text)` |
| `env.number(name)` | Parses finite numeric string (`Number.isFinite`) | `.default(val)`, `.optional()` |
| `env.port(name)` | Integer between `1` and `65535` | `.default(val)`, `.optional()` |
| `env.boolean(name)` | Accepts `"true"`, `"false"`, `"1"`, `"0"` | `.default(val)`, `.optional()` |
| `env.url(name)` | Validates URL syntax via `new URL(...)` | `.default(val)`, `.optional()`, `.secret()` |
| `env.enum(name, values)` | Strictly matches one literal member of `values` | `.default(val)`, `.optional()` |

### Testing Config Without Mutating `process.env`

Pass an isolated dictionary via `load({ source })`:

```ts
const testConfig = AppConfig.load({
  source: {
    PORT: "8080",
    NODE_ENV: "test",
    DATABASE_URL: "postgres://localhost:5432/app_test",
  },
})
```

Note that `env("NAME")` when called directly (not `env.string("NAME")`) returns a `ConditionSelector` (`() => process.env[name]`) for conditional DI providers:

```ts
{
  provide: MAILER,
  when: env("NODE_ENV"),
  use: { production: SesMailer },
  fallback: ConsoleMailer,
}
```

### Using `ConfigModule` inside DI

Import `ConfigModule.forRoot(AppConfig)` from `latticejs-data` (`DATABASE`, `CacheModule`, etc. follow the same pattern) or provide your loaded config object via a typed `token<AppConfigType>("AppConfig")` so downstream services declare `static deps = [APP_CONFIG]` instead of reading `process.env` directly.

## Ambient Execution Context (`AsyncLocalStorage`)

Every unit of work — an incoming HTTP request, an `EventBus` listener dispatch, a `JobQueue` worker execution, or a `WorkflowEngine` step — runs inside `runInContext(context, fn)` backed by Node's native `AsyncLocalStorage`.

### Properties of `Context`

```ts
export interface Context {
  readonly requestId: string
  readonly traceId: string
  readonly spanId: string
  readonly logger: Logger
  readonly container: Container
  readonly scope: ScopeState
  readonly signal: AbortSignal
  readonly startedAt: number
  readonly state: Map<string | symbol, unknown>
  readonly hasState: boolean
  user?: unknown
  tenant?: Tenant | undefined
}
```

### Zero-Allocation Fast Path

To preserve low per-request overhead (`14%` over raw `node:http`), expensive objects on `LatticeContext` are instantiated lazily behind prototype getters:
- `traceId`, `spanId`, `logger`, `state`, `scope`, and `signal` allocate only when accessed.
- A controller reading neither `ctx.logger` nor `ctx.state` pays zero allocation cost for either.

### Reading Context Anywhere (`currentContext` vs `requireContext`)

- `currentContext(): Context | undefined` returns the ambient context if running inside an active HTTP request, event handler, job, or workflow step; returns `undefined` during startup timers or scripts.
- `requireContext(): Context` returns the active context or throws `LatticeError` (`LATTICE_CONTEXT_UNAVAILABLE`) with remediation instructions when called outside a unit of work.

```ts
import { currentContext, createContext, runInContext } from "latticejs-core"

export function auditWrite(entityId: string): void {
  const ctx = currentContext()
  ctx?.logger.info("Entity mutated", {
    entityId,
    requestId: ctx.requestId,
    tenantId: ctx.tenant?.id,
  })
}

// Creating an explicit context for a background cron tick:
export async function runCronTask(app: Application) {
  const ctx = createContext({ container: app.container, logger: app.logger, scope: app.container.createRequestScope() })
  await runInContext(ctx, async () => {
    await processPendingBilling()
  })
}
```

## Generating `.env.example` & Inspecting Expected Env Keys

Because `ConfigDefinition.fields()` walks every nested section recursively (`{ path, field }`), build scripts and operational checks can export exact required environment keys and mark secrets cleanly without duplicating `.env.example` documentation by hand:

```ts
import { writeFileSync } from "node:fs"
import { AppConfig } from "./config.js"

const lines = AppConfig.fields().map(({ path, field }) => {
  const secretTag = field.isSecret ? " # [SECRET]" : ""
  const optTag = field.required ? "" : " # optional"
  return `# ${path}${secretTag}${optTag}\n${field.name}=`
})

writeFileSync(".env.example", `${lines.join("\n")}\n`)
```

When `AppConfig.load()` encounters missing variables, `LatticeError.format()` prints all invalid paths together cleanly while redacting secret values from logs:

```text
LATTICE_CONFIG_INVALID

Configuration is invalid (2 problems):
  DATABASE_URL (database.url) is required
  PORT (server.port) must be an integer between 1 and 65535

Fix: Set the variables listed above, or give them a `.default(...)` in the config definition.
```

## Correlation ID Propagation Across Transports & Brokers

Every entry transport (`HttpTransport`, `EventBus`, `JobQueue`, `WorkflowEngine`) reads inbound correlation headers (`x-request-id`, `traceparent`) or mints `traceId` / `spanId` lazily on first access. Downstream systems automatically forward those exact IDs:

- **HTTP responses:** `x-request-id` echoes back on both `2xx` responses and serialized `AppError` JSON bodies.
- **`EventBus` & `Outbox`:** Persist `context.correlation` inside `OutboxRecord.correlation`, restoring ambient trace/request IDs even minutes later when an asynchronous consumer wakes up on another pod.
- **Kafka, NATS, SQS, Redis Bridges:** Transmit correlation envelopes across wire frames so log aggregation tools (`logger.info`) group API gateways, outbox workers, and saga steps under one trace query.

### Inspecting Ambient State Inside Services Without Parameter Drilling

Because `Context.state` stays cleanly isolated inside the active `AsyncLocalStorage` frame, custom authentication stages (`ctx.state.set("session", decodedJwt)`) pass verified claims to downstream domain helpers safely without polluting global singletons or mutating request headers. Always access `currentContext()?.state` defensively in helper libraries that might also execute inside headless background cron tasks where HTTP headers do not exist.

## Related Reading

- [Multi-Tenancy & Isolation](/docs/concepts/tenancy-and-isolation) — How `ctx.tenant` is bound and resolved.
- [API Reference: `latticejs-core`](/docs/packages/core) — Exact signatures for `defineConfig`, `env`, `createContext`, and `runInContext`.
- [Application Lifecycle & Error Model](/docs/concepts/lifecycle-and-errors) — `onConfigLoaded` hook ordering.
