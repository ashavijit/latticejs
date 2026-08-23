# LatticeJS — Canonical Decisions

> **This file is the single source of truth.** Every other document in `docs/`, every ADR,
> every skill in `.claude/skills/`, and every line of code must agree with it. If a document
> contradicts this file, this file wins. Changing a decision here means writing an ADR first.

Last reviewed: 2026-08-22

---

## 1. What LatticeJS is

**LatticeJS — A modular TypeScript runtime for building scalable applications.**

Not "a better NestJS." The identity of the framework is four things, in this order:

1. **Application Graph** — the framework builds a complete, inspectable graph of the
   application (modules, providers, routes, events, edges) and *everything* — the runtime,
   the CLI, the docs generator, the devtools — consumes that one graph.
2. **Advanced DI** — five scopes, conditional providers, module visibility, cycle detection.
3. **Contract system (DTO)** — one schema declaration yields runtime validation, static
   types, OpenAPI, JSON Schema, serialization and error shapes.
4. **Runtime tooling** — `lattice doctor`, `lattice graph`, `lattice routes` as first-class
   product surface, not afterthoughts.

Events, workflows and observability are built on top of those four. They are not the pitch.

### Non-goals (v1)

- Not a full-stack framework (no view layer, no ORM of our own, no bundler).
- Not a microservice transport suite. Adapters, later, out of core.
- Not a Nest compatibility layer. We will not ship `@nestjs/*` shims.

---

## 2. Package boundary — exactly six public packages

```text
@latticejs/core        Application, Module, DI container, lifecycle, context, graph, config, errors
@latticejs/http        Router, controllers, pipeline, guards, interceptors, adapters, OpenAPI
@latticejs/data        DTO/contracts, database abstraction, cache, config schema helpers
@latticejs/events      EventBus, handlers, outbox, retry, DLQ, scheduler, queue, adapters
@latticejs/devtools    Graph analysis, doctor rules, route/module explorer, health, OTel wiring
@latticejs/cli         `lattice` binary: new, generate, dev, build, start, graph, routes, doctor
```

Plus one meta-package, `latticejs`, which re-exports the six. Nothing else is published from
this repo at 1.0.

**Everything else is an adapter or a plugin** and lives in `adapters/`, versioned
independently: `@latticejs/adapter-fastify`, `@latticejs/adapter-postgres`,
`@latticejs/adapter-redis`, `@latticejs/adapter-kafka`, and so on. A database integration is a
framework plugin, never a core dependency.

### Dependency rules (enforced in CI)

```text
core      → (nothing internal)
data      → core
http      → core, data
events    → core, data
devtools  → core            (reads graph only; must not import http/data/events)
cli       → core, devtools  (loads http/data/events dynamically if present)
adapters  → the one package they adapt
```

`core` never imports from any other `@latticejs/*` package. Violations fail the build.

### Subpath exports

`@latticejs/data` is one npm package with internally separate areas, exposed as subpaths:

```ts
import { dto } from "@latticejs/data/dto"
import { Database } from "@latticejs/data/database"
import { Cache } from "@latticejs/data/cache"
import { defineConfig } from "@latticejs/data/config"
```

Root imports also work. Subpaths exist for tree-shaking and clarity, not to fragment the API.

---

## 3. The Application Graph is the intermediate representation

Every authoring style lowers to the same graph. Decorators are sugar over `define*()`, which
is sugar over graph nodes. There is exactly one internal representation.

```text
Source (decorators | define*() | plugins)
      ↓ metadata collection
Application Graph  ← the IR
      ↓ validation (cycles, visibility, unused, missing)
Optimized Runtime  (DI, HTTP, events, workflows)
      ↓
Consumers: CLI · devtools · OpenAPI · Mermaid · docs
```

```ts
type ApplicationGraph = {
  modules: ModuleNode[]
  providers: ProviderNode[]
  routes: RouteNode[]
  events: EventNode[]
  dependencies: DependencyEdge[]
}
```

Rules:

- The graph is **built once at bootstrap** and frozen before the first request.
- The graph is **serializable to JSON** with no functions and no class references — nodes
  reference each other by stable string id. This is what makes `lattice build` and devtools
  possible.
- Node ids are stable across runs: `module:users`, `provider:users/UserService`,
  `route:GET /users/:id`, `event:UserCreated`.
- Any feature that cannot be represented in the graph is not a framework feature yet.

---

## 4. Authoring model — dual API, neither is second-class

Both styles must be supported for every capability, and both must produce identical graph
nodes. Tests assert graph equivalence between the two forms.

```ts
// Declarative (no decorators, no compiler flags)
export const UserService = defineService({
  name: "UserService",
  inject: [UserRepository],
  factory: (repo) => ({ getUser: (id: string) => repo.findById(id) }),
})

// Class-based
@Injectable({ deps: [UserRepository] })
class UserService {
  constructor(private readonly repo: UserRepository) {}
}

// Class-based, decorator-free dependency declaration
@Injectable()
class UserService {
  static deps = [UserRepository]
  constructor(private readonly repo: UserRepository) {}
}
```

### Decorator decision (important)

We target **TC39 standard decorators** (TypeScript 5.x, `experimentalDecorators: false`).
Standard decorators do **not** emit parameter type metadata, so **we do not use
`reflect-metadata` and we do not rely on `emitDecoratorMetadata`**.

**There are no parameter decorators in the TC39 proposal.** `@Inject(Token)` on a constructor
parameter is therefore impossible under this decision, and no such API exists. Constructor
dependencies are declared in exactly one of three places:

| Form | Where |
| ---- | ----- |
| `@Injectable({ deps: [Token, ...] })` | class decorator options — the documented default |
| `static deps = [Token, ...]` | plain class member — works with no decorators at all |
| `inject: [Token, ...]` | the `defineService()` declarative form |

`deps` is positional: entry *i* is passed as constructor argument *i*. A class may not use both
`@Injectable({ deps })` and `static deps`; doing so is a bootstrap error.

This costs a little ceremony and buys: no global metadata polyfill, no `experimentalDecorators`,
correct behaviour under `isolatedModules`, working ESM, immunity to future decorator churn, and
a fully static graph.

Method and property decorators (`@Get`, `@Post`, `@OnEvent`) are standard decorators and
communicate through `context.metadata`, which the class decorator harvests.

---

## 5. DI

Scopes, exactly five:

```text
Singleton   one per application            (default)
Module      one per module instance
Request     one per inbound request/message
Tenant      one per resolved tenant
Transient   new on every resolve
```

Resolution API is `container.resolve(Token)`, never `get()`. Provider forms:

```ts
{ provide: TOKEN, useValue }
{ provide: TOKEN, useClass }
{ provide: TOKEN, useFactory, inject: [] }
{ provide: TOKEN, useExisting }
{ provide: TOKEN, when: env("X"), cases: { a: A, b: B } }   // conditional
```

Rules:

- Tokens are `symbol`, `string`, or a class/`defineService` reference. Symbols are preferred
  for interfaces; a `token<T>("name")` helper carries the type.
- **Scope widening is an error**: a Singleton may not depend on a Request- or Tenant-scoped
  provider. Detected at graph validation, not at first request.
- **Module visibility is enforced.** A provider is private to its module unless listed in
  `exports`. Reaching an unexported provider is a bootstrap error, not a lint warning.
- Cycles are detected at graph build. The error names the full path and the two module
  boundaries it crosses.
- Async factories are supported; initialization order comes from a topological sort.

---

## 6. Application context

One `ctx` object threads through request handling, event handling and workflow steps. Same
shape everywhere; fields absent in a given surface are typed as such rather than `undefined`
at runtime.

```ts
ctx.request  ctx.response          // http only
ctx.user     ctx.tenant
ctx.logger   ctx.metrics  ctx.tracer
ctx.events   ctx.cache
ctx.transaction
ctx.container
ctx.requestId  ctx.traceId  ctx.spanId
```

