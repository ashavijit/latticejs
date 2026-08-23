# LatticeJS API Design Guide

How we decide what the public surface of LatticeJS looks like, and what a new export must prove before it ships.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 0. Scope

This document governs the *shape* of the public API: what users import, call, extend and see in their
editor tooltips. [CODEGUIDE.md](./CODEGUIDE.md) governs how the implementation behind it is written.
[CANON.md](../CANON.md) governs the decisions neither document may re-open — the six packages, the
five DI scopes, standard TC39 decorators with no parameter decorators, `container.resolve()`, the
Application Graph as the IR.

Per-package surfaces are specified in [core](../packages/core.md), [http](../packages/http.md),
[data](../packages/data.md), [events](../packages/events.md), [devtools](../packages/devtools.md) and
[cli](../packages/cli.md). The runtime picture is in [Architecture](../plan/01-architecture.md).

---

## 1. The five principles

1. **The graph is the API.** Every public authoring construct exists to produce graph nodes. If a
   proposed API cannot be represented as nodes and edges, it is not an API yet (CANON §3).
2. **Two ways in, one way through.** Decorators and `defineX()` are equal citizens and lower to
   byte-identical graph nodes (CANON §4).
3. **Inference before annotation.** A user writing correct code should never have to name a type. If
   they must annotate, the API is wrong, not the user.
4. **Extension points, not flags.** A boolean option is a design that ran out of ideas.
5. **No magic without an escape hatch.** Every automatic behaviour is inspectable, overridable and
   disableable.

Everything below is these five applied.

---

## 2. The dual-API principle

### 2.1 The rule

Every capability ships in both forms, in the same release. A decorator without its `defineX()`
counterpart is an incomplete feature and does not merge; the same is true in reverse.

```ts
// ✅ Class-based
@Controller("/users")
class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}

  @Get("/:id")
  getUser(input: { params: { id: string } }) {
    return this.users.getUser(input.params.id)
  }
}
```

```ts
// ✅ Declarative — same graph, no decorators, no compiler flags
export const UserController = defineController({
  path: "/users",
  routes: [
    defineRoute({
      method: "GET",
      path: "/:id",
      params: dto({ id: uuid() }),
      inject: [UserService],
      handler: (input, ctx, users) => users.getUser(input.params.id),
    }),
  ],
})
```

Both produce, exactly:

```json
{
  "id": "route:GET /users/:id",
  "method": "GET",
  "path": "/users/:id",
  "controller": "provider:users/UserController",
  "params": "schema:UserIdParams",
  "handler": "getUser"
}
```

### 2.2 Neither form is second-class

Concretely, that means:

| | Requirement |
| --- | --- |
| Docs | Every example in `docs/` and on the site shows both forms in a tabbed pair. Neither is labelled "advanced" or "alternative". |
| Tests | Every feature test runs against both forms via the parity harness (§2.3). |
| Errors | Error messages name the construct in the form the user actually wrote — `@Injectable({ deps })` for decorator users, `inject:` for declarative users. |
| Performance | Both lower at bootstrap. Neither pays a runtime cost the other avoids. |
| Types | Inference quality is identical. If `defineRoute` infers `params` and the decorator form does not, the feature is not done. |

### 2.3 The parity test pattern

**Graph equivalence is asserted mechanically, not reviewed by eye.** Every feature PR adds one case to
its package's parity suite. The harness builds both programs, serializes both graphs, and compares.

```ts
// packages/http/test/parity/route-parity.test.ts
import { describe, expect, it } from "vitest"
import { buildGraph, normalizeGraph } from "@latticejs/core/testing"

import * as decoratorForm from "./fixtures/users-decorator.js"
import * as declarativeForm from "./fixtures/users-declarative.js"

describe("route parity", () => {
  it("produces identical graph nodes for both authoring forms", async () => {
    const a = normalizeGraph(await buildGraph(decoratorForm.AppModule))
    const b = normalizeGraph(await buildGraph(declarativeForm.AppModule))

    expect(JSON.stringify(b, null, 2)).toBe(JSON.stringify(a, null, 2))
  })

  it("snapshots the shared graph so drift in either form is visible", async () => {
    const graph = normalizeGraph(await buildGraph(decoratorForm.AppModule))
    await expect(graph).toMatchFileSnapshot("./__snapshots__/users.graph.json")
  })
})
```

`normalizeGraph()` sorts every collection by node id and strips only genuinely non-deterministic fields
(absolute source paths become repo-relative; nothing else). It does **not** strip fields to make a test
pass — if a field differs between the two forms, that is the bug the test exists to catch.

