# LatticeJS Code Guide

How code is written in this repository — the rules a reviewer will hold you to, each with a working example.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 0. How to use this document

This guide is prescriptive. Every section states a rule, shows the ✅ form and the ❌ form, and — where
a machine can check it — names the ESLint rule or CI job that enforces it. If you disagree with a rule,
open a PR against this file; do not quietly deviate.

This guide governs *implementation*. [API-DESIGN.md](./API-DESIGN.md) governs *what the public surface
looks like*. Anything either document says that contradicts [CANON.md](../CANON.md) is wrong, and CANON
wins. See also [Architecture](../plan/01-architecture.md) for how the Application Graph fits together,
and the per-package specs: [core](../packages/core.md), [http](../packages/http.md),
[data](../packages/data.md), [events](../packages/events.md), [devtools](../packages/devtools.md),
[cli](../packages/cli.md).

Legend used below:

| Marker | Meaning |
| ------ | ------- |
| ✅ | Write it this way. |
| ❌ | Rejected in review. |
| `lint` | Caught by `pnpm lint`. |
| `ci` | Caught by a dedicated CI job, not ESLint. |
| `review` | Human judgement; no automation yet. |

---

## 1. TypeScript configuration and why each flag is on

`tsconfig.base.json` at the repo root is the only place compiler options are declared. Package
`tsconfig.json` files extend it and set `rootDir`/`outDir` only. **A package may not relax a flag.**
If a file cannot satisfy a flag, fix the file.

```jsonc
{
  "strict": true,
  "exactOptionalPropertyTypes": true,
  "noUncheckedIndexedAccess": true,
  "noImplicitOverride": true,
  "noFallthroughCasesInSwitch": true,
  "useUnknownInCatchVariables": true,
  "isolatedModules": true,
  "verbatimModuleSyntax": true,
  "useDefineForClassFields": true,
  "experimentalDecorators": false,
  "emitDecoratorMetadata": false
}
```

| Flag | Why LatticeJS needs it specifically |
| ---- | ----------------------------------- |
| `strict` | The DI container is a type-level product. `strictNullChecks` is what makes `Resolved<T>` honest. |
| `exactOptionalPropertyTypes` | Graph nodes are serialized to JSON. `{ requestId: undefined }` and `{}` produce different JSON; the type system must distinguish them too. |
| `noUncheckedIndexedAccess` | The router, the metadata registry and the graph are index-heavy. Every `nodes[id]` is genuinely possibly-missing. |
| `isolatedModules` | tsup/esbuild transpiles file-by-file with no type information. Anything that needs cross-file types at emit time is banned. |
| `verbatimModuleSyntax` | Import elision under `isolatedModules` is guesswork. Explicit `import type` makes ESM/CJS dual output deterministic. |
| `useDefineForClassFields` | Standard TC39 decorator semantics assume `[[Define]]` field semantics. Turning it off silently changes when field initializers run relative to decorators. |
| `experimentalDecorators: false` | CANON §4. We target standard decorators; legacy decorators have different `this` binding and different metadata. |
| `emitDecoratorMetadata: false` | We have no `reflect-metadata` and never will. Dependencies are declared, not reflected. |

### 1.1 `exactOptionalPropertyTypes`: `?:` means "may be absent", not "may be undefined"

Under this flag, `code?: string` does **not** accept an explicit `undefined`. Assign conditionally.

```ts
// ✅ build the object without the key when there is no value
function serialize(err: AppError, requestId: string | undefined): SerializedError {
  return {
    error: {
      code: err.code,
      message: err.message,
      ...(requestId === undefined ? {} : { requestId }),
    },
  }
}
```

```ts
// ❌ type error, and it also produces `"requestId": undefined` in the JSON path
function serialize(err: AppError, requestId: string | undefined): SerializedError {
  return { error: { code: err.code, message: err.message, requestId } }
}
```

When a field genuinely has three states, say so — `T | undefined` as a **required** property is the
correct type for "always present, sometimes not set":

```ts
// ✅ required key, nullable value — the reader must handle the undefined branch
export interface InjectableMetadata {
  readonly scope: Scope
  readonly deps: readonly InjectionToken[]
  readonly name: string | undefined
}
```

```ts
// ❌ optional key on an internal metadata record — now every consumer needs `in` checks
export interface InjectableMetadata {
  readonly scope: Scope
  readonly deps?: readonly InjectionToken[]
  name?: string
}
```

Rule of thumb: **`?:` on public options objects, `| undefined` on internal records.** Options are
authored by users and should allow omission; internal records are constructed by us and should be total.

### 1.2 `noUncheckedIndexedAccess`: narrow, don't assert

```ts
// ✅
const node = graph.providers[id]
if (node === undefined) {
  throw new LatticeError(LatticeErrorCode.UNRESOLVED_DEPENDENCY, `No provider node for "${id}".`)
}
return node.scope
```

```ts
// ❌ non-null assertion hides the one case that actually happens in production
return graph.providers[id]!.scope
```

`!` is banned outside `src/internal/` and test files (`lint`: `@typescript-eslint/no-non-null-assertion`).
Inside internals it is allowed only directly after a check the compiler cannot see, and only with a
comment naming the invariant.

For hot loops where the bound is already proven, hoist once instead of asserting repeatedly:

```ts
// ✅ one check, then a local with a precise type
const segment = segments[i]
if (segment === undefined) break
matchSegment(segment)
```

### 1.3 `isolatedModules` + `verbatimModuleSyntax`

Type-only imports and exports must be marked. Re-exporting a type without `type` is a build error under
`isolatedModules` because esbuild will emit a runtime re-export of something that does not exist.

```ts
// ✅
import { Scope } from "./scope.js"
import type { InjectionToken } from "./token.js"

export type { InjectionToken }
export { Scope }
```

```ts
// ❌ esbuild emits `export { InjectionToken }` — a runtime ReferenceError in the CJS build
import { Scope, InjectionToken } from "./token.js"
export { InjectionToken }
```

Mixed value/type imports use inline `type`, which is fine and preferred over two import statements:

```ts
// ✅
import { isInjectionToken, type Constructor, type InjectionToken } from "./token.js"
```

