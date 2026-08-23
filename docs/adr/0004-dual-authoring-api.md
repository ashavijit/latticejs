# 0004. Dual Authoring API: Decorators and defineX()

Support decorator-based and `defineX()` declarative authoring as equal citizens, with both lowering to identical graph nodes and parity enforced by tests.

**Status:** Accepted · **Owner:** core team · **Last updated:** 2026-08-22

- **Status:** Accepted
- **Date:** 2026-08-22
- **Deciders:** core team
- **Affects:** [CANON §4](../CANON.md), [CANON §7](../CANON.md), [CANON §17](../CANON.md), [CANON §18](../CANON.md), `@latticejs/core`, `@latticejs/http`, `@latticejs/events`

## Context

The TypeScript backend community is split, and the split is not going to resolve:

- **OOP/enterprise** developers want classes and decorators. It is what Nest, Angular and Spring
  taught them, it reads well for controllers, and `@Get("/:id")` above a method is genuinely good
  documentation.
- **Functional/modern-TS** developers want plain values and functions. They run esbuild, they use
  `satisfies`, they consider decorators a compiler feature they should not have to enable, and they
  have watched the decorator proposal churn for a decade.

Frameworks that pick one side lose the other. Nest is unusable without decorators. Hono, Elysia and
tRPC are unusable if you want class-based modules. Each is missing half the market.

There are also three technical forces pushing us toward the declarative form regardless of taste:

1. **Decorators are still a compiler setting.** Standard decorators need `target: ES2022`+ and a
   `Symbol.metadata` shim ([ADR 0002](0002-standard-decorators-no-reflect-metadata.md)). A plain
   `defineService({...})` needs nothing — it works in a `.js` file, in a REPL, in a Deno script.
2. **Generated code is easier to emit as data.** `lattice generate` and plugins that contribute
   providers produce structures, not syntax. If the declarative form is second-class, the CLI and
   the plugin API are second-class too.
3. **The graph is the IR** ([ADR 0003](0003-application-graph-as-ir.md)). If both forms lower to the
   same nodes, supporting both costs one lowering function per form and nothing downstream. That is
   a much smaller commitment than "two frameworks in a trenchcoat", and it is only true because of
   ADR 0003.

The original brainstorm ([`raw.md`](../../raw.md) §3, §31) framed this as "make decorators optional"
and "decorators internally compile to `defineController()`". CANON §4 sharpens it: **neither is
second-class**, and both must produce identical graph nodes.

## Decision

Every capability in LatticeJS is authorable in both forms, and the two are equal in support level,
documentation, examples and test coverage.

```text
   @Injectable / @Controller / @Get / @Module / @OnEvent
                        │
                        │  decorator harvests context.metadata,
                        │  calls the same factory
                        ▼
   defineService / defineController / defineModule / defineEvent
                        │
                        │  the single lowering point
                        ▼
            ProviderNode · RouteNode · ModuleNode · EventNode
```

**Decorators are implemented *in terms of* `defineX()`.** There is exactly one code path that
produces graph nodes, and it is the factory. A decorator's entire job is to collect its arguments
and `context.metadata` and hand them to the factory. This makes "identical nodes" a structural
property rather than something two implementations have to agree on:

```ts
// packages/core/src/decorators/injectable.ts  (sketch, illustrative)
import { defineService } from "../define/define-service.js"

export function Injectable(options: InjectableOptions = {}) {
  return function (value: Constructor, context: ClassDecoratorContext): void {
    context.addInitializer(function () {
      defineService({
        name: options.name ?? String(context.name),
        scope: options.scope ?? "singleton",
        inject: options.deps ?? (value as { deps?: Token[] }).deps ?? [],
        useClass: value,
        metadata: context.metadata,
      })
    })
  }
}
```

### The two forms, side by side

