---
title: Static AST Analysis, AOT Manifests, and Swappable Adapters
description: Inside LatticeJS v0.1.0 — how analyzeProject(), bootAot(), and eight official infrastructure adapters keep core dependency-free at 27.6ms cold start.
date: 2026-12-25
series: Architecture Deep Dives
part: 2
tags: aot, adapters, performance, tooling
---

# Static AST Analysis, AOT Manifests, and Swappable Adapters

A core design rule in LatticeJS is that infrastructure drivers and CLI build tooling should never slow down your domain runtime or require live containers just to validate architecture.

## 1. Zero-side-effect AST analysis

While `Application.inspect()` validates metadata without instantiating singletons, CI pipelines sometimes restrict executing application entrypoints altogether. Passing `--static` to `lattice build` invokes `analyzeProject()` from `latticejs-devtools`:

- Parses TypeScript ASTs directly without importing runtime files or reading secrets.
- Reconstructs modules, providers, routes, events, workflows, and source locations cleanly.
- Emits deterministic, checksummed build artifacts (`dist/graph.json`, `dist/routes.json`, `dist/providers.json`, `dist/schemas.json`, `dist/aot.manifest.json`).

## 2. Booting via AOT manifest

When `LATTICE_AOT_MANIFEST=dist/aot.manifest.json` is set in production, `bootAot()` verifies manifest checksums and bypasses repeated discovery passes — keeping cold boots fast (`27.6ms` on `examples/rest-api` against a `<100ms` CI budget).

## 3. Eight adapters behind strict downward boundaries

`latticejs-core` maintains **zero third-party runtime dependencies**, while `adapters/*` implement narrow contracts downward:

- **HTTP (`latticejs-http`):** Swap `NodeHttpAdapter` with `latticejs-adapter-bun`, `latticejs-adapter-express`, or `latticejs-adapter-fastify` without altering controllers, DTO contracts, or tenancy resolution.
- **Storage (`latticejs-data`):** Use `latticejs-adapter-postgres` (`pg` savepoints + quoted repository) and `latticejs-adapter-redis` (zero-dep RESP + Lua rate limiter), or run compiled **Drizzle**, **Kysely**, and **Prisma** queries inside Lattice transactions.
- **Messaging (`latticejs-events`):** Bridge cross-instance events across `latticejs-adapter-nats` (including JetStream streams), `latticejs-adapter-kafka`, and `latticejs-adapter-sqs`.