Also banned by `isolatedModules`: `const enum`, and ambient `declare` merging across files.

```ts
// ✅ a frozen object literal plus a same-named type — our standard enum pattern
export const Scope = {
  Singleton: "singleton",
  Module: "module",
  Tenant: "tenant",
  Request: "request",
  Transient: "transient",
} as const
export type Scope = (typeof Scope)[keyof typeof Scope]
```

```ts
// ❌ const enums do not survive isolated transpilation; numeric enums leak reverse mappings into JSON
export const enum Scope {
  Singleton,
  Request,
}
```

### 1.4 Extension in relative imports

Source is ESM. Relative specifiers carry the **`.js`** extension even though the file on disk is `.ts`.

```ts
// ✅
import { LatticeError } from "../errors/lattice-error.js"
```

```ts
// ❌ resolves under bundler moduleResolution, breaks in the published ESM output under Node
import { LatticeError } from "../errors/lattice-error"
```

---

## 2. The no-`any` rule

**No `any` anywhere in `src/`.** Not in public signatures (CANON §16), not in internals, not behind a
cast. `unknown` plus an explicit narrowing helper is the replacement, and the narrowing helper is the
thing you export.

```ts
// ✅ unknown at the boundary, a named type guard, a total narrowing
export function isSerializedError(value: unknown): value is SerializedError {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as { error?: unknown }
  if (typeof candidate.error !== "object" || candidate.error === null) return false
  const inner = candidate.error as { code?: unknown; message?: unknown }
  return typeof inner.code === "string" && typeof inner.message === "string"
}

export function handle(payload: unknown): void {
  if (!isSerializedError(payload)) {
    throw new LatticeError(LatticeErrorCode.VALIDATION_FAILED, "Payload is not a SerializedError.")
  }
  logger.error({ code: payload.error.code }, payload.error.message)
}
```

```ts
// ❌ any at the boundary infects every caller and defeats the DTO layer entirely
export function handle(payload: any): void {
  logger.error({ code: payload.error.code }, payload.error.message)
}
```

The single narrow cast inside a guard (`value as { error?: unknown }`) is acceptable — it is a
*property-probing* cast to an all-optional, all-`unknown` shape, and the guard still checks everything.
A cast to the final concrete type is not.

```ts
// ❌ "trust me" cast — nothing was checked
const dto = JSON.parse(body) as CreateUser
```

```ts
// ✅ parse it; that is what contracts are for
const result = CreateUserDTO.safeParse(JSON.parse(body) as unknown)
if (!result.ok) return respondWithValidationError(result.issues)
const dto = result.value
```

Three exceptions, all narrow:

1. **Variance escape hatches inside generic plumbing** must use `never`, not `any`:

   ```ts
   // ✅ contravariant position — `never` accepts every concrete constructor
   export type Constructor<T = unknown> = new (...args: never[]) => T
   ```

   ```ts
   // ❌ `any[]` makes every constructor assignable in both directions and silently loses arity errors
   export type Constructor<T = unknown> = new (...args: any[]) => T
   ```

2. **`.d.ts` shims for untyped third-party modules**, which live in `src/internal/types/` and are the
   only place `any` may appear. They must be accompanied by a `// TODO(#issue)` linking a tracking issue.

3. **Test fixtures deliberately constructing invalid values**, using `@ts-expect-error` rather than `any`:

   ```ts
   // ✅
   // @ts-expect-error deps must be an array of tokens
   @Injectable({ deps: "UserRepository" })
   class Broken {}
   ```

`lint` enforces this via `@typescript-eslint/no-explicit-any` (error) and
`@typescript-eslint/no-unsafe-*` (error), with an override permitting `any` only under
`**/src/internal/types/*.d.ts`.

### 2.1 `catch` is `unknown`

`useUnknownInCatchVariables` is on. Never re-widen it.

```ts
// ✅
try {
  await handler(ctx)
} catch (error: unknown) {
  if (AppError.is(error)) return respond(error)
  throw new LatticeError(LatticeErrorCode.INTERNAL, "Handler failed.", { cause: error })
}
```

```ts
// ❌
} catch (error: any) {
  return respond({ code: error.code ?? "INTERNAL", message: error.message })
}
```

---

## 3. Type-level conventions

### 3.1 `interface` for object shapes, `type` for everything else

Interfaces for things that are extended, implemented, declaration-merged by users, or shown in editor
tooltips as a named shape. Type aliases for unions, mapped types, conditional types, tuples, functions.

```ts
// ✅
export interface RouteNode {
  readonly id: string
  readonly method: HttpMethod
  readonly path: string
  readonly handler: string
}

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"
export type Resolved<T> = T extends Token<infer V> ? V : T extends Constructor<infer V> ? V : unknown
```

```ts
// ❌ an object shape as a type alias: worse error messages, cannot be augmented by adapters
export type RouteNode = { id: string; method: string; path: string; handler: string }

// ❌ a union forced into an interface-like shape
export interface HttpMethodBox { value: string }
```

Public interfaces that appear in graph nodes are `readonly` on every property — see §10.

### 3.2 Generic parameter naming

Single letters are banned except `T` for a single, obvious "the thing". Anything with two or more
parameters uses descriptive PascalCase names.

```ts
// ✅
export type Infer<TSchema extends Schema> = TSchema["~output"]
export interface Provider<TValue, TDeps extends readonly InjectionToken[]> {
  readonly provide: InjectionToken<TValue>
  readonly inject: TDeps
  readonly useFactory: (...args: ResolvedTuple<TDeps>) => TValue | Promise<TValue>
}
```

```ts
// ❌ what is S? what is D? the tooltip is unreadable at the call site
export interface Provider<V, D extends readonly unknown[]> {
  provide: InjectionToken<V>
  inject: D
  useFactory: (...args: any) => V
}
```

Convention: prefix every type parameter with `T` (`TValue`, `TDeps`, `TSchema`, `TContext`). Bare `T`
is allowed only when it is the sole parameter and the meaning is unambiguous (`Token<T>`, `Resolved<T>`).

### 3.3 Branded types for ids

Every stable id in the graph is branded. Raw `string` ids get swapped by accident; branded ones do not.

