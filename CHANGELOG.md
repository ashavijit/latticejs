# Changelog

All notable changes to LatticeJS are documented in this file.

Per-package changelogs are managed by [Changesets](https://github.com/changesets/changesets) on each release PR.
The **Unreleased** section below is automatically synced from `.changeset/*.md` on every push to `main`.

<!-- changesets:unreleased:start -->
## Unreleased

### Minor

- First release of `@latticejs/devtools` — architecture tooling over the Application Graph, depending on core only and operating purely on the serializable graph. `runDoctor` ships seven advisory rules (god-module, deep-import-chain, orphan-event, workerless-queue, uncontracted-route, variant-without-fallback, unused-export) with configurable thresholds; `diffGraphs` structurally diffs two graphs by stable node id for shape review in CI; `dependentsOf`/`dependenciesOf`/`moduleSurface` answer blast-radius questions. (`@latticejs/devtools`)
- First alpha: Application Graph runtime with five-scope DI, module visibility and multi-tenancy; radix-tree HTTP with contracts and built-in middleware; DTO/cache/database layer; the `lattice` CLI with generated `app.config.metadata.json`. (`@latticejs/core`, `@latticejs/http`, `@latticejs/data`, `@latticejs/cli`, `latticejs`)
- Close the A5 HTTP overhead budget: payload overhead is now ~14% over raw `node:http` (budget 15%; 61.6% at first measurement), with absolute throughput up 18%. (`@latticejs/core`, `@latticejs/http`)
- Phase 4 graph tooling, adapters, ORM recipes, and full reference examples: (`@latticejs/core`, `@latticejs/events`, `@latticejs/http`, `@latticejs/devtools`, `@latticejs/cli`, `@latticejs/adapter-nats`, `@latticejs/adapter-bun`, `@latticejs/adapter-express`, `@latticejs/adapter-kafka`, `@latticejs/adapter-sqs`)
- Background job queues and WebSockets. (`@latticejs/core`, `@latticejs/events`, `@latticejs/http`, `@latticejs/cli`)
- Durable, compensating workflows. `defineWorkflow()` declares ordered steps with optional per-step retry and `compensate` hooks; `WorkflowEngine` persists every transition through the same `Repository` contract the outbox uses, unwinds completed steps in reverse on failure (saga), and `resume()` picks interrupted runs back up after a crash — including mid-compensation. `WorkflowsModule.forRoot()` provides the engine, subscribes event triggers (run ids derived from event ids, so redelivery cannot double-start), and sweeps for interrupted runs at startup. (`@latticejs/core`, `@latticejs/events`, `@latticejs/cli`)

<!-- changesets:unreleased:end -->