The two fixtures must be behaviourally identical programs, not simplified stubs:

```ts
// ✅ test/parity/fixtures/users-decorator.ts and users-declarative.ts
//    same routes, same DTOs, same scopes, same exports — only the authoring syntax differs
```

```ts
// ❌ a declarative fixture that omits the DTO because "the decorator form is what we're testing"
```

CANON §17 raises this to an acceptance criterion for phase 1: the decorator MVP program and its
decorator-free equivalent must produce a byte-identical `graph.json`.

### 2.4 Designing a new capability so parity is cheap

Write the graph node first, the `defineX()` second, and the decorator last — as a thin harvester.

```text
1. RouteNode        the JSON shape, with stable ids
2. defineRoute()    a pure function: options → RouteNode
3. @Get()           collects options into context.metadata; @Controller calls defineRoute()
```

```ts
// ✅ the decorator delegates; there is exactly one place route nodes are built
export function Get(path = "/") {
  return function decorate(_method: Function, context: ClassMethodDecoratorContext): void {
    const routes = (context.metadata[ROUTES] ??= []) as RouteOptions[]
    routes.push({ method: "GET", path, handler: String(context.name) })
  }
}
```

```ts
// ❌ the decorator builds its own node — two code paths, and parity drifts within a release
export function Get(path = "/") {
  return function decorate(method: Function, context: ClassMethodDecoratorContext): void {
    graphBuilder.addRoute({ id: `route:GET ${path}`, method: "GET", handler: method })
  }
}
```

---

## 3. Design for inference first

The measure of this API is how much a user has to type that the compiler could have known. Target:
**zero type annotations in ordinary application code.**

### 3.1 Worked example — making `Infer<>` flow

The contract type carries its output as a phantom property, and optionality is carried in the type, not
inferred from the value.

```ts
// packages/data/src/dto/schema.ts

/** A validated shape. `TOutput` is phantom — it exists only at compile time. */
export interface Schema<TOutput = unknown, TOptional extends boolean = false> {
  readonly "~output": TOutput
  readonly "~optional": TOptional
  parse(input: unknown): TOutput
  safeParse(input: unknown): SafeResult<TOutput>
  optional(): Schema<TOutput, true>
}

type Shape = Record<string, Schema>

type OptionalKeys<TShape extends Shape> = {
  [K in keyof TShape]: TShape[K] extends Schema<unknown, true> ? K : never
}[keyof TShape]

type RequiredKeys<TShape extends Shape> = Exclude<keyof TShape, OptionalKeys<TShape>>

/** Flattens an intersection so tooltips show one object instead of `A & B`. */
type Simplify<T> = { [K in keyof T]: T[K] } & {}

export type InferShape<TShape extends Shape> = Simplify<
  { [K in RequiredKeys<TShape>]: TShape[K]["~output"] } &
  { [K in OptionalKeys<TShape>]?: TShape[K]["~output"] }
>

export type Infer<TDto> = TDto extends Dto<infer TShape> ? InferShape<TShape> : never
```

The payoff, with nothing annotated by the user:

```ts
// ✅
const CreateUserDTO = dto({ name: string().min(2), email: email(), age: number().optional() })

type CreateUser = Infer<typeof CreateUserDTO>
// Tooltip reads exactly: { name: string; email: string; age?: number }
```

Three design decisions made that possible, and each is a rule:

| Decision | Rule |
| -------- | ---- |
| Optionality lives in `Schema`'s second type parameter | Never infer optionality from runtime data. A type parameter survives `satisfies`, spreads and re-exports; a runtime flag does not. |
| Phantom output is a property, not a method return | `TDto["~output"]` is one lookup. `ReturnType<TDto["parse"]>` breaks the moment `parse` gains an overload. |
| `Simplify` on every public mapped type | Users read tooltips. `A & B & { c?: D }` is a bad tooltip and it is free to fix. |

```ts
// ❌ optionality as a runtime property — `age` comes out required
export interface Schema<TOutput = unknown> {
  readonly "~output": TOutput
  readonly isOptional: boolean
}
```

### 3.2 Worked example — route handler parameters with no annotations

The goal: the handler's `input` is fully typed from the DTOs beside it, and the return type is checked
against the response contract.