```ts
// ─── Decorator form ────────────────────────────────────────────────
import { Injectable, Module } from "@latticejs/core"
import { Controller, Get } from "@latticejs/http"

@Injectable({ deps: [UserRepository] })
export class UserService {
  constructor(private readonly repo: UserRepository) {}
  findAll() { return this.repo.findAll() }
}

@Controller("/users")
export class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}

  @Get()
  findAll() { return this.users.findAll() }
}

@Module({ name: "users", controllers: [UserController], providers: [UserService] })
export class UserModule {}
```

```ts
// ─── Declarative form ──────────────────────────────────────────────
import { defineService, defineModule } from "@latticejs/core"
import { defineController } from "@latticejs/http"

export const UserService = defineService({
  name: "UserService",
  inject: [UserRepository],
  factory: (repo: UserRepository) => ({ findAll: () => repo.findAll() }),
})

export const UserController = defineController({
  path: "/users",
  inject: [UserService],
  routes: (users) => [{ method: "GET", path: "/", handler: () => users.findAll() }],
})

export const UserModule = defineModule({
  name: "users",
  controllers: [UserController],
  providers: [UserService],
})
```

Both produce, byte for byte:

```json
{
  "modules":   [{ "id": "module:users", "providers": ["provider:users/UserService"], "controllers": ["provider:users/UserController"] }],
  "providers": [{ "id": "provider:users/UserService", "scope": "singleton", "module": "module:users" }],
  "routes":    [{ "id": "route:GET /users", "method": "GET", "path": "/users", "controller": "provider:users/UserController", "handler": "findAll" }],
  "dependencies": [{ "from": "provider:users/UserController", "to": "provider:users/UserService", "kind": "constructor" }]
}
```

### Rules that keep the two honest

1. **One lowering point per node kind.** `defineService`, `defineController`, `defineModule`,
   `defineEvent`, `defineWorkflow`. Decorators call them. Plugins call them. The CLI's generated
   code calls them. Nothing else constructs a node.
2. **`defineX()` returns a token.** `UserService` above is both the value you pass to `inject:` and
   the token the container resolves. The class in the decorator form is the same thing. This is what
   makes the two forms interchangeable *across* files — a decorator module can import a declarative
   service and vice versa, and a graph can mix them freely.
3. **Naming (CANON §18):** factories are `defineX()`, decorators are `PascalCase`, and the decorator
   is always named after the factory it wraps (`@Injectable` → `defineService` is the one exception
   we accept, kept for the Nest-familiar name).
4. **Feature parity is a merge requirement.** A PR that adds a capability to one form and not the
   other does not merge. See "Enforcing parity".
5. **Documentation shows both.** Every code sample in `docs/` that shows one form must show the
   other, in a tabbed block on the site. The examples in `examples/` are split deliberately:
   `rest-api` and `saas` are decorator-first; `microservice` and `event-driven` are declarative-first.

### Handler ergonomics differ; nodes do not

The two forms are not identical to *write* — a class method receives `this`, a declarative handler
receives its dependencies through the factory closure. That is the point; each form should feel
native to its style. What must be identical is the `RouteNode`: same id, same path, same DTO
references, same pipeline stages, same guard edges.

## Enforcing parity

This is the part that makes the decision survivable. Three mechanisms, all in CI.

**1. The parity test suite — `test/parity/`.** For every feature there is one file exporting two
programs, one per form, and one shared assertion:

```ts
// packages/http/test/parity/controller-basic.test.ts
import { buildGraph } from "@latticejs/core/testing"
import { DecoratorApp } from "./fixtures/controller-basic.decorators.js"
import { DeclarativeApp } from "./fixtures/controller-basic.define.js"

test("controller with one GET route lowers identically", async () => {
  const a = await buildGraph(DecoratorApp)
  const b = await buildGraph(DeclarativeApp)
  expect(JSON.stringify(a)).toBe(JSON.stringify(b))
})
```

String equality, not deep equality: node ordering is deterministic
([ADR 0003](0003-application-graph-as-ir.md) invariant 2), so ordering differences are real bugs and
must fail.

