# Phase 1 — MVP Implementation Plan

> **Superseded for status.** This file was generated before implementation; the API it
> describes changed while being built (notably: no parameter decorators exist). For what is
> actually implemented and what is next, read [`STATUS.md`](STATUS.md). CANON still rules on
> decisions; treat the work packages here as historical planning input.

The ordered, file-level work programme that takes LatticeJS from an empty monorepo to a running application runtime with core, DI, modules, lifecycle, HTTP, router, DTO, config, errors and CLI.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 1. North star — the Phase 1 acceptance program

Everything below exists to make this program, taken verbatim from [CANON §17](../CANON.md#17-phasing), run correctly, fast, and with a graph behind it.

```ts
import { Application, Injectable, Inject, Module } from "@latticejs/core"
import { Controller, Get } from "@latticejs/http"

@Injectable() class UserService { findAll() { return [{ id: 1, name: "Avijit" }] } }

@Controller("/users")
class UserController {
  constructor(@Inject(UserService) private readonly users: UserService) {}
  @Get() findAll() { return this.users.findAll() }
}

@Module({ controllers: [UserController], providers: [UserService] })
class UserModule {}

@Module({ imports: [UserModule] })
class AppModule {}

const app = await Application.create(AppModule)
await app.listen(3000)
```

`lattice dev` must print exactly:

```text
LatticeJS
✓ Application initialized
✓ 2 modules   ✓ 1 provider   ✓ 1 controller   ✓ 1 route
HTTP server running on http://localhost:3000
```

And the four acceptance clauses that make it real:

| # | Clause | Where it is proven |
| - | ------ | ------------------ |
| A1 | The program above runs unmodified on Node 20.11 and Node 24.x | `examples/rest-api/` + `packages/http/test/acceptance/mvp-program.test.ts` |
| A2 | The **decorator-free equivalent produces a byte-identical `graph.json`** | `packages/core/test/acceptance/graph-equivalence.test.ts` |
| A3 | Cold start of the MVP example is **< 100 ms** | `benchmarks/cold-start/` asserted in CI |
| A4 | HTTP overhead over the raw Node adapter is **< 15%** | `benchmarks/http-overhead/` asserted in CI |

The decorator-free equivalent that must produce the same bytes:

```ts
import { Application, defineModule, defineService } from "@latticejs/core"
import { defineController, route } from "@latticejs/http"

const UserService = defineService({
  name: "UserService",
  factory: () => ({ findAll: () => [{ id: 1, name: "Avijit" }] }),
})

const UserController = defineController({
  name: "UserController",
  path: "/users",
  inject: [UserService],
  routes: (users: { findAll(): unknown }) => [route.get("/", () => users.findAll())],
})

const UserModule = defineModule({
  name: "users",
  controllers: [UserController],
  providers: [UserService],
})

const AppModule = defineModule({ name: "app", imports: [UserModule] })

const app = await Application.create(AppModule)
await app.listen(3000)
```

> Note on A2: byte-identity is achievable because node ids are derived from `name`/`path`, never from class identity or declaration order. The `@Module`/`@Controller`/`@Injectable` decorators do nothing except call the same `defineX()` registration functions. See [P1-04](#p1-04--metadata-collection-layer) and [P1-24](#p1-24--graph-equivalence-harness).

---

## 2. Scope boundary for Phase 1

**In:** `@latticejs/core`, `@latticejs/http`, `@latticejs/data` (dto + config subpaths only), `@latticejs/cli`, a minimal `@latticejs/devtools` (graph/routes/doctor readers), and the `latticejs` meta-package.

**Out:** events, cache, database abstraction, OpenAPI, testing kit, observability, health, workflows, outbox, tenant resolution, devtools UI. See [§8 — what we deliberately stub](#8--what-we-deliberately-stub-in-phase-1) and [Phase 2 plan](./04-phase-2-platform.md).

Size legend used throughout: **S** = ≤ 2 engineer-days · **M** = 3–5 engineer-days · **L** = 6–10 engineer-days.

Staffing assumption for the 12-week schedule in [§7](#7--12-week-sequencing): **2 full-time engineers**, one owning core/data, one owning http/cli, converging on integration weeks.

---

## 3. Critical path

```text
                         P1-01 repo + toolchain
                                  |
                         P1-02 errors + diagnostics
                                  |
              +-------------------+--------------------+
              |                                        |
     P1-03 tokens/providers                    P1-11 DTO schema core
              |                                        |
     P1-04 metadata layer                      P1-12 config system
              |                                        |
     P1-05 graph model + builder  <--------------------+
              |
     P1-06 graph validator
              |
     P1-07 container (5 scopes)
              |
     P1-08 module registry + visibility
              |
     P1-09 lifecycle manager
              |
     P1-10 Application.create()  ============  CORE MILESTONE M1
              |
      +-------+--------+----------------------------+
      |                |                            |
 P1-13 adapter    P1-14 radix router          P1-18 request context (ALS)
      |                |                            |
      +-------+--------+                            |
              |                                     |
     P1-15 request pipeline  <----------------------+
              |
     P1-16 controller + functional authoring
              |
     P1-17 binding + DTO validation  ==========  HTTP MILESTONE M2
              |
     P1-19 CLI skeleton  --> P1-23 devtools readers (graph/routes/doctor)
              |                       |
     P1-20 templates                  |
              |                       |
     P1-21 dev server (watch/restart) |
              |                       |
     P1-22 startup banner  <----------+
              |
     P1-24 graph equivalence harness
              |
     P1-25 benchmarks + perf gates  ==========  RELEASE MILESTONE M3
              |
     P1-26 examples, docs, 1.0.0-alpha.1
```

The single longest chain is `P1-02 → P1-03 → P1-04 → P1-05 → P1-06 → P1-07 → P1-08 → P1-09 → P1-10 → P1-15 → P1-17 → P1-25`. Anything that slips on that chain slips the phase. P1-11/P1-12 and P1-13/P1-14 are the two branches that can run in parallel and must be started early precisely so they never become the blocker.

Milestones:

| Milestone | Definition of done | Target |
| --------- | ------------------ | ------ |
| **M1 — Core runtime** | `Application.create(AppModule)` boots a 3-module app, resolves providers across module boundaries, runs all lifecycle hooks, and `app.graph` serializes to stable JSON. No HTTP. | End of week 6 |
| **M2 — HTTP runtime** | The acceptance program serves `GET /users` returning `[{"id":1,"name":"Avijit"}]`, with DTO-validated body/param/query on a second route. | End of week 9 |
| **M3 — Shippable alpha** | All four acceptance clauses (A1–A4) green in CI, `lattice new` → `lattice dev` works from a clean machine. | End of week 12 |

---

## 4. Work packages — core

### P1-01 — Repository, toolchain and CI

**Goal:** a monorepo where `pnpm i && pnpm build && pnpm test` works on a clean checkout, with the dependency rules from [CANON §2](../CANON.md#2-package-boundary--exactly-six-public-packages) mechanically enforced.

**Size:** M · **Depends on:** nothing

Files to create:

- [ ] `pnpm-workspace.yaml` — packages `packages/*`, `adapters/*`, `examples/*`, `benchmarks/*`
- [ ] `turbo.json` — pipelines `build` (dependsOn `^build`), `test`, `lint`, `typecheck`, `bench`
- [ ] `tsconfig.base.json` — `strict: true`, `exactOptionalPropertyTypes: true`, `experimentalDecorators: false`, `emitDecoratorMetadata: false`, `module: "nodenext"`, `target: "es2023"`, `isolatedModules: true`, `verbatimModuleSyntax: true`
- [ ] `packages/{core,http,data,events,devtools,cli,latticejs}/package.json` — `"type": "module"`, dual ESM+CJS `exports` map, `engines.node: ">=20.11"`
- [ ] `packages/*/tsup.config.ts` — esbuild bundle; types via `tsc --emitDeclarationOnly`
- [ ] `eslint.config.js` — ESLint 9 flat config; custom rule set below
- [ ] `.prettierrc`, `.editorconfig`, `.changeset/config.json` (fixed versioning across the six packages)
- [ ] `.github/workflows/ci.yml` — matrix Node 20.11 / 22 / 24; jobs: lint, typecheck, test+coverage, build, deps-check, bench-gate
- [ ] `scripts/check-deps.ts` — parses every `packages/*/src/**/*.ts` import specifier and fails on a violation of the dependency table
- [ ] `scripts/check-file-names.ts` — fails on any `src/**/*.ts` that is not `kebab-case.ts`
- [ ] `vitest.workspace.ts` — coverage thresholds: 90% lines for `core` and `data`, 80% for the rest

Custom lint rules (ESLint, in `tools/eslint-rules/`):

- [ ] `no-any-in-public-api` — flags `any` in any exported type or signature under `src/` (not `src/internal/`)
- [ ] `no-internal-export` — flags anything under `src/internal/` appearing in an `index.ts` re-export
- [ ] `one-primary-export` — flags a non-`index.ts` file with more than one exported value declaration (types exempt)

Tests:

- [ ] `scripts/__tests__/check-deps.test.ts` — a fixture where `core` imports `@latticejs/http` fails with exit code 1 and names the file and line
- [ ] `scripts/__tests__/check-file-names.test.ts` — `PascalCase.ts` fixture fails
- [ ] CI itself is the test for the rest: a PR that adds `any` to a public signature must go red.

Acceptance:

- [ ] `pnpm i && pnpm turbo build test lint typecheck` is green on a clean clone in under 3 minutes.
- [ ] `packages/core/package.json` has an empty `dependencies` object and CI asserts it stays empty ([CANON §16](../CANON.md#16-quality-bars-non-negotiable)).

---

### P1-02 — Error system, diagnostics and error codes

**Goal:** every failure in the framework — bootstrap, validation, HTTP — has a stable code, a wire format, and a message that names the file, the module and the fix. This lands **before** everything else because every later package throws through it.

**Size:** M · **Depends on:** P1-01

Files (`packages/core/src/errors/`):

- [ ] `app-error.ts` — user-facing base class
- [ ] `lattice-error.ts` — framework-internal base class, codes prefixed `LATTICE_`
- [ ] `error-codes.ts` — the frozen registry of `LATTICE_*` codes
- [ ] `diagnostic.ts` — structured diagnostic record used by bootstrap failures and `lattice doctor`
- [ ] `format-diagnostic.ts` — renders a `Diagnostic` to the terminal block shown below
- [ ] `wire-format.ts` — `toWireFormat(err, requestId): ErrorBody`
- [ ] `is-app-error.ts` — narrowing helper (`unknown → AppError`), because `any` is banned

Public API:

```ts
export abstract class AppError extends Error {
  abstract readonly code: string          // SCREAMING_SNAKE, stable, public contract
  abstract readonly status: number
  readonly details?: Readonly<Record<string, unknown>>
  constructor(message: string, options?: { details?: Record<string, unknown>; cause?: unknown })
}

export class LatticeError extends AppError {
  readonly code: LatticeErrorCode
  readonly status = 500
  readonly diagnostic: Diagnostic
  constructor(diagnostic: Diagnostic)
}

export interface Diagnostic {
  readonly code: LatticeErrorCode
  readonly title: string                  // one line, no period
  readonly detail: string                 // what went wrong, concretely
  readonly fix: string                    // an imperative sentence the user can act on
  readonly where?: { file?: string; module?: string; provider?: string; route?: string }
  readonly path?: readonly string[]       // e.g. a cycle path
  readonly severity: "error" | "warning"
}

export interface ErrorBody {
  readonly error: { code: string; message: string; requestId: string; details?: unknown }
}

export function toWireFormat(err: unknown, requestId: string): ErrorBody
export function isAppError(value: unknown): value is AppError
```

Frozen initial code registry (`error-codes.ts`) — once shipped these never change:

| Code | Status | Raised by |
| ---- | ------ | --------- |
| `LATTICE_UNRESOLVED_DEPENDENCY` | 500 | graph validator |
| `LATTICE_CIRCULAR_DEPENDENCY` | 500 | graph validator |
| `LATTICE_SCOPE_WIDENING` | 500 | graph validator |
| `LATTICE_PRIVATE_PROVIDER` | 500 | graph validator |
| `LATTICE_DUPLICATE_TOKEN` | 500 | graph builder |
| `LATTICE_DUPLICATE_MODULE_NAME` | 500 | module registry |
| `LATTICE_INVALID_MODULE` | 500 | metadata layer |
| `LATTICE_CONFIG_INVALID` | 500 | config startup validation |
| `LATTICE_ROUTE_CONFLICT` | 500 | radix router |
| `LATTICE_LIFECYCLE_TIMEOUT` | 500 | lifecycle manager |
| `LATTICE_ADAPTER_FAILURE` | 500 | HTTP adapter |
| `LATTICE_NO_ACTIVE_CONTEXT` | 500 | AsyncLocalStorage accessor |
| `VALIDATION_FAILED` | 422 | DTO binding |
| `NOT_FOUND` | 404 | router miss |
| `METHOD_NOT_ALLOWED` | 405 | router |
| `PAYLOAD_TOO_LARGE` | 413 | body parser |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | body parser |
| `INTERNAL_ERROR` | 500 | catch-all |

Rendered bootstrap failure — this exact shape is asserted by snapshot test:

```text
❌ LATTICE_UNRESOLVED_DEPENDENCY

  UserService cannot be constructed: dependency 1 (UserRepository) is not provided.

  at  src/users/user.service.ts
  in  module "users"

  Fix: add UserRepository to the `providers` array of module "users", or import a
       module that exports it. Modules that export UserRepository: none.
```

Tests (`packages/core/test/errors/`):

- [ ] `app-error.test.ts` — subclass carries `code`/`status`; `cause` survives; `details` is frozen
- [ ] `wire-format.test.ts` — an `AppError` becomes exactly `{ error: { code, message, requestId } }`; an unknown thrown value becomes `INTERNAL_ERROR` with a generic message and **never** leaks the original message
- [ ] `format-diagnostic.test.ts` — snapshot of all 18 codes; every one has a non-empty `fix`
- [ ] `error-codes.test.ts` — the registry is sorted, has no duplicates, and every code matches `/^[A-Z][A-Z0-9_]*$/`

Acceptance:

- [ ] A test enumerates the code registry and fails if any `Diagnostic` factory produces an empty `fix`. "Cannot resolve dependency" with no fix line is a build failure.

---

### P1-03 — Token and provider model

**Goal:** the vocabulary the whole container speaks: tokens that carry a type without `reflect-metadata`, and the five provider forms from [CANON §5](../CANON.md#5-di).

**Size:** M · **Depends on:** P1-02

Files (`packages/core/src/di/`):

- [ ] `token.ts` — `token<T>()`, `TypedToken<T>`, `Token<T>` union
- [ ] `token-key.ts` — `tokenKey(token): string`, the stable string used in graph node ids
- [ ] `provider.ts` — the `Provider<T>` union and its five members
- [ ] `scope.ts` — the `Scope` const object and ordering table
- [ ] `normalize-provider.ts` — shorthand (`UserService`) → `ClassProvider`
- [ ] `conditional.ts` — `env()` condition source and `resolveCondition()`
- [ ] `provider-guards.ts` — `isValueProvider`, `isClassProvider`, … narrowing helpers

Public API:

```ts
export interface TypedToken<T> {
  readonly key: symbol
  readonly description: string
  /** phantom; never present at runtime */
  readonly __type?: T
}
export function token<T>(description: string): TypedToken<T>

export type Constructor<T> = new (...args: never[]) => T
export type Token<T = unknown> = TypedToken<T> | Constructor<T> | ServiceDefinition<T> | string | symbol

export const Scope = {
  Singleton: "singleton",
  Module: "module",
  Request: "request",
  Tenant: "tenant",
  Transient: "transient",
} as const
export type Scope = (typeof Scope)[keyof typeof Scope]

export interface ProviderBase { readonly scope?: Scope }
export interface ValueProvider<T>    extends ProviderBase { provide: Token<T>; useValue: T }
export interface ClassProvider<T>    extends ProviderBase { provide: Token<T>; useClass: Constructor<T>; inject?: readonly Token<unknown>[] }
export interface FactoryProvider<T>  extends ProviderBase { provide: Token<T>; useFactory: (...deps: never[]) => T | Promise<T>; inject?: readonly Token<unknown>[] }
export interface ExistingProvider<T> extends ProviderBase { provide: Token<T>; useExisting: Token<T> }
export interface ConditionalProvider<T> extends ProviderBase {
  provide: Token<T>
  when: ConditionSource
  cases: Readonly<Record<string, Constructor<T> | FactoryProvider<T> | ValueProvider<T>>>
  default?: string
}
export type Provider<T = unknown> =
  | ValueProvider<T> | ClassProvider<T> | FactoryProvider<T> | ExistingProvider<T> | ConditionalProvider<T>

export function env(variable: string): ConditionSource
```

Token-key rules (this is what makes A2 possible — it must never depend on object identity):

| Token form | `tokenKey()` |
| ---------- | ------------ |
| `TypedToken<T>` | its `description` |
| class constructor | `ctor.name` |
| `ServiceDefinition` | its `name` field |
| `string` | the string |
| `symbol` | `Symbol.keyFor(s) ?? s.description`, error if neither |

- [ ] Two distinct tokens with the same key inside one module are a `LATTICE_DUPLICATE_TOKEN` error at graph build, naming both declaration sites.

Tests (`packages/core/test/di/`):

- [ ] `token.test.ts` — `token<Foo>("Foo")` round-trips through `tokenKey`; anonymous symbol without description throws
- [ ] `normalize-provider.test.ts` — `UserService` shorthand becomes `{ provide: UserService, useClass: UserService, scope: "singleton", inject: UserService.deps ?? [] }`
- [ ] `conditional.test.ts` — `when: env("PAYMENT_PROVIDER"), cases: { stripe, razorpay }` picks the right case; unset env with no `default` is a bootstrap error naming the variable and the valid case keys
- [ ] `provider-guards.test.ts` — exhaustiveness: a `switch` over the union with all five guards has no fall-through (compile-time `never` check)

---

### P1-04 — Metadata collection layer

**Goal:** one registration path. `@Injectable`/`@Module`/`@Controller` are thin wrappers that call `defineService`/`defineModule`/`defineController`. There is no second code path, therefore there is no way for the two authoring styles to drift.

**Size:** M · **Depends on:** P1-03

Files (`packages/core/src/metadata/`):

- [ ] `metadata-registry.ts` — a module-level `WeakMap<object, LatticeMetadata>` plus a keyed side table for `defineX` results
- [ ] `define-service.ts` — `defineService()`
- [ ] `define-module.ts` — `defineModule()`
- [ ] `injectable.ts` — `@Injectable()` class decorator (TC39, receives `ClassDecoratorContext`)
- [ ] `module-decorator.ts` — `@Module()` class decorator
- [ ] `inject.ts` — `@Inject(Token)` parameter-position helper + `static deps` reader
- [ ] `read-deps.ts` — resolves a class's dependency token list from, in order: explicit `inject:`, `@Inject` records, `static deps`
- [ ] `metadata-types.ts` — `ServiceDefinition`, `ModuleDefinition`, `ControllerRef`

Public API:

```ts
export interface ServiceDefinition<T = unknown> {
  readonly kind: "service"
  readonly name: string
  readonly scope: Scope
  readonly inject: readonly Token<unknown>[]
  readonly factory: (...deps: never[]) => T | Promise<T>
}
export function defineService<T>(spec: {
  name: string
  scope?: Scope
  inject?: readonly Token<unknown>[]
  factory: (...deps: never[]) => T | Promise<T>
}): ServiceDefinition<T>

export interface ModuleDefinition {
  readonly kind: "module"
  readonly name: string
  readonly imports: readonly ModuleRef[]
  readonly providers: readonly Provider[]
  readonly controllers: readonly ControllerRef[]
  readonly exports: readonly Token<unknown>[]
}
export function defineModule(spec: {
  name: string
  imports?: readonly ModuleRef[]
  providers?: readonly (Provider | Constructor<unknown> | ServiceDefinition)[]
  controllers?: readonly ControllerRef[]
  exports?: readonly Token<unknown>[]
}): ModuleDefinition

export function Injectable(options?: { scope?: Scope }): (value: Constructor<unknown>, ctx: ClassDecoratorContext) => void
export function Module(spec: ModuleSpec): (value: Constructor<unknown>, ctx: ClassDecoratorContext) => void
export function Inject<T>(token: Token<T>): (value: undefined, ctx: ClassFieldDecoratorContext | ClassMethodDecoratorContext) => void
```

Because TC39 decorators have no parameter decorators, `@Inject` in a constructor parameter position is implemented as a **compile-safe call form** recorded by the class decorator. The three supported ways to declare deps, in resolution order:

```ts
// 1. explicit inject array (declarative form, always works)
defineService({ name: "UserService", inject: [UserRepository], factory: (repo) => ... })

// 2. static deps on the class
@Injectable()
class UserService {
  static deps = [UserRepository] as const
  constructor(private readonly repo: UserRepository) {}
}

// 3. @Inject() recorded via the parameter-token helper
@Injectable({ deps: [Inject(UserRepository)] })
class UserService {
  constructor(private readonly repo: UserRepository) {}
}
```

- [ ] `read-deps.ts` throws `LATTICE_INVALID_MODULE` naming the class and file when a class with a non-zero-arity constructor has no deps declared by any of the three routes. The message lists all three fixes.

Module naming rule (load-bearing for A2):

- [ ] A `@Module()` class with no `name` derives its name by kebab-casing the class name with a trailing `Module` stripped: `UserModule → "users"` is **not** automatic — `UserModule → "user"`. To get `"users"` the author writes `@Module({ name: "users", ... })`. The acceptance program's decorator-free twin uses `name: "user"` unless the decorated one names itself. Documented in [core spec](../packages/core.md).
- [ ] Duplicate module names are `LATTICE_DUPLICATE_MODULE_NAME`.

Tests (`packages/core/test/metadata/`):

- [ ] `define-service.test.ts` — frozen result; `scope` defaults to `Singleton`; `inject` defaults to `[]`
- [ ] `injectable.test.ts` — `@Injectable()` on a class produces a `ServiceDefinition` deep-equal to the `defineService()` written by hand
- [ ] `module-decorator.test.ts` — same equivalence for `@Module` vs `defineModule`
- [ ] `read-deps.test.ts` — all three declaration routes yield the same token list; a class with `constructor(a, b)` and no deps throws with a message containing all three fixes
- [ ] `kebab-name.test.ts` — `UserModule → "user"`, `HTTPModule → "http"`, `OAuth2Module → "oauth2"`

---

### P1-05 — Graph model and graph builder

**Goal:** the IR. Walk the module tree from the root, emit every node and edge, assign stable ids, and serialize deterministically. This is the artefact the CLI, devtools, docs and (phase 4) the optimizer all read.

**Size:** L · **Depends on:** P1-04

Files (`packages/core/src/graph/`):

- [ ] `node-types.ts` — `ModuleNode`, `ProviderNode`, `RouteNode`, `EventNode`, `DependencyEdge`, `ApplicationGraph`
- [ ] `node-id.ts` — the id functions, one per node kind
- [ ] `graph-builder.ts` — `buildGraph(root: ModuleRef): ApplicationGraph`
- [ ] `collect-modules.ts` — breadth-first import traversal with visited set
- [ ] `collect-providers.ts` — provider normalization into `ProviderNode`s
- [ ] `collect-edges.ts` — dependency edges, including cross-module edges
- [ ] `serialize-graph.ts` — `serializeGraph(g): string` (deterministic JSON)
- [ ] `freeze-graph.ts` — deep-freeze before first request
- [ ] `graph-stats.ts` — counts used by the startup banner and `lattice graph`
- [ ] `packages/core/src/internal/stable-json.ts` — key-sorted, `\n`-terminated, 2-space JSON writer

Public API:

```ts
export type NodeId = string

export interface ModuleNode {
  id: NodeId              // "module:users"
  name: string
  imports: readonly NodeId[]
  providers: readonly NodeId[]
  controllers: readonly NodeId[]
  exports: readonly NodeId[]
}

export interface ProviderNode {
  id: NodeId              // "provider:users/UserService"
  token: string           // tokenKey()
  module: NodeId
  scope: Scope
  kind: "value" | "class" | "factory" | "existing" | "conditional"
  exported: boolean
  dependencies: readonly string[]   // token keys, in constructor order
}

export interface RouteNode {
  id: NodeId              // "route:GET /users/:id"
  method: HttpMethod
  path: string
  module: NodeId
  controller: NodeId | null
  handler: string         // "UserController.findAll" | "anonymous#3"
  params: readonly string[]
  schemas: { body: string | null; query: string | null; params: string | null; response: string | null }
}

export interface DependencyEdge {
  from: NodeId
  to: NodeId
  kind: "injects" | "imports" | "exports" | "routes"
  optional: boolean
}

export interface ApplicationGraph {
  version: 1
  modules: readonly ModuleNode[]
  providers: readonly ProviderNode[]
  routes: readonly RouteNode[]
  events: readonly EventNode[]      // always [] in phase 1
  dependencies: readonly DependencyEdge[]
}

export function buildGraph(root: ModuleRef): ApplicationGraph
export function serializeGraph(graph: ApplicationGraph): string
```

Determinism rules — these are the A2 contract and each gets its own test:

- [ ] No functions, no class references, no symbols anywhere in the graph. `serializeGraph` runs `JSON.parse(JSON.stringify(g))` and deep-equals the original.
- [ ] Arrays are sorted by `id` before serialization, except `ProviderNode.dependencies`, which preserves constructor order (it is positional).
- [ ] Object keys are emitted in the declaration order of the TypeScript interfaces above, enforced by `stable-json.ts` using an explicit key order table per node kind.
- [ ] Ids never encode a file path, a timestamp, a counter, or a `Symbol` address.
- [ ] Anonymous functional handlers get `handler: "anonymous#<index-within-route-list>"`, an index that is identical in both authoring forms because both build the same route list.

Tests (`packages/core/test/graph/`):

- [ ] `node-id.test.ts` — id shapes match `module:users`, `provider:users/UserService`, `route:GET /users/:id` exactly
- [ ] `graph-builder.test.ts` — 3-module fixture: node counts, edge counts, exported flags
- [ ] `diamond-imports.test.ts` — `A→B, A→C, B→D, C→D` yields exactly one `module:d` node and four `imports` edges
- [ ] `serialize-graph.test.ts` — building the same app 50 times produces 50 identical strings; shuffling the `providers` array in the source module produces the same string
- [ ] `freeze-graph.test.ts` — mutating `graph.modules[0].name` after freeze throws in strict mode
- [ ] `no-functions.test.ts` — recursive walk asserts `typeof v !== "function" && typeof v !== "symbol"` on every value

---

### P1-06 — Graph validator

**Goal:** turn every class of DI mistake into a bootstrap error with a fix line, before a single request is served. Five rules, each in its own file, each independently testable.

**Size:** L · **Depends on:** P1-05

Files (`packages/core/src/graph/validate/`):

- [ ] `validate-graph.ts` — runs the rules in order, collects `Diagnostic[]`, throws on the first `severity: "error"` batch
- [ ] `rule-unresolved.ts` — every dependency token resolves to a visible provider
- [ ] `rule-cycles.ts` — Tarjan SCC over `injects` edges; also detects module import cycles
- [ ] `rule-scope-widening.ts` — no narrower-lived dependency inside a wider-lived provider
- [ ] `rule-visibility.ts` — cross-module resolution only through `exports`
- [ ] `rule-unused.ts` — providers with no inbound `injects` edge and not exported (warning)
- [ ] `rule-route-conflicts.ts` — two `RouteNode`s with the same method and normalized path
- [ ] `packages/core/src/internal/tarjan.ts` — strongly connected components
- [ ] `packages/core/src/internal/topo-sort.ts` — Kahn's algorithm, returns init order

Public API:

```ts
export interface ValidationResult {
  readonly errors: readonly Diagnostic[]
  readonly warnings: readonly Diagnostic[]
}
export function validateGraph(graph: ApplicationGraph): ValidationResult
export function assertGraphValid(graph: ApplicationGraph): void   // throws LatticeError on errors
```

Scope lifetime ordering used by `rule-scope-widening.ts` (larger number = shorter-lived):

| Scope | Rank | May depend on ranks |
| ----- | ---- | ------------------- |
| `Singleton` | 0 | 0, 4 |
| `Module` | 1 | 0, 1, 4 |
| `Tenant` | 2 | 0, 1, 2, 4 |
| `Request` | 3 | 0, 1, 2, 3, 4 |
| `Transient` | 4 | inherits the rank of its consumer |

- [ ] `Transient` is checked contextually: a transient provider injected into a singleton must itself only depend on rank ≤ 0.

Error message shapes (snapshot-tested):

```text
❌ LATTICE_CIRCULAR_DEPENDENCY

  Circular dependency detected:

    provider:users/UserService
      → provider:billing/BillingService
      → provider:users/UserService

  It crosses the module boundary users ↔ billing (2 times).

  Fix: extract the shared behaviour into a third module, or break the cycle with an
       event. Circular imports between modules are never resolved lazily by LatticeJS.
```

```text
❌ LATTICE_SCOPE_WIDENING

  Singleton provider "CacheWarmer" (module "cache") depends on request-scoped
  provider "RequestContext" (module "core").

  A Singleton outlives every request, so this dependency can never be satisfied.

  Fix: change CacheWarmer to scope: Scope.Request, or inject the Container and call
       container.resolve(RequestContext) inside a request-scoped call.
```

```text
❌ LATTICE_PRIVATE_PROVIDER

  Module "billing" resolves UserRepository, which is private to module "users".

  Module "users" exports: UserService.

  Fix: add UserRepository to the `exports` array of module "users" if it is meant to
       be public, or depend on UserService instead.
```

Tests (`packages/core/test/graph/validate/`):

- [ ] `rule-unresolved.test.ts` — missing token; message lists which modules export that token (or "none")
- [ ] `rule-cycles.test.ts` — 2-node cycle, 3-node cycle, self-cycle, module import cycle; the reported path is the shortest cycle and is rotated to start at the lexicographically smallest id so it is deterministic
- [ ] `rule-scope-widening.test.ts` — all 25 scope pairs asserted against the table above
- [ ] `rule-visibility.test.ts` — private access fails; re-exported-through-import access succeeds; a provider imported transitively (A imports B, B imports C, C exports X) is **not** visible to A unless B re-exports X
- [ ] `rule-unused.test.ts` — warns, does not throw; an exported-but-unused provider does not warn
- [ ] `rule-route-conflicts.test.ts` — `GET /users/:id` vs `GET /users/:userId` conflicts (same normalized shape); `GET /users/:id` vs `GET /users/me` does not
- [ ] `validate-graph.test.ts` — all errors of all rules are reported in one batch, not one at a time

Acceptance:

- [ ] Every diagnostic emitted by the validator includes a populated `where` and `fix`. Test iterates all rule fixtures and asserts this.

---

### P1-07 — Container with the five scopes

**Goal:** `container.resolve(Token)` — synchronous where possible, async where a factory demands it — with correct instance identity per scope and correct disposal order.

**Size:** L · **Depends on:** P1-06

Files (`packages/core/src/di/`):

- [ ] `container.ts` — the `Container` implementation
- [ ] `scope-store.ts` — the per-scope instance maps
- [ ] `resolution-stack.ts` — runtime cycle guard (defence in depth behind P1-06)
- [ ] `instantiate.ts` — the five construction strategies
- [ ] `disposal.ts` — reverse-topological `dispose()`
- [ ] `child-container.ts` — request/tenant scope creation

Public API:

```ts
export interface Container {
  resolve<T>(token: Token<T>): T
  resolveAsync<T>(token: Token<T>): Promise<T>
  has(token: Token<unknown>): boolean
  createScope(kind: "request" | "tenant", key?: string): Container
  readonly parent: Container | null
  dispose(): Promise<void>
}
```

Behavioural contract:

| Scope | Store | Identity | Disposed when |
| ----- | ----- | -------- | ------------- |
| `Singleton` | root container | one per application | `app.close()` |
| `Module` | module container | one per module instance | `app.close()` |
| `Request` | request child container | one per inbound request | end of pipeline, always, including on error |
| `Tenant` | tenant child container keyed by tenant id | one per tenant | LRU eviction or `app.close()` (phase 1: never evicted, see stubs) |
| `Transient` | none | new every `resolve` | never tracked; user-owned |

- [ ] `resolve()` on a token whose construction chain contains an async factory throws `LATTICE_ASYNC_PROVIDER_IN_SYNC_RESOLVE` naming the async provider and telling the user to use `resolveAsync` or to pre-warm at bootstrap. All singletons are pre-warmed during `P1-09` bootstrap, so this only fires for request-scoped async factories resolved synchronously.
- [ ] Singleton instantiation is eager and topologically ordered at bootstrap; this is what keeps steady-state `resolve()` to a single map lookup and is a precondition for A4.
- [ ] `dispose()` walks the reverse of the init topological order and awaits each `onModuleDestroy`/disposer.

Tests (`packages/core/test/di/`):

- [ ] `container-singleton.test.ts` — two resolves return the same reference; 1000 resolves construct once
- [ ] `container-transient.test.ts` — 1000 resolves construct 1000 times
- [ ] `container-request.test.ts` — two child scopes get distinct instances; the parent's singletons are shared
- [ ] `container-module.test.ts` — the same token registered in two modules yields two instances, each visible only within its module
- [ ] `container-tenant.test.ts` — same tenant key → same instance; different key → different instance
- [ ] `container-existing.test.ts` — `useExisting` returns the identical reference as the aliased token
- [ ] `container-async.test.ts` — `resolveAsync` awaits a factory chain 3 deep; sync `resolve` on it throws the documented error
- [ ] `disposal-order.test.ts` — a 4-provider chain disposes in exactly reverse-init order, recorded via a shared array
- [ ] `resolution-stack.test.ts` — a runtime cycle constructed by hand (bypassing the validator) throws with the full path, does not stack-overflow

---

### P1-08 — Module registry and visibility enforcement

**Goal:** modules as real runtime objects with their own container, their own exports list, and a hard boundary that other modules cannot cross.

**Size:** M · **Depends on:** P1-07

Files (`packages/core/src/module/`):

- [ ] `module-registry.ts` — name → `ModuleInstance` map, built from the graph
- [ ] `module-instance.ts` — a module's container, providers, controllers, exports
- [ ] `visibility.ts` — `canResolve(fromModule, token): boolean` and `visibleTokens(module)`
- [ ] `resolve-import-closure.ts` — computes each module's visible token set once, at bootstrap
- [ ] `module-ref.ts` — `ModuleRef` union (`Constructor` decorated with `@Module` | `ModuleDefinition`)

Public API:

```ts
export interface ModuleInstance {
  readonly node: ModuleNode
  readonly container: Container
  readonly exports: ReadonlySet<string>       // token keys
  readonly visible: ReadonlySet<string>       // own + imported exports
}

export interface ModuleRegistry {
  get(name: string): ModuleInstance
  has(name: string): boolean
  readonly all: readonly ModuleInstance[]
  readonly root: ModuleInstance
}
```

Visibility rules, restated as testable propositions:

1. A provider is resolvable from its own module always.
2. A provider is resolvable from module `M` iff some module imported by `M` lists that token in `exports`.
3. Exports are **not transitive**. `A imports B`, `B imports C`, `C exports X` does not make `X` visible to `A`. `B` must re-export `X`.
4. Re-export requires `B` to import `C` and list `X` in its own `exports`.
5. A module cannot export a token it neither provides nor can see. That is `LATTICE_INVALID_MODULE`.

- [ ] The visible-token set is computed once at bootstrap and stored as a `Set<string>`; per-resolve visibility checking is a single `Set.has`, not a graph walk. Required for A4.

Tests (`packages/core/test/module/`):

- [ ] `visibility.test.ts` — the five propositions above, one test each
- [ ] `re-export.test.ts` — the A/B/C chain fails, then passes once B re-exports
- [ ] `module-registry.test.ts` — duplicate names throw `LATTICE_DUPLICATE_MODULE_NAME` naming both files
- [ ] `module-scoped-provider.test.ts` — a `Scope.Module` provider in a module imported by two others has exactly one instance (it belongs to its declaring module, not its consumers)

---

### P1-09 — Lifecycle manager and hook ordering

**Goal:** a deterministic, documented startup and shutdown sequence with timeouts, so an app never hangs on shutdown and never serves traffic before it is ready.

**Size:** M · **Depends on:** P1-08

Files (`packages/core/src/lifecycle/`):

- [ ] `lifecycle-manager.ts` — the sequencer
- [ ] `hooks.ts` — the hook interfaces and the runtime duck-type checks
- [ ] `phases.ts` — the ordered phase list
- [ ] `shutdown-signals.ts` — `SIGTERM`/`SIGINT`/`beforeExit` wiring, opt-out
- [ ] `hook-timeout.ts` — per-hook timeout with a `LATTICE_LIFECYCLE_TIMEOUT` diagnostic naming the offending provider

Public API:

```ts
export interface OnModuleInit      { onModuleInit(): void | Promise<void> }
export interface OnModuleReady     { onModuleReady(): void | Promise<void> }
export interface OnModuleDestroy   { onModuleDestroy(): void | Promise<void> }
export interface OnApplicationBootstrap { onApplicationBootstrap(): void | Promise<void> }
export interface OnApplicationReady     { onApplicationReady(): void | Promise<void> }
export interface OnApplicationShutdown  { onApplicationShutdown(signal?: NodeJS.Signals): void | Promise<void> }
```

The sequence, exactly:

```text
STARTUP
  1  collect metadata          (P1-04)
  2  build graph               (P1-05)
  3  validate graph            (P1-06)   ← throws here, before anything is constructed
  4  load + validate config    (P1-12)   ← throws here, before anything is constructed
  5  create module containers  (P1-08)
  6  instantiate singletons in topological order
  7  onModuleInit          — per module, topological order of imports (leaves first)
  8  onApplicationBootstrap — root container providers, registration order
  9  bind HTTP adapter, freeze router, freeze graph
 10  listen()
 11  onModuleReady        — per module, same order as step 7
 12  onApplicationReady   — after the socket is accepting connections
      ► serving traffic

SHUTDOWN  (signal, or app.close())
  1  stop accepting new connections
  2  drain in-flight requests, up to `shutdownTimeoutMs` (default 10_000)
  3  onApplicationShutdown(signal)
  4  onModuleDestroy      — reverse of step 7 order
  5  dispose containers   — reverse topological order
  6  process exits 0, or 1 if the drain timed out
```

- [ ] Default per-hook timeout: 5 000 ms. Default total shutdown budget: 10 000 ms. Both configurable via `ApplicationOptions`.
- [ ] A hook that throws during startup aborts startup, runs the shutdown sequence for whatever was already initialized, and rethrows.

Tests (`packages/core/test/lifecycle/`):

- [ ] `hook-order.test.ts` — a 4-module fixture records every hook call into an array; the array is asserted element-by-element against the sequence above
- [ ] `startup-failure.test.ts` — `onModuleInit` throwing in module 3 of 4 destroys modules 1–2 in reverse order and rethrows the original error with its cause chain intact
- [ ] `shutdown-signal.test.ts` — `SIGTERM` triggers the full sequence; a second `SIGTERM` during drain forces exit
- [ ] `hook-timeout.test.ts` — a hook that never resolves produces `LATTICE_LIFECYCLE_TIMEOUT` naming the provider and the hook
- [ ] `drain.test.ts` — a request in flight when `close()` is called completes before the process exits

---

### P1-10 — Application builder and `Application.create()`

**Goal:** the one entry point. Everything above is wired here, and nothing else in the codebase orchestrates bootstrap.

**Size:** M · **Depends on:** P1-09

Files (`packages/core/src/application/`):

- [ ] `application.ts` — the `Application` class
- [ ] `bootstrap.ts` — the step-by-step startup implementation (steps 1–9 of P1-09)
- [ ] `application-options.ts` — the options type and defaults
- [ ] `listener-registry.ts` — the seam by which `@latticejs/http` attaches without core importing it

Public API:

```ts
export interface ApplicationOptions {
  readonly config?: ConfigDefinition<unknown>
  readonly logger?: Logger
  readonly shutdownSignals?: readonly NodeJS.Signals[] | false
  readonly shutdownTimeoutMs?: number
  readonly hookTimeoutMs?: number
  readonly banner?: boolean
}

export interface ListeningInfo { readonly host: string; readonly port: number; readonly url: string }

export class Application {
  static create(root: ModuleRef, options?: ApplicationOptions): Promise<Application>
  readonly graph: ApplicationGraph
  readonly container: Container
  readonly modules: ModuleRegistry
  readonly config: unknown
  listen(port: number, host?: string): Promise<ListeningInfo>
  close(): Promise<void>
  resolve<T>(token: Token<T>): T
}
```

The core-must-not-import-http problem, solved by a registry seam:

```ts
// packages/core/src/application/listener-registry.ts
export interface ApplicationListener {
  readonly name: string
  attach(app: Application): Promise<void>
  listen(port: number, host: string): Promise<ListeningInfo>
  close(): Promise<void>
}
export function registerListener(listener: ApplicationListener): void
```

`@latticejs/http` calls `registerListener()` on import of its own entry point. `app.listen()` with no registered listener throws a diagnostic that says: *"No HTTP listener is registered. Install @latticejs/http and import Controller/defineController from it."* Core keeps zero internal imports, as [CANON §2](../CANON.md#dependency-rules-enforced-in-ci) requires.

Tests (`packages/core/test/application/`):

- [ ] `create.test.ts` — a two-module app boots; `app.graph.modules.length === 2`
- [ ] `create-invalid.test.ts` — an app with a cycle rejects the promise with `LATTICE_CIRCULAR_DEPENDENCY` and constructs zero providers (asserted with a construction counter)
- [ ] `listen-without-http.test.ts` — the documented diagnostic
- [ ] `close-idempotent.test.ts` — `close()` twice is a no-op the second time
- [ ] `acceptance/mvp-core.test.ts` — the MVP program minus `listen()`; `app.resolve(UserService).findAll()` returns the fixture array

---

### P1-11 — DTO schema core

**Goal:** one declaration, five outputs: static type, runtime validation, safe result, serialization, JSON Schema. Zero runtime dependencies, no zod.

**Size:** L · **Depends on:** P1-02

Files (`packages/data/src/dto/`):

- [ ] `schema.ts` — the `Schema<T>` interface and `BaseSchema` implementation
- [ ] `dto.ts` — `dto()` object schema factory
- [ ] `infer.ts` — the `Infer<S>` conditional type
- [ ] `issue.ts` — `Issue`, `IssuePath`, `Result<T>`
- [ ] `parse-context.ts` — the internal cursor that accumulates issues with paths
- [ ] `primitives/string.ts`, `number.ts`, `boolean.ts`, `date.ts`, `literal.ts`, `enum.ts`, `unknown-schema.ts`
- [ ] `formats/email.ts`, `uuid.ts`, `url.ts`, `int.ts` — refinement wrappers over the primitives
- [ ] `combinators/object.ts`, `array.ts`, `union.ts`, `optional.ts`, `nullable.ts`, `record.ts`, `tuple.ts`, `default.ts`, `refine.ts`, `transform.ts`
- [ ] `json-schema.ts` — `jsonSchema()` for every schema kind, JSON Schema draft 2020-12
- [ ] `serialize.ts` — `serialize()` with `Date → ISO string`, unknown-key stripping
- [ ] `from-standard-schema.ts` — the zod/valibot/arktype bridge
- [ ] `schema-id.ts` — stable id used in `RouteNode.schemas`

Public API:

```ts
export interface Issue {
  readonly path: readonly (string | number)[]
  readonly code: "invalid_type" | "too_small" | "too_big" | "invalid_format" | "unrecognized_key" | "invalid_union" | "custom"
  readonly message: string
  readonly expected?: string
  readonly received?: string
}
export type Result<T> = { ok: true; value: T } | { ok: false; issues: readonly Issue[] }

export interface Schema<T> {
  readonly kind: string
  readonly id: string
  parse(input: unknown): T                  // throws ValidationError (AppError, VALIDATION_FAILED, 422)
  safeParse(input: unknown): Result<T>
  serialize(value: T): unknown
  jsonSchema(): JsonSchema
  optional(): Schema<T | undefined>
  nullable(): Schema<T | null>
  default(value: T): Schema<T>
  refine(check: (value: T) => boolean, message: string): Schema<T>
  describe(text: string): Schema<T>
}

export type Shape = Readonly<Record<string, Schema<unknown>>>
export interface ObjectSchema<S extends Shape> extends Schema<InferShape<S>> {
  readonly shape: S
  pick<K extends keyof S>(...keys: K[]): ObjectSchema<Pick<S, K>>
  omit<K extends keyof S>(...keys: K[]): ObjectSchema<Omit<S, K>>
  extend<E extends Shape>(shape: E): ObjectSchema<S & E>
  partial(): ObjectSchema<{ [K in keyof S]: Schema<Infer<S[K]> | undefined> }>
  strict(): ObjectSchema<S>                 // unknown keys become an issue
  passthrough(): ObjectSchema<S>            // unknown keys survive serialize()
}

export function dto<S extends Shape>(shape: S): ObjectSchema<S>
export type Infer<S> = S extends Schema<infer T> ? T : never

export function string(): StringSchema      // .min .max .length .pattern .trim .lowercase
export function number(): NumberSchema      // .min .max .int .positive .finite
export function boolean(): Schema<boolean>
export function date(): Schema<Date>
export function literal<const T extends string | number | boolean>(value: T): Schema<T>
export function enumOf<const T extends readonly string[]>(...values: T): Schema<T[number]>
export function array<T>(item: Schema<T>): ArraySchema<T>    // .min .max .nonempty
export function union<T extends readonly Schema<unknown>[]>(...members: T): Schema<Infer<T[number]>>
export function record<V>(value: Schema<V>): Schema<Record<string, V>>
export function email(): StringSchema
export function uuid(): StringSchema
export function url(): StringSchema

export function fromStandardSchema<T>(schema: StandardSchemaV1<unknown, T>): Schema<T>
```

Design constraints:

- [ ] Default object behaviour is **strip unknown keys** on `parse`, and `strict()` opts into erroring. Query strings and JSON bodies both benefit.
- [ ] `parse()` throws exactly one `ValidationError` carrying **all** issues in `details.issues`, never the first one only.
- [ ] `safeParse()` never throws for any input, including `Symbol`, `BigInt`, circular objects, and `Object.create(null)`. Fuzz-tested.
- [ ] `serialize()` is the inverse direction: `Date → string`, `undefined` keys omitted, and it never validates. It is the response path and must be the fastest of the three.
- [ ] `schema.id` is a stable content hash of the schema's JSON Schema output, prefixed with the schema kind — this is what lands in `RouteNode.schemas` and keeps the graph byte-identical across authoring styles.
- [ ] `openapi()` is **not** in phase 1. See [stubs](#8--what-we-deliberately-stub-in-phase-1).

Tests (`packages/data/test/dto/`):

- [ ] `primitives.test.ts` — one describe block per primitive; valid, invalid, and boundary cases
- [ ] `object.test.ts` — nested 4 levels; issue paths are `["user", "address", "zip"]`
- [ ] `infer.test.ts` — type-level tests via `expectTypeOf`; `Infer<typeof CreateUserDTO>` is exactly `{ name: string; email: string; age?: number }`
- [ ] `optional-exact.test.ts` — under `exactOptionalPropertyTypes`, `age?: number` never widens to `number | undefined` in the inferred type
- [ ] `safe-parse-fuzz.test.ts` — 10 000 random values from a generator covering all JS types; `safeParse` never throws
- [ ] `json-schema.test.ts` — output validates against the draft 2020-12 meta-schema; snapshot per schema kind
- [ ] `serialize.test.ts` — `Date` round-trip; extra keys stripped; `passthrough()` keeps them
- [ ] `from-standard-schema.test.ts` — a zod v4 schema and a valibot schema both work behind `Schema<T>` (devDependency only)
- [ ] `bench/parse.bench.ts` — mitata: `CreateUserDTO.safeParse` on a valid 5-field object ≥ 2M ops/s on the CI baseline machine

---

### P1-12 — Config system

**Goal:** typed configuration, validated at startup, with a failure that names every bad variable at once — not the first one.

**Size:** M · **Depends on:** P1-11

Split across two packages, as [CANON §2](../CANON.md#2-package-boundary--exactly-six-public-packages) requires: core owns the runtime registry and the `CONFIG` token; `@latticejs/data/config` owns the authoring helpers, which are built on DTO.

Files (`packages/core/src/config/`):

- [ ] `config-token.ts` — `export const CONFIG = token<unknown>("CONFIG")`
- [ ] `config-spec.ts` — the structural interface core consumes, so core needs no import from data
- [ ] `config-registry.ts` — holds the resolved, frozen config object; registered as a `ValueProvider` on the root container at bootstrap step 4

Files (`packages/data/src/config/`):

- [ ] `define-config.ts` — `defineConfig()`
- [ ] `env.ts` — the `env` builder namespace
- [ ] `env-schema.ts` — `EnvSchema<T>` with `.default()`, `.optional()`, `.secret()`
- [ ] `load-env.ts` — reads `process.env`, applies `.env` files in order `.env` → `.env.local` → `.env.<NODE_ENV>` → `.env.<NODE_ENV>.local`, later wins
- [ ] `redact.ts` — `.secret()` fields print as `***` in the banner, `lattice doctor` and any log line

Public API:

```ts
export interface EnvSchema<T> {
  default(value: T): EnvSchema<T>
  optional(): EnvSchema<T | undefined>
  secret(): EnvSchema<T>
  describe(text: string): EnvSchema<T>
}

export const env: {
  string(name: string): EnvSchema<string>
  number(name: string): EnvSchema<number>
  boolean(name: string): EnvSchema<boolean>
  port(name: string): EnvSchema<number>
  url(name: string): EnvSchema<string>
  enumOf<const T extends readonly string[]>(name: string, ...values: T): EnvSchema<T[number]>
  json<T>(name: string, schema: Schema<T>): EnvSchema<T>
}

export interface ConfigDefinition<T> {
  readonly kind: "config"
  readonly schema: Schema<T>
  load(source?: Readonly<Record<string, string | undefined>>): T   // throws LATTICE_CONFIG_INVALID
}
export function defineConfig<S extends ConfigShape>(shape: S): ConfigDefinition<InferConfig<S>>
```

Usage:

```ts
export const AppConfig = defineConfig({
  database: {
    url: env.string("DATABASE_URL"),
    poolSize: env.number("DB_POOL_SIZE").default(10),
  },
  http: { port: env.port("PORT").default(3000) },
  stripeKey: env.string("STRIPE_KEY").secret(),
})

const app = await Application.create(AppModule, { config: AppConfig })

// anywhere in the app
@Injectable()
class BillingService {
  static deps = [CONFIG] as const
  constructor(private readonly config: Infer<typeof AppConfig>) {}
}
```

Failure output (snapshot-tested):

```text
❌ LATTICE_CONFIG_INVALID

  3 configuration problems:

  DATABASE_URL   missing        (required, string)      — database.url
  DB_POOL_SIZE   "many"         expected a number       — database.poolSize
  PORT           "99999"        expected a port 1–65535 — http.port

  Fix: set these in .env, .env.local or the process environment. See
       docs/guides/configuration.md for the full list this app declares.
```

Tests (`packages/data/test/config/`):

- [ ] `define-config.test.ts` — nested shape infers correctly; `.default()` applies when the variable is absent, not when it is empty string
- [ ] `env-coercion.test.ts` — `"true"/"1"/"yes"` → `true`; `"false"/"0"/"no"` → `false`; anything else is an issue
- [ ] `all-errors.test.ts` — three bad variables produce three lines, not one
- [ ] `dotenv-precedence.test.ts` — the four-file order, with `process.env` always winning
- [ ] `redact.test.ts` — a `.secret()` value never appears in `JSON.stringify(config)`, the banner, or `lattice doctor` output
- [ ] `packages/core/test/config/startup-validation.test.ts` — an invalid config aborts at bootstrap step 4, before any provider is constructed

---

## 5. Work packages — HTTP

### P1-13 — HTTP adapter interface and Node adapter

**Goal:** an adapter seam narrow enough that Fastify/Express/Bun adapters (phase 2+) are 200-line files, and a built-in Node `http` adapter that is the default and has no dependencies.

**Size:** M · **Depends on:** P1-10

Files (`packages/http/src/adapter/`):

- [ ] `http-adapter.ts` — the interface
- [ ] `node-http-adapter.ts` — the built-in default
- [ ] `lattice-request.ts` — the normalized request the pipeline sees
- [ ] `lattice-response.ts` — the normalized response writer
- [ ] `read-body.ts` — length-limited stream reader
- [ ] `headers.ts` — case-insensitive header view over the raw headers, no copying

Public API:

```ts
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"

export interface LatticeRequest {
  readonly method: HttpMethod
  readonly url: string
  readonly path: string
  readonly rawQuery: string
  header(name: string): string | undefined
  readonly headers: Iterable<readonly [string, string]>
  rawBody(limitBytes: number): Promise<Uint8Array>
  readonly remoteAddress: string | undefined
}

export interface LatticeResponse {
  status(code: number): this
  header(name: string, value: string): this
  send(body: string | Uint8Array | null): void
  readonly sent: boolean
}

export interface HttpAdapter {
  readonly name: string
  listen(options: { port: number; host: string }, handler: AdapterHandler): Promise<ListeningInfo>
  close(): Promise<void>
}
export type AdapterHandler = (req: LatticeRequest, res: LatticeResponse) => void | Promise<void>

export function nodeHttpAdapter(options?: { maxBodyBytes?: number; keepAliveTimeout?: number }): HttpAdapter
```

Constraints:

- [ ] Users never import adapter types. `Application.create` picks `nodeHttpAdapter()` unless `http.adapter` is set in options.
- [ ] `LatticeRequest` is a thin wrapper over `IncomingMessage` with **no** eager parsing: no body read, no query parse, no header copy. Everything is lazy, because A4 is a 15% budget and eager work is where frameworks lose it.
- [ ] `maxBodyBytes` default 1 MiB → `PAYLOAD_TOO_LARGE`.
- [ ] Adapter errors become `LATTICE_ADAPTER_FAILURE` with the adapter name.

Tests (`packages/http/test/adapter/`):

- [ ] `node-http-adapter.test.ts` — listens on port 0, serves, closes; `close()` during an in-flight request drains it
- [ ] `read-body.test.ts` — exactly-at-limit passes, one byte over is `PAYLOAD_TOO_LARGE`, chunked encoding works, aborted request rejects
- [ ] `headers.test.ts` — `header("Content-Type") === header("content-type")`; no array allocation for a 20-header request (asserted with a counting proxy)
- [ ] `adapter-contract.test.ts` — a shared conformance suite exported from `packages/http/test/adapter/conformance.ts` so every future adapter runs it. 22 assertions.

---

### P1-14 — Radix router

**Goal:** our own tree, so route metadata exists in the graph before any adapter is bound, and so matching is O(path segments) with zero allocation on the hot path.

**Size:** L · **Depends on:** P1-13

Files (`packages/http/src/router/`):

- [ ] `radix-tree.ts` — the tree, insert and lookup
- [ ] `router.ts` — the public `Router` facade, per-method trees
- [ ] `path-parser.ts` — splits a path pattern into static / param / wildcard segments
- [ ] `route-match.ts` — the match result with params
- [ ] `normalize-path.ts` — trailing slash, duplicate slash, case rules
- [ ] `route-conflict.ts` — detects and reports conflicts at insert time
- [ ] `param-decode.ts` — percent-decoding, only when a param is actually present

Public API:

```ts
export interface RouteMatch {
  readonly node: RouteNode
  readonly params: Readonly<Record<string, string>>
}

export interface Router {
  add(node: RouteNode, handler: CompiledHandler): void
  find(method: HttpMethod, path: string): RouteMatch | null
  allowedMethods(path: string): readonly HttpMethod[]
  freeze(): void
  readonly routes: readonly RouteNode[]
}
export function createRouter(): Router
```

Matching rules, in priority order:

1. Static segment (`/users/me`)
2. Parameter segment (`/users/:id`)
3. Wildcard (`/files/*path`), always last, only as the final segment

- [ ] Path normalization: trailing slashes are stripped except for the root `/`; `//` collapses; matching is case-sensitive for paths, case-insensitive for the method.
- [ ] Conflicts throw `LATTICE_ROUTE_CONFLICT` at `add()`, naming both handlers and their files.
- [ ] `freeze()` is called at bootstrap step 9; `add()` afterwards throws.
- [ ] Lookup allocates a params object **only** when the matched route has parameters.

Tests (`packages/http/test/router/`):

- [ ] `radix-insert.test.ts` — 500 routes insert; tree depth and node count assertions
- [ ] `priority.test.ts` — `/users/me` beats `/users/:id`; `/files/a/b` matches `/files/*path` with `path === "a/b"`
- [ ] `params.test.ts` — multi-param `/orgs/:org/repos/:repo`; percent-decoded `%2F` stays literal in the param value
- [ ] `normalize.test.ts` — the full trailing/duplicate-slash matrix, 12 cases
- [ ] `conflict.test.ts` — duplicate `GET /users/:id` throws; `GET` vs `POST` on the same path does not
- [ ] `allowed-methods.test.ts` — `POST /users` when only `GET /users` exists yields `405` with `Allow: GET`
- [ ] `bench/router.bench.ts` — mitata over a 200-route table: median lookup ≤ 350 ns, zero allocations for a static route (measured with `--expose-gc` heap deltas)

---

### P1-15 — Request pipeline

**Goal:** the ordered stage machine from [CANON §7](../CANON.md#7-http), with `onError` at every stage, not a middleware pile.

**Size:** L · **Depends on:** P1-14, P1-18

Files (`packages/http/src/pipeline/`):

- [ ] `pipeline.ts` — the stage runner
- [ ] `stage.ts` — the `Stage` interface
- [ ] `stages/context-stage.ts` — creates request container + `ctx`, assigns `requestId`
- [ ] `stages/auth-stage.ts` — phase 1: a no-op pass-through with the seam in place
- [ ] `stages/authz-stage.ts` — phase 1: no-op with the seam in place
- [ ] `stages/validation-stage.ts` — binding + DTO validation (P1-17)
- [ ] `stages/rate-limit-stage.ts` — phase 1: no-op with the seam in place
- [ ] `stages/transaction-stage.ts` — phase 1: no-op with the seam in place
- [ ] `stages/handler-stage.ts` — invokes the compiled handler
- [ ] `stages/serialization-stage.ts` — DTO `serialize()` or JSON fallback
- [ ] `stages/response-stage.ts` — status, headers, write
- [ ] `error-filter.ts` — maps any thrown value to the wire format
- [ ] `compile-pipeline.ts` — builds a closed-over chain **once per route at bootstrap**, not per request

Public API:

```ts
export interface Stage {
  readonly name: PipelineStageName
  run(ctx: RequestContext, next: () => Promise<void>): Promise<void>
}
export type PipelineStageName =
  | "context" | "auth" | "authz" | "validation" | "rateLimit"
  | "transaction" | "handler" | "serialization" | "response"

export function compilePipeline(route: RouteNode, stages: readonly Stage[]): CompiledHandler
export type CompiledHandler = (req: LatticeRequest, res: LatticeResponse) => Promise<void>
```

Performance rule that makes A4 reachable:

- [ ] The stage chain is **compiled per route at bootstrap** into a nested closure. There is no array iteration, no `reduce`, and no stage lookup per request. No-op stages are **elided entirely** from the compiled chain, so a phase-1 route with no auth, no authz, no rate limit and no transaction compiles down to `context → validation → handler → serialization → response` — five closures.
- [ ] The request container is created lazily: if no route in the app declares a `Request`-scoped provider, `context-stage` skips container creation and reuses a shared frozen `ctx` skeleton. Determined once, at bootstrap, from the graph.

Error handling:

- [ ] Every stage is wrapped so a throw is caught, tagged with the stage name, and routed to `error-filter.ts`. The stage name lands in the log line, never in the response body.
- [ ] `AppError` → its own `status` + `code`. Unknown throws → `500 INTERNAL_ERROR` with a generic message; the original is logged with the `requestId`.
- [ ] The request container is disposed in a `finally`, on every path.

Tests (`packages/http/test/pipeline/`):

- [ ] `stage-order.test.ts` — a recording stage at every position asserts the exact order
- [ ] `error-at-each-stage.test.ts` — parameterized over all 9 stages: a throw at stage N runs the error filter, disposes the container, and returns the right status
- [ ] `elision.test.ts` — a phase-1 route's compiled chain has exactly 5 links (asserted via an exported debug introspection under `src/internal/`)
- [ ] `dispose-always.test.ts` — container disposed on success, on `AppError`, on unknown throw, and on client disconnect
- [ ] `bench/pipeline.bench.ts` — compiled chain overhead over a bare handler ≤ 8 µs/request

---

### P1-16 — Controller and functional route authoring

**Goal:** both authoring forms from [CANON §7](../CANON.md#7-http), lowering to identical `RouteNode`s. This is the second half of the A2 proof.

**Size:** M · **Depends on:** P1-15

Files (`packages/http/src/controller/`):

- [ ] `define-controller.ts` — `defineController()`
- [ ] `controller-decorator.ts` — `@Controller(path)`
- [ ] `method-decorators.ts` — `@Get @Post @Put @Patch @Delete @Head @Options`
- [ ] `route-registry.ts` — per-class method metadata, keyed by `ClassMethodDecoratorContext.name`
- [ ] `lower-controller.ts` — controller → `RouteNode[]` + `CompiledHandler[]`

Files (`packages/http/src/functional/`):

- [ ] `route.ts` — the `route.get/post/...` builders
- [ ] `define-route.ts` — the underlying `defineRoute()`
- [ ] `handler.ts` — `handler()` wrapper that types the ctx argument
- [ ] `validate.ts` — `validate({ body, params, query })` schema attachment

Public API:

```ts
export function Controller(path?: string): (value: Constructor<unknown>, ctx: ClassDecoratorContext) => void
export function Get(path?: string): MethodDecorator
export function Post(path?: string): MethodDecorator
// … Put, Patch, Delete, Head, Options

export interface ControllerDefinition {
  readonly kind: "controller"
  readonly name: string
  readonly path: string
  readonly inject: readonly Token<unknown>[]
  readonly routes: readonly RouteDefinition[]
}
export function defineController(spec: {
  name: string
  path?: string
  inject?: readonly Token<unknown>[]
  routes: (...deps: never[]) => readonly RouteDefinition[]
}): ControllerDefinition

export interface RouteDefinition {
  readonly method: HttpMethod
  readonly path: string
  readonly name: string
  readonly schemas: { body?: Schema<unknown>; params?: Schema<unknown>; query?: Schema<unknown>; response?: Schema<unknown> }
  readonly handle: (ctx: RequestContext) => unknown | Promise<unknown>
}

export const route: {
  get(path: string, ...steps: RouteStep[]): RouteDefinition
  post(path: string, ...steps: RouteStep[]): RouteDefinition
  // … put, patch, delete, head, options
}
export function validate(schemas: { body?: Schema<unknown>; params?: Schema<unknown>; query?: Schema<unknown> }): RouteStep
export function handler<T>(fn: (ctx: RequestContext) => T | Promise<T>): RouteStep
```

Both forms in one file, for the docs and the equivalence test:

```ts
// class form
@Controller("/users")
class UserController {
  static deps = [UserService] as const
  constructor(private readonly users: UserService) {}

  @Get("/:id")
  getUser(ctx: RequestContext) {
    return this.users.getUser(ctx.params.id as string)
  }
}

// functional form — same RouteNode
const UserController = defineController({
  name: "UserController",
  path: "/users",
  inject: [UserService],
  routes: (users: UserService) => [
    route.get("/:id",
      validate({ params: dto({ id: uuid() }) }),
      handler((ctx) => users.getUser(ctx.params.id)),
    ),
  ],
})
```

Lowering rules for A2:

- [ ] `RouteNode.handler` is `"<ControllerName>.<methodName>"` in the class form, and `"<ControllerName>.<routeName>"` in the functional form, where `routeName` defaults to the handler function's `name`, falling back to `anonymous#<index>`. Documented so authors of decorator-free twins can match.
- [ ] Path joining: controller path + route path, normalized once, so `"/users"` + `"/"` = `"/users"` and `"/users"` + `"/:id"` = `"/users/:id"`.
- [ ] Method decorators with no path argument mean `"/"`.

Tests (`packages/http/test/controller/`):

- [ ] `controller-decorator.test.ts` — `@Controller`/`@Get` produce a `ControllerDefinition` deep-equal to the hand-written `defineController`
- [ ] `path-join.test.ts` — 10-case matrix of controller path × route path
- [ ] `route-order.test.ts` — routes appear in the graph sorted by `id`, so declaration order in the class body is irrelevant
- [ ] `handler-name.test.ts` — named function, arrow assigned to a const, and true anonymous all get the documented names

---

### P1-17 — Binding and DTO validation

**Goal:** body, params, query and headers reach the handler as typed values, and a validation failure is one `422` with every issue in it.

**Size:** M · **Depends on:** P1-16, P1-11

Files (`packages/http/src/binding/`):

- [ ] `bind-body.ts` — content-type dispatch → parse → schema
- [ ] `bind-params.ts` — router params → schema (params are always strings pre-coercion)
- [ ] `bind-query.ts` — query string parse → schema
- [ ] `bind-headers.ts` — declared headers only
- [ ] `parse-query.ts` — our own parser: repeated keys → array, `a[b]=1` → nested, no prototype pollution
- [ ] `coerce.ts` — string → number/boolean/date coercion, applied only when the target schema asks for it
- [ ] `body-parsers/json.ts`, `body-parsers/urlencoded.ts`, `body-parsers/text.ts`
- [ ] `validation-error.ts` — `ValidationError extends AppError` with `code = "VALIDATION_FAILED"`, `status = 422`

Public API:

```ts
export class ValidationError extends AppError {
  readonly code = "VALIDATION_FAILED"
  readonly status = 422
  readonly issues: readonly Issue[]
  constructor(source: "body" | "params" | "query" | "headers", issues: readonly Issue[])
}
```

Wire shape of a validation failure:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request body is invalid",
    "requestId": "req_01J8XN2H4K",
    "details": {
      "source": "body",
      "issues": [
        { "path": ["email"], "code": "invalid_format", "message": "Expected a valid email address" },
        { "path": ["age"], "code": "invalid_type", "message": "Expected number, received string" }
      ]
    }
  }
}
```

Rules:

- [ ] All four sources are validated in the **validation** stage, and all four contribute issues to **one** error. A request with a bad param and a bad body field gets one 422 with both.
- [ ] Coercion is schema-directed: `number()` coerces `"42"`, `boolean()` coerces `"true"`, `date()` coerces an ISO string. `string()` never coerces. Bodies from JSON are **not** coerced — a JSON `"42"` for a `number()` field is an error, because JSON has types.
- [ ] Query parsing rejects `__proto__`, `constructor` and `prototype` keys outright.
- [ ] A route with no `body` schema does not read the body at all. Not reading is the fast path.
- [ ] Unsupported content type → `415`, listing what is supported.

Tests (`packages/http/test/binding/`):

- [ ] `bind-body.test.ts` — JSON, urlencoded, text; malformed JSON → 400 `INVALID_JSON`, not a 500
- [ ] `bind-query.test.ts` — `?tag=a&tag=b` → `["a","b"]`; `?page=2` coerces to `2` for `number()`; `?__proto__[x]=1` is rejected
- [ ] `bind-params.test.ts` — `/users/abc` against `params: dto({ id: uuid() })` → 422 with path `["id"]`
- [ ] `multi-source-issues.test.ts` — bad param + bad body field → one 422 with two issues and two `source` groupings
- [ ] `no-schema-no-read.test.ts` — a schema-free route never touches `req.rawBody` (asserted with a spy)
- [ ] `coercion-matrix.test.ts` — 20 cases across source × schema kind
- [ ] `prototype-pollution.test.ts` — five attack payloads across body and query

---

### P1-18 — Request context and AsyncLocalStorage propagation

**Goal:** the `ctx` object from [CANON §6](../CANON.md#6-application-context), passed explicitly as the documented default, available implicitly through ALS for logging and correlation.

**Size:** M · **Depends on:** P1-10

Files (`packages/core/src/context/`):

- [ ] `context.ts` — the `Context` interface (surface-agnostic)
- [ ] `async-context.ts` — the `AsyncLocalStorage` instance and accessors
- [ ] `request-id.ts` — `req_` + 24-char base32 monotonic id generator
- [ ] `logger.ts` — a minimal structured logger interface + default JSON console logger
- [ ] `noop-fields.ts` — typed absences for fields a surface does not have

Files (`packages/http/src/context/`):

- [ ] `request-context.ts` — the HTTP-shaped `RequestContext`
- [ ] `create-request-context.ts` — the per-request builder used by `context-stage`

Public API:

```ts
export interface Context {
  readonly requestId: string
  readonly traceId: string | undefined
  readonly spanId: string | undefined
  readonly logger: Logger
  readonly container: Container
  readonly user: unknown | undefined
  readonly tenant: string | undefined
}

export interface RequestContext extends Context {
  readonly request: LatticeRequest
  readonly response: LatticeResponse
  readonly params: Readonly<Record<string, unknown>>
  readonly query: Readonly<Record<string, unknown>>
  readonly body: unknown
  readonly route: RouteNode
}

export function getContext(): Context               // throws LATTICE_NO_ACTIVE_CONTEXT outside a request
export function tryGetContext(): Context | undefined
export function runInContext<T>(ctx: Context, fn: () => T): T
```

Rules:

- [ ] The explicit form is the documented default in every guide, because it is testable without ALS.
- [ ] ALS exists so `ctx.logger` and future observability get `requestId`/`traceId` without threading. `getContext()` outside a request is an error with a fix line pointing at the explicit form.
- [ ] `traceId`/`spanId` are `undefined` in phase 1 unless a `traceparent` header is present, in which case they are parsed from it. Full OTel is phase 2.
- [ ] `requestId` is taken from the `x-request-id` header when present and well-formed (≤ 64 chars, `[A-Za-z0-9_-]`), otherwise generated.
- [ ] ALS is entered **once** per request, in `context-stage`, and never re-entered. Measured cost budget: ≤ 1.5 µs/request.

Tests:

- [ ] `packages/core/test/context/async-context.test.ts` — a context survives `await`, `setTimeout`, `queueMicrotask`, and a promise chain 5 deep
- [ ] `packages/core/test/context/leak.test.ts` — 10 000 sequential contexts; `AsyncLocalStorage.getStore()` after the run is `undefined` and heap growth is < 1 MiB
- [ ] `packages/core/test/context/request-id.test.ts` — 1M ids, zero collisions, lexicographically increasing
- [ ] `packages/http/test/context/inherit-request-id.test.ts` — valid `x-request-id` inherited; a 300-char one is replaced
- [ ] `packages/http/test/context/concurrent.test.ts` — 200 concurrent requests each see their own `requestId` inside a nested async call

---

## 6. Work packages — CLI, devtools and release

### P1-19 — CLI skeleton

**Goal:** the `lattice` binary with seven working commands, argument parsing we own, and output that is a product surface.

**Size:** L · **Depends on:** P1-10, P1-23

Files (`packages/cli/src/`):

- [ ] `bin.ts` — the `#!/usr/bin/env node` shim, wired to `package.json#bin`
- [ ] `cli.ts` — argv → command dispatch, `--help`, `--version`
- [ ] `parse-args.ts` — our own parser over `node:util parseArgs`; no dependency
- [ ] `commands/new.ts` — scaffold a project (P1-20)
- [ ] `commands/dev.ts` — watch + restart (P1-21)
- [ ] `commands/build.ts` — emit `dist/graph.json`, `routes.json`, `providers.json`, `schemas.json` + compiled output
- [ ] `commands/start.ts` — run a built app, reading `dist/graph.json` instead of rediscovering
- [ ] `commands/graph.ts` — `--format=tree|json|mermaid`
- [ ] `commands/routes.ts` — the route table
- [ ] `commands/doctor.ts` — the diagnostic run
- [ ] `commands/modules.ts` — the module tree
- [ ] `runtime/load-app.ts` — imports the user's entry, gets the `Application` without listening
- [ ] `runtime/project-root.ts` — finds `lattice.config.ts` / `package.json`
- [ ] `runtime/entry-resolution.ts` — `src/main.ts` by default, overridable
- [ ] `ui/symbols.ts` — `✓ ⚠ ❌`, ASCII fallback when `!process.stdout.isTTY`
- [ ] `ui/colors.ts` — ANSI, respecting `NO_COLOR` and `FORCE_COLOR`
- [ ] `ui/table.ts` — column-aligned table writer
- [ ] `ui/tree.ts` — the `├──` tree writer

Command contracts:

| Command | Behaviour | Exit codes |
| ------- | --------- | ---------- |
| `lattice new <name>` | scaffolds from a template, runs `pnpm i`, prints next steps | 0, 1 on existing non-empty dir |
| `lattice dev` | builds the graph, starts the app, watches, restarts | 0 on clean exit, 1 on bootstrap failure |
| `lattice build` | typechecks, bundles, writes 4 JSON artefacts to `dist/` | 0, 1 on validation error |
| `lattice start` | runs `dist/`, refuses if `dist/graph.json` is missing or stale | 0, 1, 2 if not built |
| `lattice graph [--format]` | tree (default), json, mermaid | 0, 1 on invalid graph |
| `lattice routes` | method / path / handler / module / schemas table | 0 |
| `lattice doctor` | runs all rules, ordered by severity | 0 if no errors, 1 if any error, 0 with warnings |
| `lattice modules` | module tree with provider and route counts | 0 |
| `lattice generate <kind> <name>` | module / controller / service / dto file scaffolds | 0, 1 on collision |

Output samples that are snapshot-tested:

```text
$ lattice routes

  METHOD  PATH             HANDLER                  MODULE  SCHEMAS
  GET     /users           UserController.findAll   users   —
  GET     /users/:id       UserController.getUser   users   params
  POST    /users           UserController.create    users   body, response

  3 routes in 1 module
```

```text
$ lattice doctor

  ❌ 1 error

  LATTICE_PRIVATE_PROVIDER   billing → users/UserRepository
    Module "billing" resolves UserRepository, which is private to module "users".
    Fix: add UserRepository to `exports` of module "users", or depend on UserService.

  ⚠ 2 warnings

  LATTICE_UNUSED_PROVIDER    users/UserMapper
    Never injected and not exported.
    Fix: delete it, or export it if another module should use it.

  LATTICE_WIDE_EXPORTS       users exports 5 of 6 providers
    A module that exports almost everything has no boundary.
    Fix: export only what other modules consume — currently UserService is enough.

  ✓ configuration valid    ✓ 0 cycles    ✓ 12 routes valid    ✓ 8 schemas valid

  checked 4 modules, 14 providers, 12 routes in 41 ms
```

Tests (`packages/cli/test/`):

- [ ] `parse-args.test.ts` — flags, `--format=x` and `--format x`, `--`, unknown flag errors naming the closest match
- [ ] `commands/routes.test.ts` — snapshot against a fixture app
- [ ] `commands/graph.test.ts` — the mermaid output parses as valid mermaid (regex + node/edge count); the json output equals `serializeGraph()` byte for byte
- [ ] `commands/doctor.test.ts` — snapshot with 1 error + 2 warnings; exit code 1
- [ ] `commands/build.test.ts` — the four artefacts exist and `dist/graph.json` matches the runtime graph exactly
- [ ] `commands/start-stale.test.ts` — a `dist/graph.json` older than the newest `src/**` file exits 2 with "run lattice build"
- [ ] `ui/no-color.test.ts` — `NO_COLOR=1` output contains no ANSI escape

---

### P1-20 — Project templates for `lattice new`

**Goal:** `lattice new my-api && cd my-api && pnpm dev` works on a clean machine in under 60 seconds and produces an app that already demonstrates DI, a DTO, a config, and two routes.

**Size:** M · **Depends on:** P1-19

Files (`packages/cli/src/templates/`):

- [ ] `registry.ts` — template name → files, with a checksum test so templates can't rot silently
- [ ] `render.ts` — `{{name}}`, `{{packageManager}}`, `{{latticeVersion}}` substitution, nothing more (no template engine dependency)
- [ ] `minimal/**` — the default: one module, one service, one controller, two routes
- [ ] `rest-api/**` — three modules, DTO-validated CRUD, config, error mapping
- [ ] `library/**` — a package that exports a `defineModule()` for consumption by an app

`minimal` template contents:

```text
my-api/
├── src/
│   ├── main.ts               Application.create + listen
│   ├── app.module.ts         root module
│   ├── config.ts             defineConfig with PORT
│   └── users/
│       ├── users.module.ts
│       ├── user.service.ts
│       ├── user.controller.ts
│       └── user.dto.ts
├── test/
│   └── users.test.ts         one passing integration test
├── .env.example
├── .gitignore
├── lattice.config.ts
├── package.json
├── tsconfig.json
└── README.md
```

- [ ] `tsconfig.json` in every template sets `experimentalDecorators: false` and `emitDecoratorMetadata: false` explicitly, with a comment saying why ([CANON §4](../CANON.md#decorator-decision-important)).
- [ ] `package.json` scripts: `dev: lattice dev`, `build: lattice build`, `start: lattice start`, `test: vitest`.
- [ ] Detects the invoking package manager from `npm_config_user_agent`; falls back to pnpm.

Tests (`packages/cli/test/templates/`):

- [ ] `render.test.ts` — substitution, and a test that no rendered file still contains `{{`
- [ ] `smoke.test.ts` — for each of the three templates, in a temp dir: install with the workspace versions linked, `lattice build`, `lattice routes`, run the template's own test. Tagged `@slow`, runs on CI and on `pnpm test:full`.
- [ ] `checksum.test.ts` — a manifest of file hashes so an accidental template edit shows up in review

---

### P1-21 — Dev server with watch and restart

**Goal:** sub-second feedback. Save a file, see the app back up, with a clean summary and no zombie processes.

**Size:** M · **Depends on:** P1-19

Files (`packages/cli/src/dev/`):

- [ ] `dev-server.ts` — the supervisor
- [ ] `watcher.ts` — `fs.watch` recursive with a debounce; ignores `node_modules`, `dist`, `.git`, dotfiles
- [ ] `debounce.ts` — trailing-edge, 80 ms
- [ ] `child-process.ts` — spawns the app in a child process with an IPC channel
- [ ] `restart.ts` — graceful `SIGTERM` → wait `shutdownTimeoutMs` → `SIGKILL`
- [ ] `port-guard.ts` — detects `EADDRINUSE` and reports which PID holds the port
- [ ] `error-overlay.ts` — renders a bootstrap failure in the terminal without scrolling the useful part away

Behaviour:

- [ ] Restart on any change under the project's `include` paths; do not restart on `.md`, `.log`, or editor swap files.
- [ ] The child process runs the app; the supervisor never imports user code, so a user crash can never take down the watcher.
- [ ] A bootstrap error keeps the watcher alive, prints the diagnostic, and waits for the next save.
- [ ] Restart budget: from file-save to "server running" ≤ 900 ms for the `minimal` template on the CI baseline machine. Asserted in `benchmarks/dev-restart/`.
- [ ] On `SIGINT`, the supervisor forwards to the child, waits, then exits. No orphaned processes — verified by a test that checks the process table.

Restart output:

```text
  ✓ restarted in 412ms   (src/users/user.service.ts)
  ✓ 2 modules   ✓ 1 provider   ✓ 1 controller   ✓ 1 route
```

Tests (`packages/cli/test/dev/`):

- [ ] `watcher.test.ts` — 5 rapid saves produce exactly 1 restart
- [ ] `restart.test.ts` — the child exits and a new one listens on the same port with no `EADDRINUSE`
- [ ] `error-recovery.test.ts` — introduce a cycle → error printed, watcher alive; remove it → app boots
- [ ] `orphan.test.ts` — `SIGINT` leaves no child process
- [ ] `ignore.test.ts` — touching `README.md` does not restart

---

### P1-22 — Startup summary banner

**Goal:** the exact output in [CANON §17](../CANON.md#phase-1-mvp-acceptance), byte for byte, plus a sensible expansion for larger apps.

**Size:** S · **Depends on:** P1-10, P1-19

Files:

- [ ] `packages/core/src/application/summary.ts` — computes `StartupSummary` from the graph and timings
- [ ] `packages/cli/src/ui/banner.ts` — renders it

Public API:

```ts
export interface StartupSummary {
  readonly modules: number
  readonly providers: number
  readonly controllers: number
  readonly routes: number
  readonly bootMs: number
  readonly listening: ListeningInfo | null
  readonly warnings: readonly Diagnostic[]
}
export function summarize(app: Application, bootMs: number): StartupSummary
```

Rules:

- [ ] The exact acceptance output is produced when counts are `2/1/1/1` and there are no warnings. A snapshot test compares against the literal from CANON, whitespace included.
- [ ] Pluralization: `1 module` / `2 modules`, and so on for all four counters.
- [ ] With warnings present, a `⚠ 2 warnings — run lattice doctor` line is appended. It never replaces the ✓ lines.
- [ ] `bootMs` is appended only when `> 100`, which means the acceptance output stays clean while a slow app self-reports.
- [ ] Non-TTY output drops colour and uses `[ok]`, `[warn]`, `[err]` instead of the symbols.

Tests:

- [ ] `packages/cli/test/ui/banner.test.ts` — the CANON literal, byte-identical
- [ ] `banner-plural.test.ts` — 1 vs 2 for each counter
- [ ] `banner-warnings.test.ts` — the warning line appears and the ✓ lines survive
- [ ] `banner-non-tty.test.ts` — ASCII fallback

---

### P1-23 — Devtools graph readers

**Goal:** the minimum `@latticejs/devtools` that `lattice graph`, `lattice routes`, `lattice modules` and `lattice doctor` consume. It reads the graph and nothing else — it must not import `http`, `data` or `events` ([CANON §2](../CANON.md#dependency-rules-enforced-in-ci)).

**Size:** M · **Depends on:** P1-06

Files (`packages/devtools/src/`):

- [ ] `graph/read-graph.ts` — loads a graph from a live `Application` or from `dist/graph.json`
- [ ] `graph/to-tree.ts` — the ASCII tree renderer
- [ ] `graph/to-mermaid.ts` — `graph TD` output with module subgraphs
- [ ] `graph/to-json.ts` — passthrough to `serializeGraph`
- [ ] `routes/route-table.ts` — the row model behind `lattice routes`
- [ ] `modules/module-tree.ts` — the row model behind `lattice modules`
- [ ] `doctor/run-doctor.ts` — runs the validator rules plus the devtools-only rules below
- [ ] `doctor/rules/wide-exports.ts` — warns when a module exports > 60% of its providers
- [ ] `doctor/rules/god-module.ts` — warns when a module has > 20 providers
- [ ] `doctor/rules/orphan-module.ts` — warns when a module is imported by nothing and is not the root
- [ ] `doctor/rules/deep-imports.ts` — warns when the import chain exceeds depth 6
- [ ] `doctor/severity-order.ts` — errors first, then warnings, each group sorted by module name

Public API:

```ts
export function readGraph(source: Application | string): Promise<ApplicationGraph>
export function toMermaid(graph: ApplicationGraph, options?: { subgraphs?: boolean }): string
export function toTree(graph: ApplicationGraph): string
export function routeTable(graph: ApplicationGraph): readonly RouteRow[]
export function runDoctor(graph: ApplicationGraph, config?: unknown): Promise<DoctorReport>

export interface DoctorReport {
  readonly errors: readonly Diagnostic[]
  readonly warnings: readonly Diagnostic[]
  readonly checked: { modules: number; providers: number; routes: number; schemas: number }
  readonly durationMs: number
}
```

Tests (`packages/devtools/test/`):

- [ ] `to-mermaid.test.ts` — a 4-module fixture produces stable output; running it twice is identical
- [ ] `to-tree.test.ts` — snapshot matching the `raw.md` tree shape (`├──`, `└──`)
- [ ] `doctor-rules.test.ts` — one fixture per rule, asserting the code, the severity and a non-empty fix
- [ ] `severity-order.test.ts` — errors always precede warnings regardless of insertion order
- [ ] `no-cross-imports.test.ts` — a source scan asserting devtools imports only `@latticejs/core`

---

### P1-24 — Graph equivalence harness (acceptance clause A2)

**Goal:** make "byte-identical `graph.json` between decorator and decorator-free forms" a test that runs on every commit, not an aspiration.

**Size:** M · **Depends on:** P1-16, P1-05

Files:

- [ ] `packages/core/test/acceptance/graph-equivalence.test.ts` — the driver
- [ ] `packages/core/test/fixtures/equivalence/<case>/decorated.ts` — the decorator form
- [ ] `packages/core/test/fixtures/equivalence/<case>/declarative.ts` — the `defineX` form
- [ ] `packages/core/test/fixtures/equivalence/<case>/expected-graph.json` — the committed golden file
- [ ] `tools/equivalence-runner.ts` — shared by the test and by `pnpm equivalence:update`

The driver, for each fixture case, asserts:

1. `serializeGraph(buildGraph(decorated))` === `serializeGraph(buildGraph(declarative))` — string equality, not deep-equal.
2. Both equal the committed `expected-graph.json` byte for byte, so an unintended graph change shows up as a reviewable diff.
3. Building the decorated form 20 times produces 20 identical strings (determinism under repeated module evaluation).

Fixture cases to ship (each is a directory):

- [ ] `mvp` — the CANON §17 program and its twin. This is acceptance clause A2 itself.
- [ ] `nested-modules` — 4 modules, 2 levels of import, one re-export
- [ ] `all-provider-forms` — value, class, factory, existing, conditional
- [ ] `all-scopes` — one provider per scope
- [ ] `routes-with-schemas` — body, params, query and response DTOs on one route
- [ ] `multi-controller` — two controllers in one module, six routes
- [ ] `declaration-order` — the same app with `providers` and `controllers` arrays shuffled

- [ ] Any PR that changes graph output must update the golden files in the same commit; CI fails otherwise. This is the mechanism that makes the graph a stable contract rather than an implementation detail.

---

### P1-25 — Benchmarks and performance gates (acceptance clauses A3, A4)

**Goal:** turn the two numbers in [CANON §16](../CANON.md#16-quality-bars-non-negotiable) into CI gates that fail a PR.

**Size:** M · **Depends on:** P1-17, P1-22

Files (`benchmarks/`):

- [ ] `cold-start/index.ts` — spawns the MVP example 30 times, measures process start → `onApplicationReady`, reports p50 and p95
- [ ] `http-overhead/lattice-server.ts` — the MVP route on LatticeJS
- [ ] `http-overhead/raw-node-server.ts` — the same response from bare `node:http`
- [ ] `http-overhead/run.ts` — autocannon, 30 s, 100 connections, 4 workers, after a 5 s warm-up
- [ ] `micro/router.bench.ts`, `micro/container.bench.ts`, `micro/dto.bench.ts` — mitata
- [ ] `dev-restart/index.ts` — file-save → listening, 20 iterations
- [ ] `gate.ts` — reads the results, compares to `benchmarks/budgets.json`, exits 1 on a breach
- [ ] `budgets.json` — the committed budgets

Budgets for phase 1:

| Metric | Budget | Gate |
| ------ | ------ | ---- |
| Cold start, MVP example, p95 | **< 100 ms** | hard fail |
| HTTP throughput vs raw `node:http` | **≥ 85%** (i.e. < 15% overhead) | hard fail |
| HTTP p99 latency delta vs raw | ≤ 0.8 ms | hard fail |
| Router lookup, 200-route table, median | ≤ 350 ns | hard fail |
| `container.resolve` singleton, median | ≤ 40 ns | hard fail |
| `safeParse` 5-field object | ≥ 2M ops/s | warn, fail at 30% regression |
| `lattice dev` restart, minimal template | ≤ 900 ms | warn |
| `@latticejs/core` min+gzip bundle | ≤ 45 kB | hard fail |

- [ ] The gate compares against `budgets.json`, not against the previous run, so results are reproducible and a slow CI runner does not create phantom failures. Runner variance is handled by running on a dedicated CI label and taking p95 of 30 runs.
- [ ] A budget change requires a PR that edits `budgets.json` with a justification in the description. That makes performance regressions a conscious decision.

Tests:

- [ ] `benchmarks/test/gate.test.ts` — a synthetic result set over budget exits 1; under budget exits 0

---

### P1-26 — Examples, docs and the alpha release

**Goal:** someone outside the team can install it and be productive.

**Size:** M · **Depends on:** everything

- [ ] `examples/rest-api/` — the full CRUD example: 3 modules, DTO validation, config, typed errors, 12 routes. It is also the benchmark target and the `lattice new rest-api` template source of truth.
- [ ] `examples/rest-api/README.md` — what each file demonstrates, in the order to read them
- [ ] `docs/guides/getting-started.md` — install → first route in under 10 minutes
- [ ] `docs/guides/dependency-injection.md` — scopes, providers, visibility, the five error messages
- [ ] `docs/guides/http.md` — controllers, functional routes, pipeline, binding
- [ ] `docs/guides/contracts.md` — DTOs end to end
- [ ] `docs/guides/configuration.md` — `defineConfig` and startup validation
- [ ] `docs/packages/{core,http,data,cli,devtools}.md` — the API references cross-linked from this plan
- [ ] `docs/adr/0001-tc39-decorators.md` — records [CANON §4](../CANON.md#decorator-decision-important) with the reasoning and the alternatives
- [ ] `docs/adr/0002-own-schema-core.md` — records why we ship a schema core rather than depend on zod
- [ ] `docs/adr/0003-graph-as-ir.md` — records the graph-first architecture
- [ ] `.changeset/` — one changeset covering the initial release
- [ ] Publish `1.0.0-alpha.1` for all six packages plus `latticejs`, in lockstep

---

## 7. 12-week sequencing

Two engineers: **A** owns core + data, **B** owns http + cli + devtools. Weeks are calendar weeks; the milestone column is the gate that must be green before the next week starts.

| Week | Engineer A (core / data) | Engineer B (http / cli / devtools) | Gate at end of week |
| ---- | ------------------------ | ---------------------------------- | ------------------- |
| 1 | P1-01 repo, toolchain, CI, dep-check scripts | P1-01 pairing on package scaffolds; `benchmarks/` skeleton | `pnpm build test lint` green on clean clone |
| 2 | P1-02 errors + diagnostics; P1-03 tokens/providers | P1-11 DTO primitives + object combinator | 18 error codes registered; `dto({ name: string() })` parses |
| 3 | P1-04 metadata layer, both authoring paths | P1-11 combinators, `Infer`, `jsonSchema`, fuzz suite | `@Injectable` and `defineService` produce equal definitions |
| 4 | P1-05 graph model + builder + stable JSON | P1-12 config system, `.env` precedence, redaction | `serializeGraph` deterministic across 50 builds |
| 5 | P1-06 graph validator, all five rules + messages | P1-13 adapter interface + Node adapter + conformance suite | All five validator messages snapshot-approved |
| 6 | P1-07 container, five scopes, disposal; P1-08 module registry | P1-14 radix router + conflict detection + bench | **M1 — core runtime boots a 3-module app** |
| 7 | P1-09 lifecycle manager; P1-10 `Application.create` | P1-18 request context + ALS (paired with A) | `Application.create` green; ALS leak test passes |
| 8 | P1-24 equivalence harness, first 4 fixtures | P1-15 pipeline, stage compilation, error filter | Equivalence green for `mvp` and `nested-modules` |
| 9 | P1-11 `fromStandardSchema`; coverage push on core to 90% | P1-16 controllers + functional routes; P1-17 binding | **M2 — acceptance program serves `GET /users`** |
| 10 | P1-23 devtools readers + doctor rules | P1-19 CLI skeleton, all seven commands | `lattice routes`, `lattice graph`, `lattice doctor` snapshot-approved |
| 11 | P1-25 benchmarks, budgets, gate; perf work against A3/A4 | P1-20 templates; P1-21 dev server; P1-22 banner | Cold start < 100 ms; overhead < 15%; `lattice new → dev` works |
| 12 | P1-26 docs, ADRs, coverage gaps | P1-26 examples, template smoke tests, changesets | **M3 — `1.0.0-alpha.1` published** |

Buffer policy: there is no slack week. If week 6 or week 9 slips, the first things cut are the `library` template (P1-20), the `deep-imports` and `god-module` doctor rules (P1-23), and `lattice generate` (P1-19) — in that order. Nothing on the critical path in [§3](#3--critical-path) is cuttable, and no acceptance clause A1–A4 is negotiable.

---

## 8. What we deliberately stub in phase 1

Each of these ships as a **typed seam with a real signature and a clear error**, not as a missing feature. That way phase 2 fills them in without an API break, and a user who reaches for one gets a message that says when it arrives.

| Area | Phase 1 state | Lands in |
| ---- | ------------- | -------- |
| `auth` pipeline stage | Seam present, elided from the compiled chain. `ctx.user` is always `undefined`. | Phase 2 |
| `authz` pipeline stage | Same. No guards, no `@UseGuards`. | Phase 2 |
| `rateLimit` stage | Same. | Phase 2 |
| `transaction` stage | Same. `ctx.transaction` is typed as absent, not `undefined`-at-runtime. | Phase 2 |
| Interceptors | Not shipped. The pipeline is fixed-stage in phase 1; user stages arrive with the plugin API. | Phase 2 |
| `DTO.openapi()` | Not on `Schema<T>`. `jsonSchema()` ships and OpenAPI is generated from it later. | Phase 2 |
| Events, `EventNode` | `graph.events` is always `[]`. The field exists so the graph shape never changes. | Phase 2 |
| Cache, database, repositories | Not shipped. `@latticejs/data` exposes only `/dto` and `/config` subpaths. | Phase 2 |
| Health endpoints | Not shipped. | Phase 2 |
| Observability / OTel | `ctx.traceId`/`spanId` are parsed from `traceparent` when present, otherwise `undefined`. No spans emitted, no `enableObservability()`. | Phase 2 |
| `ctx.metrics`, `ctx.tracer` | Absent from `Context` in phase 1; added in phase 2 rather than shipped as no-op objects users might depend on. | Phase 2 |
| Testing kit | Users test with plain Vitest and `Application.create`. No `createTestApp()` helper. | Phase 2 |
| Plugin API (`app.use()`) | Not shipped. `registerListener()` is internal-facing and not documented as the plugin story. | Phase 2 |
| Tenant scope eviction | `Scope.Tenant` resolves and isolates correctly, but tenant containers are never evicted and there is no tenant resolver. Documented as unsuitable for production multi-tenancy until phase 3. | Phase 3 |
| Non-Node adapters | Fastify, Express, Bun. The conformance suite (P1-13) exists so they are cheap later. | Phase 2 |
| WebSockets, microservice transports | Not shipped, not stubbed. | Phase 3 |
| Workflows, outbox, queues, scheduler | Not shipped, not stubbed. | Phase 3 |
| Build-time graph optimization | `lattice build` writes the four JSON artefacts and `lattice start` reads `graph.json` to skip re-validation, but there is no code generation or tree-shaking from the graph. | Phase 4 |
| Devtools UI, IDE plugin | Not shipped. Devtools is CLI-facing readers only. | Phase 4 |
| `lattice generate` beyond 4 kinds | module, controller, service, dto only. | Phase 2 |
| Docs site (Astro Starlight) | Markdown in `docs/` only. | Phase 2 |

Anti-goals restated so nobody adds them opportunistically: no `@nestjs/*` shims, no view layer, no ORM, no bundler, no microservice transport suite ([CANON §1](../CANON.md#non-goals-v1)).

---

## 9. Phase 1 exit checklist

Every box must be ticked before `1.0.0-alpha.1` is published. This is the definition of done for the phase.

### Acceptance program

- [ ] The [CANON §17](../CANON.md#phase-1-mvp-acceptance) program runs unmodified on Node 20.11 and Node 24.x.
- [ ] `GET /users` returns `[{"id":1,"name":"Avijit"}]` with `content-type: application/json; charset=utf-8`.
- [ ] `lattice dev` prints the banner **byte-identically** to the CANON literal, asserted by snapshot.
- [ ] The decorator-free twin program produces a **byte-identical `graph.json`** (clause A2), asserted by `packages/core/test/acceptance/graph-equivalence.test.ts` across all seven fixture cases.
- [ ] Building the same app 20 times produces 20 identical `graph.json` strings.

### Performance

- [ ] Cold start of `examples/rest-api`, p95 of 30 runs: **< 100 ms**. Gated in CI.
- [ ] HTTP throughput ≥ 85% of raw `node:http` on the same route (**< 15% overhead**). Gated in CI.
- [ ] p99 latency delta over raw `node:http` ≤ 0.8 ms.
- [ ] `@latticejs/core` min+gzip ≤ 45 kB.
- [ ] `lattice dev` restart on the minimal template ≤ 900 ms.

### Correctness and quality bars

- [ ] Coverage: ≥ 90% lines on `core` and `data`, ≥ 80% on `http`, `cli`, `devtools`. Enforced by `vitest.workspace.ts`.
- [ ] `@latticejs/core` has zero runtime dependencies; CI asserts the `dependencies` object is empty.
- [ ] The dependency-rule checker passes: `core` imports nothing internal; `devtools` imports only `core`.
- [ ] Zero `any` in any public type signature, enforced by the `no-any-in-public-api` lint rule.
- [ ] Every `src/**/*.ts` file is `kebab-case.ts` with one primary export; `index.ts` files only re-export.
- [ ] No file under `src/internal/` appears in any package `exports` map.
- [ ] Every one of the 18 error codes has a snapshot-tested message with a populated `fix` line.
- [ ] All five validator rules (cycles, scope widening, visibility, unresolved, unused) have passing fixtures with approved messages.
- [ ] `safeParse` fuzz suite: 10 000 arbitrary inputs, zero throws.
- [ ] Prototype-pollution suite passes across query, body and params.
- [ ] ALS leak test: 10 000 sequential contexts, heap growth < 1 MiB, no dangling store.
- [ ] Graceful shutdown leaves no orphaned processes and drains in-flight requests.

### Developer experience

- [ ] `lattice new my-api && cd my-api && pnpm dev` works end to end on a clean machine, all three templates.
- [ ] `lattice routes`, `lattice graph --format=mermaid`, `lattice modules` and `lattice doctor` all produce snapshot-approved output against `examples/rest-api`.
- [ ] `lattice doctor` exits 1 on any error, 0 on warnings only, and every warning has an actionable fix line.
- [ ] `lattice build` emits `dist/graph.json`, `routes.json`, `providers.json`, `schemas.json`; `lattice start` refuses to run against a stale build with exit code 2.
- [ ] `NO_COLOR=1` and non-TTY output contain no ANSI escapes and use the ASCII fallback symbols.

### Release hygiene

- [ ] Every public API in this document is documented in `docs/packages/*.md` and cross-linked from the guides.
- [ ] ADRs 0001–0003 are written and `Accepted`.
- [ ] A changeset exists covering all six packages plus `latticejs`, at one lockstep version.
- [ ] `docs/CANON.md` is unchanged by this phase — nothing here re-decided anything it decides.

---

## 10. Related documents

- [CANON — canonical decisions](../CANON.md) — the source of truth this plan implements
- [Architecture overview](./02-architecture.md) — how the packages fit together
- [Phase 2 — platform](./04-phase-2-platform.md) — where every stub in [§8](#8--what-we-deliberately-stub-in-phase-1) lands
- [Core package spec](../packages/core.md) · [HTTP](../packages/http.md) · [Data](../packages/data.md) · [CLI](../packages/cli.md) · [Devtools](../packages/devtools.md)
- [Application Graph concept](../concepts/application-graph.md) · [Dependency injection concept](../concepts/dependency-injection.md)
- [ADR index](../adr/README.md)