```ts
// packages/http/src/routing/define-route.ts

export interface RouteContract {
  readonly method: HttpMethod
  readonly path: string
  readonly params?: Dto
  readonly query?: Dto
  readonly body?: Dto
  readonly response?: Dto
}

type InferOr<TDto, TFallback> = TDto extends Dto ? Infer<TDto> : TFallback

export type HandlerInput<TContract extends RouteContract> = Simplify<{
  readonly params: InferOr<TContract["params"], Record<string, never>>
  readonly query: InferOr<TContract["query"], Record<string, never>>
  readonly body: InferOr<TContract["body"], undefined>
}>

export function defineRoute<const TContract extends RouteContract>(
  contract: TContract,
  handler: (
    input: HandlerInput<NoInfer<TContract>>,
    ctx: Context,
  ) => Promise<InferOr<TContract["response"], unknown>> | InferOr<TContract["response"], unknown>,
): RouteDefinition {
  /* ... */
}
```

```ts
// ✅ user code: no annotations, and the wrong field is a compile error
export const getUser = defineRoute(
  {
    method: "GET",
    path: "/users/:id",
    params: dto({ id: uuid() }),
    query: dto({ include: string().optional() }),
    response: UserDTO,
  },
  async (input, ctx) => {
    input.params.id      // string
    input.query.include  // string | undefined
    input.params.di      // Error: Property 'di' does not exist
    return ctx.container.resolve(UserService).getUser(input.params.id) // checked against UserDTO
  },
)
```

Two mechanics do the work, and both are rules:

**Rule: generics are inferred from data, never from callbacks.** The contract is a separate positional
argument so it is fully resolved before the handler is checked. Merging them into one object makes the
compiler infer `TContract` from the handler too, and `input` collapses to `unknown`.

```ts
// ❌ one object: TContract has two inference sites, the handler wins, params become unknown
export function defineRoute<const TContract extends RouteContract>(
  options: TContract & { handler: (input: HandlerInput<TContract>, ctx: Context) => unknown },
): RouteDefinition
```

**Rule: mark non-inference positions with `NoInfer<>`.** Even with the contract split out, the handler's
parameter type is an inference site. `NoInfer<TContract>` (TS 5.4+) makes it a *checking* site only, so
a mismatch is reported at the handler instead of silently widening the contract.

### 3.3 The inference checklist

Before shipping any generic API:

- [ ] Write the call in an application file with **no annotations**. Hover every binding. Anything
      `unknown`, `any` or `{}` is a bug.
- [ ] Check the tooltip text, not just the type. Ship `Simplify<>` if it reads as an intersection.
- [ ] Add `const` to type parameters fed by array or object literals so users never write `as const`.
- [ ] Add `NoInfer<>` to every parameter that must be checked rather than inferred.
- [ ] Introduce a deliberate error (wrong field, wrong return type) and read the message. If it points
      at the wrong line or spans 40 lines of conditional types, restructure until it does not.
- [ ] Add the `.test-d.ts` cases: the happy path with `toEqualTypeOf`, and the error path with
      `@ts-expect-error`.

```ts
// ✅ packages/http/test/types/define-route.test-d.ts
expectTypeOf(getUser).parameter(0).toBeObject()
expectTypeOf<HandlerInput<typeof contract>["params"]>().toEqualTypeOf<{ id: string }>()

// @ts-expect-error `include` is optional on query, so it cannot be assigned to string
const bad: string = handlerInput.query.include
```

---

## 4. The `defineX({ … })` convention

### 4.1 One options object

Every public factory takes a single options object. Options objects are extensible without a breaking
change, self-documenting at the call site, and order-independent.

```ts
// ✅
export const UserService = defineService({
  name: "UserService",
  scope: Scope.Singleton,
  inject: [UserRepository, LOGGER],
  factory: (repo, logger) => ({ getUser: (id: string) => repo.findById(id) }),
})
```

```ts
// ❌ positional soup: unreadable, and adding a parameter is breaking
export const UserService = defineService(
  "UserService",
  [UserRepository, LOGGER],
  (repo, logger) => ({ /* ... */ }),
  Scope.Singleton,
)
```

Options object rules:

- **Every optional option has a documented default** via `@defaultValue`, and the default is the
  behaviour 80% of users want.
- **No option is required unless it is genuinely unknowable.** `name` is required on `defineService`
  because it becomes the graph node id; `scope` is not, because Singleton is right almost always.
- **Options are `readonly` and never mutated.** The factory copies what it needs into the node.
- **Never accept an options object *and* a rest of positional overrides.** One source of truth.

### 4.2 When a positional argument is allowed

Exactly one positional argument is permitted, and only when **all four** hold:

1. It is **required**.
2. It is the **subject** of the call — the thing the function is fundamentally about.
3. Its type is **unambiguous at the call site** without a key (a path string, a token, a schema).
4. It is **stable**: it will never need to become optional or grow siblings.

