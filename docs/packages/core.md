# API Reference: `latticejs-core`

`latticejs-core` provides the zero-dependency module system, 5-scope dependency injection container, immutable Application Graph IR, lifecycle orchestrator, multi-tenancy runtime, typed env configuration loader, `AsyncLocalStorage` context, structured errors, plugin system, and ahead-of-time (`bootAot`) verifier.

```bash
npm install latticejs-core
```

---

## Application Entrypoints (`Application`, `createTestApp`, `bootAot`)

### `Application.create(root, options?)`

Builds, validates, freezes the graph, instantiates singletons, runs plugins, and executes startup hooks.

- **Parameters:**
  - `root: ModuleRef` — Root module class decorated with `@Module` or object returned by `defineModule`.
  - `options?: ApplicationOptions`:
    - `name?: string` — Service name on log lines and banners.
    - `logger?: Logger` — Custom logger replacing default structured logger.
    - `logLevel?: LogLevel` (`"trace" | "debug" | "info" | "warn" | "error" | "silent"`)
    - `silent?: boolean` — Suppresses framework logs and startup banner.
    - `pretty?: boolean` — Human-readable logs instead of NDJSON.
    - `plugins?: readonly Plugin[]` — Additional plugins to register.
    - `strict?: boolean` (`false`) — Treats graph validation warnings as fatal errors.
    - `shutdownHooks?: boolean` (`true`) — Installs `SIGINT`/`SIGTERM` listeners calling `app.close()`.
    - `overrides?: readonly Provider[]` — Token replacements applied without changing graph topology.
- **Returns:** `Promise<Application>`
- **Throws:** `LatticeError` (`LATTICE_CIRCULAR_DEPENDENCY`, `LATTICE_SCOPE_WIDENING`, `LATTICE_UNRESOLVED_DEPENDENCY`, `LATTICE_MODULE_BOUNDARY_VIOLATION`, `LATTICE_LIFECYCLE_FAILED`).

### Instance Methods on `Application`

- `app.listen(portOrOptions?: number | { port?: number; host?: string }): Promise<readonly TransportAddress[]>` — Starts every registered transport and runs `onApplicationListen` + `onApplicationReady`.
- `app.close(signal?: string): Promise<void>` — Idempotent reverse-LIFO graceful shutdown.
- `app.resolve<T extends InjectionToken>(token: T, options?: ResolveOptions): Promise<Resolved<T>>`
- `app.graph: ApplicationGraph` (readonly frozen graph IR)
- `app.container: Container`
- `app.logger: Logger`

### `Application.inspect(root, options?)`

Lowers and validates the graph and plugin setup without running service constructors or binding sockets. Set `options.allowInvalid = true` to inspect broken graphs via `issues`.

### `createTestApp(root, options?)`

Calls `Application.create(root, { silent: true, shutdownHooks: false, ...options })` for parallel test suites.

### `bootAot(root, manifest, options?)`

Verifies `computeGraphChecksum(app.graph) === manifest.checksum` (throwing `LATTICE_AOT_STALE_ARTIFACT` on drift) before returning the booted `Application`.

```ts
import { Application, Injectable, Module, Scope, token } from "latticejs-core"

const GREETING_PREFIX = token<string>("GreetingPrefix")

@Injectable({ scope: Scope.Singleton, deps: [GREETING_PREFIX] })
export class Greeter {
  constructor(private readonly prefix: string) {}
  greet(name: string) {
    return `${this.prefix} ${name}`
  }
}

@Module({
  name: "app",
  providers: [{ provide: GREETING_PREFIX, useValue: "Welcome," }, Greeter],
})
export class AppModule {}

const app = await Application.create(AppModule, { silent: true })
const greeter = await app.resolve(Greeter)
console.log(greeter.greet("Developer")) // "Welcome, Developer"
await app.close()
```

---

## Dependency Injection (`@Module`, `@Injectable`, `defineModule`, `defineService`, `token`)

- **`Module(options: ModuleOptions)` / `defineModule(options: ModuleOptions)`:**
  - `name: string`
  - `global?: boolean` (`false`)
  - `internal?: boolean` (`false`)
  - `imports?: readonly ModuleRef[]`
  - `providers?: readonly Provider[]`
  - `controllers?: readonly Constructor[]`
  - `exports?: readonly InjectionToken[]`
- **`Injectable(options?: InjectableOptions)`:**
  - `scope?: Scope` (defaults to `Scope.Singleton`)
  - `deps?: readonly InjectionToken[]`
