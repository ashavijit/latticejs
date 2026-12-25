# @latticejs/core

The runtime: Application, five-scope DI, modules with enforced visibility, the Application
Graph, lifecycle, configuration, errors, logging, context and multi-tenancy.

**Status:** Implemented and tested · **Written from the code, 2026-08-23** · Zero runtime dependencies

---

## Application

```ts
const app = await Application.create(AppModule, {
  name: "payments",          // service name on every log line
  logLevel: "info",
  pretty: false,             // NDJSON by default
  silent: false,             // suppresses banner + logs
  strict: false,             // refuse to start on graph warnings
  shutdownHooks: true,       // SIGINT/SIGTERM → graceful close
  plugins: [],               // extensions (see Plugins)
  overrides: [],             // test-only provider replacement
})

await app.listen(3000)       // starts every registered transport
await app.close()            // drain → destroy modules → dispose container
```

- `Application.inspect(root)` builds and validates the graph **without constructing
  anything** — no provider instantiated, no hook run, no transport bound. This is what the
  CLI uses; inspecting an app must never open a database connection.
- `close()` is idempotent and concurrent-safe: every caller awaits the same shutdown.
- `listen(port)` with more than one transport throws `LATTICE_INVALID_ARGUMENT` instead of
  pointing them all at one port.
- `createTestApp(root, { overrides })` boots silent with no signal handlers. Overrides
  replace providers by token in **every** module that binds it, must be dependency-free, and
  leave the graph untouched.

## Dependency injection

Five scopes: `Singleton` (default) · `Module` · `Tenant` · `Request` · `Transient`.
Resolution is `container.resolve(token)` — there is no `get()`.

Constructor dependencies are declared in exactly one of three places (there are **no
parameter decorators** — TC39 standard decorators have none, and this package uses no
`reflect-metadata` and no `experimentalDecorators`):

```ts
@Injectable({ deps: [UserRepository], scope: Scope.Request })
class A { constructor(private readonly repo: UserRepository) {} }

@Injectable()
class B { static deps = [UserRepository]; constructor(private readonly repo: UserRepository) {} }

const C = defineService({ name: "C", inject: [UserRepository], factory: (repo) => ({ ... }) })
```

Provider forms: `useValue`, `useClass`, `useFactory` + `inject`, `useExisting`, conditional
`{ when: env("PAYMENT_PROVIDER"), cases: { stripe, razorpay }, fallback }`, and per-tenant
`tenantProvider({ provide, byTenant: { acme: NegotiatedPricing }, fallback })` — every tenant
variant is its own graph node (`provider:billing/PricingStrategy@acme`).

Rules enforced at bootstrap, not first request: scope widening (a singleton depending on a
request-scoped provider) is an error; unexported providers are invisible to importing
modules; cycles are reported with the full path; duplicate module names are rejected.

## Modules

```ts
@Module({ name: "users", imports, providers, controllers, exports, global, plugins })
class UserModule {}
// identical graph nodes via:
defineModule({ name: "users", ... })
```

`internal: true` marks framework modules — they stay fully in the graph but out of the
startup banner and metadata counts. `plugins` lets a module ship the extension that wires it
(this is how `HttpModule.forRoot()` works); a plugin holding per-app state must be declared
as a factory `() => Plugin`.

## The Application Graph

Built once at bootstrap, validated, frozen, JSON-serializable (`serializeGraph` is
deterministic — same program, byte-identical output). Node ids are stable:
`module:users`, `provider:users/UserService`, `route:GET /users/:id`, `event:UserCreated`.

`ProviderNode` carries `scope`, `visibility`, `role` (`provider`/`controller`), `internal`,
`dependencies`, and tenant `variants`/`variantOf`. Plugins contribute `RouteNode`s and
`EventNode`s during `setup`; `validateGraph` returns every issue (errors and warnings) for
`lattice doctor`, `assertGraphValid` throws on the first error with location, trace and fix.

## Plugins

```ts
definePlugin({
  name: "redis",
  setup({ graph, bindings, addRoutes, addEvents, addEdges }) {},  // graph still mutable
  finalize(graph) {},   // the FINAL frozen graph — also called by Application.inspect
  start({ container, addTransport, addLifecycleListener }) {},
  stop() {},
})
```

Anything keyed by graph identity must use `finalize`; the `setup` graph is pre-merge and
never escapes.

## Lifecycle

Thirteen hooks, duck-typed on provider instances, startup in dependency order and shutdown
reversed: `onConfigLoaded`, `onGraphReady`, `onModuleInit`, `onApplicationBootstrap`,
`onModuleReady`, `onApplicationListen`, `onApplicationReady`, `beforeApplicationShutdown`,
`onModuleDestroy`, `onApplicationShutdown`, `onApplicationError`, `onHealthCheck`,
`dispose`. A startup hook that throws fails boot naming `Provider.hook()`; shutdown hook
failures are logged and never stop the rest of teardown.

## Context

`Context` — `requestId`/`traceId`/`spanId`, lazy `logger` child, `container`, lazy `scope`,
`signal`, `state`, `tenant` — flows through requests, event handlers and (later) workflow
steps via `AsyncLocalStorage`: `runInContext`, `currentContext`, `requireContext`. Ids come
from a pooled entropy buffer; the logger child and state map are built on first touch.

## Configuration

```ts
const AppConfig = defineConfig({
  database: { url: env.url("DATABASE_URL").secret(), poolSize: env.number("DB_POOL_SIZE").default(10) },
  logLevel: env.enum("LOG_LEVEL", ["debug", "info", "warn"]).default("info"),
})
const config = AppConfig.load()   // throws listing EVERY problem, not the first
```

Builders: `env.string/number/boolean/port/url/enum`, each with `.default() .optional()
.secret() .describe()`. `env("NAME")` doubles as the conditional-provider selector.

## Errors

`AppError` (safe to expose: `code`, `status`, `details`, `toJSON(requestId)`) vs
`LatticeError` (framework/wiring failures: never sent to clients, `format()` prints
location, dependency trace and a **fix**). Codes are `LATTICE_*`, frozen once shipped —
see `errors/error-codes.ts` for the registry.

## Logging

`createLogger` — NDJSON (or `pretty`), level-gated, `child(fields)` is one allocation,
sensitive keys redacted recursively to depth 4, framework fields (`level`, `time`,
`message`) always win over caller fields.

## Tenancy

`TenancyModule.forRoot({ registry, resolver, scopes, required, defaultTenant })`.
Resolvers: `headerResolver`, `headersResolver([...])` (first match wins, ordered by trust),
`subdomainResolver`, `pathResolver`, `claimResolver`, `queryResolver`, `staticResolver`,
`mapResolver` (legacy code → canonical id), `compositeResolver`. `TenantScopeManager` keeps
one DI scope per tenant — reference-counted, LRU-bounded (`maxTenants`), idle-evicted —
so per-tenant pools exist once per tenant and never die under an in-flight request.
`requireTenant()` / `currentTenant()` read the ambient tenant.

## AOT Runtime

`bootAot(AppModule, manifest)` and `verifyAotManifest(graph, manifest)` validate the precomputed `aot.manifest.json` emitted by `lattice build`, failing loudly with `LATTICE_AOT_STALE_ARTIFACT` if the graph checksum (`computeGraphChecksum`) drifts from source.
