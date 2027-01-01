---
title: "Zero-Side-Effect Static AST Builds, AOT Boot & Multi-Adapter Transport Portability"
description: "How LatticeJS extracts ApplicationGraph JSON directly from TypeScript ASTs in CI, enforces SHA-256 checksums via bootAot(), and swaps HTTP, database, and broker adapters cleanly."
date: "2026-12-26"
tags: "static-analysis, aot, adapters, postgres, redis, nats, bun"
series: "Engineering"
part: 5
---

# Zero-Side-Effect Static AST Builds, AOT Boot & Multi-Adapter Transport Portability

Continuous integration pipelines should never require production database passwords, Redis clusters, or Stripe API keys just to verify routing tables, OpenAPI schemas, or dependency graphs. Yet in traditional Node backends, inspecting application metadata means `import()`-ing `AppModule` and hoping module initializers do not crash when `process.env.DATABASE_URL` is absent.

LatticeJS solves this cleanly by pairing **static AST graph extraction (`analyzeProject`)** with **checksum-verified AOT boot (`bootAot`)** and **decoupled infrastructure adapters**.

## 1. Zero-Side-Effect CI Analysis (`lattice build --static`)

`packages/devtools/src/analysis.ts` walks your TypeScript project AST directly using the compiler API (`typescript` AST nodes) without executing a single constructor, module factory, or `forRoot()` side effect:

```bash
# Runs cleanly offline in CI with zero env secrets or database connections:
npx lattice build --static --strict
```

What `buildArtifacts(graph)` generates inside `dist/`:
1. **`dist/graph.json`:** Sorted canonical `ApplicationGraph` JSON IR (`GRAPH_VERSION = 1`).
2. **`dist/routes.json`:** Every discovered HTTP & WebSocket endpoint plus DTO contract names.
3. **`dist/providers.json`:** All providers, scopes (`singleton`..`transient`), visibility, and constructor dependencies.
4. **`dist/schemas.json`:** DTO contracts referenced across controllers and events.
5. **`dist/aot.manifest.json`:** Topologically sorted startup order + canonical `sha256` checksum of the graph.

Because static AST analysis intentionally skips runtime execution, you can run `reconcileGraphs(staticGraph, runtimeGraph)` in integration tests to verify that any complex conditional or dynamic factory providers match what CI sees statically.

## 2. Preventing Artifact Drift at Production Startup (`bootAot`)

In containerized deployments, stale Docker layer caches or partial hotfixes occasionally leave build manifests out of sync with compiled JavaScript. Booting through `bootAot()` (`packages/core/src/runtime/aot.ts`) prevents silent drift:

```ts
import { readFileSync } from "node:fs"
import { type AotManifest, bootAot } from "latticejs-core"
import { AppModule } from "./app.module.js"

const manifest = JSON.parse(readFileSync("./dist/aot.manifest.json", "utf8")) as AotManifest

const app = await bootAot(AppModule, manifest, {
  name: "billing-api",
  verifyChecksum: true,
})

await app.listen(Number(process.env["PORT"] ?? 3000))
```

Inside `bootAot()`, `verifyAotManifest()` computes `computeGraphChecksum(app.graph)` over the canonical serialized graph and checks equality against `manifest.checksum`. Any mismatch immediately closes partially initialized resources and throws `LATTICE_AOT_STALE_ARTIFACT` with the expected vs actual hashes.

## 3. Infrastructure Portability Across 8 Official Adapters

Because controllers and domain services depend purely on abstract tokens and interfaces (`DATABASE`, `CACHE`, `EVENT_BUS`, `HttpAdapter`), swapping runtime infrastructure stays isolated to root `AppModule` wiring:

### HTTP Transports (`latticejs-adapter-{bun,fastify,express}`)

```ts
// Swap Node's default http server for native Bun.serve() or Fastify v5 in 1 line:
import { BunHttpAdapter } from "latticejs-adapter-bun"
import { FastifyHttpAdapter } from "latticejs-adapter-fastify"

HttpModule.forRoot({
  port: 3000,
  adapter: process.versions.bun ? new BunHttpAdapter() : new FastifyHttpAdapter(),
  openapi: { path: "/openapi.json" },
})
```