Anything else goes in the options object, which follows the positional argument.

```ts
// ✅ all four hold
token<string>("DATABASE_URL")
container.resolve(UserService)
container.resolve(UserService, { signal })
dto({ name: string() })
event("UserCreated", { userId: string(), email: string() })
@Controller("/users")
@Get("/:id")
router.get("/users/:id", contract, handler)
```

```ts
// ❌ two positionals where the second is a mode flag
defineModule("users", true)

// ❌ a positional that will predictably become optional
defineService(UserRepository, { factory })

// ❌ ambiguous: which string is which?
defineRoute("GET", "/users/:id", "getUser")
```

`defineRoute(contract, handler)` takes two positionals as a deliberate exception, justified in §3.2: it
is required for inference to work. Any future two-positional API needs the same kind of written
justification in the PR.

### 4.3 Boolean options are a last resort

See §6. Where a boolean survives review, it is named for the **enabled** state, defaults to `false` or
to the safe behaviour, and is never negated.

```ts
// ✅
{ strict: true }        // @defaultValue false
{ freezeGraph: true }   // @defaultValue true
```

```ts
// ❌ double negative at the call site: `{ disableValidation: false }`
{ disableValidation: false }
```

---

## 5. Token design

### 5.1 Tokens carry types

A token is a typed injection key. The type travels with it so `container.resolve()` needs no type
argument and no cast.

```ts
// ✅ packages/core/src/di/token.ts (shipped)
export const DATABASE_URL = token<string>("DATABASE_URL")
export const Clock = token<{ now(): Date }>("Clock")

const url = container.resolve(DATABASE_URL) // string
const now = container.resolve(Clock).now()  // Date
```

```ts
// ❌ string token: `unknown` at every call site, or a cast at every call site
const url = container.resolve("DATABASE_URL") as string
```

### 5.2 Choosing a token form

| Situation | Token | Why |
| --------- | ----- | --- |
| Consumers depend on an **interface** | `token<T>("Name")` | Decouples from the implementation; a test double satisfies the type. |
| Consumers depend on a **concrete class** | The class itself | Zero ceremony, and the class name is already the graph id. |
| A **configuration value** | `token<T>("SCREAMING_SNAKE")` | Values have no class to name them. |
| A **`defineService()` result** | The returned token | `defineService` already returns a `Token<TValue>`. |
| Anything at all | never a bare string | Untyped, collision-prone, and invisible to rename refactors. |

```ts
// ✅ interface token — the concrete adapter is swappable without touching consumers
export interface UserRepository {
  findById(id: string): Promise<User | null>
}
export const UserRepository = token<UserRepository>("UserRepository")

// providers: [{ provide: UserRepository, useClass: PostgresUserRepository }]
```

```ts
// ❌ consumers now depend on Postgres, and every test needs a real database
export class PostgresUserRepository { /* ... */ }
// providers: [PostgresUserRepository]
```

### 5.3 Token hygiene

- **Declare the token in the module that owns the contract**, not in the module that implements it, and
  export it from that module's public entry.
- **The description is the graph id stem.** `token<string>("DATABASE_URL")` becomes
  `provider:config/DATABASE_URL`. Make it the name you want to read in `lattice graph`.
- **Never re-create a token per call.** `token()` produces a fresh identity every time; a token created
  inside a function body will never resolve.

  ```ts
  // ❌ new identity per call — UNRESOLVED_DEPENDENCY at runtime
  function register() {
    return { provide: token<string>("DATABASE_URL"), useValue: process.env.DATABASE_URL }
  }
  ```

  ```ts
  // ✅ module-level constant, one identity
  export const DATABASE_URL = token<string>("DATABASE_URL")
  ```

- **A token exported from a package is public API.** Changing its type parameter is a breaking change
  (§9). Removing it is a major.
- **Multi-provider tokens are explicit**, never a magic array convention:

  ```ts
  // ✅
  export const HEALTH_CHECKS = token<readonly HealthCheck[]>("HEALTH_CHECKS")
  { provide: HEALTH_CHECKS, useFactory: (...checks) => checks, inject: [PgCheck, RedisCheck] }
  ```

---

## 6. Extension points over configuration flags

A boolean option encodes *our* guess about what users want. An extension point lets them say it.
Whenever a flag is proposed, ask: "what is the user actually trying to substitute?" — then let them
substitute it.

