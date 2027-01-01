# LatticeJS Documentation Index

LatticeJS (`v0.1.1`) is a modular TypeScript backend application runtime centered around a single immutable **Application Graph** (`ApplicationGraph`). Instead of scattering configuration and wiring across runtime reflection metadata, LatticeJS lowers modules, providers, contracts, routes, events, workflows, queues, and tenant variants into one graph IR that drives the DI container, HTTP router, OpenAPI/AsyncAPI generators, and CLI Devtools together.

Every page in this repository's documentation is derived directly from and verified against the TypeScript source code across `packages/*`, `adapters/*`, and `examples/*`.

## Section 1 — Getting Started

- [Introduction to LatticeJS](/docs/getting-started/introduction) — Framework philosophy, zero-dependency core architecture, and six-package boundaries.
- [Quickstart](/docs/getting-started/quickstart) — Installation, Node 20.11+ & Stage 3 decorator setup, CLI scaffolding (`lattice new`), first contracted API, and Vitest verification.
- [Project Structure](/docs/getting-started/project-structure) — Recommended folder architecture, `lattice.config.ts`, `dist/` build artifacts, and cross-module barrel rules.
- [Framework Comparison](/docs/getting-started/comparison) — Side-by-side comparison against NestJS, Fastify, Express, and Hono with honest architectural trade-offs.
- [Reference Examples](/docs/getting-started/examples) — Walkthrough of `rest-api`, `saas`, `event-driven`, and `orm-integrations` (Drizzle, Kysely, Prisma).

## Section 2 — Core Concepts

- [Modules & Dependency Injection](/docs/concepts/modules-and-di) — `@Module`, `defineModule`, `@Injectable`, `defineService`, `token`, 5 scopes, conditional & `tenantProvider` bindings.
- [Application Graph IR & Diagnostics](/docs/concepts/application-graph) — `ApplicationGraph` JSON schema, `buildGraph`, `validateGraph`, `diffGraphs`, `dependentsOf`, and `runDoctor`.
- [Application Lifecycle & Error Model](/docs/concepts/lifecycle-and-errors) — Exact execution sequence for all 13 lifecycle hooks, LIFO rollback on startup errors, `AppError`, and `LatticeError`.
- [Routing, Pipeline & Middleware](/docs/concepts/routing-and-pipeline) — Compressed `RadixTree`, decorators & functional `RouteBuilder`, `NamedStage` composition, and all 11 built-in pipeline stages.
- [Contracts, DTOs & Schemas](/docs/concepts/contracts-and-schemas) — `dto()`, primitive/combinator validators, `coerce`, JSON Schema 2020-12, `StandardSchemaV1` bridge (Zod/Valibot/ArkType), and `validate()`.
- [Configuration & Ambient Context](/docs/concepts/configuration-and-context) — Typed environment validation via `defineConfig` + `env.*` and `AsyncLocalStorage` context propagation (`currentContext`, `requireContext`).
- [Multi-Tenancy & Isolation](/docs/concepts/tenancy-and-isolation) — `TenancyModule`, 5 tenant resolvers, `TenantRegistry`, `TenantScopeManager` eviction, `TENANT_DATABASE`, and `TENANT_CACHE`.
- [Testing & Security Hardening](/docs/concepts/testing-and-hardening) — `createTestApp`, `createTestServer`, token `overrides`, body size ceilings, security headers, and slowloris protection.

## Section 3 — Guides & Feature Integrations

- [Database Integration & Transactions](/docs/guides/database-and-transactions) — `DatabaseModule`, `Repository`, nested savepoint transactions, isolation levels, and Drizzle/Kysely/Prisma recipes.
- [Caching & Rate Limiting](/docs/guides/caching-and-rate-limiting) — `CacheModule`, `CacheManager` stampede coalescing, stale-while-revalidate, tag invalidation, and rate limit buckets.
- [Domain Events, Outbox & Sagas](/docs/guides/events-outbox-and-sagas) — `EventsModule`, typed `event()`, `EventBus` DLQs, atomic transactional `Outbox`, and compensating `WorkflowEngine`.
- [Job Queues & WebSockets](/docs/guides/queues-and-websockets) — `QueuesModule` lease recovery & worker concurrency alongside native RFC 6455 WebSocket rooms & authorization.
- [OpenAPI 3.1 & AsyncAPI 3.0](/docs/guides/openapi-and-asyncapi) — Zero-drift spec synthesis straight from `ApplicationGraph` nodes and DTO components.
- [Static AST, AOT Boot & Production Operations](/docs/guides/aot-and-production-deployment) — `lattice build --static`, `bootAot()`, SHA-256 verification, health probes, and graceful shutdown.

## Section 4 — Package API Reference

