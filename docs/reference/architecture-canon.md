# Architecture Canon & Design Invariants

Every API, compiler choice, and package boundary in LatticeJS (`v0.1.0`) follows a compact set of non-negotiable architectural invariants. Understanding these invariants explains *why* LatticeJS omits globals like `reflect-metadata`, enforces explicit imports, and isolates core away from transport/database code.

## 1. Strict Six-Package Boundary DAG

Dependencies across workspace packages flow strictly downward in a directed acyclic graph:

```text
           latticejs-cli        (CLI UI + 16 commands)
                 │
                 ▼
         latticejs-devtools     (AST analysis, Doctor, Diff, Mermaid/DOT, HTML UI)
                 │
                 ├──► latticejs-http    ◄── adapters/{bun,fastify,express}
                 │          │
                 ├──► latticejs-events  ◄── adapters/{nats,kafka,sqs,redis}
                 │          │
                 └──► latticejs-data    ◄── adapters/{postgres,redis}
                            │
                            ▼
                      latticejs-core    (0 external runtime dependencies)
```

Key consequences enforced in CI (`pnpm check`):
- `latticejs-core` never imports external npm packages (`dependencies` is completely empty) and never imports `http`, `data`, or `events`.
- `latticejs-http` and `latticejs-events` do not depend on one another; cross-cutting specs like AsyncAPI 3.0 coordinate via pure `Symbol.for` registries keyed by frozen `ApplicationGraph` identity (`registerAsyncApiContributions`).
- Official infrastructure drivers under `adapters/*` implement small structural interfaces (`HttpAdapter`, `Database`, `CacheAdapter`, `RateLimitStore`) exported by core/data/http, keeping application business logic permanently decoupled from vendor SDKs.

## 2. Standard Stage 3 Decorators Without `reflect-metadata`

Legacy NestJS/TypeORM codebases depend on `experimentalDecorators: true`, `emitDecoratorMetadata: true`, and global `reflect-metadata` polyfills that inspect runtime constructor prototypes only after modules evaluate.

LatticeJS exclusively uses native ECMAScript Stage 3 decorators paired with explicit `static deps = [...]` (or `@Injectable({ deps: [...] })`) because:
1. Native Stage 3 decorators work cleanly across `tsc`, `tsx`, `esbuild`, `tsup`, SWC, and Bun without enabling non-standard TypeScript compiler transforms that erase or diverge across bundlers.
2. Explicit `deps` arrays keep dependency graphs statically analyzable (`analyzeProject()` can extract them straight from ASTs with zero code execution).
3. Missing runtime globals (`Reflect.getMetadata` bugs after tree-shaking or minification) simply cannot exist.

## 3. One Application Graph as Intermediate Representation (IR)

The **Application Graph** (`ApplicationGraph`) is the sole structural source of truth:
- `buildGraph()` lowers all module declarations and `forRoot()` options into pure immutable JSON (`modules`, `providers`, `routes`, `events`, `workflows`, `queues`, `dependencies`).
- `Container` resolves exclusively from `GraphBindings` rather than walking decorator metadata on the hot path.
- `OpenAPI 3.1`, `AsyncAPI 3.0`, `lattice routes`, `lattice doctor`, `lattice diff`, `lattice ui`, and `bootAot` all read that exact same IR, guaranteeing **zero drift** between running production code, API schemas, and CI static checks.

## 4. Dual Authoring Parity (Decorated & Functional)

Every high-level abstraction ships both a decorator syntax and an explicit functional equivalent lowering to identical `ApplicationGraph` nodes:

| Concept | Decorator API | Functional API |
| --- | --- | --- |
| Modules | `@Module({ ... }) class AppModule` | `defineModule({ ... })` |
| Providers | `@Injectable({ scope, deps }) class Foo` | `defineService({ name, scope, deps, factory })` |
| HTTP Routes | `@Controller("/users") + @Get("/:id")` | `routes("/users").get("/:id", handler)` |
| Route Contracts | `@Contract({ body, response })` | `.post("/", { body, response }, handler)` |
| Event Subscribers | `@OnEvent(OrderPlaced)` | `defineHandler({ event: OrderPlaced, handle })` |

## 5. Mathematical Scope Safety & Deterministic Error UX

Scopes form a strict rank ordering (`Singleton < Module < Tenant < Request < Transient`). Any dependency violating `isScopeCompatible()` aborts bootstrap (`LATTICE_SCOPE_WIDENING`) with explicit location, trace, and human-readable remediation (`Fix: ...`) rather than triggering intermittent tenant data corruption weeks after deploy.

## 6. Unscoped Package Naming (`latticejs-*`)

Packages publish under unscoped names (`latticejs`, `latticejs-core`, `latticejs-http`, `latticejs-data`, `latticejs-events`, `latticejs-cli`, `latticejs-devtools`, and `latticejs-adapter-*`) so installation commands remain uniform and friction-free across registries without org scope configuration issues.

## Related Reading

- [Modules & Dependency Injection](/docs/concepts/modules-and-di) — Concrete scope rules and examples.
- [Application Graph IR & Diagnostics](/docs/concepts/application-graph) — Complete JSON schema & validator documentation.
- [Benchmarks & Performance Budgets](/docs/reference/performance-and-migration) — Measured speed and size budgets enforced by CI.
