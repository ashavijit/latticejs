# 0002. Standard Decorators, No reflect-metadata

Target TC39 standard decorators, disable `experimentalDecorators` and `emitDecoratorMetadata`, and require every constructor dependency to be declared as an explicit token list.

**Status:** Accepted · **Owner:** core team · **Last updated:** 2026-08-22

- **Status:** Accepted
- **Date:** 2026-08-22
- **Deciders:** core team
- **Affects:** [CANON §4](../CANON.md), [CANON §5](../CANON.md), [CANON §15](../CANON.md), `@latticejs/core`, `@latticejs/http`, `@latticejs/events`, every example and template

## Context

This is the most consequential decision in the project and the one most likely to cost us users. It
determines what a LatticeJS file looks like, what a `tsconfig.json` must contain, whether the
framework works under `isolatedModules` and native ESM, and how far a developer arriving from
NestJS has to travel.

### What the two decorator systems actually are

There are two incompatible decorator implementations in TypeScript:

| | Legacy (`experimentalDecorators: true`) | Standard (TC39 stage 3, TS 5.0+) |
| --- | --- | --- |
| Spec status | TypeScript-only, based on a 2015 proposal that died | Stage 3, shipping in V8/JSC, in the language |
| Parameter decorators | Yes (`@Inject()` on a constructor param) | **No. Not in the proposal.** |
| Type metadata emit | `emitDecoratorMetadata` writes `design:paramtypes` | None. Ever. |
| Runtime requirement | `reflect-metadata` polyfill, imported once globally | `Symbol.metadata` (3-line polyfill, or native) |
| Field semantics | Assigns before decorator sees it | `accessor`, `addInitializer`, proper `context` |
| Composition | Ad hoc | `context.metadata`, `context.name`, `context.kind`, `context.addInitializer` |
| Under `isolatedModules` | `design:paramtypes` is unreliable — types are erased per-file | Fine; no type information involved |
| Future | Frozen; TypeScript will not extend it | The one that will exist in five years |

### How NestJS does it, and what that costs

Nest depends on the legacy path end to end. `emitDecoratorMetadata` makes the compiler write the
constructor's *parameter types* into a `design:paramtypes` metadata entry, and Nest reads it at
runtime through `reflect-metadata` to figure out what to inject. That is why this works in Nest:

```ts
@Injectable()
class UserService {
  constructor(private readonly repo: UserRepository) {}   // Nest infers UserRepository
}
```

It is genuinely pleasant, and it is built on four things we would be inheriting:

1. **A global mutable polyfill.** `reflect-metadata` patches the `Reflect` object process-wide. Two
   copies in one dependency tree (different versions, or ESM + CJS duals) produce a second metadata
   registry and silent injection failures. This is a top-five class of Nest bug report.
2. **Types leaking into runtime.** `design:paramtypes` only works when the parameter's type is a
   value at runtime. Interfaces vanish, so Nest needs `@Inject(TOKEN)` anyway for anything that
   isn't a class. Generics erase to their constructor. `import type` erases entirely, so the
   correct-by-linting import breaks DI at runtime.
3. **`isolatedModules` incompatibility.** Under per-file transpilation (esbuild, swc, Vite,
   `tsup` — which CANON §15 fixes as our build tool) the compiler cannot resolve whether an imported
   name is a type or a value. esbuild does not implement `emitDecoratorMetadata` at all; swc's
   implementation diverges in edge cases. Nest's own answer is "use `tsc`", which means we would be
   locking our users' build tooling, not just our own.
4. **A permanent bet on a dead proposal.** Legacy decorators will never gain `context.metadata`, will
   never be standard, and are increasingly a source of friction with native ESM and with the
   `accessor` keyword.

### The specific constraint that forces this decision

**There are no parameter decorators in the TC39 proposal, and there never will be.** This is not a
TypeScript limitation we can wait out — the proposal deliberately excluded them, and the
`Symbol.metadata` design has no hook for parameter position. Any design that keeps
`constructor(@Inject(TOKEN) private x: X)` is a design that requires legacy decorators forever.

