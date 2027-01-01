# Project Structure

Organizing a LatticeJS codebase cleanly keeps module graphs flat, build times low, and architectural rules verifiable with `lattice doctor` and `lattice diff`.

## Application Repository Layout

Structure production applications around **vertical domain modules** rather than global layers (`controllers/`, `services/`, `repositories/`). Every feature folder owns its module declaration, controllers, services, contracts, events, and unit tests:

```text
orders-service/
├── lattice.config.ts              # CLI entrypoint & lazy AppModule loader
├── package.json                   # ESM ("type": "module"), package exports & scripts
├── tsconfig.json                  # Target ES2023, NodeNext, Stage 3 decorators
├── vitest.config.ts               # Unit + integration tests
├── src/
│   ├── main.ts                    # Entry: Application.create(AppModule) + listen() or bootAot()
│   ├── app.module.ts              # Root composition module importing infra + domains
│   ├── config.ts                  # Typed defineConfig({ env fields }) schema
│   ├── common/
│   │   ├── stages/                # Custom reusable pipeline NamedStage middleware
│   │   └── plugins/               # Optional custom Plugin definitions
│   └── modules/
│       ├── orders/
│       │   ├── orders.module.ts       # @Module({ providers, controllers, exports })
│       │   ├── orders.controller.ts   # HTTP transport handlers & @Contract decorators
│       │   ├── orders.service.ts      # Business logic + @Injectable + lifecycle hooks
│       │   ├── orders.dto.ts          # dto() schemas & inferred TypeScript types
│       │   └── orders.events.ts       # Typed event(), defineWorkflow(), defineQueue()
│       └── billing/
│           ├── billing.module.ts      # Explicit exports control cross-module visibility
│           ├── billing.controller.ts
│           └── billing.service.ts
└── tests/
    ├── orders.test.ts             # HTTP + Outbox + Workflow tests via createTestServer()
    └── architecture.test.ts       # Asserts runDoctor(graph) warnings stay empty
```

## Role of `lattice.config.ts`

Every CLI command (`lattice dev`, `lattice build`, `lattice graph`, `lattice doctor`, `lattice ui`) walks up from `process.cwd()` looking for `lattice.config.{ts,mts,js,mjs}` via `findConfig()`.

```ts
import { defineLatticeConfig } from "latticejs-cli"

export default defineLatticeConfig({
  entry: "src/main.ts",
  root: () => import("./src/app.module.js").then((m) => m.AppModule),
  outDir: "dist",
  watch: ["src"],
})
```

Notice `root` is a lazy loader function `() => Promise<ModuleRef>` rather than a direct static value so commands like `lattice build --static` can analyze `src/` ASTs or read metadata without prematurely executing module side effects when `--static` is supplied.

### Multi-File Build Artifacts (`dist/`)

Running `lattice build` (or `lattice build --static`) populates `outDir` with deterministic, disposable JSON files derived exclusively from `ApplicationGraph`:

| File | Produced By | Purpose |
| --- | --- | --- |
| `dist/graph.json` | `serializeGraph(graph)` | Canonical sorted `ApplicationGraph` JSON IR |
| `dist/routes.json` | `buildArtifacts(graph)` | Complete HTTP & WebSocket routing table + contract names |
| `dist/providers.json` | `buildArtifacts(graph)` | All provider nodes, scopes, visibility, and dependencies |
| `dist/schemas.json` | `buildArtifacts(graph)` | Named DTO/schema summary referenced across routes and events |
| `dist/aot.manifest.json` | `buildArtifacts(graph)` | Precomputed topological boot order + `sha256` graph checksum |
| `app.config.metadata.json` | `renderMetadata(...)` | Optional JSONC summary tracking module/provider deltas in git |

## Cross-Module Visibility & Barrel Conventions

LatticeJS enforces encapsulation strictly at module boundaries:

1. **Private by default:** Providers listed inside `@Module({ providers: [...] })` can only be injected inside that module unless explicitly listed in `exports: [...]`.
2. **Import explicitly:** Even exported providers are invisible to another module unless the consuming module lists the exporting module in `imports` (or the exporting module sets `global: true`).
3. **Export tokens, not classes, across boundaries:** Export `export const BILLING_PORT = token<BillingPort>("BillingPort")` inside `billing.module.ts` so `orders` never couples directly to internal billing storage classes.
4. **Keep domain logic adapter-free:** Services depend on `DATABASE` (`Repository`), `CACHE` (`CacheManager`), `EVENT_BUS` (`EventBus`), or `JOB_QUEUE` (`JobQueue`) rather than importing `pg`, `ioredis`, or `kafkajs` directly. Root `AppModule` binds adapters cleanly during composition.

```ts
// Correct modular boundary: OrdersModule imports BillingModule and depends only on exported tokens
@Module({
  name: "billing",
  providers: [StandardFeePolicy, BillingRepo, { provide: BILLING_PORT, useClass: BillingService }],
  exports: [BILLING_PORT],
})
export class BillingModule {}

@Module({
  name: "orders",
  imports: [BillingModule], // Only BILLING_PORT is visible inside orders; BillingRepo stays private
  providers: [OrdersService],
  controllers: [OrdersController],
})
export class OrdersModule {}
```

## Checking LatticeJS Monorepo Layout

If you contribute directly to LatticeJS itself, the monorepo mirrors the architectural layering rule:

- `packages/*`: `core`, `data`, `http`, `events`, `devtools`, `cli`, and umbrella `latticejs`.
- `adapters/*`: `bun`, `express`, `fastify`, `postgres`, `redis`, `nats`, `kafka`, `sqs`.
- `examples/*`: end-to-end Vitest-backed blueprints (`rest-api`, `saas`, `event-driven`, `orm-integrations`).
- `benchmarks/`: hardware-normalized cold-start (`cold-start.mjs`) and HTTP overhead (`http-overhead.mjs`) harnesses.

## Related Reading

- [Application Graph IR](/docs/concepts/application-graph) — How `buildGraph()` lowers your directory of modules into `ApplicationGraph`.
- [CLI Reference (`latticejs-cli`)](/docs/packages/cli) — Full command flags for `new`, `generate`, `build --static`, and `doctor`.
- [Reference Examples](/docs/getting-started/examples) — Inspect four working folder layouts directly in `examples/`.
