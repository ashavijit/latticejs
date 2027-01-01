/**
 * Landing page content.
 *
 * Copy and code live here as data so the section components stay pure layout — adding a
 * capability card or a code sample is an edit to this file only.
 */

export interface Capability {
  readonly icon: string
  readonly title: string
  readonly body: string
  readonly href: string
}

export const capabilities: readonly Capability[] = [
  {
    icon: "core",
    title: "The graph is the IR",
    body: "Modules, providers, routes, events, workflows and queues are nodes with stable ids. `Application.inspect()` returns the whole application as JSON without booting it.",
    href: "/docs/packages/core",
  },
  {
    icon: "http",
    title: "Radix routing, batteries in",
    body: "A compressed radix tree with bounded backtracking, eleven built-in middleware, contracts on every route, and WebSockets over the same port.",
    href: "/docs/packages/http",
  },
  {
    icon: "data",
    title: "Contracts that generate themselves",
    body: "One `dto()` yields the runtime validator, the inferred type, JSON Schema 2020-12 and the OpenAPI 3.1 document — assembled from live routes, never hand-written.",
    href: "/docs/packages/data",
  },
  {
    icon: "events",
    title: "Durable by construction",
    body: "At-least-once delivery with retry and dead-lettering, a transactional outbox, compensating workflows that resume after a crash, and persistent job queues.",
    href: "/docs/packages/events",
  },
  {
    icon: "cli",
    title: "Zero-dependency tooling",
    body: "Fifteen commands over the same graph — inspect routes, diff the shape of your app, emit OpenAPI and AsyncAPI, launch the Devtools UI, and build AOT manifests.",
    href: "/docs/packages/cli",
  },
  {
    icon: "devtools",
    title: "Architecture under review",
    body: "Advisory doctor rules and a structural graph diff answer the question a file diff cannot: what did this change do to the shape of the application?",
    href: "/docs/packages/devtools",
  },
]

/** Wordmarks for the trust strip — what ships, not who uses it. */
export const surfaces: readonly string[] = [
  "latticejs-core",
  "latticejs-http",
  "latticejs-data",
  "latticejs-events",
  "latticejs-cli",
  "latticejs-devtools",
  "adapter-redis",
  "adapter-postgres",
  "adapter-fastify",
  "adapter-express",
  "adapter-bun",
  "adapter-nats",
  "adapter-kafka",
  "adapter-sqs",
]

export interface CodeSample {
  readonly title: string
  readonly status: string
  readonly code: string
}

/** Rendered through the documentation MDX pipeline, so highlighting is defined once. */
export const codeSamples: readonly CodeSample[] = [
  {
    title: "app.module.ts",
    status: "declare",
    code: `import { Application, Module } from "latticejs-core"
import { Contract, Controller, Get, HttpModule } from "latticejs-http"
import { dto, string, uuid } from "latticejs-data"

const User = dto({ id: uuid(), name: string() }, { name: "User" })

@Controller("/users")
class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}

  @Get("/:id")
  @Contract({ response: User })
  find(ctx: ContractContext) {
    return this.users.find(ctx.request.params.id)
  }
}

@Module({
  name: "app",
  imports: [HttpModule.forRoot({ port: 3000 })],
  providers: [UserService],
  controllers: [UserController],
})
class AppModule {}

await (await Application.create(AppModule)).listen()`,
  },
  {
    title: "lattice graph",
    status: "inspect",
    code: `$ lattice graph

module:app
+- provider:app/UserService        singleton  public
+- controller:app/UserController   singleton  internal
|  +- route:GET /users/:id         -> User
+- module:http                     internal

7 nodes · 6 edges · 0 issues`,
  },
]

/** The graph panel rendered beside the hero — a real inspect result, abbreviated. */
export interface GraphRow {
  readonly indent: number
  readonly id: string
  readonly meta?: string
  readonly tone?: "orange" | "green"
}

export const graphRows: readonly GraphRow[] = [
  { indent: 0, id: "module:app", meta: "root" },
  { indent: 1, id: "provider:app/UserService", meta: "singleton", tone: "green" },
  { indent: 1, id: "provider:app/BillingService", meta: "tenant", tone: "orange" },
  { indent: 1, id: "route:GET /users/:id", meta: "User" },
  { indent: 1, id: "route:POST /users", meta: "CreateUser -> User" },
  { indent: 1, id: "event:UserCreated", meta: "2 consumers", tone: "green" },
  { indent: 1, id: "workflow:provision-tenant", meta: "3 steps", tone: "orange" },
  { indent: 1, id: "queue:send-email", meta: "4 workers", tone: "green" },
  { indent: 0, id: "module:http", meta: "internal" },
]

export interface Showcase {
  /** Key into the visual registry in `components/visuals`. */
  readonly visual: "graph" | "route" | "contract" | "saga" | "fanout" | "tenant"
  readonly title: string
  readonly body: string
  readonly href: string
}

/** The illustrated section: one animated diagram per mechanism, each one real. */
export const showcases: readonly Showcase[] = [
  {
    visual: "graph",
    title: "Dependency resolution",
    body: "Singletons are constructed in dependency order at bootstrap. Cycles and scope widening are bootstrap errors that name the offending pair.",
    href: "/docs/concepts/modules-and-di",
  },
  {
    visual: "route",
    title: "Radix path matching",
    body: "Matching costs the length of the path, not the number of routes. Static beats parameter beats wildcard, structurally.",
    href: "/docs/concepts/routing-and-pipeline",
  },
  {
    visual: "contract",
    title: "Contract validation",
    body: "Every issue in a payload is reported at once — a client fixing a form should not submit five times to find five problems.",
    href: "/docs/concepts/contracts-and-schemas",
  },
  {
    visual: "saga",
    title: "Saga compensation",
    body: "When a step fails past its retries, completed steps unwind in reverse — and a crash mid-unwind resumes with exactly the steps still owed.",
    href: "/docs/guides/events-outbox-and-sagas",
  },
  {
    visual: "fanout",
    title: "Cross-instance fan-out",
    body: "Bridges stamp their own origin, so an instance never re-processes its own emissions and remote events keep local retry semantics.",
    href: "/docs/adapters/messaging-adapters",
  },
  {
    visual: "tenant",
    title: "Tenant isolation",
    body: "Tenants resolve per request into their own DI scope, and per-tenant implementations are real graph nodes rather than hidden branching.",
    href: "/docs/concepts/tenancy-and-isolation",
  },
]