```ts
// ✅ packages/core/src/graph/ids.ts
declare const NODE_ID_BRAND: unique symbol

export type NodeId<TKind extends string> = string & { readonly [NODE_ID_BRAND]: TKind }

export type ModuleId = NodeId<"module">
export type ProviderId = NodeId<"provider">
export type RouteId = NodeId<"route">

/** Builds the stable module node id, e.g. `module:users`. */
export function moduleId(name: string): ModuleId {
  return `module:${name}` as ModuleId
}

/** Builds the stable provider node id, e.g. `provider:users/UserService`. */
export function providerId(module: string, provider: string): ProviderId {
  return `provider:${module}/${provider}` as ProviderId
}
```

```ts
// ✅ the compiler now rejects the classic mix-up
declare function findModule(id: ModuleId): ModuleNode | undefined
findModule(providerId("users", "UserService")) // Error: ProviderId is not assignable to ModuleId
```

```ts
// ❌ every id is a string; nothing stops you passing a route id to a module lookup
export type ModuleId = string
export type ProviderId = string
```

Rules for brands: the brand symbol is `declare const` (zero runtime cost), the only place the `as`
cast appears is inside the constructor function in the same file, and the constructor function is the
only exported way to make one.

### 3.4 `const` type parameters for literal inference

Use `const TDeps` when the caller passes an array or object literal whose exact contents drive the
resulting type. It removes the need for users to write `as const`.

```ts
// ✅
export function defineService<const TDeps extends readonly InjectionToken[], TValue>(options: {
  name: string
  inject: TDeps
  factory: (...args: ResolvedTuple<TDeps>) => TValue
}): Token<TValue> {
  /* ... */
}

// Inferred: (repo: UserRepository) => { getUser(id: string): Promise<User> }
export const UserService = defineService({
  name: "UserService",
  inject: [UserRepository],
  factory: (repo) => ({ getUser: (id: string) => repo.findById(id) }),
})
```

```ts
// ❌ TDeps widens to InjectionToken[]; `repo` is `unknown` and the user must annotate it
export function defineService<TDeps extends readonly InjectionToken[], TValue>(options: {
  inject: TDeps
  factory: (...args: ResolvedTuple<TDeps>) => TValue
}): Token<TValue>
```

### 3.5 `satisfies` for constant tables

`satisfies` checks a literal against a type without widening it. Use it for every lookup table, default
config and rule registry. Never use a type annotation where `satisfies` would preserve information.

```ts
// ✅ keys stay literal, values stay literal, exhaustiveness is checked
const STATUS_BY_CODE = {
  LATTICE_NOT_FOUND: 404,
  LATTICE_VALIDATION_FAILED: 422,
  LATTICE_METHOD_NOT_ALLOWED: 405,
  LATTICE_INTERNAL: 500,
} satisfies Partial<Record<LatticeErrorCode, number>>

type MappedCode = keyof typeof STATUS_BY_CODE // the four literal codes, not `string`
```

```ts
// ❌ the annotation widens: `keyof typeof STATUS_BY_CODE` is now every LatticeErrorCode
const STATUS_BY_CODE: Partial<Record<LatticeErrorCode, number>> = {
  LATTICE_NOT_FOUND: 404,
}
```

### 3.6 No type-level cleverness without a test

Any conditional or mapped type more than three lines long gets a companion type test in
`<package>/test/types/<name>.test-d.ts` using `expectTypeOf`. Type-level regressions are invisible at
runtime; the type test is the only thing that catches them.

```ts
// ✅ packages/data/test/types/infer.test-d.ts
import { expectTypeOf } from "vitest"

const CreateUserDTO = dto({ name: string().min(2), email: email(), age: number().optional() })

expectTypeOf<Infer<typeof CreateUserDTO>>().toEqualTypeOf<{
  name: string
  email: string
  age?: number
}>()
```

---

## 4. Files and folders

| Rule | Detail |
| ---- | ------ |
| File names | `kebab-case.ts`. `app-error.ts`, not `AppError.ts` or `appError.ts`. |
| One primary export | Each file exports one class/function/const that the filename names, plus its supporting types. |
| `index.ts` | Re-exports only. No logic, no constants, no side effects. |
| `src/internal/` | Everything not in the package `exports` map. |
| Test location | `packages/<pkg>/test/**`, mirroring `src/`. No `__tests__` inside `src/`. |
| Directory names | Singular for a concept (`di/`, `graph/`, `metadata/`), plural for a collection of siblings (`errors/`, `adapters/`, `rules/`). |

```text
packages/core/src/
├── di/
│   ├── container.ts          → Container
│   ├── injectable.ts         → Injectable
│   ├── scope.ts              → Scope
│   └── token.ts              → token(), Token
├── errors/
│   ├── app-error.ts          → AppError
│   ├── error-codes.ts        → LatticeErrorCode
│   └── lattice-error.ts      → LatticeError
├── graph/
│   ├── application-graph.ts  → ApplicationGraph
│   ├── ids.ts                → moduleId(), providerId()
│   └── validate-graph.ts     → validateGraph()
├── internal/
│   ├── topo-sort.ts
│   └── freeze-deep.ts
└── index.ts                  → re-exports only
```

```ts
// ✅ packages/core/src/index.ts
export { Application } from "./application/application.js"
export { Injectable } from "./di/injectable.js"
export { Scope } from "./di/scope.js"
export { token, isToken, tokenName } from "./di/token.js"
export type { Token, InjectionToken, Resolved, Constructor } from "./di/token.js"
export { AppError } from "./errors/app-error.js"
export type { AppErrorOptions, ErrorDetails, SerializedError } from "./errors/app-error.js"
```

```ts
// ❌ index.ts with logic in it — now importing the package runs code and breaks tree-shaking
export * from "./di/container.js"
export const DEFAULT_SCOPE = Scope.Singleton
export function createDefaultContainer() {
  return new Container()
}
```

`export *` is banned in `index.ts` (`lint`): it silently re-exports anything a contributor adds, which
is how internals leak into the public API. Enumerate every export.

### 4.1 `src/internal/`

Anything under `src/internal/` is invisible to users: it is excluded from the `exports` map in
`package.json`, and `api-extractor` fails the build if a public signature references a type declared there.