- **`defineService<T>(options: ServiceDefinitionOptions<T>)`:** Declares factory service (`name`, `scope?`, `deps?`, `factory`).
- **`token<T>(description: string): Token<T>`:** Creates type-branded identity token. Use `tokenName(tok)` to extract readable label.
- **`tenantProvider(config: { provide, byTenant, fallback? })`:** Registers explicit per-tenant node variants inside `ApplicationGraph`.
- **`Scope`:** `Scope.Singleton`, `Scope.Module`, `Scope.Tenant`, `Scope.Request`, `Scope.Transient`.
- **`isScopeCompatible(dependent, dependency)` / `scopeRank(scope)`:** Enforces `RANK[dependent] >= RANK[dependency]`.

---

## Lifecycle, Errors, Config, Context & Tenancy

- **`LIFECYCLE_HOOKS` / `STARTUP_HOOKS` / `SHUTDOWN_HOOKS` / `implementsHook(instance, hook)`:** Type-safe lifecycle interfaces (`OnConfigLoaded`, `OnGraphReady`, `OnModuleInit`, `OnApplicationBootstrap`, `OnModuleReady`, `OnApplicationListen`, `OnApplicationReady`, `BeforeApplicationShutdown`, `OnModuleDestroy`, `OnApplicationShutdown`, `OnApplicationError`, `OnHealthCheck`, `Disposable`).
- **`defineConfig(shape)` + `env` (`string`, `number`, `port`, `boolean`, `url`, `enum`):** Fails fast with `LatticeErrorCode.CONFIG_INVALID` listing every missing/invalid variable.
- **`createContext`, `runInContext`, `currentContext`, `requireContext`:** `AsyncLocalStorage` ambient request/message context (`requestId`, `traceId`, `spanId`, `logger`, `container`, `scope`, `signal`, `state`, `tenant`).
- **`AppError` & `LatticeError` & `LatticeErrorCode`:** Base serializable error (`expose: true`) vs internal framework error (`expose: false`, `.format()`).
- **`TenancyModule.forRoot(options)` + Resolvers:** `headerResolver`, `subdomainResolver`, `pathResolver`, `claimResolver`, `compositeResolver`, `createTenant`, `loadTenant`, `requireTenant`, `currentTenant`, `TENANT`, `TENANT_REGISTRY`, `TenantScopeManager`.
- **`definePlugin(plugin)` / `Plugin`:** Extend graph (`setup`), inspect frozen graph (`finalize`), attach transports/lifecycle listeners (`start`, `stop`).

---

## `Container` API & Scoped Resolution Signatures

When building custom adapters, background workers, or CLI runners around a booted `Application`, interact directly with `app.container`:

- `container.resolve<T extends InjectionToken>(tok: T, options?: { module?: string; scope?: ScopeState }): Promise<Resolved<T>>`
  - **Throws:** `LATTICE_UNRESOLVED_DEPENDENCY`, `LATTICE_MODULE_BOUNDARY_VIOLATION`, or `LATTICE_SCOPE_UNAVAILABLE` if resolving a `Scope.Request` / `Scope.Tenant` token without supplying `options.scope`.
- `container.resolveById<T = unknown>(providerId: string, scope?: ScopeState): Promise<T>` — Constant-time lookup by serialized Graph IR identifier used internally on HTTP hot paths.
- `container.createTenantScope(tenantId: string): ScopeState` — Allocates an isolated tenant cache map.
- `container.createRequestScope(parent?: ScopeState): ScopeState` — Allocates a request cache inheriting `parent?.tenantId`.
- `container.closeScope(scope: ScopeState): Promise<void>` — Invokes `Disposable.dispose()` cleanly in reverse instantiation order across all cached instances in that scope.

## Error & Graph Serialization Utilities

- `normalizeGraph(graph: ApplicationGraph): ApplicationGraph` — Produces deterministic lexicographically sorted collections.
- `serializeGraph(graph: ApplicationGraph, spaces?: number): string` / `parseGraph(raw: string): ApplicationGraph`
- `validateGraph(graph: ApplicationGraph): readonly GraphIssue[]` / `assertGraphValid(graph: ApplicationGraph): void` / `hasErrors(issues)`
- `computeGraphChecksum(graph: ApplicationGraph): string` — Canonical SHA-256 checksum matching `lattice build --static`.
- `verifyAotManifest(graph: ApplicationGraph, manifest: AotManifest): void`

```ts
import { assertGraphValid, computeGraphChecksum, parseGraph, validateGraph } from "latticejs-core"
import { readFileSync } from "node:fs"

const graph = parseGraph(readFileSync("./dist/graph.json", "utf8"))
const issues = validateGraph(graph)
assertGraphValid(graph) // Throws formatted LatticeError on first wiring error

console.log({
  checksum: computeGraphChecksum(graph),
  warnings: issues.filter((i) => i.severity === "warning").length,
})
```

## Related Reading

- [Modules & Dependency Injection](/docs/concepts/modules-and-di) — Architecture walk-through and examples.
- [Application Graph IR](/docs/concepts/application-graph) — Complete JSON schema definition.
- [API Reference: `latticejs-http`](/docs/packages/http) — HTTP transport & controller APIs built over core.
