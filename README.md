<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/latticejs-logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/latticejs-logo-light.svg">
    <img alt="LatticeJS — Application Graph Runtime" src="docs/assets/latticejs-logo-light.svg" width="420">
  </picture>
</p>

<p align="center">
  <strong>A modular TypeScript runtime for building scalable applications.</strong>
</p>

<p align="center">
  Modules · type-safe contracts · five-scope DI · Application Graph · events · workflows · queues · WebSockets
</p>

<p align="center">
  <a href="https://github.com/ashavijit/latticejs/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ashavijit/latticejs/actions/workflows/ci.yml/badge.svg"></a>
  <a href="#license"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-ee6018.svg"></a>
  <img alt="Node >= 20.11" src="https://img.shields.io/badge/node-%3E%3D20.11-1d1a18.svg">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-3178c6.svg">
</p>

---

LatticeJS is not "a better NestJS." It is a TypeScript application runtime whose central idea is the
**Application Graph**: the framework builds a complete, serializable graph of your application —
modules, providers, routes, events, workflows, queues, and the edges between them — and *everything*
consumes that one graph. The runtime wires from it, the CLI inspects it, `lattice doctor` validates
it, `lattice diff` compares it, and OpenAPI documents are generated from it.

```ts
import { Application, Injectable, Module } from "@latticejs/core"
import { Controller, Get } from "@latticejs/http"

@Injectable()
class UserService {
  findAll() {
    return [{ id: 1, name: "Avijit" }]
  }
}

@Controller("/users")
class UserController {
  static deps = [UserService]

  constructor(private readonly users: UserService) {}

  @Get()
  findAll() {
    return this.users.findAll()
  }
}

@Module({ controllers: [UserController], providers: [UserService] })
class UserModule {}

@Module({ imports: [UserModule] })
class AppModule {}

const app = await Application.create(AppModule)
await app.listen(3000)
```

```text
LatticeJS

✓ Application initialized
✓ 2 modules   ✓ 1 provider   ✓ 1 controller   ✓ 1 route

HTTP server running on http://localhost:3000
```

The same application can be written without a single decorator using `defineService`,
`defineController`, and `defineModule`, producing a structurally identical graph.

---

## Status

**0.1.0-alpha — implemented and tested.** All six canonical packages, the `latticejs` meta-package,
and four official adapters (`redis`, `postgres`, `fastify`, `nats`) are implemented with CI
running against live service containers, automated Changesets changelogs, benchmarks, RFC 6455
WebSockets, durable workflows, persistent job queues, and a Next.js + MDX docs site under
`docs-site/`. See [`docs/plan/STATUS.md`](docs/plan/STATUS.md) for the live status page and
[`CHANGELOG.md`](CHANGELOG.md) for recent changes.

---

## What makes it different

| Feature | Why it matters |
| --- | --- |
| **Application Graph** | One JSON-serializable IR consumed by the runtime, CLI, devtools, and OpenAPI generator. Frozen after bootstrap. |
| **Five-scope DI** | Singleton, Module, Request, Tenant, and Transient scopes, conditional providers, enforced module visibility, and transitive scope-widening detection. |
| **Contracts, not validators** | One DTO declaration yields runtime validation, static types, JSON Schema 2020-12, OpenAPI 3.1, Standard Schema v1 interop, and error shapes. |
| **Dual authoring API** | TC39 standard decorators and `defineX()` factories are equal citizens. No `reflect-metadata`, no `experimentalDecorators`. |
| **Reliability built in** | Transactional outbox, retries with backoff, DLQ, compensating saga workflows, and job queues with visibility leases. |
| **Zero-dep core & HTTP** | `@latticejs/core` has zero runtime dependencies; `@latticejs/http` ships radix routing, 10 built-in middlewares, and RFC 6455 WebSockets with zero third-party deps. |

---

## Packages

| Package | Description |
| --- | --- |
| `@latticejs/core` | Application, modules, five-scope DI, lifecycle, context, tenancy, logger, config, errors, and Application Graph IR |
| `@latticejs/http` | Radix router, controllers, pipeline, built-in middleware, Node HTTP adapter, health probes, OpenAPI 3.1, and WebSockets |
| `@latticejs/data` | Schema/DTO core (`lazy`, `coerce`, Standard Schema v1), cache (stampede-safe, tags, SWR), database transactions, config layering & secrets |
| `@latticejs/events` | `EventBus`, retry/DLQ, transactional `Outbox`, compensating `WorkflowEngine`, and `JobQueue` |
| `@latticejs/devtools` | Graph analysis: `runDoctor`, `diffGraphs`, `dependentsOf`, `dependenciesOf`, and `moduleSurface` |
| `@latticejs/cli` | The `lattice` binary (`new`, `generate`, `dev`, `build`, `start`, `graph`, `routes`, `modules`, `openapi`, `doctor`, `diff`, `impact`) |
| `latticejs` | Meta-package re-exporting `core`, `http`, and `data` |

### Official Adapters

| Adapter | Description |
| --- | --- |
| `@latticejs/adapter-redis` | Zero-dep RESP client, cache backend, cost-aware Lua rate-limit store, and event fan-out bridge |
| `@latticejs/adapter-postgres` | `pg`-backed connection pool, savepoint transactions, `statement_timeout`, and quoted-identifier repository |
| `@latticejs/adapter-fastify` | Fastify v5 server adapter with WebSocket `onUpgrade` support |
| `@latticejs/adapter-nats` | Zero-dep NATS text-protocol client and event fan-out bridge |

Databases, brokers, and external HTTP servers are **adapters**, never core dependencies.

---

## CLI & Development

```bash
pnpm install              # install workspace dependencies (also enables .githooks)
pnpm dev                  # watch build across packages
pnpm check                # Biome lint, format, import order, and package boundaries
pnpm typecheck            # strict TypeScript check across all packages and adapters
pnpm build                # dual ESM/CJS builds + declarations
pnpm test                 # Vitest suite
pnpm verify:full          # check + typecheck + build + test with coverage
pnpm bench                # cold-start and HTTP overhead benchmarks
```

Inspect any LatticeJS app directly from its graph:

```bash
lattice doctor            # validate graph + run @latticejs/devtools advisory rules
lattice graph             # export Application Graph (json | mermaid | dot)
lattice routes            # list compiled routes and contracts
lattice openapi           # emit OpenAPI 3.1 document
lattice diff <baseline>   # structurally diff the graph against a saved baseline
lattice impact <nodeId>   # inspect upstream/downstream blast radius
```

---

## Documentation

Start at [`docs/plan/STATUS.md`](docs/plan/STATUS.md) for current implementation state or [`docs/plan/00-overview.md`](docs/plan/00-overview.md) for the index.

- [`docs/CANON.md`](docs/CANON.md) — locked architectural decisions (single source of truth).
- [`docs/packages/`](docs/packages/) — package-by-package documentation.
- [`docs/guides/`](docs/guides/) — code guide, API design, internals, testing, performance, release, and contributing.
- [`docs/adr/`](docs/adr/) — architecture decision records.
- [`CHANGELOG.md`](CHANGELOG.md) — auto-synced from `.changeset/*.md` on every push to `main`.

---

## Contributing

Read [`docs/guides/CONTRIBUTING.md`](docs/guides/CONTRIBUTING.md). A pre-commit hook runs
`biome check --staged` automatically; public API changes should include a changeset via
`pnpm changeset`.

## License

MIT