```jsonc
// ✅ packages/core/package.json
{
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js", "require": "./dist/index.cjs" }
  }
}
```

```ts
// ✅ internal helper, internal type, never surfaced
// src/internal/topo-sort.ts
export function topoSort(nodes: readonly string[], edges: ReadonlyMap<string, readonly string[]>):
  { order: readonly string[]; cycle: readonly string[] | undefined } { /* ... */ }
```

```ts
// ❌ public function whose return type is only nameable from src/internal/
export function inspect(): import("./internal/topo-sort.js").SortReport
```

---

## 5. Imports and the package boundary

The dependency graph from CANON §2 is law and is checked by `ci` (`pnpm lint` runs the boundary check
as well):

```text
core      → (nothing internal)
data      → core
http      → core, data
events    → core, data
devtools  → core
cli       → core, devtools
adapters  → the one package they adapt
```

```ts
// ✅ packages/http/src/router/router.ts
import { LatticeError, LatticeErrorCode } from "@latticejs/core"
import { dto, type Schema } from "@latticejs/data/dto"
```

```ts
// ❌ core importing http — inverts the dependency and fails the boundary job
// packages/core/src/application/application.ts
import { Router } from "@latticejs/http"
```

```ts
// ❌ devtools reaching into events
// packages/devtools/src/doctor/rules/unused-events.ts
import { EventBus } from "@latticejs/events"
// Correct: read `graph.events` from the ApplicationGraph that core already produced.
```

Additional import rules:

- **Never deep-import another package's `src/` or `dist/`.** Only the public entry or a declared subpath.

  ```ts
  // ✅
  import { dto } from "@latticejs/data/dto"
  // ❌
  import { dto } from "@latticejs/data/dist/dto/dto.js"
  // ❌
  import { dto } from "../../../data/src/dto/dto.js"
  ```

- **No circular imports between files**, even inside a package (`lint`: `import/no-cycle`). If two files
  need each other, the shared thing belongs in a third file — usually a types-only module.

- **Import order** is enforced and auto-fixed: node builtins (`node:` prefix required) → external →
  `@latticejs/*` → relative. One blank line between groups.

  ```ts
  // ✅
  import { AsyncLocalStorage } from "node:async_hooks"

  import { LatticeError } from "@latticejs/core"

  import { Scope } from "./scope.js"
  import type { InjectionToken } from "./token.js"
  ```

  ```ts
  // ❌ bare "async_hooks" resolves to a userland package if one is installed
  import { AsyncLocalStorage } from "async_hooks"
  ```

- **No side-effectful imports** except the two sanctioned polyfill-shaped ones
  (`import "../metadata/symbol.js"` to install `Symbol.metadata`). Everything else must be a value import.

---

## 6. Naming

| Kind | Rule | Example |
| ---- | ---- | ------- |
| Public factory | `defineX()` | `defineService`, `defineController`, `defineModule`, `defineConfig` |
| Decorator | `PascalCase` | `@Injectable`, `@Controller`, `@Get`, `@OnEvent` |
| Runtime helper behind a decorator | `camelCase`, same stem | `Injectable` → `injectable()` |
| Graph node type | `…Node` | `ModuleNode`, `ProviderNode`, `RouteNode`, `EventNode` |
| Graph edge type | `…Edge` | `DependencyEdge`, `ImportEdge` |
| Error code | `SCREAMING_SNAKE_CASE`, stable forever | `USER_NOT_FOUND`, `LATTICE_SCOPE_WIDENING` |
| Token constant | `SCREAMING_SNAKE` for values, `PascalCase` for services | `DATABASE_URL`, `UserRepository` |
| Type guard | `isX` returning `value is X` | `isToken`, `isInjectionToken` |
| Boolean field | `is`/`has`/`can` prefix, never negated | `isFrozen`, `hasTransaction` |
| Async function | Verb, no `Async` suffix | `resolve()`, not `resolveAsync()` |

```ts
// ✅
export function defineModule(options: ModuleOptions): ModuleDefinition { /* ... */ }
export const DATABASE_URL = token<string>("DATABASE_URL")
export interface DependencyEdge {
  readonly from: ProviderId
  readonly to: ProviderId
  readonly crossesModuleBoundary: boolean
}
```

```ts
// ❌ createX instead of defineX; a negated boolean; an Async suffix; a node type without the suffix
export function createModule(options: ModuleOptions): Module { /* ... */ }
export interface Dependency {
  notInternal: boolean
}
export async function resolveAsync<T>(t: Token<T>): Promise<T> { /* ... */ }
```

Naming a thing after its *role in the graph* beats naming it after its implementation:

```ts
// ✅
class RadixRouteTable {}   // implementation detail, internal
export interface RouteNode {} // what the graph calls it
```

```ts
// ❌ implementation leaking into the public vocabulary
export interface RadixRouteEntry {}
```

---

## 7. Error handling

CANON §18: an operation that can fail either **throws an `AppError`** or **returns a typed result**.
Never both for the same operation, and never a third option (`null` for failure, boolean returns,
out-params).

### 7.1 When to throw

Throw when the failure is exceptional for the caller — a bug, a missing dependency, a violated
invariant, or a request that cannot proceed. This is the default for framework internals and for
domain code inside handlers, because the HTTP pipeline turns an `AppError` into the wire format for free.

```ts
// ✅
export class UserNotFound extends AppError {
  override code = "USER_NOT_FOUND"
  override status = 404
}

async function getUser(id: string): Promise<User> {
  const user = await repo.findById(id)
  if (user === null) throw new UserNotFound(`No user with id "${id}".`, { details: { id } })
  return user
}
```

```ts
// ❌ null-as-failure: the caller forgets the check and the 500 surfaces three frames later
async function getUser(id: string): Promise<User | null> {
  return repo.findById(id)
}
```

### 7.2 When to return a result

Return a `SafeResult` when failure is an expected, *enumerable* outcome the caller will branch on —
validation, parsing, probing, `doctor` rules. The name always signals it: `safeParse`, `tryResolve`,
`check`.

