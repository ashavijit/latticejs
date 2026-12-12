# LatticeJS

**A modular TypeScript runtime for building scalable applications.**

> Modules · type-safe contracts · advanced DI · Application Graph · events · workflows · observability

LatticeJS is not "a better NestJS." It is a TypeScript application runtime whose central idea is the
**Application Graph**: the framework builds a complete, serializable graph of your application —
modules, providers, routes, events and the edges between them — and *everything* consumes that one
graph. The runtime wires from it, the CLI inspects it, `lattice doctor` validates it, OpenAPI and
architecture diagrams are generated from it.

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

The same application can be written without a single decorator, and produces a byte-identical graph.

---

## Status

**0.1.0-alpha — implemented and tested.** All six canonical packages (`core`, `http`, `data`,
`events`, `devtools`, `cli`), the `latticejs` meta-package, and four adapters (`redis`, `postgres`,
`fastify`, `nats`) are implemented with CI, benchmarks, WebSockets, workflows, queues, and a
Next.js + MDX docs site under `docs-site/`. See [`docs/plan/STATUS.md`](docs/plan/STATUS.md) for
the live implementation status.

---

## What makes it different

| | |
| --- | --- |
| **Application Graph** | One serializable IR that the runtime, CLI, devtools and docs all read. `lattice graph`, `lattice routes`, `lattice doctor`. |
| **Advanced DI** | Five scopes (Singleton, Module, Request, Tenant, Transient), conditional providers, enforced module visibility, scope-widening caught at bootstrap. |
| **Contracts, not validators** | One DTO declaration yields runtime validation, static types, OpenAPI, JSON Schema, serialization and error shapes. |
| **Dual authoring API** | Decorators and `defineX()` are equal citizens. No `reflect-metadata`, no `experimentalDecorators`. |
| **Guarantees built in** | Transactional outbox, retries, DLQ, workflow compensation — in the framework, not in your service layer. |
| **Observability by default** | OpenTelemetry traces across HTTP, DB, cache, events and workflows; `requestId`/`traceId` in every log line for free. |

---

## Packages

```text
@latticejs/core        Application, modules, DI, lifecycle, context, graph, config, errors
@latticejs/http        Router, controllers, pipeline, guards, adapters, OpenAPI
@latticejs/data        Contracts (DTO), database, cache, config schema
@latticejs/events      EventBus, outbox, retry, DLQ, scheduler, queue
@latticejs/devtools    Graph analysis, doctor rules, explorers, health, OpenTelemetry
@latticejs/cli         The `lattice` binary
latticejs              Meta-package re-exporting all six
```

Databases, brokers and HTTP servers are **adapters**, never core dependencies.

---

## Documentation

Start at [`docs/plan/00-overview.md`](docs/plan/00-overview.md), which indexes everything.

- [`docs/CANON.md`](docs/CANON.md) — the locked decisions. Source of truth.
- [`docs/plan/`](docs/plan/) — architecture, roadmap, per-phase work packages, repo structure, risks.
- [`docs/packages/`](docs/packages/) — the specification of each of the six packages.
- [`docs/guides/`](docs/guides/) — code guide, API design, framework internals, testing, performance, release, contributing.
- [`docs/adr/`](docs/adr/) — architecture decision records.
- [`.claude/skills/`](.claude/skills/) — task-specific skills for Claude Code.

---

## Contributing

Read [`docs/guides/CONTRIBUTING.md`](docs/guides/CONTRIBUTING.md), then pick a work package from
[`docs/plan/03-phase-1-mvp.md`](docs/plan/03-phase-1-mvp.md).

## License

MIT
