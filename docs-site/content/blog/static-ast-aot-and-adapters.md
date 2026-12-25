---
title: Static AST Analysis, AOT Manifests, and Swappable Adapters
description: Inside LatticeJS v0.1.0 — how analyzeProject(), bootAot(), and eight official infrastructure adapters keep core dependency-free at 27.6ms cold start, including trade-offs to weigh.
date: 2026-12-25
series: Architecture Deep Dives
part: 2
tags: aot, adapters, performance, tooling
---

# Static AST Analysis, AOT Manifests, and Swappable Adapters

A foundational invariant in LatticeJS is that infrastructure clients and CLI inspection tools must never pollute your domain runtime or require running external containers just to verify architecture.

## 1. Zero-side-effect AST analysis (`lattice build --static`)

While `Application.inspect()` executes metadata registration safely without constructing providers, locked-down CI environments often forbid importing application entrypoints at all during docs generation or schema checks. Passing `--static` to `lattice build` invokes `analyzeProject()` inside `latticejs-devtools`:

```ts
import { analyzeProject, buildArtifacts, runDoctor } from "latticejs-devtools"

const staticGraph = await analyzeProject({ root: process.cwd() })
const findings = runDoctor(staticGraph, {
  rules: ["uncontracted-route", "orphan-event", "variant-without-fallback"],
})

const artifacts = buildArtifacts(staticGraph)
// Emits dist/graph.json, dist/routes.json, dist/providers.json, dist/schemas.json, dist/aot.manifest.json
```

Because `analyzeProject()` walks the TypeScript AST directly, no `.env` file is required, no top-level script runs, and every extracted node preserves exact source coordinates for IDE and CI reporting.

## 2. Production startup via AOT manifest (`bootAot`)

Once `dist/aot.manifest.json` is written alongside a cryptographic checksum during your CI build step, starting production instances with `LATTICE_AOT_MANIFEST=dist/aot.manifest.json` lets `bootAot()` validate the manifest checksum and hydrate wiring immediately (`27.6ms` measured cold start on `examples/rest-api` against a `<100ms` CI budget):

```bash
lattice build --static --outDir dist
LATTICE_AOT_MANIFEST=dist/aot.manifest.json node dist/main.js
```

## 3. Eight adapters wired downward

`latticejs-core` maintains zero third-party runtime dependencies. Infrastructure integrations live cleanly under `adapters/` and implement narrow contracts downward:

- **HTTP Servers (`latticejs-http`):** Swap `NodeHttpAdapter` with `latticejs-adapter-bun` (`Bun.serve()`), `latticejs-adapter-express`, or `latticejs-adapter-fastify` without changing controllers, radix routes, or `@Contract()` DTO checks.
- **Data & Cache (`latticejs-data`):** Use `latticejs-adapter-postgres` (`pg` pooling, savepoints, `statement_timeout`) and `latticejs-adapter-redis` (zero-dep RESP pipelining, Lua rate limiter), or pass compiled queries from **Drizzle**, **Kysely**, or **Prisma** into atomic LatticeJS transactions.
- **Messaging & Queues (`latticejs-events`):** Connect `EventBus` and `Outbox` relays across `latticejs-adapter-nats` (including durable JetStream streams), `latticejs-adapter-kafka`, and `latticejs-adapter-sqs`.

## 4. Why this architecture works — and why NOT to use AOT/Adapters everywhere

**Why it works:**
- Swapping storage or transports without touching domain services keeps unit tests instant (`InMemoryRepository` in Vitest, verified live Postgres/Redis/NATS containers in CI).
- Static AST + `reconcileGraphs()` catches mismatches between compiled artifacts and live wiring before deployment.

**When NOT to adopt static AOT or adapter indirection:**
- **Heavy dynamic runtime module loading:** If an app constructs arbitrary dynamic modules at runtime from database plugins or eval strings, `analyzeProject()` cannot statically infer dynamic module topology — fall back to runtime `Application.inspect()` without `--static`.
- **Single-vendor serverless lambdas:** If a single AWS Lambda exclusively calls one SQS client directly and never runs multi-module DI, `latticejs-core`'s adapter abstraction offers less benefit than calling the raw SDK client directly.