So the question is not "which syntax is nicer". It is: **do we build the framework on a frozen,
TypeScript-only, polyfill-dependent proposal in order to save one line per class?**

## Decision

Target **TC39 standard decorators**. In every `tsconfig.json` we ship, generate or document:

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "experimentalDecorators": false,   // the default in TS 5.x; we state it explicitly
    "emitDecoratorMetadata": false,    // never enabled
    "isolatedModules": true,
    "strict": true,
    "exactOptionalPropertyTypes": true
  }
}
```

`@latticejs/core` does not depend on `reflect-metadata` and never will. It ships a three-line
`Symbol.metadata` polyfill in `packages/core/src/internal/symbol-metadata.ts` for Node versions where
the well-known symbol is not yet native — no package, no global `Reflect` mutation:

```ts
// packages/core/src/internal/symbol-metadata.ts
(Symbol as { metadata?: symbol }).metadata ??= Symbol.for("Symbol.metadata")
export const METADATA = (Symbol as { metadata: symbol }).metadata
```

### There is no `@Inject` parameter decorator

Because parameter decorators do not exist, **no `@Inject()` API exists in LatticeJS**. Constructor
dependencies are declared as an explicit, positional token list, in exactly one of three places:

| Form | Where | Use when |
| --- | --- | --- |
| `@Injectable({ deps: [Token, ...] })` | Class decorator options | Default for decorator users |
| `static deps = [Token, ...]` | Plain class member | Decorator-free classes, or when the class already has other decorators |
| `inject: [Token, ...]` | `defineService()` | Fully declarative style ([ADR 0004](0004-dual-authoring-api.md)) |

`deps` is **positional**: entry *i* is passed as constructor argument *i*. Using both
`@Injectable({ deps })` and `static deps` on one class is a bootstrap error
(`LATTICE_DUPLICATE_DEPS`).

```ts
import { Injectable, Module, token } from "@latticejs/core"
import { Controller, Get } from "@latticejs/http"

// A symbol token carries the type for an interface-shaped dependency.
export const CLOCK = token<{ now(): Date }>("Clock")

@Injectable({ deps: [CLOCK] })
export class UserService {
  constructor(private readonly clock: { now(): Date }) {}
  findAll() {
    return [{ id: 1, name: "Avijit", seenAt: this.clock.now() }]
  }
}

@Controller("/users")
export class UserController {
  static deps = [UserService]
  constructor(private readonly users: UserService) {}

  @Get()
  findAll() {
    return this.users.findAll()
  }
}

@Module({ controllers: [UserController], providers: [UserService] })
export class UserModule {}
```

### How method and property decorators communicate

`@Get`, `@Post`, `@OnEvent` and friends are standard method decorators. They cannot reach the class,
so they write into `context.metadata`, and the class decorator (`@Controller`, `@Injectable`)
harvests it. This is the mechanism the proposal provides, and it is strictly better than legacy
decorators' "stash it on the constructor and hope" pattern because `context.metadata` is inherited
correctly through subclassing.

```ts
// packages/http/src/decorators/get.ts  (sketch, illustrative)
import type { RouteMeta } from "../internal/route-meta.js"

export function Get(path = "/") {
  return function <This, Args extends unknown[], Return>(
    _method: (this: This, ...args: Args) => Return,
    context: ClassMethodDecoratorContext<This, (this: This, ...args: Args) => Return>,
  ): void {
    const routes = ((context.metadata.routes ??= []) as RouteMeta[])
    routes.push({ method: "GET", path, handler: String(context.name) })
  }
}
```

Decorator **evaluation order is defined by the spec**: method decorators run before the class
decorator, so by the time `@Controller` executes, `context.metadata.routes` is complete. We rely on
that ordering and assert it in `packages/http/test/decorator-order.test.ts`.

### Type safety of `deps`

The positional `deps` array is the one place a mistake is possible, so it is type-checked. The
`@Injectable` options type relates the tuple to the constructor signature:

```ts
type Tokens<Args extends readonly unknown[]> = {
  readonly [K in keyof Args]: Token<Args[K]>
}

