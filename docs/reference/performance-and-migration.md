# Benchmarks, Performance Budgets & Migration

LatticeJS guards runtime performance with executable CI budgets (`benchmarks/`) comparing cold start and HTTP overhead against raw `node:http` on the exact same machine, eliminating hardware variance from regressions.

## Performance Budgets & Measured Baselines (`v0.1.0`)

Two automated harnesses live in `benchmarks/` and run directly via `pnpm bench`:

| Budget | Metric | Measured Result | CI Budget Target | Script / Scope |
| --- | --- | --- | --- | --- |
| **B1** | Cold start (`Application.create + listen`) | **`27.6 ms`** (median of 7 spawns) | `< 100 ms` | `benchmarks/cold-start.mjs` (local gate) |
| **B2** | HTTP overhead vs raw `node:http` (`2KB` catalog JSON) | **`14.0 %`** (`~41.2k req/s`) | `<= 15.0 %` | `benchmarks/http-overhead.mjs` (50 conn / 5s, CI asserted) |
| **B3** | Hostile fixed-cost floor (`26B` echo response) | ~31% ratio floor | Tracked baseline | Measures fixed context/routing floor |
| **B4** | Core external runtime dependencies | **`0`** deps | Strictly `0` | `packages/core/package.json` |
| **B5** | Automated verification suite | **`427 passing`** (`40` suites) | `0 failures` | `pnpm verify` |

### Why Raw `node:http` Is Our Baseline

Benchmarks reporting artificial "hello world" throughput numbers across different laptops cannot detect regressions in CI. `benchmarks/http-overhead.mjs` spawns both a bare `node:http` server (`benchmarks/servers/raw-http.mjs`) and a full LatticeJS server (`benchmarks/servers/lattice-app.mjs`) in the same CI job using `autocannon` (`50` concurrent connections over `5` seconds), failing the PR build whenever realistic `2KB` JSON payload overhead rises past `15%`.

How the `14%` ceiling is maintained:
- **Zero container lookups on requests:** Route handlers bind controller instances at boot via `container.resolveById` rather than walking DI tokens per HTTP request.
- **Compressed radix dispatch:** Static segments match without allocating regex groups or scanning route lists.
- **Lazy `LatticeContext` allocation:** `logger`, `traceId`, `spanId`, `state`, and `Request` DI scope maps only allocate if actually touched inside a request handler.

Run locally after building packages:

```bash
pnpm build
pnpm bench
```

## Migrating from NestJS or Express to LatticeJS `v0.1.0`

### 1. From NestJS -> LatticeJS

| NestJS Concept | LatticeJS Equivalent (`v0.1.0`) | Migration Note |
| --- | --- | --- |
| `@Module({ imports, providers, controllers, exports })` | `@Module({ name, imports, providers, controllers, exports })` | Add `name` string for readable Graph IDs & `lattice diff` output |
| Constructor auto-reflection (`emitDecoratorMetadata`) | `static deps = [...]` or `@Injectable({ deps: [...] })` | Disable `experimentalDecorators` in `tsconfig.json` |
| `@Inject(TOKEN)` | Pass `token<T>("Name")` directly in `static deps = [TOKEN]` | No parameter decorators needed; works seamlessly with Stage 3 TS |
| `class-validator` + `@ApiProperty()` | `dto({ ... }, { name: "..." })` + `@Contract(...)` | One schema drives runtime validation, TS types, and OpenAPI 3.1 |
| `Scope.REQUEST` cascade | `Scope.Tenant` + `Scope.Request` explicit annotation | `Application.create()` rejects captive scope widening at boot |
| `OnModuleInit` / `OnApplicationShutdown` | Identical names (`OnModuleInit`, `OnApplicationBootstrap`, `OnApplicationShutdown`, etc.) | Plus `OnHealthCheck` (`/health/ready`) and `Disposable` (`dispose`) |

#### Before (NestJS) vs After (LatticeJS)