```ts
// ❌ the flag design, six months in
app.listen(3000, {
  enableCors: true,
  corsOrigin: "*",
  corsCredentials: true,
  enableCompression: true,
  compressionThreshold: 1024,
  enableRequestLogging: true,
  requestLogFormat: "combined",
  skipHealthLogging: true,
})
```

```ts
// ✅ the extension-point design: composable, testable, and each piece is a graph node
app.use(cors({ origin: "*", credentials: true }))
app.use(compression({ threshold: 1024 }))
app.use(requestLogging({ skip: (ctx) => ctx.path.startsWith("/health") }))
await app.listen(3000)
```

The four extension points LatticeJS exposes, and what each is for:

| Point | Signature | Use for |
| ----- | --------- | ------- |
| Plugin | `app.use(plugin)` | Registering providers, routes, health checks, CLI commands and config together. |
| Pipeline stage | `pipeline({ before, execute, after, onError })` | Per-request behaviour with a defined position in the HTTP pipeline (CANON §7). |
| Provider override | `{ provide: TOKEN, useClass \| useFactory \| useValue }` | Substituting any framework-internal collaborator. |
| Adapter | `defineAdapter({ … })` | Swapping the HTTP server, event transport, database or cache implementation. |

A flag is acceptable in exactly two cases: it toggles a behaviour with **no meaningful parameters and
no plausible variants** (`freezeGraph: false` for a devtools scenario), or it is a **deprecation shim**
with a removal version already written in its JSDoc.

```ts
// ✅ a real behavioural switch, with a documented default and a stated reason to exist
/**
 * Freezes the Application Graph after bootstrap.
 *
 * @defaultValue true
 * @remarks Set to `false` only for devtools that rebuild the graph in-process. Production
 * applications must leave this on: the runtime assumes node identity is stable.
 */
freezeGraph?: boolean
```

```ts
// ❌ a flag standing in for a strategy the user should be able to supply
{ serializer: "fast" | "safe" }
// ✅
{ serializer: (value: unknown, node: RouteNode) => string }
```

---

## 7. No framework magic without an escape hatch

Automatic behaviour is why people choose a framework. Unescapable automatic behaviour is why they leave
one. Every automatic behaviour LatticeJS performs must satisfy three tests:

1. **Inspectable** — the user can see that it happened, and see it in the graph or in `lattice doctor`.
2. **Overridable** — the user can substitute their own implementation through a documented extension point.
3. **Disableable** — the user can turn it off and do the thing manually, without leaving the framework.

| Magic | Inspect | Override | Disable |
| ----- | ------- | -------- | ------- |
| DI resolution order | `lattice graph`, `graph.dependencies` | `useFactory` with explicit `inject` | Construct the object yourself and register with `useValue` |
| Route discovery | `lattice routes`, `graph.routes` | `defineRoute()` explicitly | Register with `router.get(...)` at runtime |
| Body validation | `graph.routes[].body` schema id | `body: customSchema` or `fromStandardSchema()` | Omit the `body` contract; read `ctx.request.raw` |
| Response serialization | `graph.routes[].response` | `serializer` option on the route | Return a `Response` and it is passed through untouched |
| `AsyncLocalStorage` context | `ctx.requestId` present on the explicit `ctx` | `withContext()` | Accept `ctx` as an explicit parameter — the documented default (CANON §6) |
| OpenTelemetry spans | Span names appear in `lattice doctor` | `tracer` provider override | Do not call `app.enableObservability()` |
| Adapter selection | `lattice doctor` prints the bound adapter | `app.use(fastify())` | `ctx.request.raw` gives the adapter's native object |
| Log correlation fields | Present on every line | Custom `logger` provider | Not disableable — three fields, no cost, no surprise |

```ts
// ✅ the escape hatch exists and is documented next to the automatic behaviour
/**
 * The adapter's native request object.
 *
 * @remarks Reaching for `raw` means the framework is missing something — please open an
 * issue. It is nonetheless always available and never removed.
 */
readonly raw: unknown
```

```ts
// ❌ magic with no way out: a private WeakMap keyed by class identity that the user can
//    neither read nor replace, and which silently changes behaviour based on class name
```

When an escape hatch is used, the framework must not fight it. If a user returns a `Response`,
serialization steps aside — it does not "helpfully" re-serialize.

---

## 8. Naming taxonomy across the six packages

Each package owns a vocabulary. A word means one thing framework-wide, and a package does not coin a
synonym for a concept another package already named.

