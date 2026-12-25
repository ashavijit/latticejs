---
title: Why we built an Application Graph IR instead of reflect-metadata
description: How lowering modules, providers, routes, events, and workflows into a deterministic JSON graph eliminates runtime reflection hacks and unlocks zero-side-effect CI tooling.
date: 2026-12-20
series: Architecture Deep Dives
part: 1
tags: architecture, graph, di, typescript
---

# Why we built an Application Graph IR instead of reflect-metadata

Most TypeScript backend frameworks store module imports, routes, and dependency bindings inside mutable global maps triggered by experimental decorator side effects. That design works until you try to answer simple questions in CI without booting Postgres or Redis: *What routes have no response schema? Did this pull request introduce a captive scope leak? Which downstream handlers consume `OrderPlaced`?*

LatticeJS takes a different path, codified in [ADR-0002](/docs/adr/0002-standard-decorators-no-reflect-metadata) and [ADR-0003](/docs/adr/0003-application-graph-as-ir): every declaration compiles into a first-class, serializable **Application Graph**.

## 1. The problem with scattered runtime metadata

When framework metadata lives across `Reflect.defineMetadata()` calls spread across dozens of imported files:

1. **Inspection requires side effects.** Loading an application just to print routes or export OpenAPI frequently executes module initialization code, reads process environment variables, or opens database connections.
2. **Functional and class APIs diverge.** Teams using decorators and teams preferring plain functions end up with two subtly incompatible frameworks.
3. **Graph diffs are invisible in code review.** A PR that widens a provider scope from request to singleton or exposes an internal service across module boundaries looks harmless in a file diff.

## 2. One graph, multiple consumers

Inside `latticejs-core`, both `@Module()` / `@Controller()` / `@Injectable()` and functional `defineModule()` / `defineWorkflow()` / `defineQueue()` APIs lower into identical typed graph nodes (`ModuleNode`, `ProviderNode`, `RouteNode`, `EventNode`, `WorkflowNode`, `QueueNode`).

Once lowered and validated:

- **`Container`** instantiates singletons strictly in topological order and enforces scope widening guards (`Singleton -> Request` fails fast before serving traffic).
- **`Router`** compiles route nodes into a compressed radix tree with deterministic param backtracking.
- **`lattice openapi` and `lattice asyncapi`** project HTTP routes, events, queues, and RFC 6455 WebSockets into OpenAPI 3.1 and AsyncAPI 3.0 specifications.
- **`latticejs-devtools`** runs 7 advisory `runDoctor` rules (`god-module`, `orphan-event`, `workerless-queue`, `uncontracted-route`, `variant-without-fallback`, `unused-export`, `deep-import-chain`) and `diffGraphs()` purely over JSON.

## 3. Standard Stage-3 decorators & explicit dependencies

Dropping legacy `experimentalDecorators` means standard TypeScript (`>= 5.5`) works natively without bundler plugins or polyfills. Explicit `static deps = [...]` declarations make dependency edges auditable in plain TypeScript and inspectable from static ASTs without executing code.