```ts
// ✅ one canonical shape, discriminated on `ok`
export type SafeResult<TValue, TIssue = ValidationIssue> =
  | { readonly ok: true; readonly value: TValue }
  | { readonly ok: false; readonly issues: readonly TIssue[] }

const result = CreateUserDTO.safeParse(body)
if (!result.ok) return reply.status(422).send(toWireError(result.issues))
await users.create(result.value)
```

```ts
// ❌ both mechanisms for one operation — now every call site has to do both
function safeParse(input: unknown): SafeResult<CreateUser> {
  if (!isObject(input)) throw new AppError("Body must be an object.")
  // ...
}
```

Pairing rule: when both styles are genuinely wanted, ship **two functions** — `parse()` throws,
`safeParse()` returns — and implement `parse()` in terms of `safeParse()`.

```ts
// ✅
parse(input: unknown): TOutput {
  const result = this.safeParse(input)
  if (result.ok) return result.value
  throw new ValidationError("Validation failed.", { details: { issues: result.issues } })
}
```

### 7.3 Error message quality

Bootstrap errors are a product surface (CANON §9). Every one names **what failed, where, and the fix**.

```ts
// ✅
throw new LatticeError(
  LatticeErrorCode.SCOPE_WIDENING,
  `Singleton provider "UserService" (packages/app/src/users/user-service.ts) depends on ` +
    `Request-scoped "RequestContext" (src/http/request-context.ts).\n` +
    `A Singleton outlives every request, so the injected instance would be stale.\n` +
    `Fix: change UserService to Scope.Request, or inject the Request-scoped value at call time ` +
    `via ctx.container.resolve(RequestContext).`,
  { details: { from: "provider:users/UserService", to: "provider:http/RequestContext" } },
)
```

```ts
// ❌ true, useless, and a bug in our error message per CANON §9
throw new Error("Cannot resolve dependency")
```

### 7.4 Never swallow, never re-wrap without `cause`

```ts
// ✅
try {
  await adapter.connect()
} catch (error: unknown) {
  throw new LatticeError(
    LatticeErrorCode.LIFECYCLE_FAILED,
    `Module "database" failed during onModuleInit.`,
    { cause: error },
  )
}
```

```ts
// ❌ stack trace destroyed; the actual ECONNREFUSED is gone forever
try {
  await adapter.connect()
} catch {
  throw new Error("init failed")
}
```

```ts
// ❌ swallowed entirely; the app boots "successfully" into a broken state
try {
  await adapter.connect()
} catch (error: unknown) {
  logger.warn({ err: error }, "connect failed")
}
```

---

## 8. Async patterns

### 8.1 No floating promises

`lint`: `@typescript-eslint/no-floating-promises` (error) and `no-misused-promises` (error). Every
promise is awaited, returned, or explicitly detached with a handler.

```ts
// ✅ awaited
await bus.publish(UserCreated({ userId, email }))

// ✅ deliberately detached, with an owner for the failure
void relay.drain().catch((error: unknown) => {
  logger.error({ err: error }, "Outbox relay drain failed.")
})
```

```ts
// ❌ unhandled rejection crashes the process on Node 20+
bus.publish(UserCreated({ userId, email }))

// ❌ async function passed where a void callback is expected
server.on("close", async () => {
  await app.close()
})
```

For event listeners that must do async work, wrap explicitly:

```ts
// ✅
server.on("close", () => {
  void app.close().catch((error: unknown) => logger.error({ err: error }, "Shutdown failed."))
})
```

### 8.2 `AbortSignal` threads through everything

Every async public API that can take longer than a few milliseconds accepts an optional `signal` and
passes it down. No custom timeout/cancel mechanisms.

```ts
// ✅
export interface ResolveOptions {
  signal?: AbortSignal
}

async function callHandler(ctx: Context, signal: AbortSignal): Promise<Response> {
  const user = await repo.findById(ctx.params.id, { signal })
  return { status: 200, body: user }
}

// Composing a request deadline with the client's own cancellation:
const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)])
```

```ts
// ❌ bespoke cancellation that composes with nothing
async function callHandler(ctx: Context, cancelToken: { cancelled: boolean }): Promise<Response> {
  if (cancelToken.cancelled) throw new Error("cancelled")
}
```

Rules:

- A function that receives a `signal` must either pass it to something that honours it or check
  `signal.throwIfAborted()` at its own await points. Accepting and ignoring it is worse than not accepting it.
- Abort surfaces as `AbortError`, mapped to `LATTICE_INTERNAL` + 503 by the pipeline, never as a
  successful empty response.
- Shutdown aborts the application signal, which propagates to in-flight handlers, event consumers and
  workflow steps.

### 8.3 `AsyncLocalStorage` discipline

CANON §6: `ctx` propagates via `AsyncLocalStorage`, but **the explicit `ctx` parameter is the documented
default because it is testable.** Implicit access is a convenience for leaf code, not the framework's
internal mechanism.

```ts
// ✅ framework internals always thread ctx explicitly
export async function runPipeline(ctx: Context, stages: readonly Stage[]): Promise<Response> {
  for (const stage of stages) {
    await stage.run(ctx)
  }
  return ctx.response
}

// ✅ one store, one entry point, typed, and it returns undefined rather than throwing
const store = new AsyncLocalStorage<Context>()

/** Runs `fn` with `ctx` as the ambient context. The only place `store.run` is called. */
export function withContext<T>(ctx: Context, fn: () => T): T {
  return store.run(ctx, fn)
}

/** The ambient context, or `undefined` outside a request/message. */
export function currentContext(): Context | undefined {
  return store.getStore()
}
```

```ts
// ❌ a second store, and a getter that throws from a place the user cannot see
const otherStore = new AsyncLocalStorage<User>()
export function currentUser(): User {
  const user = otherStore.getStore()
  if (!user) throw new Error("no user")
  return user
}
```

Rules:

- **Exactly one `AsyncLocalStorage` instance per package**, created in one module. Additional state goes
  on `Context`, not in a new store.
- **Never `enterWith()`.** It leaks context to sibling tasks. `run()` only.
- Anything that escapes the async context — `setInterval`, a queue consumer, a pooled connection
  callback — must be re-entered explicitly with `withContext()`, not assumed.
- Reading ambient context in a hot loop is a measurable cost; hoist it once per request.