### Zero-Dependency Data & Messaging (`postgres`, `redis`, `nats`, `kafka`, `sqs`)

- **Postgres (`PostgresDatabase`):** Executes nested `db.transaction()` blocks using real PostgreSQL savepoints (`SAVEPOINT sp_n`) and translates constraint violations (`23505`) cleanly into `UniqueViolation`.
- **Redis (`RedisCacheAdapter`, `RedisRateLimitStore`, `RedisEventBridge`):** Implements RESP3 wire encoding directly over Node TCP/TLS sockets with zero third-party Redis dependencies, preserving `staleWhileRevalidateMs` and atomic tag invalidations.
- **NATS & JetStream (`NatsClient`, `JetStreamClient`, `NatsEventBridge`):** Native NATS TCP protocol + persistent consumer streams with zero external dependencies.
- **Kafka & SQS (`KafkaEventBridge`, `SqsEventBridge`):** Topic partitioning / consumer groups for KafkaJS, plus Standard/FIFO long-polling & visibility timeout management for AWS SQS / LocalStack, all using unique `origin` IDs to eliminate cross-pod echo loops.

## 4. Putting CI Diffs & Impact Blast Radius Into GitHub Actions

Once `dist/graph.json` builds deterministically via `lattice build --static --no-metadata` in pull requests, two terminal gates protect every merge cleanly:

```bash
# Step A: Compare target branch baseline graph against current PR AST graph
npx lattice diff main-dist/graph.json dist/graph.json

# Step B: Check downstream impact radius for any core domain token modified in PR
npx lattice impact provider:billing/FeePolicy
# Outputs every provider, controller, HTTP route, event, and queue transitively impacted
```

Unlike text regex linters or manual reviewer checklists, `lattice diff` understands module boundaries and contracts structurally: removing an exported token that another domain module consumes, loosening a route `@Contract()` response schema, or introducing a `Scope.Singleton -> Scope.Request` dependency immediately surfaces as an unmistakable structured delta before code ever hits staging.

### Upgrading Devtools UI Across Local & CI Artifacts

Need offline review artifacts attached directly to build outputs? Run `npx lattice graph --format=html --out=dist/explorer.html --static` in CI to upload a self-contained zero-dependency HTML topology viewer displaying every module, route, contract, event, saga step, queue worker, and `runDoctor` finding straight from `file://` or GitHub Actions artifacts.

### Inspecting Live State Over `/__lattice/api/*`

When launching `npx lattice ui --port=4100` locally during feature development, five lightweight endpoints power the SPA directly without third-party frontend toolchains:
- `GET /__lattice/api/graph` — Complete normalized `ApplicationGraph` JSON
- `GET /__lattice/api/doctor` — Live advisory findings (`runDoctor`)
- `GET /__lattice/api/dot` & `GET /__lattice/api/mermaid` — Plain-text diagram exports ready for architecture review embeds or CI artifacts
- `GET /__lattice/api/state` — Process RSS/heap stats, `dist/*` sizes, and parsed `aot.manifest.json` topological boot sequence

Note that `renderDevtoolsHtml()` produces the exact same visual UI completely offline via `npx lattice graph --format=html --out=dist/explorer.html`, so teams can inspect static PR graphs straight from GitHub Actions build artifacts without spinning up a server.

## Why Separate Static AST + Adapters vs Framework Monoliths?

- **Why do this?** CI stays fast and hermetic (`23ms` static build in `examples/event-driven` with zero containers booted), and production pods swap transports or brokers without rewriting tests (every adapter honors the same `MemoryDatabase` / `MemoryCacheAdapter` / `EventBus` semantics).
- **Why not rely exclusively on static AST?** Highly dynamic factories computing providers from runtime JSON config files cannot be inferred purely from AST syntax — which is why `lattice build` (runtime `inspectProject`) and `lattice build --static` (`analyzeProject`) coexist cleanly alongside `reconcileGraphs()`.

## Next Steps

- [Static AST, AOT Boot & Deployment Guide](/docs/guides/aot-and-production-deployment)
- [Official HTTP Adapters](/docs/adapters/http-adapters) & [Data Adapters](/docs/adapters/data-adapters)
- [Official Messaging Bridges & Plugins](/docs/adapters/messaging-adapters)