Propagation uses `AsyncLocalStorage`. Handlers may also receive `ctx` explicitly; the
explicit form is the documented default because it is testable.

---

## 7. HTTP

- Pipeline, not a middleware pile:
  `context → auth → authz → validation → rate limit → transaction → handler → serialization → response`,
  with `onError` at every stage.
- Adapter abstraction over **Node `http` (built-in default)**, Fastify, Express, Bun. Users
  never import adapter types.
- Both `@Controller`/`@Get` and the functional `router.get(path, validate(...), handler(...))`
  form exist and lower to identical `RouteNode`s.
- Routing is a **radix tree owned by us**, so route metadata is available to the graph before
  the adapter is bound. The tree is compiled once at bootstrap into a per-method root with
  static segments, `:param` segments, and a trailing `*wildcard`. Matching is a single
  non-backtracking descent with no regex on the hot path and no per-request allocation beyond
  the params object. Static segments always beat params, params always beat wildcards, and any
  two routes that could match the same path are rejected at build time as a conflict.

### Batteries included

Cross-cutting HTTP concerns ship **inside `@latticejs/http`** as first-party pipeline stages.
Users do not install `cors`, `helmet`, `compression`, `body-parser` or a rate limiter — they
enable a stage. Each one is a pure function over the request pipeline, is off unless enabled
(except body parsing and request id), appears in the graph, and is covered by our tests.

| Stage | Purpose |
| ----- | ------- |
| `requestId()` | Correlation id + `traceId`/`spanId`, injected into logs. On by default. |
| `bodyParser()` | JSON, urlencoded, text, raw. Size limits, charset handling. On by default. |
| `cors()` | Full CORS: origin function/list/regex, credentials, preflight caching, exposed headers. |
| `securityHeaders()` | The helmet set: CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, COEP/COOP/CORP. |
| `compression()` | gzip, deflate, br, with a content-type allowlist and a minimum size threshold. |
| `rateLimit()` | Fixed-window and token-bucket, keyed by ip/user/tenant, pluggable store. |
| `cookies()` | Parsing and signed/secure cookie serialization. |
| `etag()` | Strong/weak ETags and conditional 304 handling. |
| `timeout()` | Per-route deadline threaded as an `AbortSignal`. |
| `requestLogger()` | Structured access logs with duration and status. |
| `staticFiles()` | Range requests, caching headers, safe path resolution. |

Anything that needs a network client or a native binding (Redis-backed rate-limit store,
multipart virus scanning) stays an adapter. The rule is: **no third-party runtime dependency
enters `@latticejs/http` for a concern this table covers.**

---

## 8. Contracts (DTO)

A DTO is a contract, not a validation class:

```ts
const CreateUserDTO = dto({ name: string().min(2), email: email(), age: number().optional() })
type CreateUser = Infer<typeof CreateUserDTO>

CreateUserDTO.parse(x) · safeParse(x) · serialize(x) · openapi() · jsonSchema()
```

- We ship our own minimal schema core (no runtime dependency on zod), but provide a
  `fromStandardSchema()` bridge so zod/valibot/arktype schemas can be used wherever a DTO is
  accepted. Interop over lock-in.
- Every DTO used in a route lands in the graph, which is what makes OpenAPI generation free.

---

## 9. Errors

```ts
class UserNotFound extends AppError {
  code = "USER_NOT_FOUND"
  status = 404
}
```

Wire format, always:

```json
{ "error": { "code": "USER_NOT_FOUND", "message": "User not found", "requestId": "req_123" } }
```

- `AppError` carries `code` (SCREAMING_SNAKE, stable, part of the public contract), `status`,
  `message`, optional `details`, and `cause`.
- Framework-internal failures use `LatticeError` with codes prefixed `LATTICE_`.
- Bootstrap errors must name the file, the module and the fix. "Cannot resolve dependency" is
  a bug in our error message, not a user error.

---

## 10. Events

- `event("UserCreated", { userId: string(), email: string() })` — event payloads are DTOs, so
  they validate and appear in the graph.