### 8.4 Concurrency

```ts
// ✅ bounded parallelism, all failures surfaced
const results = await Promise.allSettled(checks.map((check) => check.run({ signal })))

// ✅ independent awaits run concurrently
const [user, permissions] = await Promise.all([repo.findById(id), authz.load(id)])
```

```ts
// ❌ sequential awaits for independent work — two round trips where one would do
const user = await repo.findById(id)
const permissions = await authz.load(id)
```

Health checks and lifecycle hooks use `allSettled` (one failure must not hide the others). Dependency
initialization uses the topological order from the graph, never `Promise.all` over all modules.

---

## 9. Immutability and the frozen graph

CANON §3: the graph is built once at bootstrap and **frozen before the first request**. Freezing is not
a suggestion; it is what makes the graph safe to hand to devtools, the CLI and the OpenAPI generator
without defensive copies.

```ts
// ✅ readonly types, deep freeze at the boundary, a typed error on mutation attempts
export interface ProviderNode {
  readonly id: ProviderId
  readonly module: ModuleId
  readonly scope: Scope
  readonly deps: readonly ProviderId[]
}

export interface ApplicationGraph {
  readonly modules: readonly ModuleNode[]
  readonly providers: readonly ProviderNode[]
  readonly routes: readonly RouteNode[]
  readonly events: readonly EventNode[]
  readonly dependencies: readonly DependencyEdge[]
}

/** Freezes the graph. Called exactly once, at the end of bootstrap. */
export function freezeGraph(graph: ApplicationGraph): ApplicationGraph {
  return freezeDeep(graph)
}
```

```ts
// ❌ mutable arrays on a public node type: devtools can corrupt the runtime's routing table
export interface ApplicationGraph {
  modules: ModuleNode[]
  routes: RouteNode[]
}
```

Rules:

- Every public data type is `readonly` on every property and uses `readonly T[]` / `ReadonlyMap` /
  `ReadonlySet` for collections.
- **Builders are mutable, results are frozen.** The graph builder in `src/internal/` may push into
  arrays; the thing it returns is frozen and typed `readonly`.
- Mutating a frozen graph throws `LATTICE_GRAPH_FROZEN` with the node id and the offending call site —
  `Object.freeze` fails silently in sloppy mode, so guarded setters do the throwing.
- Do not deep-clone to "protect" a frozen structure. It is already safe; cloning costs allocations.

```ts
// ✅ derive without mutating
const httpRoutes = graph.routes.filter((route) => route.method === "GET")
```

```ts
// ❌ sort mutates in place — on a frozen array this throws, on an unfrozen one it corrupts the graph
graph.routes.sort((a, b) => a.path.localeCompare(b.path))

// ✅
const sorted = [...graph.routes].sort((a, b) => a.path.localeCompare(b.path))
```

Class fields follow the same rule: `readonly` unless there is a stated reason. `AppError.code` is
writable only because subclasses assign it as a field initializer.

---

## 10. Comments and JSDoc

### 10.1 Comment policy: why, not what

```ts
// ✅ explains a decision the code cannot state
// Transient is treated as the narrowest scope: it may depend on anything, and anything may
// depend on it, because it is never cached.
if (dependency === Scope.Transient) return true
```

```ts
// ❌ restates the code; goes stale the moment the line changes
// if the dependency is transient, return true
if (dependency === Scope.Transient) return true
```

Comment when: an invariant is non-obvious, a workaround exists (with a link), an optimization looks
wrong (see §13), or a spec/RFC dictates the behaviour. Do not comment section headers, obvious loops,
or getters.

Ban list: commented-out code (git remembers it), `// TODO` without an issue number, `// FIXME`,
attribution comments (`// added by X`), and decorative separators (`// ======`).

```ts
// ✅
// TODO(#412): replace with structuredClone once Node 20.11 is the floor for adapters too.
```

```ts
// ❌
// TODO: fix this later
```

### 10.2 JSDoc on every public export

**Every symbol in a package's public `exports` map carries JSDoc.** `ci` fails the build on a missing
one (`eslint-plugin-jsdoc` restricted to `index.ts`-reachable declarations).

The shape: a one-line summary in the imperative-descriptive third person, a blank line, then detail,
then `@param` for anything non-obvious, then at least one `@example`.

```ts
// ✅
/**
 * Creates a typed injection token.
 *
 * Prefer a token over a bare string whenever the dependency has a meaningful type, and over
 * a class whenever consumers should depend on the interface rather than the implementation.
 *
 * @param description - Human-readable name, used in graph output and error messages.
 * @returns A token carrying `T` at compile time and a stable id at runtime.
 * @throws Never.
 *
 * @example
 * ```ts
 * export const DATABASE_URL = token<string>("DATABASE_URL")
 * const url = container.resolve(DATABASE_URL)
 * ```
 */
export function token<T>(description: string): Token<T> { /* ... */ }
```

```ts
// ❌ no example, no param docs, and the summary says nothing the signature did not
/** Creates a token. */
export function token<T>(description: string): Token<T> { /* ... */ }
```

The `@example` must compile. `ci` extracts every `@example` block from `dist/*.d.ts` and type-checks it
against the built package (`pnpm test:examples`). An example that does not compile fails the build, same
as a broken unit test.

Tags we use: `@param`, `@returns`, `@throws`, `@example`, `@see`, `@defaultValue`, `@deprecated`,
`@internal`. Tags we do not use: `@author`, `@version`, `@memberof`, `@type` (the signature is the type).

---

## 11. Logging

**Structured only, through the injected logger.** `console.*` is banned in `src/` (`lint`:
`no-console`, error), with a single exception: `@latticejs/cli`, whose output *is* the user interface,
and which writes through `src/internal/render.ts` rather than raw `console.log`.

```ts
// ✅ object first, message second — matches pino/OTel conventions and stays greppable
ctx.logger.info({ userId: user.id, durationMs }, "User created")

// ✅ errors go under `err`
ctx.logger.error({ err: error, route: "route:POST /users" }, "Handler failed")
```

```ts
// ❌ console in framework code
console.log("user created", user)

// ❌ string interpolation destroys the structure the whole observability story depends on
ctx.logger.info(`User ${user.id} created in ${durationMs}ms`)
```