**2. The capability matrix — `test/parity/matrix.test.ts`.** A single table lists every capability
and its two entry points. The test fails if any row is missing an implementation, and a companion
lint rule fails if a new `defineX()` export appears in a package's public API without a matrix row.

| Capability | Decorator | Factory | Parity fixture |
| --- | --- | --- | --- |
| Provider | `@Injectable` | `defineService` | `core/parity/provider-*.test.ts` |
| Module | `@Module` | `defineModule` | `core/parity/module-*.test.ts` |
| Controller | `@Controller` | `defineController` | `http/parity/controller-*.test.ts` |
| Route | `@Get`/`@Post`/… | `routes: [...]` / `router.get()` | `http/parity/route-*.test.ts` |
| Guard | `@UseGuards` | `guards: [...]` | `http/parity/guard-*.test.ts` |
| Interceptor | `@Use` | `pipeline({ before, after })` | `http/parity/pipeline-*.test.ts` |
| Event handler | `@OnEvent` | `defineHandler` | `events/parity/handler-*.test.ts` |
| Lifecycle hook | `onModuleInit()` method | `hooks: { onModuleInit }` | `core/parity/lifecycle-*.test.ts` |

**3. The MVP acceptance criterion (CANON §17).** The phase-1 example app exists in both forms in
`examples/rest-api/`, and CI asserts the two `dist/graph.json` files are byte-identical. This is an
end-to-end check that catches lowering drift the unit fixtures miss.

## Consequences

### Positive

- **The framework is adoptable by both halves of the community** without either feeling like it is
  using a compatibility shim.
- **Decorators become optional, not foundational.** A team that refuses to enable decorator support,
  or that ships `.js` with JSDoc types, gets the full framework. So do Deno and Bun users whose
  transform pipelines handle decorators differently.
- **The plugin and codegen APIs are the same API users have.** `app.use(postgres())` contributes
  providers by calling `defineService`. There is no privileged internal registration path, so
  plugins can do everything first-party code can.
- **Testing is easier in the declarative form**, which makes it the form we use in the framework's
  own tests and in documentation of tricky wiring. `defineService({ inject: [], factory: () => stub })`
  is a one-line fake.
- **Parity tests are a strong lowering regression suite by accident.** Any change that alters node
  shape breaks a fixture, which is exactly the alarm we want on the IR.

### Negative

- **Every feature costs roughly 1.6× to build.** Not 2× — the lowering and runtime are shared — but
  the second entry point, its types, its tests and its docs are real. On a feature that takes three
  days, budget a day more. This is the single largest ongoing tax in the project and it must be in
  every estimate.
- **Two sets of types to keep aligned.** `InjectableOptions` and `DefineServiceOptions` describe the
  same thing with different key names (`deps` vs `inject`). They will drift unless one is derived
  from the other; we derive (`InjectableOptions = Omit<DefineServiceOptions, "inject" | "useClass"> & { deps?: ... }`),
  which is itself a piece of type machinery to maintain.
- **Documentation doubles in width.** Every snippet needs both forms, which makes pages longer and
  raises the chance one form's sample rots. The site's tabbed code block helps the reader, not the
  maintainer.
- **Users must choose, and mixed codebases happen.** A team that uses both forms inconsistently gets
  a codebase that is harder to read than one that picked either. We mitigate with an opinionated
  default in `lattice new` (decorator form) and a `--style=declarative` flag, but we cannot prevent
  drift.
- **Support surface doubles for bug reports.** "Does this reproduce in the other form?" becomes a
  standard triage question, and some bugs will exist in only one.
- **Some capabilities are awkward in one form.** Method-level guards read naturally as
  `@UseGuards(Admin)` and clumsily as a `guards` key nested under a route object. We accept the
  clumsier form rather than dropping parity, but reviewers will be tempted to skip it.

### Neutral

- The two forms are not equally popular, and we should not pretend otherwise in analytics or in
  which examples get the most attention. Equal *support* does not mean equal *usage*.