```ts
// After in LatticeJS — zero reflect-metadata, explicit deps, unified DTO contract
@Controller("/orders")
export class OrdersController {
  static deps = [OrdersService]
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @Contract({ body: CreateOrderDto, response: OrderDto })
  create(ctx: ContractContext<{ body: typeof CreateOrderDto }>) {
    return this.orders.createOrder(ctx.request.body)
  }
}
```

### 2. From Express / Fastify -> Incremental Adoption

You do not need a flag-day rewrite. Wrap your existing Express `app` inside `ExpressHttpAdapter` (`latticejs-adapter-express`) or your Fastify server inside `FastifyHttpAdapter` (`latticejs-adapter-fastify`). Legacy routes continue serving untouched while new endpoints live in isolated Lattice modules with `@Contract` validation, `Outbox`, and `/openapi.json` support.

### 3. `v0.1.0` Package Compatibility & Breaking Changes Checklist

- **Unscoped package names (`v0.1.0`):** Install unscoped packages (`latticejs-core`, `latticejs-http`, `latticejs-data`, `latticejs-events`, `latticejs-cli`, `latticejs-devtools`, `latticejs-adapter-*`) instead of legacy internal `@latticejs/*` draft references.
- **Node minimum:** Requires Node.js `>= 20.11` (`crypto.randomUUID`, `AsyncLocalStorage`, native `fetch`, `WebSocket` tests).
- **AOT manifest strictness:** When booting via `bootAot()`, always re-run `npx lattice build --static` whenever modifying module topology so `dist/aot.manifest.json` SHA-256 checksum matches deployed code.

### 4. Step-by-Step Verification Checklist After Migrating

```bash
# 1. Confirm zero Stage 3 decorator / TypeScript strict errors
npx tsc --noEmit

# 2. Verify static AST analysis matches runtime topology cleanly
npx lattice build --static --no-metadata
npx lattice doctor --static dist/graph.json --strict

# 3. Inspect all compiled routes & emitted OpenAPI 3.1 / AsyncAPI 3.0 contracts
npx lattice routes
npx lattice openapi --out=dist/openapi.json
npx lattice asyncapi --out=dist/asyncapi.json

# 4. Run benchmarks locally against raw node:http (B2 gate <= 15%)
node benchmarks/cold-start.mjs
node benchmarks/http-overhead.mjs --assert
```

### Troubleshooting Performance Regressions During Migration

- **Unexpected per-request overhead spike?** Verify controllers handling high-volume endpoints do not allocate `Scope.Request` unnecessarily unless reading per-request providers like `TENANT`, and resolve injected dependencies via constructor `static deps` rather than calling `ctx.container.resolve()` inside hot loops.
- **High memory under `RateLimit` bursts?** Bound `MemoryRateLimitStore` cleanly via `maxEntries` or back distributed pods with `RedisRateLimitStore` from `latticejs-adapter-redis`.
- **Excessive gzip CPU usage on tiny payloads?** Keep `compression({ threshold: 1024 })` enabled so tiny sub-1KB JSON responses skip Brotli/Gzip buffer work completely.
- **Cold-start regressions above `100ms`?** Check that synchronous top-level imports in `app.module.ts` avoid eager database handshakes outside `onApplicationBootstrap()`, keeping `Application.create()` strictly declarative until `listen()` opens network sockets.

## Benchmarking Checklist for Adapter Authors

1. Wire your `HttpAdapter` cleanly against `benchmarks/servers/lattice-app.mjs` (`router` + 24-item JSON catalog serialization).
2. Run `autocannon -c 50 -d 5` across both bare framework/runtime baseline and Lattice adapter wrapper.
3. Verify `1 - adapterRps / rawBaselineRps` remains comfortably below `0.15` (`15%`) with zero `non2xx` or socket timeouts across `close()` shutdown drain.

## Related Reading

- [Static AST, AOT Boot & Deployment](/docs/guides/aot-and-production-deployment) — Production container boot with `bootAot()`.
- [HTTP Transport Adapters](/docs/adapters/http-adapters) — Incremental migration with Express/Fastify adapters.
- [Architecture Canon](/docs/reference/architecture-canon) — Complete design invariants across all packages.