Rules:

- `requestId`, `traceId` and `spanId` are injected by the runtime (CANON §12). **Never pass them
  manually** — if they are missing, the bug is in context propagation.
- **Never log secrets.** The logger redacts a fixed key list (`password`, `token`, `authorization`,
  `cookie`, `secret`, `apiKey`, `accessToken`, `refreshToken`, `set-cookie`) at serialization time.
  Adding a field to that list is a patch release, not a breaking change.

  ```ts
  // ✅ redaction happens centrally, but do not hand it the secret in the first place
  ctx.logger.info({ userId: user.id }, "Authenticated")
  ```

  ```ts
  // ❌ nested under an unredacted key, so redaction misses it
  ctx.logger.debug({ input: { credentials: { password } } }, "Login attempt")
  ```

- **Never log a whole request body or DTO instance.** Log the fields you need.
- Level policy: `error` = the operation failed and a human must look; `warn` = degraded but handled;
  `info` = a lifecycle or business event (one line per request, at most); `debug` = developer detail,
  off in production; `trace` = per-iteration detail inside internals.
- No logging inside the router match loop or the DI resolution cache hit path (§13).

---

## 12. Dependency policy

| Package | Runtime dependencies allowed |
| ------- | ---------------------------- |
| `@latticejs/core` | **Zero.** Not one. Node builtins only. |
| `@latticejs/data` | Zero preferred; each one justified in the PR description. |
| `@latticejs/http` | Zero preferred; adapters carry their own. |
| `@latticejs/events` | Zero preferred. |
| `@latticejs/devtools` | Justified; OTel SDK is a peer dependency, not a dependency. |
| `@latticejs/cli` | Justified; a CLI may reasonably take a few. |
| `adapters/*` | A peer dependency on the thing being adapted, plus a peer range on core. |

```jsonc
// ✅ packages/core/package.json
{
  "name": "@latticejs/core",
  "dependencies": {},
  "devDependencies": { "tsup": "^8.0.0", "typescript": "^5.6.0", "vitest": "^2.0.0" },
  "engines": { "node": ">=20.11" }
}
```

```jsonc
// ❌ core with a runtime dependency — violates CANON §16 and fails `pnpm lint`
{
  "name": "@latticejs/core",
  "dependencies": { "reflect-metadata": "^0.2.0", "tslib": "^2.6.0" }
}
```

Before adding any dependency anywhere, answer these in the PR description: what it does that we cannot
do in under ~150 lines; its install size and transitive count; its maintenance status; and what happens
if it is abandoned. "It is popular" is not an answer.

Peer dependencies get an explicit range and `peerDependenciesMeta.optional` where the feature degrades
gracefully:

```jsonc
// ✅ adapters/fastify/package.json
{
  "peerDependencies": { "@latticejs/core": "workspace:^", "fastify": "^5.0.0" },
  "dependencies": {}
}
```

---

## 13. Performance rules for hot paths

The hot paths are: **the router match loop**, **DI resolution**, **the request pipeline**, and **DTO
parsing**. The budgets from CANON §16 — cold start < 100 ms, HTTP overhead < 15% over the raw adapter —
are asserted in `benchmarks/` in CI. A PR that regresses either by more than 3% fails.

### 13.1 No allocation per request in framework code

```ts
// ✅ pre-computed at bootstrap, reused per request
class CompiledRoute {
  constructor(
    readonly node: RouteNode,
    readonly paramNames: readonly string[],
    readonly stages: readonly Stage[],
  ) {}
}

// per request: one params object, nothing else
function extractParams(route: CompiledRoute, segments: readonly string[]): Record<string, string> {
  const params: Record<string, string> = {}
  for (let i = 0; i < route.paramNames.length; i++) {
    const name = route.paramNames[i]
    const value = segments[route.paramIndices[i] ?? -1]
    if (name !== undefined && value !== undefined) params[name] = value
  }
  return params
}
```

```ts
// ❌ four allocations and a regex compile per request, all derivable at bootstrap
function match(route: RouteNode, path: string): Record<string, string> | null {
  const pattern = new RegExp("^" + route.path.replace(/:(\w+)/g, "(?<$1>[^/]+)") + "$")
  const names = route.path.split("/").filter((s) => s.startsWith(":")).map((s) => s.slice(1))
  return pattern.exec(path)?.groups ?? null
}
```

Specifically avoid, per request: regex construction, `Object.entries`/`map`/`filter`/`reduce` chains
over route or provider collections, spread-copying context objects, template-literal id construction,
`JSON.parse` of anything already parsed, and closure creation inside the loop.

### 13.2 Cache resolutions

```ts
// ✅ resolution plan computed once at bootstrap, from the frozen graph
interface ResolutionPlan {
  readonly order: readonly ProviderId[]
  readonly factories: ReadonlyMap<ProviderId, (deps: readonly unknown[]) => unknown>
}

class Container {
  readonly #singletons = new Map<ProviderId, unknown>()

  resolve<T>(token: InjectionToken<T>): T {
    const id = this.#idOf(token)
    const cached = this.#singletons.get(id)
    if (cached !== undefined) return cached as T
    const created = this.#instantiate(id)
    this.#singletons.set(id, created)
    return created as T
  }
}
```

```ts
// ❌ walks the module tree on every resolve; O(modules × deps) per request
resolve<T>(token: InjectionToken<T>): T {
  for (const module of this.modules) {
    const provider = module.providers.find((p) => p.provide === token)
    if (provider) return this.#instantiate(provider)
  }
  throw new LatticeError(LatticeErrorCode.UNRESOLVED_DEPENDENCY, "not found")
}
```

`Map` over object-as-dictionary for anything keyed by a runtime string: it does not degrade to
dictionary-mode and it does not collide with `__proto__`. Freeze shapes early so V8 keeps one hidden class.

### 13.3 No `try`/`catch` in the router match loop

A `try` block in the innermost matching loop pins the function into a slower path and blocks inlining.
Errors in matching are impossible by construction (the tree is validated at bootstrap); errors in the
*handler* are caught one level up, outside the loop.

