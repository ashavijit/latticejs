---
title: Why we built an Application Graph IR instead of reflect-metadata
description: How lowering modules, providers, routes, events, and workflows into a deterministic JSON graph eliminates runtime reflection hacks, catches scope widening early, and powers static CI tooling.
date: 2026-12-20
series: Architecture Deep Dives
part: 1
tags: architecture, graph, di, typescript
---

# Why we built an Application Graph IR instead of reflect-metadata

Most TypeScript backend frameworks store module imports, HTTP routes, and dependency bindings inside mutable global maps triggered by experimental decorator side effects. That design works fine while starting out, right up until you try to answer routine engineering questions in CI without booting Postgres, Redis, or HTTP sockets: *Which routes lack a response schema? Did a pull request accidentally widen a tenant-scoped provider into a singleton? Which downstream workflows trigger on `OrderPlaced`?*

LatticeJS takes a compiler-inspired path codified in [ADR-0002](/docs/adr/0002-standard-decorators-no-reflect-metadata) and [ADR-0003](/docs/adr/0003-application-graph-as-ir): every module, controller, DTO contract, event listener, workflow, and queue compiles into one first-class, serializable **Application Graph**.

## 1. The problem with scattered runtime metadata

When framework configuration lives inside `Reflect.defineMetadata()` side effects across dozens of imported files:

1. **Inspection requires side effects.** Loading an entrypoint just to list routes or emit an OpenAPI spec often executes constructors, reads `.env`, or initiates external pool connections.
2. **Decorators and functional factories diverge.** Teams writing `@Controller()` and teams using plain builder helpers end up with two subtly different runtime models.
3. **Architectural drift hides in git diffs.** A one-line change that re-exports a private internal service or swaps provider scope looks harmless in a standard file diff.

## 2. One graph, multiple independent consumers

In `latticejs-core`, both Stage-3 decorators and `defineModule()` / `defineWorkflow()` / `defineQueue()` builders lower into identical immutable graph nodes (`ModuleNode`, `ProviderNode`, `RouteNode`, `EventNode`, `WorkflowNode`, `QueueNode`).

```ts
import { Application, Injectable, Module, Scope } from "latticejs-core"
import { Controller, Get, HttpModule } from "latticejs-http"

@Injectable({ scope: Scope.SINGLETON })
export class BillingLedger {
  record(id: string) {
    return { id, settled: true }
  }
}

@Controller("/billing")
export class BillingController {
  static deps = [BillingLedger]
  constructor(private readonly ledger: BillingLedger) {}

  @Get("/:id")
  status(ctx: { request: { params: { id: string } } }) {
    return this.ledger.record(ctx.request.params.id)
  }
}

@Module({
  name: "billing",
  imports: [HttpModule.forRoot({ port: 3000 })],
  providers: [BillingLedger],
  controllers: [BillingController],
})
export class BillingModule {}

// Zero DB sockets or singletons instantiated:
const { graph, diagnostics } = await Application.inspect(BillingModule)
console.log(graph.modules.length, diagnostics.length)
```

Once lowered, every tool consumes that single graph:

- **`Container`** validates `isScopeCompatible(consumerScope, dependencyScope)` at bootstrap before serving traffic.
- **`Router`** compiles routes into a compressed radix tree with deterministic param matching.
- **`lattice openapi` / `lattice asyncapi`** emit OpenAPI 3.1 and AsyncAPI 3.0 specifications offline.
- **`latticejs-devtools`** evaluates 7 `runDoctor` rules (`god-module`, `orphan-event`, `workerless-queue`, `uncontracted-route`, `variant-without-fallback`, `unused-export`, `deep-import-chain`) and `diffGraphs()` purely over JSON.

## 3. Why choose Graph IR — and why NOT to choose it

**Why it excels:**
- Large modular codebases gain strict boundary checks, static AST extraction (`lattice build --static`), deterministic PR diffs (`lattice diff`), and identical behavior between decorator and functional authoring.
- Dropping `experimentalDecorators` means modern TypeScript (`>= 5.5`) works natively without custom bundler plugins or runtime metadata polyfills.

**When NOT to use LatticeJS (honest trade-offs):**
- **Explicit `static deps = [...]`:** Because Stage-3 TypeScript decorators do not emit design parameter types implicitly, dependencies are declared explicitly (`static deps = [BillingLedger]`) or passed via functional factories. For two-endpoint glue lambdas or tiny scripts, declaring explicit modules and `static deps` adds boilerplate compared to raw Hono or bare `node:http`.
- **Upfront contract discipline:** LatticeJS intentionally rejects missing exports, circular imports, and scope widening at startup rather than letting them fail lazily at runtime.