| Package | Owns | Exports look like | Never says |
| ------- | ---- | ----------------- | ---------- |
| `@latticejs/core` | Application, Module, DI, lifecycle, context, graph, config, errors | `Application`, `defineModule`, `Injectable`, `Scope`, `token`, `AppError`, `ModuleNode`, `DependencyEdge` | `Controller`, `Route`, `Schema`, `Event` — those belong to other packages |
| `@latticejs/http` | Routing, controllers, pipeline, guards, interceptors, adapters, OpenAPI | `Controller`, `Get`, `defineRoute`, `pipeline`, `RouteNode`, `HttpAdapter` | `Middleware` (we say *stage*), `Filter` (we say `onError`) |
| `@latticejs/data` | Contracts, database, cache, config schema | `dto`, `Infer`, `string`, `email`, `defineConfig`, `Database`, `Cache` | `Validator`, `Entity`, `Model` — a DTO is a contract, not a class |
| `@latticejs/events` | Bus, handlers, outbox, retry, DLQ, scheduler, queue | `event`, `OnEvent`, `EventBus`, `defineHandler`, `EventNode`, `outbox` | `Emitter` (we say *bus*), `Subscriber` (we say *handler*) |
| `@latticejs/devtools` | Graph analysis, doctor rules, explorers, health, OTel wiring | `analyzeGraph`, `defineDoctorRule`, `explainCycle`, `health` | Anything that implies runtime participation — devtools reads, never wires |
| `@latticejs/cli` | The `lattice` binary and its commands | `defineCommand`, `runCli` | Framework concepts; the CLI renders the graph, it does not define it |