- [`latticejs-core`](/docs/packages/core) — Core exports, classes, tokens, error codes, lifecycle interfaces, config builders, and AOT functions.
- [`latticejs-http`](/docs/packages/http) — HTTP module, decorators, functional builder, adapters, built-in middleware, errors, WebSockets, and testing server.
- [`latticejs-data`](/docs/packages/data) — DTO validator primitives/combinators, JSON Schema serialization, Standard Schema bridge, Cache, and Database APIs.
- [`latticejs-events`](/docs/packages/events) — Events, Outbox, Queues, Workflows, Retry policies, and AsyncAPI APIs.
- [`latticejs-cli`](/docs/packages/cli) — All 16 CLI commands, exit codes, configuration helpers, and schematic generators.
- [`latticejs-devtools`](/docs/packages/devtools) — Static TS analyzer (`analyzeProject`), `runDoctor` rules, `diffGraphs`, impact queries, and UI server.

## Section 5 — Official Adapters & Extensibility

- [HTTP Transport Adapters](/docs/adapters/http-adapters) — `BunHttpAdapter`, `FastifyHttpAdapter`, `ExpressHttpAdapter`, and implementing a custom `HttpAdapter`.
- [Data & Cache Adapters](/docs/adapters/data-adapters) — `PostgresDatabase`, `RedisClient`, zero-dep RESP3 protocol, `RedisCacheAdapter`, and `RedisRateLimitStore`.
- [Messaging Bridges & Plugins](/docs/adapters/messaging-adapters) — `NatsClient`/`JetStreamClient`, `KafkaEventBridge`, `SqsEventBridge`, `RedisEventBridge`, and `definePlugin`.

## Section 6 — Architecture & Migration

- [Architecture Canon](/docs/reference/architecture-canon) — Locked invariants: 6-package boundaries, Stage 3 decorators vs metadata reflection, dual API parity, and single Graph IR.
- [Benchmarks, Performance Budgets & Migration](/docs/reference/performance-and-migration) — B1–B9 latency budgets, benchmark methodology (`27.6ms` / `14%`), and migrating from NestJS/Express to `v0.1.0`.

---

## Documentation Engineering Standards Used Across This Corpus

Every document in this repository follows strict verification rules against the actual TypeScript implementation in `packages/*`, `adapters/*`, and `examples/*`:

- **Verified exports and signatures only:** Option fields, defaults, return shapes, and exception codes (`LatticeErrorCode`, `AppError`, `IssueCode`) match exported source interfaces (`PostgresDatabaseOptions.url`, `RetryOptions.delayMs`, `TimeoutOptions.ms`, `RateLimitOptions.key`, hyphenated `IsolationLevel`).
- **Complete runnable code samples:** Examples include explicit package imports (`latticejs-core`, `latticejs-http`, `latticejs-data`, `latticejs-events`, `latticejs-cli`, `latticejs-devtools`), full `@Module` or `defineModule` wiring, expected HTTP responses, and CLI verification commands.
- **No metadata polyfills assumed:** TypeScript snippets preserve ECMAScript Stage 3 decorator conventions (`experimentalDecorators: false`) paired with explicit `static deps` arrays or functional factory equivalents.
- **Architecture-first debugging:** Guides document exact failure outputs, rollback ordering, and CI gates (`lattice doctor --strict`, `lattice diff`, `lattice impact`, `lattice build --static`) rather than hiding runtime edge cases.

## Choosing Your Reading Path

| Developer Goal | Recommended Starting Sequence | Time Estimate |
| --- | --- | --- |
| Build your first contracted service | [Quickstart](/docs/getting-started/quickstart) -> [Project Structure](/docs/getting-started/project-structure) -> [`latticejs-http`](/docs/packages/http) | 15 min |
| Migrate an existing NestJS / Express API | [Comparison](/docs/getting-started/comparison) -> [Performance & Migration](/docs/reference/performance-and-migration) -> [HTTP Adapters](/docs/adapters/http-adapters) | 25 min |
| Design a multi-tenant B2B backend | [Modules & 5-Scope DI](/docs/concepts/modules-and-di) -> [Multi-Tenancy](/docs/concepts/tenancy-and-isolation) -> [Data Adapters](/docs/adapters/data-adapters) | 30 min |
| Build reliable event & workflow systems | [Events, Outbox & Sagas](/docs/guides/events-outbox-and-sagas) -> [Queues & WebSockets](/docs/guides/queues-and-websockets) -> [AsyncAPI 3.0](/docs/guides/openapi-and-asyncapi) | 35 min |
| Lock down CI with static AOT builds | [Application Graph IR](/docs/concepts/application-graph) -> [Static AST & AOT Boot](/docs/guides/aot-and-production-deployment) -> [`latticejs-cli`](/docs/packages/cli) | 20 min |

## Verification Checklist Before Production Deploy

1. Run `npx lattice doctor --strict` (or assert `runDoctor(graph).filter((f) => f.severity === "warning")` equals `[]` inside Vitest) to guarantee every route declares a `@Contract` schema.
2. Generate reproducible artifacts via `npx lattice build --static` in CI without exposing live Postgres or Redis secrets, then commit or archive `dist/graph.json` per release tag.
3. Boot containers via `bootAot(AppModule, manifest, { verifyChecksum: true })` so `verifyAotManifest()` fails fast with `LATTICE_AOT_STALE_ARTIFACT` if compiled assets ever drift from the built manifest.