```ts
// ✅ the loop is pure; the boundary is at the pipeline level
function match(tree: RadixNode, method: HttpMethod, path: string): CompiledRoute | undefined {
  let node: RadixNode | undefined = tree
  let start = 1
  while (node !== undefined && start <= path.length) {
    const end = path.indexOf("/", start)
    const segment = path.slice(start, end === -1 ? path.length : end)
    node = node.children.get(segment) ?? node.paramChild
    if (end === -1) break
    start = end + 1
  }
  return node?.routes.get(method)
}

async function dispatch(ctx: Context): Promise<Response> {
  const route = match(this.tree, ctx.method, ctx.path)
  if (route === undefined) throw new NotFoundError(`No route for ${ctx.method} ${ctx.path}`)
  try {
    return await runPipeline(ctx, route.stages)
  } catch (error: unknown) {
    return this.onError(ctx, error)
  }
}
```

```ts
// ❌ try/catch inside the per-segment loop, on a path that cannot throw
while (node !== undefined) {
  try {
    node = node.children.get(segment)
  } catch (error: unknown) {
    return undefined
  }
}
```

### 13.4 Prove it

Any change justified by performance carries a `benchmarks/` entry and the numbers in the PR description.
Any non-obvious optimization carries a comment explaining why the readable version was not used.

```ts
// ✅
// Indexed for-loop rather than for..of: this runs once per path segment on every request and
// the iterator allocation showed up at 4% of dispatch time in benchmarks/router.bench.ts.
for (let i = 0; i < segments.length; i++) { /* ... */ }
```

```ts
// ❌ unexplained micro-optimization; the next contributor will "simplify" it back
for (let i = 0, l = s.length; i < l; i++) { /* ... */ }
```

---

## 14. Deprecation policy

The six core packages release in lockstep (CANON §15). Removing anything public follows this sequence,
with **no shortcuts and no removal inside a minor**:

| Step | Version | What happens |
| ---- | ------- | ------------ |
| 1 | any minor | Mark `@deprecated` with the replacement and the removal version. Ship the replacement in the same release. |
| 2 | same minor | Runtime `warnOnce` on first use, code `LATTICE_DEPRECATED`, naming the call site. |
| 3 | next minor | Deprecation appears in `lattice doctor` output as a ⚠. |
| 4 | next major | Removed. Listed in the migration guide with a codemod where mechanically possible. |

Minimum soak: **two minor releases or 90 days, whichever is longer.** Error codes are never deprecated —
CANON §18 says a shipped code never changes; add a new code instead.

```ts
// ✅
/**
 * Resolves a provider.
 *
 * @deprecated Since 1.4. Use {@link Container.resolve} instead — `get` did not support
 * Tenant scope and will be removed in 2.0.
 * @see {@link Container.resolve}
 */
get<T>(token: InjectionToken<T>): T {
  warnOnce("LATTICE_DEPRECATED", "Container.get() is deprecated; use container.resolve().")
  return this.resolve(token)
}
```

```ts
// ❌ silent removal in a minor, or a deprecation with no replacement named
/** @deprecated don't use */
get<T>(token: InjectionToken<T>): T { /* ... */ }
```

`warnOnce` keys on the message so a hot path warns once per process, never per request.

---

## 15. PR review checklist

A reviewer works down this list. Anything unticked blocks merge.

**Correctness and types**

- [ ] No `any` in `src/`; `unknown` + a named guard where values cross a boundary.
- [ ] No `!` non-null assertions outside `src/internal/` and tests; index access is narrowed.
- [ ] `?:` vs `| undefined` chosen deliberately under `exactOptionalPropertyTypes`.
- [ ] Type-level code longer than three lines has a `.test-d.ts` companion.
- [ ] `satisfies` used for constant tables; nothing widened by an annotation.

**Structure**

- [ ] Files are `kebab-case.ts` with one primary export; `index.ts` re-exports only, no `export *`.
- [ ] Anything not public lives under `src/internal/` and is absent from the `exports` map.
- [ ] Package boundary respected (CANON §2); no deep imports; no import cycles.
- [ ] Relative imports carry the `.js` extension; type-only imports are marked `type`.

**API**

- [ ] Both authoring forms exist for the capability, with a graph-equivalence parity test (CANON §4).
- [ ] Naming follows §6: `defineX`, PascalCase decorators, `Node`/`Edge` suffixes.
- [ ] New public exports pass the [API review rubric](./API-DESIGN.md#11-api-review-rubric).
- [ ] Changeset present, and the doc for the affected package updated in the same PR (CANON §16).

**Behaviour**

- [ ] Throws `AppError` **or** returns `SafeResult` — never both for one operation.
- [ ] Bootstrap/user-facing errors name the file, the module and the fix.
- [ ] Re-thrown errors preserve `cause`; nothing is swallowed.
- [ ] Error codes are `SCREAMING_SNAKE_CASE` and new, never repurposed.

**Async**

- [ ] No floating promises; detached work has a `.catch` with an owner.
- [ ] `signal?: AbortSignal` accepted and threaded on anything that can take > ~10 ms.
- [ ] `AsyncLocalStorage` used via the package's single store and `run()`, never `enterWith()`.
- [ ] Independent awaits run concurrently; lifecycle uses the topological order.

**Data**

- [ ] Public data types are `readonly` throughout; graph nodes are frozen before first request.
- [ ] No in-place `sort`/`push`/`splice` on anything reachable from the graph.

**Docs and logging**

- [ ] JSDoc on every new public export, with a compiling `@example`.
- [ ] Comments explain *why*; no commented-out code; every TODO has an issue number.
- [ ] Structured logging only; no `console.*`; no secrets, bodies or full DTOs logged.

**Dependencies and performance**

- [ ] `@latticejs/core` still has zero runtime dependencies.
- [ ] Any new dependency is justified in the PR description.
- [ ] No per-request allocation added to the router, container or pipeline; no `try`/`catch` in the
      match loop; benchmark numbers attached if the change touches a hot path.

**Tests**

- [ ] Coverage bar met: 90% lines on `core`/`data`, 80% elsewhere.
- [ ] Every bug fix ships a regression test that fails without the fix.
- [ ] Tests live in `packages/<pkg>/test/`, mirroring `src/`, and use Vitest.