declare function Injectable<Args extends readonly unknown[]>(
  options?: { deps?: Tokens<Args>; scope?: Scope },
): (value: new (...args: Args) => unknown, context: ClassDecoratorContext) => void
```

A wrong token, a wrong order, or a wrong arity is a **compile error**, not a runtime surprise. This
is strictly stronger than `design:paramtypes`, which is checked by nothing.

The remaining hole is `static deps`, which TypeScript cannot relate to the constructor on its own.
`lattice doctor` closes it with a static check (`LATTICE_DEPS_ARITY`) that compares the declared
token count to `Class.length`, and reports the file, class and expected arity.

## Consequences

### Positive

- **Zero runtime dependencies in `core` stays true** (CANON §16). `reflect-metadata` is ~12 kB and
  a global mutation; the `Symbol.metadata` shim is three lines.
- **No dual-package metadata hazard.** There is no shared global registry to end up with two copies
  of. The entire class of "DI silently returns `undefined` because two `reflect-metadata` versions
  are installed" bugs cannot occur.
- **Works under `isolatedModules`, esbuild, swc, Vite and Bun.** CANON §15 fixes tsup/esbuild as our
  bundler; that choice is only viable because we do not need `emitDecoratorMetadata`, which esbuild
  does not implement. Users get the same freedom.
- **`import type` is safe.** A dependency's type can be imported as a type; only the token is a
  value. Under Nest, `import type` on an injected class breaks DI at runtime.
- **The graph is fully static.** Every edge in the dependency graph comes from a literal array in
  source, which is what makes `lattice build`'s ahead-of-time `graph.json`
  ([ADR 0003](0003-application-graph-as-ir.md)) sound rather than best-effort. A metadata-inference
  design can never guarantee the build-time graph matches the runtime graph.
- **Wrong tokens are compile errors**, via the `Tokens<Args>` mapped type. Nest cannot offer this.
- **Decorators are optional, not foundational.** Because dependency declaration is data, the
  decorator-free program in CANON §17 produces a byte-identical `graph.json`
  ([ADR 0004](0004-dual-authoring-api.md)). That property is unreachable if dependencies are
  inferred from emitted type metadata.
- **We are immune to decorator churn.** Standard decorators are stage 3 and implemented in engines.
  There is no third decorator proposal coming.

### Negative

- **The ergonomic cost is real and we are not going to pretend otherwise.** Every injectable class
  repeats its dependencies:

  ```ts
  // NestJS                                    // LatticeJS
  @Injectable()                                @Injectable({ deps: [UserRepository, Logger] })
  class UserService {                          class UserService {
    constructor(                                 constructor(
      private repo: UserRepository,                private repo: UserRepository,
      private log: Logger,                         private log: Logger,
    ) {}                                         ) {}
  }                                            }
  ```

  That is one extra line per class and a second place to edit when a dependency is added. On a
  50-provider service that is 50 lines of ceremony. We judge it worth paying; some users will not,
  and that will show up in adoption.
- **Duplication can drift.** Adding a constructor parameter without updating `deps` is possible.
  Mitigated by the `Tokens<Args>` type (compile error for `@Injectable({ deps })`), by the
  `LATTICE_DEPS_ARITY` doctor rule (for `static deps`), and by a bootstrap-time arity assertion —
  but it is a failure mode Nest does not have.
- **"Why can't you just infer it?" will be asked forever.** It is the first question in every
  comparison thread. We need a permanent, linkable answer — this ADR — and a line in the README.
- **Copy-pasted Nest code does not compile.** Every `@Inject(X) private x: X` parameter decorator is
  a syntax-level incompatibility, not a rename. Migration is mechanical but not free.
- **Standard decorators are newer and less battle-tested in the ecosystem.** Editor tooling,
  coverage instrumentation and some AST-based codemods still assume legacy semantics. We will hit
  bugs in other people's tools before they hit us.
- **`Symbol.metadata` still needs a shim on Node 20.** It is three lines and it is ours, but it is a
  global assignment, which is the shape of thing we criticise `reflect-metadata` for. The
  difference is size and blast radius, not category.

### Neutral

- Interface-shaped dependencies need a token either way. Nest requires `@Inject(TOKEN)` for them;
  we require the token in `deps`. For that (common) case the two designs cost the same.
- `deps` being positional means reordering constructor parameters requires reordering `deps`. The
  mapped type catches it; it is still a thing to remember.
- Property injection (`@Inject` on a field) is not offered in either design here, and we do not
  intend to add it. Constructor injection is the only form.
- Method and property decorators behave *better* than their legacy equivalents, because
  `context.metadata` is per-class and inherits correctly. Guard/interceptor composition on subclassed
  controllers works without the "walk the prototype chain manually" code Nest carries.

## Migration story for developers coming from NestJS

The translation is mechanical and codemod-able. There are exactly four patterns.

**1. Constructor injection — add `deps`.**

```ts
// Nest
@Injectable()
export class UserService {
  constructor(private readonly repo: UserRepository) {}
}