Cross-cutting rules (also in [CODEGUIDE §6](./CODEGUIDE.md#6-naming)):

- Public factories are `defineX()`. Not `createX`, not `makeX`, not `xFactory`.
- Decorators are `PascalCase`; the runtime helper behind one is `camelCase` with the same stem.
- Graph types end in `Node`; graph relationships end in `Edge`. Nothing else uses those suffixes.
- Error codes are `SCREAMING_SNAKE_CASE`, framework-owned ones prefixed `LATTICE_`, and permanent.
- Lifecycle hooks read `on<Subject><Phase>`: `onModuleInit`, `onModuleReady`, `onModuleDestroy`,
  `onApplicationBootstrap`, `onApplicationReady`, `onApplicationShutdown`.
- One concept, one word, framework-wide: **resolve** (never *get*), **stage** (never *middleware*),
  **contract**/**DTO** (never *validator*), **handler** (never *listener* or *subscriber*),
  **adapter** (never *driver* or *provider*, which means something specific in DI).

```ts
// ✅
import { defineModule, token } from "@latticejs/core"
import { defineRoute } from "@latticejs/http"
import { dto, string } from "@latticejs/data/dto"
```

```ts
// ❌ synonyms and misplaced ownership
import { createModule, makeToken } from "@latticejs/core"
import { RouteValidatorMiddleware } from "@latticejs/http"
```

---

## 9. What makes an API change breaking

The six core packages release in lockstep on one version (CANON §15). Use this table; do not
re-litigate per PR. **"Breaking" means a user's code stops compiling, stops running, or starts
behaving differently without them changing anything.**

### 9.1 Runtime surface

| Change | Impact | Note |
| ------ | ------ | ---- |
| Add a new export | minor | |
| Remove or rename an export | **major** | Deprecate first ([CODEGUIDE §14](./CODEGUIDE.md#14-deprecation-policy)). |
| Add an optional option to an options object | minor | Default must preserve existing behaviour. |
| Add a required option | **major** | |
| Make a required option optional | minor | |
| Change an option's default value | **major** | Behaviour changes with no code change — the worst kind. |
| Add a positional parameter with a default | minor | Only if it does not disturb inference (§9.3). |
| Add an overload | minor | Unless it makes an existing call ambiguous. |
| Throw where the function previously returned | **major** | |
| Return a `SafeResult` where it previously threw | **major** | |
| Add a new `AppError` subclass | minor | |
| Add a new error **code** to an existing error class | minor | Codes are additive; existing codes never change. |
| Change or reuse a shipped error code | **forbidden** | CANON §18. Add a new code. |
| Improve an error **message** | patch | Messages are not contract; codes are. |
| Add a field to a log line | minor | |
| Add a key to the log redaction list | patch | |
| Change a graph node **id format** | **major** | `graph.json` is consumed by devtools, `lattice build` output and user tooling. |
| Add a field to a graph node | minor | Consumers must tolerate unknown fields. |
| Remove or retype a graph node field | **major** | |
| Change bootstrap validation from warning to error | **major** | Applications that booted stop booting. |
| Add a new `lattice doctor` warning | minor | Warnings do not fail builds. |
| Raise the minimum Node version | **major** | |
| Add a runtime dependency to a package | minor | To `core`, forbidden (CANON §16). |

### 9.2 Type-level surface

Type-only changes are real breaking changes: a build that fails is a build that fails.

| Change | Impact | Note |
| ------ | ------ | ---- |
| Add an optional property to an interface **we construct** (e.g. `RouteNode`) | minor | Users read it; they do not build it. |
| Add **any** property to an interface **users implement** (e.g. `HttpAdapter`, `HealthCheck`) | **major** | Every implementor breaks. Ship a `defineX()` factory so we can add fields with defaults instead. |
| Widen a parameter type (`string` → `string \| number`) | minor | |
| Narrow a parameter type | **major** | |
| Widen a return type | **major** | Callers relying on the narrower type break. |
| Narrow a return type | minor | |
| Add a member to a union that appears in a **return** position | **major** | Breaks exhaustive `switch`. |
| Add a member to a union that appears only in a **parameter** position | minor | |
| Add a type parameter **with a default** | minor | Unless it changes inference for existing calls. |
| Add a type parameter without a default | **major** | |
| Rename a type parameter | patch | Not observable. |
| Make a property `readonly` | **major** | |
| Make a `readonly` property mutable | minor | |
| Add `const` to a type parameter | **major** in practice | Literal inference changes downstream types. Treat as major. |
| Add `NoInfer<>` to a parameter | **major** in practice | Previously-inferring call sites may now error. |
| Change a token's type parameter (`token<string>` → `token<URL>`) | **major** | |
| Change `Infer<T>` output for an existing schema | **major** | |
| Improve a tooltip via `Simplify<>` without changing assignability | patch | Verify with `expectTypeOf().toEqualTypeOf()`. |

### 9.3 The inference-change rule

If a change alters what the compiler infers at an existing call site — even when both the old and new
types are "correct" — treat it as **major**, because user code that compiled may not any more. Verify
before claiming otherwise by adding the previously-valid call to `.test-d.ts` and running the suite
against the change.

### 9.4 Procedure

Every public API change carries a Changeset with the correct bump, a doc update in the same PR
(CANON §16), and — for majors — an entry in the migration guide plus a codemod where the change is
mechanical.

```markdown
<!-- ✅ .changeset/tidy-pandas-shout.md -->
---
"@latticejs/http": major
---

`defineRoute` now takes the contract and handler as two positional arguments so handler input
types infer without annotations. Migration: move `handler` out of the options object.

Codemod: `npx @latticejs/codemod define-route-positional`
```

---

## 10. Error message quality standards

An error message is API. It ships with the same care as a function signature, and — like a signature —
a bad one is a defect, not a style preference (CANON §9).

### 10.1 The required shape

```text
<what failed, naming the concrete symbols>
  at <file>:<line>
  in module "<module>"

<why it matters, one sentence — the consequence the user cannot see>

Fix: <one imperative sentence, or 2-3 numbered options>
See: https://latticejs.dev/errors/<CODE>
```

The `code` is machine-readable and stable; the prose is free to improve in any patch release.

### 10.2 Before and after

**Unresolved dependency**

```text
❌ Before
Error: Cannot resolve dependency
    at Container.resolve (container.js:88:11)
```

```text
✓ After
LATTICE_UNRESOLVED_DEPENDENCY

Cannot resolve dependency 1 of "UserService": token "UserRepository".
  at src/users/user-service.ts:12
  in module "users"

"UserRepository" is not provided by module "users", and none of its imports
(DatabaseModule, AuthModule) export it. Nothing will be passed as the constructor's
second argument, so UserService would be constructed broken.

Fix, one of:
  1. Add UserRepository to `providers` in src/users/user-module.ts.
  2. Add UserRepository to `exports` in src/database/database-module.ts (it is
     declared there but private — CANON module visibility).
  3. Remove UserRepository from `deps` if UserService no longer needs it.

See: https://latticejs.dev/errors/LATTICE_UNRESOLVED_DEPENDENCY
```

**Circular dependency**

```text
❌ Before
Error: Circular dependency detected in UserService
```

```text
✓ After
LATTICE_CIRCULAR_DEPENDENCY

Circular dependency across a module boundary:

  provider:users/UserService        src/users/user-service.ts:9
    → provider:billing/BillingService   src/billing/billing-service.ts:14
      → provider:users/UserService      (cycle closes here)

The cycle crosses the users ↔ billing module boundary, so neither module can
finish initializing and the application cannot start.

Fix, one of:
  1. Extract the shared behaviour into a third module both import.
  2. Replace one direction with an event: publish UserCreated instead of calling
     BillingService directly.
  3. Inject lazily: `container.resolve(BillingService)` inside the method rather
     than in the constructor.

See: https://latticejs.dev/errors/LATTICE_CIRCULAR_DEPENDENCY
```

**Validation failure**

```text
❌ Before
ValidationError: Invalid input
```

```text
✓ After — logs
LATTICE_VALIDATION_FAILED

Request body failed CreateUserDTO on route:POST /users.
  body.email     expected a valid email address, received "avijit@"
  body.age       expected number, received string "31"
  body.name      required, but missing
```

```json
// ✓ After — wire format (CANON §9), no internals leaked
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request body is invalid.",
    "requestId": "req_01J8Z9",
    "details": {
      "issues": [
        { "path": "email", "message": "Expected a valid email address." },
        { "path": "age", "message": "Expected number, received string." },
        { "path": "name", "message": "Required." }
      ]
    }
  }
}
```

### 10.3 Rules

- **Name the symbols.** "UserService", "UserRepository", `route:POST /users` — never "the provider".
- **Give a location.** File and line for authoring errors; node id for graph errors. Bootstrap runs
  with source positions available; use them.
- **State the consequence.** The user knows something failed; they do not know what it would have broken.
- **Every message ends in a fix.** If we cannot suggest one, we do not understand the error well enough
  to throw it yet.
- **Show values, truncated.** `received "avijit@"` beats "invalid format". Cap at 80 characters and
  never echo a field on the redaction list ([CODEGUIDE §11](./CODEGUIDE.md#11-logging)).
- **Never leak internals to the wire.** Stack traces, file paths, SQL and adapter names stay in logs.
  The client gets `code`, `message`, `requestId` and safe `details`.
- **One error, one problem.** Batch related issues into `details.issues` rather than throwing a
  paragraph — but validation reports *all* failures at once, never just the first.
- **Every code has a docs page** at `latticejs.dev/errors/<CODE>`. `ci` fails if a code in
  `error-codes.ts` has no corresponding page.

---

## 11. API review rubric

A new or changed public export does not ship until every answer is yes. Paste this into the PR and
answer inline — "obviously yes" is an acceptable answer; a blank is not.

**Necessity**

1. Does this belong in one of the six packages, in *this* one, per the dependency rules in CANON §2?
   (If it needs a seventh package, stop and write an ADR — see [`docs/adr/`](../adr/README.md).)
2. Can a user already do this by composing existing exports? If yes, why is the composition not enough?
3. Is it a framework concern, or an application concern we are absorbing because it was easy?

**Graph**

4. What graph nodes and edges does it produce, and what are their stable ids?
5. Does it survive `JSON.stringify` with no functions and no class references (CANON §3)?
6. What does `lattice graph`, `lattice routes` and `lattice doctor` show for it?

**Parity**

7. Does the capability exist in both authoring forms, and is the parity test in this PR (§2.3)?

**Types**

8. Write a real call with no annotations. Is every binding fully typed? Paste the tooltips.
9. Introduce a plausible mistake. Is the error message on the right line and under ten lines long?
10. Are there `.test-d.ts` cases for the happy path and at least one `@ts-expect-error` case?

**Shape**

11. One options object, or one justified positional argument (§4.2)?
12. Is every optional option's default documented with `@defaultValue`, and is the default the common case?
13. Are booleans really booleans, or a strategy in disguise (§6)?

**Escape hatch**

14. Name the automatic behaviour. How does the user inspect it, override it, and turn it off (§7)?

**Failure**

15. Does it throw an `AppError` or return a `SafeResult` — and only one of those?
16. Read every error message it can produce aloud. Does each name the symbols, the location, the
    consequence and the fix (§10)?
17. Is every new error code `SCREAMING_SNAKE_CASE`, new, and documented at `/errors/<CODE>`?

**Compatibility**

18. Run the change through §9. What is the semver impact, including type-level changes and inference?
19. Is the Changeset in this PR with that bump, and the package doc updated alongside it (CANON §16)?

**Cost**

20. What does it cost per request and at bootstrap? If it touches the router, container or pipeline,
    are the benchmark numbers in the PR description ([CODEGUIDE §13](./CODEGUIDE.md#13-performance-rules-for-hot-paths))?
21. Does it add a runtime dependency? To `core`, the answer must be no.

**Reversibility**

22. If this turns out to be wrong in six months, what does removing it cost users? If the answer is
    "a major and a codemod", proceed. If it is "they rewrite their application", redesign it now.