- In-memory bus is built in; Redis/Kafka/NATS/RabbitMQ/SQS are adapters.
- **Transactional outbox** is a headline feature: `events.publish(E, { transaction: tx })`
  writes to an outbox table inside the caller's DB transaction, and a relay publishes it.
- At-least-once delivery, explicit idempotency keys, retry with backoff, dead-letter queue.

---

## 11. Workflows (phase 3, designed for now)

```ts
workflow("UserSignup", { steps: [createUser, createSubscription, sendWelcomeEmail] })
step("payment").retry(3).timeout("10s").compensate(refundPayment)
```

Retry, timeout, compensation (saga), parallelism, idempotency, persistence. Workflow steps
appear in the graph and in traces.

---

## 12. Observability

Automatic, opt-out rather than opt-in: `app.enableObservability({ serviceName })` wires
OpenTelemetry traces for HTTP, DB, cache, events and workflow steps. `requestId`, `traceId`
and `spanId` are injected into every log line without the user passing them.

Health is built in: `GET /health`, `/health/live`, `/health/ready`, with
`health.register(name, checker)`.

---

## 13. CLI surface

```bash
lattice new <name>            lattice dev            lattice graph [--format=mermaid|json]
lattice generate <kind> <n>   lattice build          lattice routes
lattice doctor                lattice start          lattice modules
```

`lattice build` emits `dist/graph.json`, `routes.json`, `providers.json`, `schemas.json` plus
the compiled runtime, so production skips discovery and starts fast.

`lattice doctor` output is a product surface — it must be scannable, ordered by severity, and
every warning must say what to do about it.

---

## 14. Repository layout

```text
lattice/
├── packages/{core,http,data,events,devtools,cli,latticejs}/
├── adapters/{fastify,express,postgres,mongodb,redis,kafka,nats}/
├── examples/{rest-api,microservice,saas,event-driven}/
├── benchmarks/
├── docs/
├── .changeset/
├── pnpm-workspace.yaml
└── turbo.json
```

---

## 15. Toolchain — fixed

| Concern        | Choice                                                          |
| -------------- | --------------------------------------------------------------- |
| Runtime        | Node.js >= 20.11 (dev on 24.x); Bun and Deno as adapter targets  |
| Language       | TypeScript 5.6+, `strict: true`, `exactOptionalPropertyTypes`    |
| Modules        | ESM source, dual ESM+CJS output                                  |
| Monorepo       | pnpm workspaces + Turborepo                                     |
| Build          | tsup (esbuild) for JS, `tsc --emitDeclarationOnly` for types     |
| Test           | Vitest (unit + integration), `node:test` never                   |
| Lint / format  | Biome (one tool: linter, formatter, import sorting)              |
| Versioning     | Changesets, fixed versioning across the six packages             |
| Docs site      | Astro Starlight (phase 2)                                        |
| Benchmarks     | autocannon (HTTP), mitata (micro)                                |

Versioning: the six core packages release in lockstep on one version number. Adapters version
independently and declare a peer range on core.

**Biome replaces ESLint + Prettier + eslint-plugin-import.** One binary, one config, no plugin
resolution, and it runs the whole repo in ~25 ms — fast enough that `biome check` sits in the
pre-commit path rather than only in CI. The rules that matter beyond the recommended set:

| Rule | Level | Why |
| ---- | ----- | --- |
| `noUnusedVariables`, `noUnusedImports`, `noUnusedFunctionParameters`, `noUnusedPrivateClassMembers` | error | Dead code in a framework is a maintenance tax on every reader. The private-member rule already caught a shutdown path that tracked in-flight requests and never read the counter. |
| `noExplicitAny` | error (off in tests) | CANON §16 bans `any` in public signatures; the linter enforces it everywhere in `src`. |
| `noConsole` | error | All output goes through the structured logger, so it carries correlation ids. |
| `useThrowOnlyError`, `noDoubleEquals`, `noFallthroughSwitchClause`, `noAsyncPromiseExecutor` | error | Correctness traps that type-checking does not catch. |
| `useImportType` / `useExportType` | error | Required for `verbatimModuleSyntax` — a value import of a type breaks the ESM build. |
| `noDefaultExport` | error (off in config files) | One named primary export per file, per §18. |
| `noRestrictedImports` | error, per package | **This is how the §2 dependency rules are enforced.** `core` importing any `@latticejs/*` fails the lint; `devtools` may only reach for `core`. Each violation names the CANON clause. |
| `noDelete`, `noNonNullAssertion`, `noParameterAssign` | error | Hidden mutation and unchecked assertions. |
| `useNamingConvention` | off | Too coarse for a codebase that deliberately mixes `SCREAMING_SNAKE` codes, `PascalCase` decorators and `defineX()` factories. §18 covers it. |

Formatting is settled and not a matter of taste: no semicolons, double quotes, two-space
indent, 100-column width, trailing commas everywhere, imports sorted by Biome's assist action.

---

## 16. Quality bars (non-negotiable)

- Public API changes require a Changeset and a doc update in the same PR.
- `@latticejs/core` has **zero runtime dependencies**. Other packages justify each one in the
  PR description.
- Coverage: 90% lines on `core` and `data`, 80% elsewhere.
- Every bug fix ships with a regression test.
- Cold start for the MVP example: **< 100 ms**. HTTP overhead over the raw adapter: **< 15%**.
  Both are tracked in `benchmarks/` and asserted in CI.
- No `any` in public type signatures. `unknown` plus a narrowing helper instead.

---

## 17. Phasing

| Phase | Contents                                                                          |
| ----- | --------------------------------------------------------------------------------- |
| **1** | core, DI, modules, lifecycle, HTTP, router, DTO, config, errors, CLI               |
| **2** | events, cache, database abstraction, OpenAPI, testing kit, observability, health   |
| **3** | workflow, outbox, queues, WebSockets, microservice transport, tenant DI            |
| **4** | full Application Graph tooling, build-time optimization, devtools UI, IDE plugin   |

The graph exists in a minimal form from phase 1 (it is the IR); phase 4 is about the *tooling*
built on it.

### Phase 1 MVP acceptance

This program must run, and `lattice dev` must print the summary below:

```ts
@Injectable() class UserService { findAll() { return [{ id: 1, name: "Avijit" }] } }

@Controller("/users")
class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}
  @Get() findAll() { return this.users.findAll() }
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

The equivalent decorator-free program must produce a **structurally identical** graph: same
node ids, same dependency edges, same scopes, same visibility, same roles, same exports. The
`kind` and `implementation` fields legitimately differ — a class really is constructed
differently from a factory — and are excluded from the parity assertion. Serializing the *same*
program twice must be byte-identical; that is a separate, stronger guarantee and is what
`lattice build` artifacts depend on.

---

## 18. Naming and style rules

- Public factory functions are `defineX()` — `defineService`, `defineController`, `defineModule`.
- Decorators are `PascalCase`; the runtime helpers they wrap are `camelCase`.
- Types are `PascalCase`, graph nodes end in `Node`, edges end in `Edge`.
- Files are `kebab-case.ts`. One primary export per file. `index.ts` only re-exports.
- Internal-only exports live under `src/internal/` and are never in the package `exports` map.
- Error codes are `SCREAMING_SNAKE_CASE` and, once shipped, never change.
- Async functions that can fail in a user-facing way return typed results (`safeParse`
  style) *or* throw an `AppError`. Never both for the same operation.

---

## 19. Documentation conventions

- Every `docs/` file opens with a one-line purpose statement and a status line.
- Code samples must be valid TypeScript against the API described in this canon.
- Diagrams: ASCII in `docs/plan/`, Mermaid where the doc is rendered on the site.
- Plans use `- [ ]` task checkboxes so progress is trackable in-file.
- ADRs use the template in `docs/adr/README.md` and are immutable once `Accepted` — a
  reversal is a new ADR that supersedes the old one.
