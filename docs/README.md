# LatticeJS Documentation

Complete open-source documentation for LatticeJS `v0.1.0`, organized by lifecycle stage and architectural boundary. Every page below renders directly from repository markdown into static assets at [`https://latticejs.avijits.in`](https://latticejs.avijits.in).

---

## Folder Map

- **[Getting Started](getting-started/quickstart.md)** — five-minute installation, `AppModule` setup, project & workspace structure, runnable reference applications (`rest-api`, `saas`, `event-driven`, `orm-integrations`), and framework comparisons.
- **[Core Packages](packages/core.md)** — detailed reference specs for `latticejs-core`, `latticejs-http`, `latticejs-data`, `latticejs-events`, `latticejs-cli` (15 commands), and `latticejs-devtools`.
- **[Official Adapters](adapters/README.md)** — clean infrastructure drivers for HTTP (`bun`, `express`, `fastify`), data & cache (`postgres`, `redis`), and messaging/queues (`nats` + JetStream, `kafka`, `sqs`).
- **[Core Concepts](concepts/modules-and-di.md)** — 12 focused technical guides covering 5-scope DI, Application Graph IR, multi-tenancy, compressed radix routing, DTO validation, OpenAPI 3.1 & AsyncAPI 3.0, RFC 6455 WebSockets, caching & savepoint transactions, transactional outbox & sagas, persistent job queues, static AST AOT builds, and testing/hardening.
- **[Engineering Guides](guides/FRAMEWORK-GUIDE.md)** — deep walkthrough, API design invariants, coding conventions, testing guide, performance budget (`B1`–`B9`), release workflow, and contribution policy.
- **[Reference](CANON.md)** — constitutional CANON, glossary, graph algorithms, and dependency DAG rules.
- **[Architecture Decision Records](adr/README.md)** — numbered ADRs `0001` through `0008`.
- **[Status & Roadmap](plan/STATUS.md)** — live implementation telemetry (`427` passing tests / `40` suites) and phased roadmaps.

---

## Fast CLI Cheatsheet

```bash
lattice dev --ui              # run dev server with live Devtools explorer
lattice doctor --strict       # run 7 advisory graph & module boundary checks
lattice openapi --out oa.json # emit OpenAPI 3.1 from live or static graph
lattice asyncapi --out aa.json# emit AsyncAPI 3.0 for events, queues, and WS
lattice build --static        # AST-only static analysis + dist/aot.manifest.json
```
