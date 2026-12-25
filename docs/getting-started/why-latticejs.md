# Why LatticeJS

LatticeJS exists because TypeScript backend engineers have long been forced into an unnecessary trade-off: either adopt heavyweight frameworks built on experimental decorators and mutable `reflect-metadata` globals, or stitch together twenty thin routing, validation, DI, and queueing libraries by hand without architectural guarantees.

---

## Core Design Principles

1. **The Application Graph is the single Intermediate Representation (IR).** Modules, providers, DI scopes, HTTP routes, DTO contracts, domain events, saga workflows, background queues, and tenant variants compile into one immutable JSON graph before a single request runs.
2. **Zero runtime dependencies in `latticejs-core`.** Every app, CLI command, test runner, and adapter loads `core`. Keeping `core` dependency-free delivers fast `27.6ms` cold boots and eliminates transitive dependency churn.
3. **Standard Stage-3 decorators & functional parity.** No `experimentalDecorators` or `emitDecoratorMetadata` hacks. Decorators and functional `defineModule()` / `defineWorkflow()` / `defineQueue()` builders lower to identical graph nodes ([ADR-0002](../adr/0002-standard-decorators-no-reflect-metadata.md), [ADR-0004](../adr/0004-dual-authoring-api.md)).
4. **Infrastructure lives in downward adapters.** HTTP servers (`bun`, `express`, `fastify`), databases (`postgres`), caches (`redis`), and brokers (`nats` + JetStream, `kafka`, `sqs`) live in `latticejs-adapter-*` packages that depend on canonical contracts — never the reverse.
5. **Static CI analysis with zero side effects.** `lattice doctor`, `lattice diff`, `lattice openapi`, `lattice asyncapi`, and `lattice build --static` operate on JSON or ASTs without connecting to production databases.

---

## Minimal Example

```ts
import { Application, Injectable, Module } from "latticejs-core"
import { dto, string, uuid } from "latticejs-data"
import { Contract, Controller, Get, HttpModule } from "latticejs-http"

const ProjectDto = dto({ id: uuid(), name: string() }, { name: "Project" })

@Injectable()
export class ProjectsService {
  getById(id: string) {
    return { id, name: "Lattice Core" }
  }
}

@Controller("/projects")
export class ProjectsController {
  static deps = [ProjectsService]
  constructor(private readonly projects: ProjectsService) {}

  @Get("/:id")
  @Contract({ response: ProjectDto })
  show(ctx: { request: { params: { id: string } } }) {
    return this.projects.getById(ctx.request.params.id)
  }
}

@Module({
  name: "app",
  imports: [HttpModule.forRoot({ port: 3000 })],
  providers: [ProjectsService],
  controllers: [ProjectsController],
})
export class AppModule {}

await (await Application.create(AppModule)).listen()
```

---

## Why — and When Not — to Adopt LatticeJS

- **Choose LatticeJS** when building modular TypeScript APIs, multi-tenant B2B SaaS platforms, event-driven backends needing transactional outbox + saga compensations + persistent job queues, or teams wanting static architectural validation in CI.
- **Avoid unnecessary indirection** for tiny one-file scripts or throwaway prototypes where zero module structure is needed. For detailed side-by-side matrices against NestJS, Fastify, Express, and Hono, see [Framework Comparison](./comparison.md).
