# Quickstart

Build your first LatticeJS application, inspect its Application Graph without booting external services, emit OpenAPI and AsyncAPI contracts, and explore it visually with the built-in Devtools UI.

**Requirements:** Node.js `>= 20.11` (or Bun when using `latticejs-adapter-bun`) · TypeScript `>= 5.5` with standard Stage-3 decorators (`experimentalDecorators: false`).

---

## 1. Install

Install the umbrella `latticejs` package (which re-exports `core`, `http`, and `data`) alongside `latticejs-cli`:

```bash
pnpm add latticejs
pnpm add -D latticejs-cli
```

Or scaffold a complete project using the interactive CLI (`minimal`, `rest-api`, or `saas` template):

```bash
pnpm dlx latticejs-cli new my-app --template rest-api
cd my-app
pnpm install
```

Add `latticejs-events` when you need the event bus, transactional outbox, compensating workflows, or persistent job queues, and `latticejs-devtools` for programmatic graph analysis and static AST builds.

---

## 2. Define contracts, a service, and a module

```ts
// src/app.module.ts
import { Application, Injectable, Module } from "latticejs-core"
import { dto, string, uuid } from "latticejs-data"
import { type ContractContext, Contract, Controller, Get, HttpModule } from "latticejs-http"

const User = dto({ id: uuid(), name: string() }, { name: "User" })

@Injectable()
class UserService {
  findAll() {
    return [{ id: "00000000-0000-4000-8000-000000000001", name: "Ada" }]
  }
}

@Controller("/users")
class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}

  @Get("/")
  @Contract({ response: User })
  list(_ctx: ContractContext) {
    return this.users.findAll()[0]
  }
}

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      openapi: { path: "/openapi.json", info: { title: "My API", version: "0.1.0" } },
    }),
  ],
  providers: [UserService],
  controllers: [UserController],
})
export class AppModule {}
```

Boot the server in `src/main.ts`:

```ts
import { Application } from "latticejs-core"
import { AppModule } from "./app.module.js"

const app = await Application.create(AppModule)
await app.listen()
```

---

## 3. Configure the CLI

Create `lattice.config.ts` at the project root so the CLI can inspect your graph cleanly:

```ts
import { defineLatticeConfig } from "latticejs-cli"

export default defineLatticeConfig({
  entry: "src/main.ts",
  root: () => import("./src/app.module.js").then((m) => m.AppModule),
  watch: ["src"],
  outDir: "dist",
})
```

---

## 4. Inspect, validate, and run

Every CLI command reads the same Application Graph (`Application.inspect()`), without running provider constructors or connecting to databases:

```bash
lattice dev --ui                 # run dev server with live Devtools UI at /__lattice
lattice doctor                   # check module boundaries & advisory rules
lattice graph                    # print tree view (or --format=mermaid|dot|json|html)
lattice routes                   # list compiled routes & attached contracts
lattice openapi --out openapi.json    # emit OpenAPI 3.1 spec
lattice asyncapi --out asyncapi.json  # emit AsyncAPI 3.0 spec for events, queues & WS
lattice build --static           # zero-side-effect AST analysis + AOT dist/aot.manifest.json
lattice ui                       # launch standalone visual explorer on port 4100
```

---

## Next steps

- [Project Structure](./project-structure.md) — module layout, workspace structure, and dependency rules.
- [Reference Examples & ORMs](./examples.md) — explore full multi-tenant SaaS, transactional outbox + saga workflow, and Drizzle / Kysely / Prisma examples.
- [Official Adapters](../adapters/README.md) — swap in Redis, Postgres, Fastify, Express, Bun, NATS (+ JetStream), Kafka, or SQS without touching business logic.
- [Framework Guide](../guides/FRAMEWORK-GUIDE.md) — deep walkthrough of modules, five DI scopes, pipelines, tenancy, events, and workflows.
- [Architecture & Package Boundary](../reference/PACKAGES.md) — understand the strict dependency DAG across the six core packages.