- The declarative form is the framework's own dogfood: internal packages and tests use `defineX()`
  because `@latticejs/core` cannot depend on decorator support in its own build.
- `@Injectable` wrapping `defineService` rather than `defineInjectable` is a deliberate naming
  inconsistency, kept because `@Injectable` is the name every arriving developer expects.

## Alternatives considered

### A. Decorators only (the NestJS model)

Ship one authoring style. Everything is a decorated class; there is no factory API.

**Why rejected:** it makes decorator support a hard requirement of the framework, which conflicts
with our own constraints — `@latticejs/core` builds with tsup/esbuild and needs to define its
internal providers without relying on the decorator transform. It also closes the door on plugins
and codegen contributing nodes, since there is no data-shaped entry point, and it forfeits the
functional-TypeScript audience entirely. Finally, decorators are a language feature that has changed
twice in ten years; a framework whose only entry point is decorators has no escape hatch if it
changes again.

### B. `defineX()` only

Ship one authoring style, the declarative one, and no decorators at all — the Hono/Elysia posture.

**Why rejected:** it discards the framework's most obvious adoption path. The population most likely
to want modules, DI scopes, guards and interceptors is the population currently on Nest, Angular and
Spring, and for them `@Controller("/users")` is not sugar — it is the reason the code is legible.
Route declaration in particular is materially better as a decorator: the HTTP method and path sit
directly above the handler instead of in a separate array that can fall out of sync. Dropping
decorators would trade our largest audience for a smaller one and buy only the 1.6× cost saving.

### C. Decorators as a separate optional package

Keep `defineX()` in the six packages and ship decorators as `@latticejs/decorators`, installed only
by users who want them.

**Why rejected:** it violates the six-package ceiling in [ADR 0001](0001-six-package-boundary.md) —
or, if the decorators live in a subpath instead, it solves nothing, since the code ships either way
and tree-shaking already removes unused decorators. Worse, a separate package signals second-class
status: the thing in the extra package is the thing that gets less attention, and CANON §4 is
explicit that neither form is second-class. It would also fragment documentation across two
installs.

### D. Decorators as thin sugar with a codemod, no runtime support

Support decorators only as syntax that a build step rewrites into `defineX()` calls, with no
decorator implementation at runtime.

**Why rejected:** it reintroduces the build-tool dependency that
[ADR 0002](0002-standard-decorators-no-reflect-metadata.md) rejected — the framework would only work
under our transform, breaking `tsx`, Vitest's default pipeline, Bun and Deno. Standard decorators
are a runtime feature with well-defined semantics (`context.metadata`, `addInitializer`); wrapping
`defineX()` in a real decorator is about thirty lines per decorator, which is cheaper and more
portable than owning a transform.

### E. Two forms, but only assert parity by review

Support both, and rely on code review and discipline rather than a parity test suite.

**Why rejected:** "both forms are equal" is a claim about behaviour, and unenforced behavioural
claims decay. Within two releases the declarative form would be missing guard composition, or the
decorator form would produce a `RouteNode` with an extra field, and neither would be noticed until a
user filed an issue. The parity suite is not optional overhead — it is what turns CANON §4 from an
intention into a property. It is also cheap, precisely because
[ADR 0003](0003-application-graph-as-ir.md) gives us one artifact to compare.

## References

- [CANON §4 — Authoring model](../CANON.md)
- [CANON §7 — HTTP](../CANON.md)
- [CANON §17 — Phase 1 MVP acceptance](../CANON.md)
- [CANON §18 — Naming and style rules](../CANON.md)
- [raw.md §3, §10, §31 — declarative vs class-based, functional router, decorator strategy](../../raw.md)
- [ADR 0002 — Standard decorators, no reflect-metadata](0002-standard-decorators-no-reflect-metadata.md)
- [ADR 0003 — Application Graph as IR](0003-application-graph-as-ir.md)
- [Core package spec](../packages/core.md)
- [HTTP package spec](../packages/http.md)
- [Testing strategy](../plan/06-testing.md)