// LatticeJS
@Injectable({ deps: [UserRepository] })
export class UserService {
  constructor(private readonly repo: UserRepository) {}
}
```

**2. `@Inject(TOKEN)` parameter decorator — move the token into `deps` at the same index.**

```ts
// Nest
@Injectable()
export class Mailer {
  constructor(@Inject("SMTP") private smtp: Smtp, private log: Logger) {}
}

// LatticeJS
export const SMTP = token<Smtp>("Smtp")

@Injectable({ deps: [SMTP, Logger] })
export class Mailer {
  constructor(private readonly smtp: Smtp, private readonly log: Logger) {}
}
```

**3. `@Body()` / `@Param()` / `@Query()` parameter decorators — become the handler's typed context.**
This is the biggest visual change. Handlers receive a validated object instead of decorated
parameters:

```ts
// Nest
@Post()
create(@Body() body: CreateUserDto, @Param("id") id: string) {}

// LatticeJS
@Post({ body: CreateUserDTO, params: UserIdDTO })
create(input: { body: CreateUser; params: { id: string } }) {}
```

The DTO is now in the route's graph node, which is what generates OpenAPI for free
([ADR 0006](0006-own-schema-core-with-standard-schema-bridge.md)).

**4. `tsconfig.json` — delete two lines.**

```diff
-    "experimentalDecorators": true,
-    "emitDecoratorMetadata": true,
+    "experimentalDecorators": false,
+    "emitDecoratorMetadata": false,
+    "isolatedModules": true,
```

And remove `import "reflect-metadata"` from `main.ts`.

We ship `lattice migrate nest` (phase 2, `@latticejs/cli`) covering patterns 1, 2 and 4
automatically and flagging pattern 3 with a file/line list, because DTO conversion needs human
judgement. The migration guide is [docs/guides/from-nestjs.md](../guides/from-nestjs.md).

## Alternatives considered

### A. Legacy decorators plus `reflect-metadata` (the NestJS model)

Set `experimentalDecorators: true` and `emitDecoratorMetadata: true`, depend on `reflect-metadata`,
read `design:paramtypes` at runtime, and offer `@Inject(TOKEN)` parameter decorators for the cases
type metadata cannot express.

**Why rejected:** four disqualifying reasons, any one of which is sufficient.
(1) It puts a 12 kB global-mutating polyfill into `@latticejs/core`, violating the zero-runtime-
dependency bar in CANON §16.
(2) It is incompatible with `isolatedModules`, which rules out esbuild — and CANON §15 fixes tsup
(esbuild) as the build tool. We would be forcing `tsc` on ourselves and on every user.
(3) `design:paramtypes` is unsound: interfaces erase, `import type` erases, generics collapse to
their constructor, and union types become `Object`. A DI system whose edges silently disappear
depending on how the import was written cannot back a build-time graph.
(4) It is a bet on a proposal that is dead. Every year we ship on it increases the eventual
migration cost for us *and* for every user's codebase.

### B. A compiler plugin / TypeScript transformer that injects metadata

Ship a custom transformer (a `ts-patch` plugin, an unplugin, or a tsup/esbuild plugin) that reads
the type checker's view of each constructor and emits a `static deps = [...]` array automatically,
giving Nest's ergonomics on top of our static model.

**Why rejected:** it makes the framework a build-tool dependency, which is precisely what we are
trying to escape. Concretely: `ts-patch` monkey-patches the user's TypeScript installation and
breaks on every TS minor; an esbuild/unplugin version cannot do it at all, because per-file
transformation has no type checker and the whole point is resolving imported types. That leaves a
`tsc`-only plugin — so we would be back to alternative A's tooling lock-in, plus a compiler
extension we maintain. It also breaks `ts-node`, `tsx`, Vitest's default transform pipeline, Bun and
Deno unless each grows its own integration. Finally, it produces a *second* source of truth for the
graph: the source says nothing, the emitted output says something, and the two disagree whenever the
plugin is misconfigured — a failure mode with no good error message. We may revisit this as an
**opt-in** ergonomic layer once the explicit form is stable and proven; it will need its own ADR.

### C. A `ts-morph` build step that writes `deps` back into the source

Run a `lattice codegen` step that parses the project with `ts-morph`, infers each constructor's
tokens, and **writes `static deps = [...]` into the actual source files**, committed to git. The
runtime stays fully static; the developer stays free of ceremony.

**Why rejected:** codegen that edits hand-written source is a poor trade in an editing loop. It
fights the IDE (the file changes under the cursor), it fights git (every constructor edit produces a
second diff hunk), it needs a `--check` mode in CI to catch drift, and it turns "add a parameter" into
"add a parameter, run codegen, restage". `ts-morph` also loads the full type checker: on a
200-module project that is 4–8 s per run, which is not a watch-mode budget. And it still cannot
resolve interface-typed dependencies, so `deps` would be a mix of generated and hand-written
entries, with no clear ownership. Rejected as the default; it remains a legitimate one-shot
**migration** tool, and that is how `lattice migrate nest` uses it.

### D. Standard decorators, but infer dependencies from parameter names

Parse `Class.prototype.constructor.toString()` at runtime and match parameter names against
registered tokens by convention (`repo` → `UserRepository`), the way AngularJS 1.x did.

**Why rejected:** it breaks under any minifier (parameter names are mangled), which makes it unusable
in bundled deployments — Lambda, Workers, Docker builds with `--minify`. Angular abandoned it for
exactly this reason. It is also ambiguous the moment two tokens could match one name, and it moves
errors from compile time to first-request time, which is the opposite of the direction CANON §5
mandates for scope and visibility errors.

### E. Standard decorators with `accessor`-based property injection

Skip constructor injection entirely; inject through decorated `accessor` fields, which standard
decorators *do* support:

```ts
class UserService {
  @InjectAccessor(UserRepository) accessor repo!: UserRepository
}
```

**Why rejected:** it makes every dependency mutable and optional-shaped, so the class has a window
between construction and injection where fields are `undefined` — which breaks constructor-time
initialisation and makes the class untestable with a plain `new`. It also cannot express async
factory ordering cleanly, and it produces worse errors ("`repo` is undefined") than a resolution
failure at bootstrap. Constructor injection with an explicit token list is the only form that keeps
"a provider is a plain class you can `new` in a test".

## References

- [CANON §4 — Authoring model and the decorator decision](../CANON.md)
- [CANON §5 — DI](../CANON.md)
- [CANON §15 — Toolchain](../CANON.md)
- [CANON §16 — Quality bars](../CANON.md)
- [TC39 decorators proposal (stage 3)](https://github.com/tc39/proposal-decorators)
- [TC39 decorator metadata proposal](https://github.com/tc39/proposal-decorator-metadata)
- [TypeScript 5.0 release notes — decorators](https://devblogs.microsoft.com/typescript/announcing-typescript-5-0/)
- [ADR 0003 — Application Graph as IR](0003-application-graph-as-ir.md)
- [ADR 0004 — Dual authoring API](0004-dual-authoring-api.md)
- [ADR 0005 — DI scopes and resolution](0005-di-scopes-and-resolution.md)
- [Core package spec](../packages/core.md)
- [Migrating from NestJS](../guides/from-nestjs.md)
